import { useMemo } from 'react';
import { useConfig } from '@openmrs/esm-framework';
import dayjs from 'dayjs';
import { type ConfigObject } from '../config-schema';
import { type QueueEntry } from '../types';
import { dedupeQueueEntriesByPatient, isQueueEntryFromToday } from '../service-queues.resource';
import { ALL_QUEUE_STATUSES_UUID, useServiceQueuesStore } from '../store/store';
import { useColumns } from '../queue-table/cells/columns.resource';
import { visitHasServiceProgram } from '../queue-table/visit-services';
import { useQueueEntryBoard } from './useQueueEntryBoard';

/**
 * The single source of truth for "who is in the queue right now", shared by the queue table and
 * the metrics cards above it so the two can't disagree: every population filter the user can
 * pick is applied here, once: service, queue/room, queue location, priority, program, an
 * explicitly-chosen status and the table's free-text search.
 *
 * Priority is applied client-side, after the dedup, for the same reason as the queue: it is a
 * property of a single entry, not of the patient. Sending priority=<uuid> as a search param would
 * narrow the fetch *before* the dedup can establish which entry is the patient's current one, so a
 * patient triaged Not Urgent this morning and re-triaged Urgent since would still be fetched (and
 * listed) under Not Urgent, on the strength of an entry that has already been superseded.
 *
 * Every status this deployment's workflow can produce (In Service, Finished Service) is fetched
 * in one request rather than only the currently-selected one, and reduced to each patient's
 * single most current entry today. A patient who finished one visit and started a new one later
 * the same day would otherwise still show under "Finished Service" - their older, superseded
 * entry - since a query scoped to just one status has no way to know a newer entry with a
 * different status now exists for the same patient. isEnded is intentionally omitted: In Service
 * entries are naturally still open, Finished Service ones are always already ended, and any
 * stale/ended intermediate room-step entries that slip in regardless get discarded by the
 * per-patient "keep only the latest" dedup.
 *
 * The selected queue is deliberately not sent as a search param either, for the same reason.
 * Moving a patient between rooms ends their entry in the room they left and opens a new one in
 * the room they moved to, so a query scoped to a single queue only ever sees one side of that
 * move and the dedup has nothing to compare against: the patient goes on being listed as still
 * present in the room they left, while also appearing in the room they moved to. Fetch across
 * queues - exactly as the "All" option already does - and apply the queue filter client-side,
 * after the dedup has settled which entry is the patient's current one.
 *
 * Location is applied by the visit's location, not the queue's: the queue-entry-board endpoint picks
 * each patient's latest entry across every location first and only then keeps those whose visit is
 * at selectedQueueLocationUuid (which mirrors the session location unless the user picks another),
 * so the board and the table's own Location column count the same population. The client-side
 * filter below repeats it.
 */
export function useCurrentQueueEntries() {
  const { concepts } = useConfig<ConfigObject>();
  const {
    selectedServiceUuid,
    selectedQueueLocationUuid,
    selectedProgramUuid,
    selectedQueueUuid,
    selectedPriorityUuid,
    selectedQueueStatusUuid,
    queueTableSearchTerm,
  } = useServiceQueuesStore();

  // The table's search box searches over whatever columns are configured, so the counts have to
  // be narrowed against those same columns to stay in step with the rows on screen.
  const columns = useColumns(null, null, { silent: true });

  const searchCriteria = useMemo(
    () => ({
      service: selectedServiceUuid,
      status: [concepts.defaultTransitionStatus, concepts.defaultFinishedServiceStatus],
      // Bound the fetch to today server-side. Without it the endpoint returns the site's entire
      // queue-entry history, oldest-first, which the dedup below then discards down to today -
      // so the table's load time grew with every entry the site had ever recorded, and today's
      // rows (the only ones kept) always landed on the *last* page of a sequential page-by-page
      // fetch that renders nothing until it finishes. Start-of-day is a safe bound for the
      // isQueueEntryFromToday filter below rather than a second, competing one: an entry cannot
      // start before the visit it belongs to, so every entry that filter would have kept starts
      // at or after today's midnight. If the tab is left open past midnight this memo keeps
      // yesterday's bound until something else invalidates it, which only ever widens the
      // window by a day - the client-side filter stays the authority on what is shown.
      startedOnOrAfter: dayjs().startOf('day').toISOString(),
      // The board endpoint always reduces to each patient's latest entry, over this same population.
      // Scope by the visit's location on the server too, so only that facility's rows are read;
      // the client-side filter below stays as the authority.
      location: selectedQueueLocationUuid || undefined,
    }),
    [
      selectedServiceUuid,
      selectedQueueLocationUuid,
      concepts.defaultTransitionStatus,
      concepts.defaultFinishedServiceStatus,
    ],
  );

  const { queueEntries, isLoading, isPartial, error, isValidating } = useQueueEntryBoard(searchCriteria);

  // Each board entry carries its patient's active enrollments, so the Service type filter needs no
  // programenrollment request per patient.
  const programsByPatientUuid = useMemo(() => {
    const map: Record<string, NonNullable<QueueEntry['patientPrograms']>> = {};
    (queueEntries ?? []).forEach((entry) => {
      if (entry.patient?.uuid) {
        map[entry.patient.uuid] = entry.patientPrograms ?? [];
      }
    });
    return map;
  }, [queueEntries]);

  const currentQueueEntries = useMemo(() => {
    // A patient can legitimately have more than one entry today (e.g. finishing one visit and
    // starting a new one later) - establish their single most current entry first, across every
    // fetched status, before applying any other filter. Otherwise a patient's older, superseded
    // "Finished Service" entry could still pass a caller's status filter even though they now
    // have a newer "In Service" entry.
    const todaysLatestEntryPerPatient = dedupeQueueEntriesByPatient((queueEntries ?? []).filter(isQueueEntryFromToday));

    return (
      todaysLatestEntryPerPatient
        .filter((queueEntry) => !selectedQueueUuid || queueEntry.queue?.uuid === selectedQueueUuid)
        .filter(
          (queueEntry) => !selectedQueueLocationUuid || queueEntry.visit?.location?.uuid === selectedQueueLocationUuid,
        )
        .filter((queueEntry) => !selectedPriorityUuid || queueEntry.priority?.uuid === selectedPriorityUuid)
        // Only an explicit pick of a *single* status narrows the population. No selection at all
        // (a fresh session) and an explicit "All" are both the same non-narrowing: the fetch above
        // is already bounded to the statuses this view knows about. Defaulting instead to
        // "In Service" here would leave the Finished Service and Average visit duration cards
        // reading 0 and "--" on every fresh load, when those two cards exist precisely to report
        // on a status other than the one being served.
        .filter(
          (queueEntry) =>
            !selectedQueueStatusUuid ||
            selectedQueueStatusUuid === ALL_QUEUE_STATUSES_UUID ||
            queueEntry.status?.uuid === selectedQueueStatusUuid,
        )
        .filter((queueEntry) => {
          const searchTermLowercase = queueTableSearchTerm?.trim().toLowerCase();
          if (!searchTermLowercase) {
            return true;
          }
          return (
            columns?.some((column) =>
              column?.getFilterableValue?.(queueEntry)?.toLocaleLowerCase().includes(searchTermLowercase),
            ) ?? false
          );
        })
        .filter((queueEntry) => {
          if (!selectedProgramUuid) {
            return true;
          }
          return visitHasServiceProgram(
            queueEntry.visit,
            selectedProgramUuid,
            programsByPatientUuid[queueEntry.patient?.uuid] ?? [],
          );
        })
    );
  }, [
    queueEntries,
    selectedQueueUuid,
    selectedQueueLocationUuid,
    selectedPriorityUuid,
    selectedProgramUuid,
    programsByPatientUuid,
    selectedQueueStatusUuid,
    queueTableSearchTerm,
    columns,
  ]);

  return { currentQueueEntries, isLoading, isPartial, error, isValidating };
}
