import { getConfig, openmrsFetch, restBaseUrl } from '@openmrs/esm-framework';
import { type ConfigObject } from './config-schema';
import { notifyQueueEntriesChanged } from './hooks/useQueueEntries';
import { postQueueEntry } from './create-queue-entry/queue-fields/queue-fields.resource';
import { DUPLICATE_QUEUE_ENTRY_ERROR_CODE } from './constants';
import { type Queue, type QueueEntry } from './types';

const moduleName = '@openmrs/esm-service-queues-app';

/**
 * Automatically adds a patient to the default queue when their visit starts, so that every
 * active visit shows up in "Patients currently in queue" without staff having to fill out the
 * (optional, often hidden) queue picker on the start-visit form.
 */
export async function autoEnqueuePatientForVisit(patientUuid: string, visitUuid: string): Promise<void> {
  try {
    if (!patientUuid || !visitUuid) {
      return;
    }

    const config = await getConfig<ConfigObject>(moduleName);
    const { defaultInitialServiceQueue, visitQueueNumberAttributeUuid, concepts } = config;

    if (!defaultInitialServiceQueue) {
      return;
    }

    const { data: existingEntries } = await openmrsFetch<{ results: Array<QueueEntry> }>(
      `${restBaseUrl}/queue-entry?patient=${patientUuid}&v=custom:(uuid)&isEnded=false`,
    );
    if (existingEntries?.results?.length > 0) {
      // Already queued, e.g. by the visible "add to queue" fields on the start-visit form. That
      // form's own submission already mutates the queue-entry cache on success, but this event
      // listener can run before or after that submission settles, so refresh defensively here too
      // rather than relying on ordering between two independent code paths.
      notifyQueueEntriesChanged();
      return;
    }

    const { data: visitData } = await openmrsFetch<{ location: { uuid: string } }>(
      `${restBaseUrl}/visit/${visitUuid}?v=custom:(location:(uuid))`,
    );
    const visitLocationUuid = visitData?.location?.uuid;
    if (!visitLocationUuid) {
      console.error('Could not auto-queue patient: the visit has no location.');
      return;
    }

    // Every facility runs its own "Front Desk", so the queue must be looked up at the visit's own
    // location. An unscoped lookup took the first match across all locations, which put every
    // Gaza City PHCC visit into Deir Al-Balah PHCC's Front Desk.
    const { data: queuesResponse } = await openmrsFetch<{ results: Array<Queue> }>(
      `${restBaseUrl}/queue?v=custom:(uuid,name,location:(uuid))&location=${visitLocationUuid}`,
    );

    const defaultQueue = queuesResponse?.results?.find(
      (queue) =>
        queue.name?.toLowerCase() === defaultInitialServiceQueue.toLowerCase() &&
        queue.location?.uuid === visitLocationUuid,
    );
    if (!defaultQueue) {
      // Rather leave the patient unqueued than put them in another facility's queue.
      console.error(
        `Could not auto-queue patient: no queue named "${defaultInitialServiceQueue}" at the visit's location (${visitLocationUuid}).`,
      );
      return;
    }

    await postQueueEntry(
      visitUuid,
      defaultQueue.uuid,
      patientUuid,
      concepts.defaultPriorityConceptUuid,
      concepts.defaultTransitionStatus,
      0,
      visitLocationUuid,
      visitQueueNumberAttributeUuid,
    );

    notifyQueueEntriesChanged();
  } catch (error) {
    if (error?.responseBody?.error?.message?.includes(DUPLICATE_QUEUE_ENTRY_ERROR_CODE)) {
      return;
    }
    console.error('Failed to automatically add patient to queue after visit started', error);
  }
}
