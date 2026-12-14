/**
 * The research flow's address: a company opened with "Research next" carries the queue's filters
 * (state, fit, size, people) and the ids just passed over, so "Save & next" and "Skip" pick the
 * next one the same way. Plain module: the pages and the client parts both use it.
 */
import { prospectHref } from './stages'

export interface NextFilters {
  state?: string
  fit?: string
  size?: string
  people?: string
}

export function flowHref(id: number, filters: NextFilters, skip: number[] = []): string {
  const qs = new URLSearchParams({ flow: '1' })
  for (const [k, v] of Object.entries(filters)) if (v) qs.set(k, v)
  if (skip.length) qs.set('skip', skip.slice(-50).join('.'))
  return `${prospectHref(id)}?${qs}`
}

/** The filters and passed-over ids in a flow address. */
export function readFlow(sp: Record<string, string | string[] | undefined>): { on: boolean; filters: NextFilters; skip: number[] } {
  const one = (k: string) => {
    const v = sp[k]
    return ((Array.isArray(v) ? v[0] : v) ?? '').trim()
  }
  const state = one('state').toUpperCase()
  return {
    on: one('flow') === '1',
    filters: {
      state: /^[A-Z]{2}$/.test(state) ? state : '',
      fit: ['strong', 'possible', 'unlikely'].includes(one('fit')) ? one('fit') : '',
      size: ['10', '25', '50'].includes(one('size')) ? one('size') : '',
      people: one('people') === 'decision' ? 'decision' : '',
    },
    skip: one('skip')
      .split('.')
      .map(Number)
      .filter((n) => Number.isSafeInteger(n) && n > 0)
      .slice(-50),
  }
}
