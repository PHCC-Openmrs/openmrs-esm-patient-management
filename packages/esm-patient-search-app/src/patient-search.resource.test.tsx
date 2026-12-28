import React from 'react';
import { vi, describe, it, beforeEach, expect } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { type FetchResponse, openmrsFetch, type Session, useSession } from '@openmrs/esm-framework';
import { useInfinitePatientSearch, useRecentlyViewedPatients } from './patient-search.resource';

const mockOpenmrsFetch = vi.mocked(openmrsFetch);
const mockUseSession = vi.mocked(useSession);

const queryOf = (url: string) => new URL(url, 'http://localhost').searchParams.get('q') ?? '';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
);

const pageOfResults = (query: string) =>
  Promise.resolve({
    data: {
      results: Array.from({ length: 10 }, (_, i) => ({
        uuid: `${query}-${i}`,
        person: { personName: { display: query } },
      })),
      links: [{ rel: 'next' }],
      totalCount: 100,
    },
  } as unknown as FetchResponse);

describe('useInfinitePatientSearch', () => {
  beforeEach(() => {
    vi.useRealTimers();
    mockOpenmrsFetch.mockReset();
    mockOpenmrsFetch.mockImplementation((url: string) => pageOfResults(queryOf(url)));
  });

  // Regression test for O3-5714: without `keepPreviousData`, a query change resets
  // `data` to undefined while the new request is in flight, which made the view
  // swap in its loading skeleton and unmount/remount the entire banner list on
  // every keystroke. With `keepPreviousData`, the prior results stay in `data`
  // until the new ones arrive, so the banner subtree is never torn down.
  it('keeps the previously loaded results while a new query is being fetched', async () => {
    const { result, rerender } = renderHook(({ q }: { q: string }) => useInfinitePatientSearch(q, false, true, 10), {
      wrapper,
      initialProps: { q: 'Jo' },
    });

    await waitFor(() => expect(result.current.data).toHaveLength(10));
    expect(result.current.data?.[0].uuid).toBe('Jo-0');

    // The next query's request never resolves, so the only way `data` can stay
    // populated is `keepPreviousData` holding onto the previous results.
    mockOpenmrsFetch.mockImplementation(() => new Promise(() => {}));
    rerender({ q: 'Jos' });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(result.current.data).toHaveLength(10);
    expect(result.current.data?.[0].uuid).toBe('Jo-0');
  });

  // Once the search is cleared, `keepPreviousData` keeps the last query's results in the SWR cache,
  // but the hook must not keep surfacing them: consumers size arrow-key navigation off `data`, so
  // returning stale results would let a keypress select a patient that is no longer on screen.
  it('stops surfacing results once the search is no longer active', async () => {
    const { result, rerender } = renderHook(
      ({ q, searching }: { q: string; searching: boolean }) => useInfinitePatientSearch(q, false, searching, 10),
      { wrapper, initialProps: { q: 'Jo', searching: true } },
    );

    await waitFor(() => expect(result.current.data).toHaveLength(10));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.totalResults).toBe(100);

    rerender({ q: '', searching: false });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(result.current.data).toBeNull();
    expect(result.current.hasMore).toBe(false);
    expect(result.current.totalResults).toBe(0);
  });

  it('loads the next page without fetching the first page again', async () => {
    const { result } = renderHook(() => useInfinitePatientSearch('Jo', false, true, 10), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(10));
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.setPage(2);
    });

    await waitFor(() => expect(result.current.data).toHaveLength(20));
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(2);
    expect(mockOpenmrsFetch.mock.calls[1][0]).toContain('startIndex=10');
  });

  describe('with a query of several words', () => {
    const patient = (name: string, extra: object = {}) => ({
      uuid: name,
      person: { personName: { display: name } },
      identifiers: [],
      attributes: [],
      ...extra,
    });

    const mockPages = (pages: Array<Array<object>>, totalCount = pages.flat().length) =>
      mockOpenmrsFetch.mockImplementation((url: string) => {
        const params = new URL(url, 'http://localhost').searchParams;
        const page = Number(params.get('startIndex') ?? 0) / Number(params.get('limit'));
        return Promise.resolve({
          data: { results: pages[page], links: page < pages.length - 1 ? [{ rel: 'next' }] : undefined, totalCount },
        } as unknown as FetchResponse);
      });

    const search = (query: string) =>
      renderHook(({ q }: { q: string }) => useInfinitePatientSearch(q, false, true, 3), {
        wrapper,
        initialProps: { q: query },
      });

    const names = (result: { current: ReturnType<typeof useInfinitePatientSearch> }) =>
      result.current.data?.map(({ uuid }) => uuid);

    it('returns only the patients matching every word, and counts only those', async () => {
      mockPages([[patient('Dfoo Bar'), patient('Xwer Bar'), patient('Wer Dfa Fdo')]]);
      const { result } = search('df wer  FD');

      await waitFor(() => expect(names(result)).toEqual(['Wer Dfa Fdo']));
      expect(result.current.totalResults).toBe(1);
      expect(result.current.hasMore).toBe(false);
      expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);
    });

    it('returns every result when no patient matches every word', async () => {
      mockPages([[patient('Dfoo Bar'), patient('Xwer Bar')]]);
      const { result } = search('df wer fd');

      await waitFor(() => expect(names(result)).toEqual(['Dfoo Bar', 'Xwer Bar']));
      expect(result.current.totalResults).toBe(2);
    });

    it('hides nothing when the server has more results, but puts full matches first in each page', async () => {
      mockPages([
        [patient('John Other'), patient('Jane Smith'), patient('John Smith')],
        [patient('Amy Smith'), patient('Johnny Smith')],
      ]);
      const { result } = search('john smith');

      await waitFor(() => expect(names(result)).toEqual(['John Smith', 'John Other', 'Jane Smith']));
      expect(result.current.totalResults).toBe(5);
      expect(result.current.hasMore).toBe(true);

      await act(async () => {
        await result.current.setPage(2);
      });
      await waitFor(() =>
        expect(names(result)).toEqual(['John Smith', 'John Other', 'Jane Smith', 'Johnny Smith', 'Amy Smith']),
      );
      expect(result.current.totalResults).toBe(5);
    });

    it('counts words found in identifiers and attributes', async () => {
      mockPages([
        [
          patient('John One', { identifiers: [{ identifier: '100GEJ' }] }),
          patient('John Two', { attributes: [{ value: '0599123' }] }),
          patient('John Three'),
        ],
      ]);
      const { result: identifierResult } = search('john 100gej');
      await waitFor(() => expect(names(identifierResult)).toEqual(['John One']));

      const { result: attributeResult } = search('john 0599');
      await waitFor(() => expect(names(attributeResult)).toEqual(['John Two']));
    });

    it('treats commonly interchanged Arabic letters as the same', async () => {
      mockPages([[patient('أحمد مصطفى'), patient('فاطمة أحمد'), patient('محمد علي')]]);
      const { result: firstResult } = search('احمد مصطفي');
      await waitFor(() => expect(names(firstResult)).toEqual(['أحمد مصطفى']));

      const { result: secondResult } = search('فاطمه احمد');
      await waitFor(() => expect(names(secondResult)).toEqual(['فاطمة أحمد']));
    });

    it('does not bring back the left-out patients while the next query loads', async () => {
      mockPages([[patient('John Other'), patient('John Smith')]]);
      const { result, rerender } = search('john smith');
      await waitFor(() => expect(names(result)).toEqual(['John Smith']));

      mockOpenmrsFetch.mockImplementation(() => new Promise(() => {}));
      rerender({ q: 'mary jones' });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(names(result)).toEqual(['John Smith']);
      expect(result.current.totalResults).toBe(1);
    });
  });
});

describe('useRecentlyViewedPatients', () => {
  beforeEach(() => {
    mockUseSession.mockReturnValue({ user: { uuid: 'user-uuid' } } as unknown as Session);
    mockOpenmrsFetch.mockReset();
    // A list saved while the limit was still higher than five.
    mockOpenmrsFetch.mockResolvedValue({
      data: { userProperties: { patientsVisited: 'a,b,c,d,e,f,g', otherProperty: 'kept' } },
    } as unknown as FetchResponse);
  });

  it('returns only the five most recent patients, even when more are saved', async () => {
    const { result } = renderHook(() => useRecentlyViewedPatients(true), { wrapper });

    await waitFor(() => expect(result.current.recentlyViewedPatientUuids).toEqual(['a', 'b', 'c', 'd', 'e']));
  });

  it('saves the newly selected patient first and keeps only five', async () => {
    const { result } = renderHook(() => useRecentlyViewedPatients(true), { wrapper });
    await waitFor(() => expect(result.current.recentlyViewedPatientUuids).toHaveLength(5));

    await act(async () => {
      await result.current.updateRecentlyViewedPatients('new');
    });

    expect(mockOpenmrsFetch).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        method: 'POST',
        body: { userProperties: { patientsVisited: 'new,a,b,c,d', otherProperty: 'kept' } },
      }),
    );
  });
});
