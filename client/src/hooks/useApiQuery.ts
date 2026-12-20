import { useState, useEffect, useCallback, useRef } from 'react';

interface UseQueryOptions {
  /** Whether to fetch automatically on mount and when deps change. `refetch()` ignores it. */
  enabled?: boolean;
}

interface UseQueryResult<T> {
  data: T | null;
  isLoading: boolean;
  error: Error | null;
  /** Reloads now, even while `enabled` is false (e.g. after a save, when the store is already filled). */
  refetch: () => Promise<void>;
}

export function useQuery<T>(
  queryFn: () => Promise<T>,
  deps: unknown[],
  options: UseQueryOptions = {}
): UseQueryResult<T> {
  const { enabled = true } = options;
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // Each request gets a number and only the latest may set state. That covers
  // unmount, and a slow response for old deps landing after the new one.
  const latestRef = useRef(0);
  useEffect(() => () => { latestRef.current++; }, []);

  // No `enabled` check here: it gates the automatic run only. Checking it in
  // the fetch also blocked refetch(), so a hook that disables itself once its
  // data is cached in the store could never reload after a save.
  const run = useCallback(async () => {
    const id = ++latestRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await queryFn();
      if (id === latestRef.current) setData(result);
    } catch (err) {
      if (id === latestRef.current) setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (id === latestRef.current) setIsLoading(false);
    }
  }, deps);

  useEffect(() => {
    if (enabled) run();
  }, [enabled, run]);

  return { data, isLoading, error, refetch: run };
}
