// Settings an element can't be drawn without, filled in or repaired when it is drawn. What is saved is never changed: an
// element with nothing wrong is handed back as the very same object. (A design written by hand or by another tool often
// leaves such parts out: a calendar table with no `border` used to blank the whole page.)
import type { AppLayout, Block, BlockConfig } from './types'

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const COLOR_MODES = ['auto', 'none', 'same', 'fixed', 'field', 'option']
/** Lists in an element's settings: anything else saved there is left out. */
const LISTS = ['actions', 'filterBar', 'editRoles', 'editFields', 'popupEditFields', 'allowFilterFields', 'columns', 'rules', 'filters', 'fields', 'laneOrder', 'hiddenLanes', 'subtitleFields'] as const

/** Only the entries that are objects, or undefined when that is all of them already. */
const objectsOnly = (v: unknown): Record<string, unknown>[] | undefined => (!Array.isArray(v) ? [] : v.every(isObj) ? undefined : v.filter(isObj))

function calendarSource(s: Record<string, unknown>, i: number): Record<string, unknown> {
  const fix: Record<string, unknown> = {}
  const mode = (k: 'fill' | 'border' | 'text', d: string) => { if (!isObj(s[k]) || !COLOR_MODES.includes((s[k] as { mode?: string }).mode as string)) fix[k] = { ...(isObj(s[k]) ? (s[k] as object) : {}), mode: d } }
  mode('fill', 'auto'); mode('border', 'none'); mode('text', 'auto')
  if (typeof s.id !== 'string' || !s.id) fix.id = `cal${i + 1}`
  if (typeof s.label !== 'string') fix.label = ''
  for (const k of ['filters', 'detailFields', 'rules', 'actions']) if (s[k] !== undefined && !Array.isArray(s[k])) fix[k] = undefined
  return Object.keys(fix).length ? { ...s, ...fix } : s
}
/** A list whose entries each go through `one`; the same list when nothing changed. */
function each(list: unknown, one: (x: Record<string, unknown>, i: number) => Record<string, unknown>): unknown[] {
  const good = objectsOnly(list) ?? (list as Record<string, unknown>[]), out = good.map(one)
  return Array.isArray(list) && out.length === list.length && out.every((x, i) => x === list[i]) ? list : out
}

const done = new WeakMap<Block, Block>()
/** The element as it can be drawn. */
export function normalizeBlock(b: Block): Block {
  const hit = done.get(b)
  if (hit) return hit
  const saved: Record<string, unknown> = isObj(b.config) ? (b.config as Record<string, unknown>) : {}
  const fix: Record<string, unknown> = {}
  for (const k of LISTS) if (saved[k] !== undefined && saved[k] !== null && !Array.isArray(saved[k])) fix[k] = undefined
  // dates written beside the settings instead of inside them
  if (!isObj(saved.dateScope)) { const s = (b as { dateScope?: unknown }).dateScope; if (isObj(s)) fix.dateScope = s; else if (saved.dateScope !== undefined) fix.dateScope = undefined }
  if (b.type === 'calendar') {
    const c = isObj(saved.calendar) ? saved.calendar : {}, sources = each(c.sources, calendarSource)
    if (c !== saved.calendar || sources !== c.sources) fix.calendar = { ...c, sources }
  } else if (b.type === 'supersum') {
    const c = isObj(saved.supersum) ? saved.supersum : {}
    const figures = each(c.figures, (f, i) => { const p: Record<string, unknown> = {}; if (typeof f.id !== 'string' || !f.id) p.id = `f${i + 1}`; if (typeof f.name !== 'string') p.name = `figure${i + 1}`; if (f.filters !== undefined && !Array.isArray(f.filters)) p.filters = undefined; return Object.keys(p).length ? { ...f, ...p } : f })
    const more: Record<string, unknown> = {}
    for (const k of ['terms', 'colors']) if (c[k] !== undefined && !Array.isArray(c[k])) more[k] = undefined
    if (c !== saved.supersum || figures !== c.figures || Object.keys(more).length) fix.supersum = { ...c, ...more, figures }
  } else if (b.type === 'review' && saved.review !== undefined) {
    const c = isObj(saved.review) ? saved.review : {}, sources = each(c.sources, (s, i) => { const p: Record<string, unknown> = {}; if (typeof s.id !== 'string' || !s.id) p.id = `src${i + 1}`; if (!Array.isArray(s.badges)) p.badges = []; return Object.keys(p).length ? { ...s, ...p } : s })
    if (c !== saved.review || sources !== c.sources) fix.review = { ...c, sources }
  }
  // copied into the settings above: kept in both places it would come back every time it is switched off
  const { dateScope: beside, ...plain } = b as Block & { dateScope?: unknown }
  const same = saved === b.config && beside === undefined && !Object.keys(fix).length && Number.isFinite(b.span)
  const out: Block = same ? b : { ...plain, span: Number.isFinite(b.span) ? b.span : 12, title: typeof b.title === 'string' ? b.title : '', config: { ...saved, ...fix } as BlockConfig }
  done.set(b, out)
  return out
}

const GROUPS = ['record', 'style', 'sort', 'button', 'tile', 'calendar', 'timeline', 'supersum', 'form', 'review', 'timechart', 'dateScope']
const INNER: [string, string][] = [['calendar', 'sources'], ['supersum', 'figures'], ['supersum', 'terms'], ['supersum', 'colors'], ['review', 'sources'], ['timechart', 'sources'], ['timechart', 'measures']]
/** An element's settings without the parts of the wrong kind; the very same object when there are none. */
function rightKinds(saved: Record<string, unknown>): Record<string, unknown> {
  let out = saved
  const put = (k: string, v: unknown) => { if (out === saved) out = { ...saved }; if (v === undefined) delete out[k]; else out[k] = v }
  for (const k of LISTS) if (saved[k] != null && !Array.isArray(saved[k])) put(k, undefined)
  for (const k of GROUPS) if (saved[k] != null && !isObj(saved[k])) put(k, undefined)
  for (const [g, k] of INNER) {
    const group = out[g], list = isObj(group) ? group[k] : undefined
    if (!isObj(group) || list == null) continue
    const good = (objectsOnly(list) ?? (list as Record<string, unknown>[])).map((x) => (x.filters != null && !Array.isArray(x.filters) ? { ...x, filters: undefined } : x))
    if (!Array.isArray(list) || good.length !== list.length || good.some((x, i) => x !== list[i])) put(g, { ...group, [k]: good })
  }
  return out
}
/** The server's list of ranges (server/layout-check.mjs). */
const RANGES = ['today', 'last7', 'last28', 'last30', 'thisWeek', 'lastWeek', 'last12w', 'thisMonth', 'lastMonth', 'last3m', 'thisYear', 'ytd', 'last12m', 'custom']
/**
 * An imported design with everything taken out or filled in that the server would refuse (server/layout-check.mjs): settings of
 * the wrong kind, missing ids and types, and two elements with one id. `fixed` = how many pages and elements were changed. The
 * layout handed in is not changed, and one with nothing wrong is handed back as it is.
 */
export function repairLayout(layout: AppLayout): { layout: AppLayout; fixed: number } {
  let fixed = 0
  const text = (x: unknown) => typeof x === 'string' && x !== ''
  const free = (want: unknown, or: string, taken: Set<string>) => { const first = text(want) ? (want as string) : or; let id = first; for (let n = 2; taken.has(id); n++) id = `${first}-${n}`; taken.add(id); return id }
  const list = layout.pages as unknown[], pageIds = new Set(list.map((p) => (isObj(p) && text(p.id) ? (p.id as string) : '')))
  const pages = list.filter(isObj).map((p, pi) => {
    const fix: Record<string, unknown> = {}
    if (!text(p.id)) fix.id = free(undefined, `page${pi + 1}`, pageIds)
    if (p.dateRange != null) {
      if (!isObj(p.dateRange)) fix.dateRange = undefined
      else {
        const d = { ...p.dateRange }
        if (d.presets !== undefined && !Array.isArray(d.presets)) delete d.presets
        if (d.default !== undefined && !RANGES.includes(d.default as string)) delete d.default
        if (Object.keys(d).length !== Object.keys(p.dateRange).length) fix.dateRange = d
      }
    }
    if (Array.isArray(p.blocks)) {
      const was = p.blocks as unknown[], ids = new Set<string>()
      const blocks = was.filter(isObj).map((b, i) => {
        const id = free(b.id, `el${i + 1}`, ids), type = text(b.type) ? b.type : 'unknown', config = isObj(b.config) ? rightKinds(b.config) : {}
        const out = normalizeBlock((id === b.id && type === b.type && config === b.config ? b : { ...b, id, type, config }) as unknown as Block)
        if (out !== (b as unknown)) fixed++
        return out
      })
      if (blocks.length !== was.length || blocks.some((b, i) => (b as unknown) !== was[i])) { fix.blocks = blocks; if (blocks.length !== was.length) fixed++ }
    } else if (!(p.blocks === undefined && p.portal)) fix.blocks = []
    const keys = Object.keys(fix)
    if (keys.some((k) => k !== 'blocks') || (keys.length && !Array.isArray(p.blocks))) fixed++
    return keys.length ? { ...p, ...fix } : p
  })
  if (pages.length !== list.length) fixed++
  return fixed ? { layout: { ...layout, pages } as unknown as AppLayout, fixed } : { layout, fixed: 0 }
}
