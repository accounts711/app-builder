// What someone chose on a chart (which lines, which step, which view…), kept on their own device, per person, page and chart.
import { parseYMD, RANGE_OPTIONS } from './timechart-core.ts'
import type { TcFull, TcRange, ViewerState } from './timechart-core.ts'
import type { Block } from './types'

export interface ViewDates { range: TcRange; from?: string; to?: string }
export interface SavedView { view?: ViewerState; table?: boolean; dates?: ViewDates }
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

export const viewKey = (user: string | undefined, app: number | undefined, page: string, block: string) => ['tc-view', user ?? '', app ?? '', page, block].map((x) => encodeURIComponent(String(x))).join(':')

/** Only what is really set, so “nothing chosen” is empty. */
export function tidyView(s: SavedView): SavedView {
  const view = Object.fromEntries(Object.entries(s.view ?? {}).filter(([, v]) => v !== undefined)) as ViewerState
  return { ...(Object.keys(view).length ? { view } : {}), ...(s.table ? { table: true } : {}), ...(s.dates ? { dates: s.dates } : {}) }
}
/** Has this person changed anything (then “Reset” is shown)? */
export const changed = (s: SavedView): boolean => Object.keys(tidyView(s)).length > 0

/** What was kept, with anything that can't be right left out. */
export function cleanView(x: unknown): SavedView {
  if (!isObj(x)) return {}
  const v = isObj(x.view) ? x.view : {}, out: ViewerState = {}
  if (['day', 'week', 'month'].includes(v.period as string)) out.period = v.period as ViewerState['period']
  if (['none', 'prev', 'lastYear', 'both'].includes(v.compare as string)) out.compare = v.compare as ViewerState['compare']
  if (['size', 'az', 'fixed'].includes(v.order as string)) out.order = v.order as ViewerState['order']
  if (typeof v.focus === 'string') out.focus = v.focus
  if (Array.isArray(v.hidden)) out.hidden = v.hidden.filter((n): n is string => typeof n === 'string')
  for (const k of ['focusOnly', 'diff', 'openOther'] as const) if (typeof v[k] === 'boolean') out[k] = v[k] as boolean
  const d = isObj(x.dates) ? x.dates : undefined, range = RANGE_OPTIONS.find((o) => o.value === d?.range)?.value
  const from = parseYMD(d?.from) != null ? d!.from as string : undefined, to = parseYMD(d?.to) != null ? d!.to as string : undefined
  return tidyView({ view: out, table: x.table === true, ...(range && (range !== 'custom' || (from && to)) ? { dates: { range, ...(range === 'custom' ? { from, to } : {}) } } : {}) })
}
export function readView(key: string): SavedView { try { return cleanView(JSON.parse(localStorage.getItem(key) ?? '{}')) } catch { return {} } }
export function writeView(key: string, s: SavedView) {
  try { const t = tidyView(s); if (changed(t)) localStorage.setItem(key, JSON.stringify(t)); else localStorage.removeItem(key) } catch { /* a private window: it just isn't remembered */ }
}

/** The short names a number on the same page gives its lines, when it is split by the same field of the same table as this chart. */
export function shortNamesOf(cfg: Pick<TcFull, 'splitBy' | 'sources'>, blocks: Block[] | undefined): Record<string, string> | undefined {
  const by = cfg.splitBy.startsWith('field:') ? cfg.splitBy.slice(6) : '', out: Record<string, string> = {}
  if (!by || !Array.isArray(blocks)) return undefined
  for (const b of blocks) {
    const s = b?.type === 'supersum' ? b.config?.supersum : undefined, d = s?.breakdown
    if (!s || !d || d.by !== by || !Array.isArray(d.items) || !s.figures?.some((f) => cfg.sources.some((x) => x.tableId === f.tableId && (x.connectionId ?? '') === (f.connectionId ?? '')))) continue
    for (const x of d.items) if (isObj(x) && typeof x.value === 'string' && typeof x.label === 'string' && x.label.trim() && !(x.value in out)) out[x.value] = x.label
  }
  return Object.keys(out).length ? out : undefined
}
