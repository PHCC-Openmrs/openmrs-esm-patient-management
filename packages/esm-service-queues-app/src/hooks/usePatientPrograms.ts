import { getLocale, openmrsFetch, restBaseUrl, useConfig } from '@openmrs/esm-framework';
import { useMemo } from 'react';
import useSWR from 'swr';
import useSWRImmutable from 'swr/immutable';
import { type Visit } from '@openmrs/esm-framework';
import { metadataRefreshIntervalMs } from '../constants';
import { type PatientProgram } from '../types';
import { getEnrollmentsSinceVisitStart, getVisitServiceProgramUuids } from '../queue-table/visit-services';

// Shared with useActivePatientProgramsForPatients below so both hit the same SWR cache key per
// patient, instead of double-fetching when a row's cell and the table's program filter both want
// the same patient's enrollments.
const activeProgramsRepString = 'custom:(uuid,display,program:(uuid,name),dateEnrolled,dateCompleted)';

function activeProgramsUrl(patientUuid: string) {
  return `${restBaseUrl}/programenrollment?patient=${patientUuid}&v=${activeProgramsRepString}`;
}

// A patient's enrollments almost never change while they wait in a queue, so these lookups opt out
// of the app's 15-second polling (set on the app's root). With polling on, the queue page re-sent one
// /programenrollment request per visible row -- or per patient in the queue, with the "Service type"
// filter set -- every 15 seconds, and those requests held up whatever else the user did meanwhile,
// such as opening the patient search. They are still fetched again when a row is mounted, e.g. on
// paging the table or returning to the page.
const enrollmentSwrConfig = {
  refreshInterval: 0,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

async function fetchActivePatientPrograms(patientUuid: string): Promise<Array<PatientProgram>> {
  const { data } = await openmrsFetch<{ results: Array<PatientProgram> }>(activeProgramsUrl(patientUuid));
  return (data?.results ?? []).filter((enrollment) => !enrollment.dateCompleted);
}

/**
 * A patient's program enrollments that haven't been completed yet, i.e. the programs shown in the
 * queue table's "Service type" column for that patient.
 */
export function useActivePatientPrograms(patientUuid: string) {
  const { data, isLoading } = useSWR<{ data: { results: Array<PatientProgram> } }, Error>(
    patientUuid ? activeProgramsUrl(patientUuid) : null,
    openmrsFetch,
    enrollmentSwrConfig,
  );

  const activePrograms = useMemo(
    () => data?.data?.results?.filter((enrollment) => !enrollment.dateCompleted) ?? [],
    [data?.data?.results],
  );

  return { activePrograms, isLoading };
}

/**
 * Every defined program in the system (not just ones with active enrollments), for populating a
 * "Service type" filter's options -- minus any program listed in this app's own
 * `hiddenServicePrograms` config, so a program hidden from the other Care Services pickers (the
 * start-visit form's Service field, the "Add service" enrollment form) is hidden from this filter
 * too. That config is duplicated (kept in sync manually) rather than read from
 * esm-patient-programs-app as an external module, because esm-patient-programs-app is never
 * loaded on this app's routes -- reading its config here left the "Service type" filter's
 * `useConfig` suspended forever, since the promise it throws while waiting for that module's
 * schema to register never resolves. The Program itself is untouched, so anything else that
 * reads it directly is unaffected.
 */
export function usePrograms() {
  const url = `${restBaseUrl}/program?v=custom:(uuid,name)`;
  const { data, ...rest } = useSWRImmutable<{ data: { results: Array<{ uuid: string; name: string }> } }, Error>(
    url,
    openmrsFetch,
    { refreshInterval: metadataRefreshIntervalMs },
  );

  const { hiddenServicePrograms } = useConfig<{ hiddenServicePrograms: Array<string> }>();

  const programs = useMemo(
    () =>
      data?.data?.results
        ?.filter((program) => !hiddenServicePrograms?.includes(program.uuid))
        .sort((a, b) => a.name.localeCompare(b.name, getLocale())) ?? [],
    [data?.data?.results, hiddenServicePrograms],
  );

  return { programs, ...rest };
}

/**
 * Active program enrollments for a batch of patients, keyed by patient UUID. Used to filter the
 * queue table by "Service type" (program) -- fetches each patient's enrollments individually,
 * the same way useActivePatientPrograms does for a single patient, since the /programenrollment
 * REST resource only supports filtering by `patient`, not by `program`.
 */
export function useActiveProgramsForPatients(patientUuids: Array<string>) {
  const swrKey = patientUuids.length ? ['queue-entry-active-programs', ...patientUuids] : null;
  const { data, isLoading } = useSWR<Array<Array<PatientProgram>>>(
    swrKey,
    () => Promise.all(patientUuids.map(fetchActivePatientPrograms)),
    enrollmentSwrConfig,
  );

  const programsByPatientUuid = useMemo(() => {
    const map: Record<string, Array<PatientProgram>> = {};
    patientUuids.forEach((patientUuid, index) => {
      map[patientUuid] = data?.[index] ?? [];
    });
    return map;
  }, [data, patientUuids]);

  return { programsByPatientUuid, isLoading };
}

/**
 * The services (programs) of a queue entry's visit, each listed once: the ones chosen on the
 * visit's "Service" attribute, or -- for a visit without one -- the active enrollments that began
 * with the visit. A patient's other open enrollments, from earlier visits, are not the visit's.
 */
export function useVisitServicePrograms(
  patientUuid: string,
  visit?: Visit | null,
  knownEnrollments?: Array<PatientProgram>,
) {
  // A visit's Service attribute answers this without a request; so do enrollments that came with the
  // queue entry (the queue-entry-board endpoint includes them). Only otherwise are they fetched.
  const serviceProgramUuids = useMemo(() => getVisitServiceProgramUuids(visit), [visit]);
  const needsFetch = !serviceProgramUuids && !knownEnrollments;
  const { activePrograms: fetchedPrograms, isLoading: isLoadingEnrollments } = useActivePatientPrograms(
    needsFetch ? patientUuid : null,
  );
  const activePrograms = useMemo(
    () => (knownEnrollments ? knownEnrollments.filter((enrollment) => !enrollment.dateCompleted) : fetchedPrograms),
    [knownEnrollments, fetchedPrograms],
  );
  const { data, isLoading: isLoadingPrograms } = useSWRImmutable<{
    data: { results: Array<{ uuid: string; name: string }> };
  }>(`${restBaseUrl}/program?v=custom:(uuid,name)`, openmrsFetch, { refreshInterval: metadataRefreshIntervalMs });

  const programs = useMemo(() => {
    if (serviceProgramUuids) {
      const namesByUuid = new Map((data?.data?.results ?? []).map((program) => [program.uuid, program.name]));
      return serviceProgramUuids
        .filter((uuid) => namesByUuid.has(uuid))
        .map((uuid) => ({ uuid, name: namesByUuid.get(uuid) }));
    }
    return getEnrollmentsSinceVisitStart(activePrograms, visit).map((enrollment) => ({
      uuid: enrollment.program.uuid,
      name: enrollment.program.name as string,
    }));
  }, [serviceProgramUuids, visit, data?.data?.results, activePrograms]);

  return { programs, isLoading: (needsFetch && isLoadingEnrollments) || isLoadingPrograms };
}
