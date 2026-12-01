import { getLocale, openmrsFetch, restBaseUrl } from '@openmrs/esm-framework';
import useSWRImmutable from 'swr/immutable';
import { metadataRefreshIntervalMs } from '../constants';
import { type Queue } from '../types';
import { useMemo } from 'react';
import { queueCustomRepresentation } from './useQueueByUuid';

export function useQueues(locationUuid?: string) {
  const apiUrl =
    `${restBaseUrl}/queue?v=${queueCustomRepresentation}` + (locationUuid ? `&location=${locationUuid}` : '');

  const { data, ...rest } = useSWRImmutable<{ data: { results: Array<Queue> } }, Error>(apiUrl, openmrsFetch, {
    refreshInterval: metadataRefreshIntervalMs,
  });

  const queues = useMemo(
    () => data?.data?.results.sort((a, b) => a.display.localeCompare(b.display, getLocale())) ?? [],
    [data?.data?.results],
  );

  return {
    queues,
    ...rest,
  };
}
