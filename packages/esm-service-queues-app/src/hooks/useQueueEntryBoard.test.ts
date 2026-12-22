import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { openmrsFetch } from '@openmrs/esm-framework';
import { boardResyncIntervalMs } from '../constants';
import { useQueueEntryBoard } from './useQueueEntryBoard';

const mockOpenmrsFetch = vi.mocked(openmrsFetch);

function entries(count: number, from = 0) {
  return Array.from({ length: count }, (_, i) => ({
    uuid: `entry-${from + i}`,
    display: `Patient ${from + i}`,
    queue: { uuid: 'q', name: 'Front Desk' },
    patientPrograms: [{ uuid: `enr-${from + i}`, program: { uuid: 'p', name: 'NCD' }, dateEnrolled: null }],
  }));
}

/** Serves a board of `total` rows, honouring startIndex/limit like the endpoint. */
function serveBoard(total: number) {
  mockOpenmrsFetch.mockImplementation((url: string) => {
    const params = new URL(url, 'http://x').searchParams;
    const start = Number(params.get('startIndex'));
    const limit = Number(params.get('limit'));
    const count = Math.max(0, Math.min(limit, total - start));
    return Promise.resolve({ data: { results: entries(count, start), totalCount: total, signature: 's' } } as any);
  });
}

describe('useQueueEntryBoard', () => {
  let criteria = 0;
  beforeEach(() => {
    mockOpenmrsFetch.mockReset();
    // A fresh board per test: boards are shared module-wide by URL.
    criteria++;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the first 10 rows first, then the rest in one background request, and never per row', async () => {
    serveBoard(25);
    const { result } = renderHook(() => useQueueEntryBoard({ service: `svc-${criteria}` }));

    await waitFor(() => expect(result.current.queueEntries).toHaveLength(25));
    expect(result.current.isPartial).toBe(false);

    const urls = mockOpenmrsFetch.mock.calls.map(([url]) => url as string);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('/queue-entry-board?');
    expect(urls[0]).toContain('startIndex=0&limit=10');
    expect(urls[1]).toContain('startIndex=10&limit=500');
    expect(urls.some((url) => url.includes('programenrollment'))).toBe(false);
    expect(result.current.queueEntries[0].patientPrograms).toHaveLength(1);
  });

  it('shares one read between every component showing the same board', async () => {
    serveBoard(5);
    const board = { service: `svc-${criteria}` };
    const table = renderHook(() => useQueueEntryBoard(board));
    const card = renderHook(() => useQueueEntryBoard(board));

    await waitFor(() => expect(card.result.current.queueEntries).toHaveLength(5));
    expect(table.result.current.queueEntries).toHaveLength(5);
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);
  });

  it('reads the board again every 40 seconds, keeping the old list on screen meanwhile', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    serveBoard(3);
    const { result } = renderHook(() => useQueueEntryBoard({ service: `svc-${criteria}` }));
    await waitFor(() => expect(result.current.queueEntries).toHaveLength(3));
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);

    serveBoard(4);
    await act(async () => {
      vi.advanceTimersByTime(boardResyncIntervalMs - 1000);
    });
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await waitFor(() => expect(result.current.queueEntries).toHaveLength(4));
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(2);
  });
});
