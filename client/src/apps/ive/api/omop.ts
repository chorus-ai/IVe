import { apiFetch } from '../../../hooks/useApiFetch'
import { qs } from '../utils/queryString'

export interface OmopTabularResponse {
  header: string[]
  rows: unknown[][]
  count?: number
}

export async function getOmopRows(
  table: string,
  /** sortOrder sorts by the table's primary key (the server has no other sort field). */
  params: { page: number; pageSize: number; sortOrder?: 'ASC' | 'DESC' },
  filters?: Record<string, unknown>
): Promise<OmopTabularResponse> {
  const base = `/api/omop/${table}`
  const hasFilters = filters && Object.keys(filters).length > 0
  const query = qs(params)

  if (hasFilters) {
    return apiFetch<OmopTabularResponse>(`${base}/search?${query}`, {
      method: 'POST',
      body: JSON.stringify(filters),
    })
  }

  return apiFetch<OmopTabularResponse>(`${base}?${query}`)
}

export async function getOmopCount(
  table: string,
  filters?: Record<string, unknown>
): Promise<number> {
  const base = `/api/omop/${table}`
  const hasFilters = filters && Object.keys(filters).length > 0
  const query = qs({ countOnly: 'true'})

  const raw = hasFilters
    ? await apiFetch<OmopTabularResponse>(`${base}/search?${query}`, {
        method: 'POST',
        body: JSON.stringify(filters),
      })
    : await apiFetch<OmopTabularResponse>(`${base}?${query}`)

  return typeof raw.count === 'number' ? raw.count : -1
}

interface Deferred {
  status: 'processing'
  key: string
}

const POLL_MS = 2000
const POLL_LIMIT = 30

/**
 * POST an OMOP request. Slow queries answer 202 { status: 'processing' };
 * those are polled on /api/status/:key until the result lands.
 */
export async function postOmop<T>(
  endpoint: string,
  query: Record<string, string | number>,
  body: unknown
): Promise<T> {
  const first = await apiFetch<T | Deferred>(`${endpoint}?${qs(query)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!first || (first as Deferred).status !== 'processing') return first as T

  const statusUrl = `/api/status/${encodeURIComponent((first as Deferred).key)}`
  for (let i = 0; i < POLL_LIMIT; i++) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    const s = await apiFetch<{ status: string; result?: T }>(statusUrl)
    if (s.status === 'completed' && s.result) return s.result
  }
  throw new Error('The query is still running. Try again in a minute.')
}

export interface CohortCriterionBody {
  table: string
  filters: Record<string, unknown>
  exclude?: boolean
}

/** How many persons match a cohort (POST /api/omop/person/cohort-search, count only). */
export const countCohort = (criteria: CohortCriterionBody[], match: 'all' | 'any' = 'all') =>
  postOmop<OmopTabularResponse>('/api/omop/person/cohort-search', { countOnly: 'true' }, { match, criteria }).then(
    (r) => r.count ?? 0
  )
