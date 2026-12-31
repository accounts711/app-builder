// Settings an element can't be drawn without, filled in or repaired when it is drawn. What is saved is never changed: an
// element with nothing wrong is handed back as the very same object. (A design written by hand or by another tool often
// leaves such parts out: a calendar table with no `border` used to blank the whole page.)
import { sectionKey } from './sensitive-core.ts'
import type { AppLayout, Block, BlockConfig } from './types'

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const COLOR_MODES = ['auto', 'none', 'same', 'fixed', 'field', 'option']
/** Lists in an element's settings: anything else saved there is left out. */
const LISTS = ['actions', 'filterBar', 'editRoles', 'editFields', 'popupEditFields', 'allowFilterFields', 'columns', 'rules', 'filters', 'fields', 'laneOrder', 'hiddenLanes', 'moveSet', 'subtitleFields', 'sources', 'searchFields', 'lineFields'] as const

/** Only the entries that are objects, or undefined when that is all of them already. */
const objectsOnly = (v: unknown): Record<string, unknown>[] | undefined => (!Array.isArray(v) ? [] : v.every(isObj) ? undefined : v.filter(isObj))

function calendarSource(s: Record<string, unknown>, i: number): Record<string, unknown> {
  const fix: Record<string, unknown> = {}
  const mode = (k: 'fill' | 'border' | 'text', d: string) => { if (!isObj(s[k]) || !COLOR_MODES.includes((s[k] as { mode?: string }).mode as string)) fix[k] = { ...(isObj(s[k]) ? (s[k] as object) : {}), mode: d } }
  mode('fill', 'auto'); mode('border', 'none'); mode('text', 'auto')
  if (typeof s.id !== 'string' || !s.id) fix.id = `cal${i + 1}`
  if (typeof s.label !== 'string') fix.label = ''
  for (const k of ['filters', 'detailFields', 'searchFields', 'rules', 'actions']) if (s[k] !== undefined && !Array.isArray(s[k])) fix[k] = undefined
  return Object.keys(fix).length ? { ...s, ...fix } : s
}
const figure = (f: Record<string, unknown>, i: number) => { const p: Record<string, unknown> = {}; if (typeof f.id !== 'string' || !f.id) p.id = `f${i + 1}`; if (typeof f.name !== 'string') p.name = `figure${i + 1}`; if (f.filters !== undefined && !Array.isArray(f.filters)) p.filters = undefined; return Object.keys(p).length ? { ...f, ...p } : f }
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
  if (saved.emptyState !== undefined && typeof saved.emptyState !== 'string') fix.emptyState = undefined
  if (saved.dateNote !== undefined && !['boolean', 'string'].includes(typeof saved.dateNote)) fix.dateNote = undefined
  if (saved.drill !== undefined) {
    const d = saved.drill, bad = isObj(d) ? ['filters', 'columns'].filter((k) => d[k] !== undefined && !Array.isArray(d[k])) : []
    if (!isObj(d)) fix.drill = undefined
    else if (bad.length) fix.drill = { ...d, ...Object.fromEntries(bad.map((k) => [k, undefined])) }
  }
  // words that must be text, and the parts of a list that starts hidden, takes pasted numbers or follows links
  for (const k of ['titleTemplate', 'groupHeading', 'groupFallback', 'countLabel', 'startField', 'endField', 'headNote', 'gapNote', 'placesField', 'headLead', 'headSub']) if (saved[k] !== undefined && saved[k] !== null && typeof saved[k] !== 'string') fix[k] = undefined
  if (saved.paste !== undefined && !(isObj(saved.paste) && Array.isArray(saved.paste.fields))) fix.paste = undefined
  if (saved.startHidden !== undefined && !(isObj(saved.startHidden) && Array.isArray(saved.startHidden.filters))) fix.startHidden = undefined
  if (b.type === 'relatedlist') {
    const r = saved.related, bad = isObj(r) ? ['filters', 'sort', 'editFields', 'searchFields'].filter((k) => r[k] !== undefined && !Array.isArray(r[k])) : []
    if (!isObj(r) || !Array.isArray(r.paths) || !Array.isArray(r.fields) || bad.length) fix.related = { ...(isObj(r) ? r : {}), ...Object.fromEntries(bad.map((k) => [k, undefined])), paths: isObj(r) && Array.isArray(r.paths) ? r.paths : [], fields: isObj(r) && Array.isArray(r.fields) ? r.fields : [] }
  }
  for (const k of ['action', 'second'] as const) if (isObj(saved.related) && saved.related[k] !== undefined) {   // a list's buttons need their test and what they set
    const a = saved.related[k], ok = isObj(a) && typeof a.label === 'string' && isObj(a.doneWhen) && typeof a.doneWhen.field === 'string' && isObj(a.set) && (a.undo === undefined || isObj(a.undo)) && (a.confirm === undefined || typeof a.confirm === 'string')
    const also = isObj(a) ? a.alsoUpdate : undefined, fine = also === undefined || (isObj(also) && isObj(also.match) && isObj(also.set) && (also.onlyFrom === undefined || Array.isArray(also.onlyFrom)))
    if (!ok || !fine) fix.related = { ...(isObj(fix.related) ? fix.related : saved.related), [k]: undefined }
  }
  if (isObj(saved.tile)) {   // a tile's second line needs its words, and a number from a list needs to say which list
    const { from, sub, ...rest } = saved.tile, okFrom = isObj(from) && typeof from.blockId === 'string' && ['count', 'lists', 'done', 'left'].includes(from.what as string) && (from.more === undefined || (Array.isArray(from.more) && from.more.every((m) => isObj(m) && typeof m.blockId === 'string'))), okSub = isObj(sub) && typeof sub.text === 'string' && (sub.filters == null || Array.isArray(sub.filters))
    if ((from !== undefined && !okFrom) || (sub !== undefined && !okSub)) fix.tile = { ...rest, ...(okFrom ? { from } : {}), ...(okSub ? { sub } : {}) }
  }
  if (saved.accent !== undefined && typeof saved.accent !== 'string') fix.accent = undefined
  if (saved.cards !== undefined && saved.cards !== null) {   // cards: every word setting must be text
    const c = saved.cards, bad = isObj(c) ? ['photo', 'title', 'lines', 'pill', 'tag', 'groupLead', 'groupSub', 'groupNote'].filter((k) => c[k] !== undefined && typeof c[k] !== 'string') : []
    if (!isObj(c)) fix.cards = undefined
    else if (bad.length) fix.cards = Object.fromEntries(Object.entries(c).filter(([k]) => !bad.includes(k)))
  }
  if (isObj(saved.related) && saved.related.people != null && !isObj(saved.related.people)) fix.related = { ...(isObj(fix.related) ? fix.related : saved.related), people: undefined }
  // buttons that ask several questions: only whole questions
  if (Array.isArray(saved.actions) && saved.actions.some((a) => isObj(a) && a.prompts != null && !(Array.isArray(a.prompts) && a.prompts.every((q) => isObj(q) && typeof q.field === 'string')))) {
    fix.actions = saved.actions.map((a) => (isObj(a) && a.prompts != null ? { ...a, prompts: Array.isArray(a.prompts) ? a.prompts.filter((q) => isObj(q) && typeof q.field === 'string') : undefined } : a))
  }
  // dates written beside the settings instead of inside them
  if (!isObj(saved.dateScope)) { const s = (b as { dateScope?: unknown }).dateScope; if (isObj(s)) fix.dateScope = s; else if (saved.dateScope !== undefined) fix.dateScope = undefined }
  if (b.type === 'calendar') {
    const c = isObj(saved.calendar) ? saved.calendar : {}, sources = each(c.sources, calendarSource)
    const heat = c.heat === undefined || (isObj(c.heat) && (c.heat.filters === undefined || Array.isArray(c.heat.filters))) ? undefined : { heat: isObj(c.heat) ? { ...c.heat, filters: undefined } : undefined }
    if (c !== saved.calendar || sources !== c.sources || heat) fix.calendar = { ...c, ...heat, sources }
  } else if (b.type === 'supersum') {
    const c = isObj(saved.supersum) ? saved.supersum : {}
    const figures = each(c.figures, figure)
    const more: Record<string, unknown> = {}
    for (const k of ['terms', 'colors']) if (c[k] !== undefined && !Array.isArray(c[k])) more[k] = undefined
    if (c.spark !== undefined && !isObj(c.spark)) more.spark = undefined
    if (c.breakdown !== undefined && !isObj(c.breakdown)) more.breakdown = undefined
    if (c !== saved.supersum || figures !== c.figures || Object.keys(more).length) fix.supersum = { ...c, ...more, figures }
  } else if (b.type === 'summary') {
    const c = isObj(saved.summary) ? saved.summary : {}, figures = each(c.figures, figure), bad = c.template !== undefined && typeof c.template !== 'string'
    if (c !== saved.summary || figures !== c.figures || bad) fix.summary = { ...c, ...(bad ? { template: undefined } : {}), figures }
  } else if (b.type === 'alert') {
    const c = isObj(saved.alert) ? saved.alert : {}, figures = each(c.figures, figure), more: Record<string, unknown> = {}
    const whole = (t: unknown) => isObj(t) && typeof t.figure === 'string' && typeof t.count === 'string'
    if (!Array.isArray(c.showWhen) || !c.showWhen.every(whole)) more.showWhen = Array.isArray(c.showWhen) ? c.showWhen.filter(whole) : []
    if (c.texts !== undefined && !(Array.isArray(c.texts) && c.texts.every((t) => isObj(t) && whole(t.when)))) more.texts = Array.isArray(c.texts) ? c.texts.filter((t) => isObj(t) && whole(t.when)) : undefined
    if (c.template !== undefined && typeof c.template !== 'string') more.template = undefined
    if (c !== saved.alert || figures !== c.figures || Object.keys(more).length) fix.alert = { ...c, ...more, figures }
  } else if (b.type === 'times') {
    const c = isObj(saved.times) ? saved.times : {}
    if (c !== saved.times || !isObj(c.weekly) || !isObj(c.blocked)) fix.times = { ...c, weekly: isObj(c.weekly) ? c.weekly : {}, blocked: isObj(c.blocked) ? c.blocked : {} }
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

const GROUPS = ['record', 'style', 'sort', 'button', 'tile', 'calendar', 'timeline', 'supersum', 'form', 'review', 'timechart', 'dateScope', 'drill', 'summary', 'related', 'alert', 'times', 'paste', 'startHidden', 'cards']
const INNER: [string, string][] = [['calendar', 'sources'], ['supersum', 'figures'], ['supersum', 'terms'], ['supersum', 'colors'], ['review', 'sources'], ['timechart', 'sources'], ['timechart', 'measures'], ['timechart', 'targets'], ['summary', 'figures'], ['drill', 'filters'], ['alert', 'figures'], ['alert', 'showWhen'], ['alert', 'texts'], ['startHidden', 'filters'], ['related', 'filters'], ['related', 'sort']]
/** Settings inside a group that must be a list, a group or some text: [group, setting, kind]. The same list as server/layout-check.mjs. */
const PARTS: [string, string, 'list' | 'group' | 'text'][] = [['drill', 'columns', 'list'], ['calendar', 'heat', 'group'], ['supersum', 'spark', 'group'], ['supersum', 'breakdown', 'group'], ['summary', 'template', 'text'], ['related', 'paths', 'list'], ['related', 'fields', 'list'], ['related', 'editFields', 'list'], ['related', 'searchFields', 'list'], ['related', 'countBy', 'group'], ['tile', 'from', 'group'], ['tile', 'sub', 'group'], ['alert', 'template', 'text'], ['paste', 'fields', 'list'], ['times', 'weekly', 'group'], ['times', 'blocked', 'group'], ['times', 'roles', 'list'], ['related', 'people', 'group'], ['cards', 'photo', 'text'], ['cards', 'title', 'text'], ['cards', 'lines', 'text'], ['cards', 'pill', 'text'], ['cards', 'tag', 'text'], ['cards', 'groupLead', 'text'], ['cards', 'groupSub', 'text'], ['cards', 'groupNote', 'text']]
const isKind = { list: Array.isArray, group: isObj, text: (v: unknown) => typeof v === 'string' }
/** A super sum's `breakdown` without what the server would refuse; the very same object when all of it fits. */
function splitFit(b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...b }, words = ['amount', 'share', 'change']
  for (const k of ['by', 'rest']) if (b[k] != null && typeof b[k] !== 'string') delete out[k]
  if (b.linkPage != null && !isObj(b.linkPage)) delete out.linkPage
  for (const [k, ok] of [['items', (x: unknown) => isObj(x) || typeof x === 'string'], ['show', (x: unknown) => words.includes(x as string)]] as [string, (x: unknown) => boolean][]) {
    const v = b[k]
    if (v == null) continue
    if (!Array.isArray(v)) delete out[k]
    else if (!v.every(ok)) out[k] = v.filter(ok)
  }
  return Object.keys(out).length === Object.keys(b).length && Object.keys(b).every((k) => out[k] === b[k]) ? b : out
}
/** A chart over time: the tests the server has for these settings (CHART in server/layout-check.mjs). */
const whole = (lo: number, hi: number) => (v: unknown) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi, names = (v: unknown) => isObj(v) && Object.values(v).every((x) => typeof x === 'string'), yesNo = (v: unknown) => typeof v === 'boolean'
const CHART: Record<string, (v: unknown) => boolean> = {
  showAs: (v) => ['amount', 'share', 'index', 'difference', 'differencePct'].includes(v as string),
  gapFill: (v) => isObj(v) && typeof v.a === 'string' && typeof v.b === 'string' && (v.good == null || ['aAbove', 'bAbove'].includes(v.good as string)),
  maxGroups: whole(2, 15), startShown: whole(1, 15), legendOrder: (v) => ['size', 'az', 'fixed'].includes(v as string), autoSummary: yesNo, viewerDates: yesNo,
  splitExclude: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), labels: names, linkPage: (v) => typeof v === 'string' || names(v),
}
/** An element's settings without the parts of the wrong kind; the very same object when there are none. */
function rightKinds(saved: Record<string, unknown>): Record<string, unknown> {
  let out = saved
  const put = (k: string, v: unknown) => { if (out === saved) out = { ...saved }; if (v === undefined) delete out[k]; else out[k] = v }
  for (const k of LISTS) if (saved[k] != null && !Array.isArray(saved[k])) put(k, undefined)
  for (const k of GROUPS) if (saved[k] != null && !isObj(saved[k])) put(k, undefined)
  if (saved.emptyState != null && typeof saved.emptyState !== 'string') put('emptyState', undefined)
  if (saved.dateNote != null && !['boolean', 'string'].includes(typeof saved.dateNote)) put('dateNote', undefined)
  for (const [g, k, kind] of PARTS) { const group = out[g]; if (isObj(group) && group[k] != null && !isKind[kind](group[k])) { const { [k]: _bad, ...rest } = group; put(g, rest) } }
  const sum = out.supersum
  if (isObj(sum) && isObj(sum.breakdown)) { const f = splitFit(sum.breakdown); if (f !== sum.breakdown) put('supersum', { ...sum, breakdown: f }) }
  const chart = out.timechart
  if (isObj(chart)) { const bad = Object.keys(CHART).filter((k) => chart[k] != null && !CHART[k](chart[k])); if (bad.length) put('timechart', Object.fromEntries(Object.entries(chart).filter(([k]) => !bad.includes(k)))) }
  const cal = out.calendar
  if (isObj(cal) && isObj(cal.heat) && cal.heat.filters != null) { const f = objectsOnly(cal.heat.filters); if (f) put('calendar', { ...cal, heat: { ...cal.heat, filters: f } }) }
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
    if (p.sensitive != null && typeof p.sensitive !== 'boolean') fix.sensitive = true   // read as “ask for the PIN”, as the server does
    if (p.dateRange != null) {
      if (!isObj(p.dateRange)) fix.dateRange = undefined
      else {
        const d = { ...p.dateRange }
        if (d.presets !== undefined && !Array.isArray(d.presets)) delete d.presets
        if (d.default !== undefined && !RANGES.includes(d.default as string)) delete d.default
        if (d.note != null && typeof d.note !== 'string') delete d.note
        if (d.step != null && typeof d.step !== 'boolean') delete d.step
        if (d.stepBy != null && !['week', 'month', 'auto'].includes(d.stepBy as string)) delete d.stepBy
        if (Object.keys(d).length !== Object.keys(p.dateRange).length) fix.dateRange = d
      }
    }
    if (p.search != null && !(isObj(p.search) && (p.search.placeholder == null || typeof p.search.placeholder === 'string'))) fix.search = undefined
    if (p.print != null && !(isObj(p.print) && (p.print.label == null || typeof p.print.label === 'string') && (p.print.breaks == null || ['lists', 'marked'].includes(p.print.breaks as string)))) fix.print = undefined
    if (Array.isArray(p.blocks)) {
      const was = p.blocks as unknown[], ids = new Set<string>()
      const blocks = was.filter(isObj).map((b, i) => {
        const id = free(b.id, `el${i + 1}`, ids), type = text(b.type) ? b.type : 'unknown', config = isObj(b.config) ? rightKinds(b.config) : {}
        const odd = b.sensitive != null && typeof b.sensitive !== 'boolean'
        const out = normalizeBlock((id === b.id && type === b.type && config === b.config && !odd ? b : { ...b, id, type, config, ...(odd ? { sensitive: true } : {}) }) as unknown as Block)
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
  // sections that ask for the PIN: one name written as text, or something else altogether (then every section asks)
  const secs = layout.sensitiveSections as unknown, more: Record<string, unknown> = {}
  if (secs != null && !(Array.isArray(secs) && secs.every((s) => typeof s === 'string'))) {
    fixed++
    more.sensitiveSections = secs === false ? undefined : typeof secs === 'string' ? [secs] : Array.isArray(secs) ? secs.filter((s) => typeof s === 'string' || typeof s === 'number').map(String)
      : [...new Set(pages.map((p) => sectionKey(text(p.group) ? p.group as string : '')).filter(Boolean))]
  }
  const colours = layout.departmentColours as unknown, hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
  if (colours != null && !(isObj(colours) && Object.values(colours).every(hex))) { fixed++; more.departmentColours = isObj(colours) ? Object.fromEntries(Object.entries(colours).filter(([, v]) => hex(v))) : undefined }
  return fixed ? { layout: { ...layout, pages, ...more } as unknown as AppLayout, fixed } : { layout, fixed: 0 }
}
