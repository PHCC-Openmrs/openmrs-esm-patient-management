import { useEffect, useSyncExternalStore } from 'react';
import { openmrsFetch, restBaseUrl } from '@openmrs/esm-framework';
import { type QueueEntry } from '../types';
import { boardFirstPageSize, boardPageSize, boardResyncIntervalMs } from '../constants';
import { queueEntryUpdatedEvent, withDisplayNames } from './useQueueEntries';

/**
 * The Service queues board's list, from the queue module's `queue-entry-board` endpoint: each
 * patient's latest queue entry today, with everything the table, the metrics cards and the Service
 * type column/filter need - the patient's program enrollments included - so the page sends no
 * per-row requests. Each request is one SQL statement on the server.
 *
 * Loading: the first `boardFirstPageSize` rows come first and are shown at once; the rest follow in
 * the background, `boardPageSize` at a time. Every `boardResyncIntervalMs` the list is read again
 * the same way, and the previous list stays on screen until the new one is complete.
 */
export interface QueueEntryBoardCriteria {
  startedOnOrAfter?: string;
  status?: Array<string>;
  service?: string;
  location?: string;
}

interface BoardPage {
  results: Array<QueueEntry>;
  totalCount: number;
  signature: string;
}

interface BoardState {
  entries?: Array<QueueEntry>;
  /** Only the first rows of a first load have arrived; counts over them aren't final. */
  isPartial: boolean;
  isValidating: boolean;
  error?: Error;
}

interface Board {
  state: BoardState;
  listeners: Set<() => void>;
  subscribers: number;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
  rerun: boolean;
}

/** Dispatched by `useMutateQueueEntries` so the board refreshes along with the other queue lists. */
export const queueEntryBoardRefreshEvent = 'queue-entry-board-refresh';

const boardBaseUrl = `${restBaseUrl}/queue-entry-board`;

/** Shared by every component showing the same board (the table and each metrics card). */
const boards = new Map<string, Board>();

export function queueEntryBoardUrl(criteria: QueueEntryBoardCriteria): string {
  const params = new URLSearchParams();
  if (criteria.startedOnOrAfter) {
    params.append('startedOnOrAfter', criteria.startedOnOrAfter);
  }
  (criteria.status ?? []).filter(Boolean).forEach((status) => params.append('status', status));
  if (criteria.service) {
    params.append('service', criteria.service);
  }
  if (criteria.location) {
    params.append('location', criteria.location);
  }
  return `${boardBaseUrl}?${params.toString()}`;
}

async function fetchPage(url: string, startIndex: number, limit: number): Promise<BoardPage> {
  const { data } = await openmrsFetch<BoardPage>(`${url}&startIndex=${startIndex}&limit=${limit}`);
  return {
    results: (data?.results ?? []).map(withDisplayNames),
    totalCount: data?.totalCount ?? 0,
    signature: data?.signature ?? '',
  };
}

function setState(board: Board, patch: Partial<BoardState>) {
  board.state = { ...board.state, ...patch };
  board.listeners.forEach((listener) => listener());
}

/** Reads the whole board once: first rows, then the rest; shows rows early only on a first load. */
async function load(url: string, board: Board) {
  setState(board, { isValidating: true });
  try {
    const firstLoad = !board.state.entries;
    const first = await fetchPage(url, 0, boardFirstPageSize);
    const entries = [...first.results];
    if (firstLoad) {
      setState(board, { entries: [...entries], isPartial: entries.length < first.totalCount });
    }
    let total = first.totalCount;
    while (entries.length < total) {
      const page = await fetchPage(url, entries.length, boardPageSize);
      if (!page.results.length) {
        break;
      }
      entries.push(...page.results);
      total = page.totalCount;
      if (firstLoad) {
        setState(board, { entries: [...entries], isPartial: entries.length < total });
      }
    }
    // Rows can shift between pages while the list is read; keep one row per entry.
    const seen = new Set<string>();
    const unique = entries.filter((entry) => !seen.has(entry.uuid) && seen.add(entry.uuid));
    setState(board, { entries: unique, isPartial: false, error: undefined });
  } catch (error) {
    setState(board, { error: error as Error });
  } finally {
    setState(board, { isValidating: false });
  }
}

function run(url: string, board: Board): Promise<void> {
  if (board.running) {
    board.rerun = true;
    return board.running;
  }
  clearTimeout(board.timer);
  board.running = load(url, board).finally(() => {
    board.running = undefined;
    if (board.rerun) {
      board.rerun = false;
      run(url, board);
    } else {
      schedule(url, board);
    }
  });
  return board.running;
}

function schedule(url: string, board: Board) {
  clearTimeout(board.timer);
  if (board.subscribers === 0) {
    return;
  }
  board.timer = setTimeout(() => {
    board.timer = undefined;
    // A hidden tab waits; it resyncs as soon as it is shown again (see the visibility listener).
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }
    run(url, board);
  }, boardResyncIntervalMs);
}

function getBoard(url: string): Board {
  let board = boards.get(url);
  if (!board) {
    board = { state: { isPartial: false, isValidating: false }, listeners: new Set(), subscribers: 0, rerun: false };
    boards.set(url, board);
  }
  return board;
}

/** Re-reads every board on the page now, e.g. after a queue entry was added, moved or ended. */
export function refreshQueueEntryBoards() {
  boards.forEach((board, url) => {
    if (board.subscribers > 0) {
      run(url, board);
    }
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener(queueEntryUpdatedEvent, refreshQueueEntryBoards);
  window.addEventListener(queueEntryBoardRefreshEvent, refreshQueueEntryBoards);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      boards.forEach((board, url) => {
        if (board.subscribers > 0 && !board.running && !board.timer) {
          run(url, board);
        }
      });
    }
  });
}

const noState: BoardState = { isPartial: false, isValidating: false };

export function useQueueEntryBoard(criteria: QueueEntryBoardCriteria | null) {
  const url = criteria ? queueEntryBoardUrl(criteria) : null;

  const state = useSyncExternalStore(
    (listener) => {
      if (!url) {
        return () => {};
      }
      const board = getBoard(url);
      board.listeners.add(listener);
      return () => board.listeners.delete(listener);
    },
    () => (url ? getBoard(url).state : noState),
  );

  useEffect(() => {
    if (!url) {
      return;
    }
    const board = getBoard(url);
    board.subscribers++;
    if (!board.running) {
      // A remount within the resync window reuses the list; otherwise read it now.
      if (!board.state.entries || !board.timer) {
        // (no timer means the list is older than one resync interval, or was never read)
        run(url, board);
      }
    }
    return () => {
      board.subscribers--;
      if (board.subscribers === 0) {
        clearTimeout(board.timer);
        board.timer = undefined;
      }
    };
  }, [url]);

  return {
    queueEntries: state.entries ?? [],
    isLoading: !state.entries && !state.error,
    isPartial: state.isPartial,
    isValidating: state.isValidating,
    error: state.error,
    mutate: () => (url ? run(url, getBoard(url)) : Promise.resolve()),
  };
}
