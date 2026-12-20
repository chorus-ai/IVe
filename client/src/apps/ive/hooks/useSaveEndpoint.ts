import { useCallback } from 'react';
import { useAppDispatch } from '../../../hooks/redux';
import { addEndpoint, showIveAlert } from '../store';
import { attachEndpointTags, createEndpoint, type SavedEndpoint } from '../api/endpoints';

/** What SaveEndpointModal hands back. */
export interface SaveEndpointOptions {
  description: string;
  tagSlugs: string[];
  isPublic: boolean;
  isCached: boolean;
  countOnly: boolean;
  attributes: string[];
}

/**
 * Save a request as an IVe endpoint (POST /api/ive/endpoint, then its tags),
 * add it to the store and report the outcome — a failed save is reported
 * as a failure. Used by AgentCallCard and ClinicalTablesDetail.
 */
export function useSaveEndpoint() {
  const dispatch = useAppDispatch();

  return useCallback(
    async (
      request: Pick<SavedEndpoint, 'endpoint' | 'method'> & { body: Record<string, unknown> },
      opts: SaveEndpointOptions,
    ): Promise<boolean> => {
      const params: NonNullable<SavedEndpoint['params']> = {
        body: request.body,
        attributes: opts.countOnly ? [] : opts.attributes,
      };
      if (opts.countOnly) params.countOnly = true;
      try {
        let saved = await createEndpoint({
          endpoint: request.endpoint,
          method: request.method,
          params,
          description: opts.description,
          isPublic: opts.isPublic,
          isCached: opts.isCached,
        });
        if (saved.id && opts.tagSlugs.length) {
          saved = await attachEndpointTags(saved.id, opts.tagSlugs).catch(() => saved);
        }
        dispatch(addEndpoint(saved));
        dispatch(showIveAlert({ message: 'Endpoint saved', severity: 'success' }));
        return true;
      } catch (e) {
        dispatch(showIveAlert({ message: `Could not save the endpoint: ${(e as Error).message}`, severity: 'error' }));
        return false;
      }
    },
    [dispatch],
  );
}
