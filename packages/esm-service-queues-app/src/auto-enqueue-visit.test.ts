import { vi, describe, it, expect, beforeEach } from 'vitest';
import { getConfig, openmrsFetch, getDefaultsFromConfigSchema } from '@openmrs/esm-framework';
import { notifyQueueEntriesChanged } from './hooks/useQueueEntries';
import { configSchema } from './config-schema';
import { postQueueEntry } from './create-queue-entry/queue-fields/queue-fields.resource';
import { DUPLICATE_QUEUE_ENTRY_ERROR_CODE } from './constants';
import { autoEnqueuePatientForVisit } from './auto-enqueue-visit';

vi.mock('./hooks/useQueueEntries', () => ({
  notifyQueueEntriesChanged: vi.fn(),
}));

vi.mock('./create-queue-entry/queue-fields/queue-fields.resource', () => ({
  postQueueEntry: vi.fn().mockResolvedValue({ status: 201 }),
}));

const mockOpenmrsFetch = vi.mocked(openmrsFetch);
const mockGetConfig = vi.mocked(getConfig);
const mockNotifyQueueEntriesChanged = vi.mocked(notifyQueueEntriesChanged);
const mockPostQueueEntry = vi.mocked(postQueueEntry);

const defaultConfig = getDefaultsFromConfigSchema(configSchema);

describe('autoEnqueuePatientForVisit', () => {
  beforeEach(() => {
    mockGetConfig.mockResolvedValue({ ...defaultConfig, defaultInitialServiceQueue: 'Front Desk' });
  });

  const deirAlBalahFrontDesk = { uuid: 'deir-front-desk', name: 'Front Desk', location: { uuid: 'deir-al-balah' } };
  const gazaCityFrontDesk = { uuid: 'gaza-front-desk', name: 'Front Desk', location: { uuid: 'gaza-city' } };

  /** Answers each request by URL: no existing entries, the visit at `visitLocation`, and `queues`. */
  function mockServer(visitLocation: string | null, queues: Array<object>) {
    mockOpenmrsFetch.mockImplementation((url: string) => {
      if (url.includes('/queue-entry?')) {
        return Promise.resolve({ data: { results: [] } } as any);
      }
      if (url.includes('/visit/')) {
        return Promise.resolve({ data: { location: visitLocation ? { uuid: visitLocation } : null } } as any);
      }
      if (url.includes('/queue?')) {
        return Promise.resolve({ data: { results: queues } } as any);
      }
      return Promise.reject(new Error(`unexpected request ${url}`));
    });
  }

  it('creates a queue entry and refreshes the cache when the patient is not already queued', async () => {
    mockServer('gaza-city', [gazaCityFrontDesk]);

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockPostQueueEntry).toHaveBeenCalled();
    expect(mockNotifyQueueEntriesChanged).toHaveBeenCalled();
  });

  it("queues into the Front Desk at the visit's location, not the first one found anywhere", async () => {
    mockServer('gaza-city', [deirAlBalahFrontDesk, gazaCityFrontDesk]);

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockOpenmrsFetch).toHaveBeenCalledWith(expect.stringMatching(/\/queue\?.*&location=gaza-city$/));
    expect(mockPostQueueEntry).toHaveBeenCalledWith(
      'visit-uuid',
      'gaza-front-desk',
      'patient-uuid',
      expect.anything(),
      expect.anything(),
      0,
      'gaza-city',
      defaultConfig.visitQueueNumberAttributeUuid,
    );
  });

  it("does not queue into another location's Front Desk when the visit's location has none", async () => {
    // e.g. a server that ignores the location filter returns other facilities' queues
    mockServer('gaza-city', [deirAlBalahFrontDesk]);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockPostQueueEntry).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('gaza-city'));
    consoleError.mockRestore();
  });

  it('does not queue when the visit has no location', async () => {
    mockServer(null, [gazaCityFrontDesk]);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockOpenmrsFetch).not.toHaveBeenCalledWith(expect.stringContaining('/queue?'));
    expect(mockPostQueueEntry).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('still refreshes the cache (without creating a duplicate entry) when the patient is already queued', async () => {
    // e.g. the visible "add to queue" fields on the start-visit form already created it - that
    // form's own submission also refreshes on success, but this listener may run before or after
    // it settles, so this path must not skip refreshing the cache.
    mockOpenmrsFetch.mockResolvedValueOnce({ data: { results: [{ uuid: 'existing-entry' }] } } as any);

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockPostQueueEntry).not.toHaveBeenCalled();
    expect(mockNotifyQueueEntriesChanged).toHaveBeenCalled();
  });

  it('does nothing when no default initial service queue is configured', async () => {
    mockGetConfig.mockResolvedValue({ ...defaultConfig, defaultInitialServiceQueue: undefined });

    await autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid');

    expect(mockOpenmrsFetch).not.toHaveBeenCalled();
    expect(mockPostQueueEntry).not.toHaveBeenCalled();
    expect(mockNotifyQueueEntriesChanged).not.toHaveBeenCalled();
  });

  it('silently ignores a duplicate-queue-entry error from a concurrent creation, without refreshing again', async () => {
    mockOpenmrsFetch.mockResolvedValueOnce({ data: { results: [] } } as any).mockRejectedValueOnce({
      responseBody: { error: { message: `Some prefix ${DUPLICATE_QUEUE_ENTRY_ERROR_CODE} suffix` } },
    });

    await expect(autoEnqueuePatientForVisit('patient-uuid', 'visit-uuid')).resolves.toBeUndefined();
  });

  it('does nothing when patientUuid or visitUuid is missing', async () => {
    await autoEnqueuePatientForVisit(undefined, 'visit-uuid');
    await autoEnqueuePatientForVisit('patient-uuid', undefined);

    expect(mockOpenmrsFetch).not.toHaveBeenCalled();
    expect(mockNotifyQueueEntriesChanged).not.toHaveBeenCalled();
  });
});
