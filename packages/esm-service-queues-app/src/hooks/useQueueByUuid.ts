import { type FetchResponse, openmrsFetch, restBaseUrl } from '@openmrs/esm-framework';
import useSWRImmutable from 'swr/immutable';
import { type Queue } from '../types';

export const queueCustomRepresentation =
  'custom:(uuid,display,name,description,service:(uuid,display),allowedPriorities:(uuid,display),allowedStatuses:(uuid,display),location:(uuid,display))';

/**
 * Fetches a single queue. Pass a falsy uuid to skip the request.
 */
export function useQueueByUuid(queueUuid?: string | null) {
  const apiUrl = queueUuid ? `${restBaseUrl}/queue/${queueUuid}?v=${queueCustomRepresentation}` : null;
  const { data, ...rest } = useSWRImmutable<FetchResponse<Queue>, Error>(apiUrl, openmrsFetch);

  return {
    queue: data?.data,
    ...rest,
  };
}
