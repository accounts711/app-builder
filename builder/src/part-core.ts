// One page, or one element, as a file or a piece of text: taken out of an app, and put into the same or another one. And a page
// copied for another department, with one filter value swapped everywhere on it. Free of React so it can be tested on its own.
import { collectRefs, EXPORT_FORMAT, LAYOUT_VERSION, parseImport, stripDangerousKeys } from './portable.ts'
import type { ExportRefs } from './portable.ts'
import { pageSensitive } from './sensitive-core.ts'
import type { AppLayout, Block, Page, PopupView } from './types'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const rid = () => Math.random().toString(36).slice(2, 9)
export const PART_FORMAT = 'app-builder-part'
export type PartKind = 'page' | 'element'
/** `layout` is a whole little app holding just the page (or a page with just the element), so every rule for apps applies to it. */
export interface Part { kind: PartKind; name: string; layout: AppLayout; refs: ExportRefs; notes: string[] }

/** Every value under `key`, wherever it is in some settings. */
function* under(x: unknown, key: string): Generator<unknown> {
  if (Array.isArray(x)) { for (const y of x) yield* under(y, key); return }
  if (!isObj(x)) return
  for (const [k, v] of Object.entries(x)) { if (k === key) yield v; yield* under(v, key) }
}
/** The same settings with every text under `key` that `swap` knows replaced. */
function renamed<T>(x: T, key: string, swap: Map<string, string>): T {
  if (Array.isArray(x)) return x.map((y) => renamed(y, key, swap)) as T
  if (!isObj(x)) return x
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === key && typeof v === 'string' && swap.has(v) ? swap.get(v) : renamed(v, key, swap)])) as T
}

// ---------- out ----------
/** The page (or one element of it), with the popup layouts it opens and the matching fields its charts use. */
export function takePart(layout: AppLayout, pageId: string, blockId?: string): Omit<Part, 'notes'> | undefined {
  const page = layout.pages.find((p) => p.id === pageId), block = blockId ? page?.blocks.find((b) => b.id === blockId) : undefined
  if (!page || (blockId && !block)) return undefined
  // protected by its section or page: what is taken out stays protected by itself
  const asks = pageSensitive(layout, page)
  const p: Page = block ? { id: 'part', name: block.title || 'Element', blocks: [asks ? { ...block, sensitive: true } : block] } : asks ? { ...page, sensitive: true } : page
  const all = layout.popupViews ?? [], views: PopupView[] = []
  const add = (from: unknown) => { for (const id of under(from, 'recordViewId')) { const v = all.find((x) => x.id === id); if (v && !views.includes(v)) { views.push(v); add(v) } } }
  add(p.blocks)
  const charts = p.blocks.filter((b) => b.type === 'timechart').flatMap((b) => b.config?.timechart?.sources ?? [])
  const tables = (layout.fieldMap?.tables ?? []).filter((t) => charts.some((s) => s.tableId === t.tableId && (s.connectionId ?? '') === (t.connectionId ?? '')))
  const colours = charts.length ? layout.departmentColours : undefined
  const out = clone({ version: LAYOUT_VERSION, name: p.name, pages: [p], ...(colours ? { departmentColours: colours } : {}), ...(views.length ? { popupViews: views } : {}), ...(tables.length ? { fieldMap: { ...layout.fieldMap!, tables } } : {}) }) as AppLayout
  return { kind: block ? 'element' : 'page', name: p.name, layout: out, refs: collectRefs(out) }
}
export const partText = (p: Omit<Part, 'notes'>, now = new Date()): string =>
  JSON.stringify({ format: PART_FORMAT, formatVersion: 1, exportedAt: now.toISOString(), kind: p.kind, name: p.name, layout: p.layout, refs: p.refs }, null, 2)

// ---------- in ----------
/** Reads a page or an element: one made by "Copy as text", or one written by hand ({ "name", "blocks" } or { "type", "config" }). */
export function readPart(text: string): (Part & { ok: true }) | { ok: false; error: string } {
  let raw: unknown
  try { raw = stripDangerousKeys(JSON.parse(text)) } catch { return { ok: false, error: 'That is not valid JSON. Paste the whole text, from the first { to the last }.' } }
  if (!isObj(raw)) return { ok: false, error: 'That does not look like a page or an element.' }
  if (raw.format === EXPORT_FORMAT) return { ok: false, error: 'That is a whole app. Import it from the list of apps, with “Import”.' }
  const one = (b: unknown) => ({ version: LAYOUT_VERSION, name: isObj(b) && typeof b.title === 'string' ? b.title : 'Element', pages: [{ id: 'part', name: 'Part', blocks: [b] }] })
  let kind: PartKind, layout: unknown
  if (raw.format === PART_FORMAT) {
    if (typeof raw.formatVersion === 'number' && raw.formatVersion > 1) return { ok: false, error: 'This was made by a newer builder. Update this one, then try again.' }
    kind = raw.kind === 'element' ? 'element' : 'page'; layout = raw.layout
  } else if (Array.isArray(raw.blocks)) { kind = 'page'; layout = { version: LAYOUT_VERSION, name: raw.name, pages: [raw] } }
  else if (typeof raw.type === 'string') { kind = 'element'; layout = one(raw) }
  else return { ok: false, error: 'That does not look like a page or an element.' }
  const r = parseImport(JSON.stringify({ format: EXPORT_FORMAT, formatVersion: 1, apps: [{ name: raw.name, layout, refs: raw.refs }] }))
  if (!r.ok) return { ok: false, error: 'There is no page or element in it.' }
  const a = r.apps[0], page = a.layout.pages[0]
  if (!page || (kind === 'element' && !page.blocks.length)) return { ok: false, error: 'There is no page or element in it.' }
  return { ok: true, kind, name: kind === 'page' ? page.name : page.blocks[0].title || 'Element', layout: a.layout, refs: a.refs, notes: a.newer ? [...a.notes, 'Made by a newer builder: some parts may not show here.'] : a.notes }
}

/** Fresh ids for the elements of a page, with the buttons that send another element's rows following along. */
export function freshBlocks(blocks: Block[], page?: { from: string; to: string }): Block[] {
  const ids = new Map(blocks.map((b) => [b.id, rid() + rid().slice(0, 2)]))
  const own = new Map(page ? [[page.from, page.to]] : [])   // a tile that goes to an element of its own page goes to the copy's
  return blocks.map((b) => ({ ...renamed(renamed(renamed(clone(b), 'sendFrom', ids), 'blockId', ids), 'pageId', own), id: ids.get(b.id)! }))
}
const freeName = (want: string, taken: string[]) => { const has = (n: string) => taken.some((t) => t.trim().toLowerCase() === n.trim().toLowerCase()); if (!has(want)) return want; let i = 2; while (has(`${want} ${i}`)) i++; return `${want} ${i}` }

/** The app with the part added: a page at the end, an element at the end of `pageId`. Nothing already there is changed. */
export function putPart(app: AppLayout, part: Pick<Part, 'kind' | 'layout'>, pageId: string): { layout: AppLayout; pageId: string; blockId?: string } {
  const have = app.popupViews ?? [], swap = new Map<string, string>(), added: PopupView[] = []
  for (const v of part.layout.popupViews ?? []) {
    const same = have.find((x) => x.id === v.id)
    if (same && JSON.stringify(same) === JSON.stringify(v)) continue           // the very same layout is here already: it is shared
    const id = same ? rid() + rid().slice(0, 2) : v.id
    if (same) swap.set(v.id, id)
    added.push({ ...v, id })
  }
  const views = renamed(added, 'recordViewId', swap), page = renamed(clone(part.layout.pages[0]), 'recordViewId', swap), id = rid() + rid().slice(0, 2), blocks = freshBlocks(page.blocks, part.kind === 'page' ? { from: page.id, to: id } : undefined)
  // matching fields: tables this app doesn't know yet, with the common fields they use. What it has is left as it is.
  let fieldMap = app.fieldMap
  const theirs = part.layout.fieldMap
  if (theirs?.tables?.length) {
    const mine = fieldMap?.tables ?? [], tables = theirs.tables.filter((t) => !mine.some((x) => x.tableId === t.tableId && (x.connectionId ?? '') === (t.connectionId ?? '')))
    const common = (theirs.common ?? []).filter((c) => !(fieldMap?.common ?? []).some((x) => x.key === c.key))
    if (tables.length) fieldMap = { ...theirs, ...fieldMap, common: [...(fieldMap?.common ?? []), ...common], tables: [...mine, ...tables] }
  }
  const has = Object.keys(app.departmentColours ?? {}), more = Object.entries(part.layout.departmentColours ?? {}).filter(([k]) => !has.some((x) => same(x, k)))   // what the app has stays
  const colours = more.length ? { ...app.departmentColours, ...Object.fromEntries(more) } : undefined
  const base: AppLayout = { ...app, ...(colours ? { departmentColours: colours } : {}), ...(views.length ? { popupViews: [...have, ...views] } : {}), ...(fieldMap ? { fieldMap } : {}) }
  if (part.kind === 'element') delete blocks[0].under   // it comes alone: it gets a place of its own
  if (part.kind === 'element') return { layout: { ...base, pages: app.pages.map((p) => (p.id === pageId ? { ...p, blocks: [...p.blocks, blocks[0]] } : p)) }, pageId, blockId: blocks[0].id }
  return { layout: { ...base, pages: [...app.pages, { ...page, id, name: freeName(page.name, app.pages.map((p) => p.name)), blocks }] }, pageId: id }
}

// ---------- a page for another department ----------
export interface FilterValue { field: string; value: string; count: number }
const same = (a: unknown, b: string) => (typeof a === 'string' || typeof a === 'number') && String(a).trim().toLowerCase() === b.trim().toLowerCase()
/** Every filter on a page, wherever it is: an element's own, a figure's, a chart's table's, the rows behind a number, a tile's click. */
function eachFilter(x: unknown, fn: (f: Obj) => void) {
  const one = (f: unknown) => { if (!isObj(f)) return; if (Array.isArray(f.any)) f.any.forEach(one); else if (typeof f.field === 'string') fn(f) }
  if (Array.isArray(x)) { x.forEach((y) => eachFilter(y, fn)); return }
  if (!isObj(x)) return
  for (const [k, v] of Object.entries(x)) {
    if ((k === 'filters' || k === 'filterBar') && Array.isArray(v)) v.forEach(one)
    else if (k === 'filter' && isObj(v)) one(v)
    else eachFilter(v, fn)
  }
}
/** The lists of departments under a super sum's number ("Split by"). */
const splits = (blocks: Block[]) => blocks.flatMap((b) => { const s = (b.config as Obj | undefined)?.supersum, d = isObj(s) ? s.breakdown : undefined; return isObj(d) && typeof d.by === 'string' && Array.isArray(d.items) ? [{ block: b, d: d as Obj & { by: string; items: unknown[] } }] : [] })
/** (Text,eq,Value) in filter code. */
const codeParts = /\(\s*([^(),~]+?)\s*,\s*(eq|neq|like|nlike|in|anyof|allof)\s*,\s*([^()]*?)\s*\)/g
/** The values the page's filters use, the most used first: what a copy for another department could swap. */
export function pageValues(page: Page): FilterValue[] {
  const n = new Map<string, FilterValue>()
  const add = (field: string, v: unknown) => { const value = String(v ?? '').trim(); if (!value || !field) return; const k = JSON.stringify([field, value.toLowerCase()]), h = n.get(k); if (h) h.count++; else n.set(k, { field, value, count: 1 }) }
  eachFilter(page.blocks, (f) => { if (f.date || f.op === 'within') return; add(f.field as string, f.value); if (Array.isArray(f.values)) f.values.forEach((v) => add(f.field as string, v)) })
  for (const w of under(page.blocks, 'where')) if (typeof w === 'string') for (const m of w.matchAll(codeParts)) m[3].split(',').forEach((v) => add(m[1], v))
  for (const { d } of splits(page.blocks)) d.items.forEach((x) => add(d.by, isObj(x) ? x.value : x))
  return [...n.values()].sort((a, b) => b.count - a.count || a.field.localeCompare(b.field))
}
/** A copy of the page in which every filter on `from.field` for `from.value` asks for `to` instead. `words`: its titles and texts too. */
export function duplicateFor(page: Page, o: { name: string; from?: Pick<FilterValue, 'field' | 'value'>; to?: string; words?: boolean }): { page: Page; swapped: number; untouched: string[] } {
  const id = rid() + rid().slice(0, 2), blocks = freshBlocks(page.blocks, { from: page.id, to: id })
  let swapped = 0
  const { from, to } = o, untouched: string[] = []
  if (from && to) {
    const esc = from.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'), swapWords = (s: string) => s.replace(re, () => to)
    const seen = (b: Block) => {
      const start = swapped
      eachFilter(b.config, (f) => {
        if (f.field !== from.field) return
        if (same(f.value, from.value)) { f.value = to; swapped++ }
        if (Array.isArray(f.values)) f.values = f.values.map((v) => (same(v, from.value) ? (swapped++, to) : v))
      })
      const code = (x: unknown): void => {
        if (Array.isArray(x)) { x.forEach(code); return }
        if (!isObj(x)) return
        for (const [k, v] of Object.entries(x)) {
          if (k === 'where' && typeof v === 'string') x[k] = v.replace(codeParts, (all, field: string, op: string, vals: string) => (field.trim() !== from.field || !vals.split(',').some((y) => same(y, from.value)) ? all : (swapped++, `(${field},${op},${vals.split(',').map((y) => (same(y, from.value) ? to : y)).join(',')})`)))
          else code(v)
        }
      }
      code(b.config)
      // a list that has the new department already is a list of all of them: it stays as it is
      for (const { d } of splits([b])) {
        const val = (x: unknown) => (isObj(x) ? x.value : x)
        if (d.by !== from.field || d.items.some((x) => same(val(x), to))) continue
        d.items = d.items.map((x) => {
          if (!same(val(x), from.value)) return x
          swapped++
          if (!isObj(x)) return to
          // its own name goes along when it has the old department in it; any other name would be the wrong one
          const { label, ...rest } = x, named = typeof label === 'string' ? swapWords(label) : undefined
          return { ...rest, value: to, ...(named !== undefined && named !== label ? { label: named } : {}) }
        })
        // its line opened the old department's page: without a page it lists the new one's rows
        if (isObj(d.linkPage)) for (const k of Object.keys(d.linkPage)) if (same(k, from.value)) delete d.linkPage[k]
      }
      return swapped - start
    }
    /** A chart now asked for the new department: the old one's page and short name go. */
    const chart = (b: Block) => { const t = (b.config as Obj).timechart; if (isObj(t) && t.splitBy === 'field:' + from.field) for (const k of ['linkPage', 'labels']) { const map = t[k]; if (isObj(map)) for (const v of Object.keys(map)) if (same(v, from.value)) delete map[v] } }
    for (const b of blocks) if (seen(b)) chart(b); else if (!['text', 'notes', 'divider', 'button'].includes(b.type)) untouched.push(b.title || 'Element')
    if (o.words) {
      const put = (s: unknown) => (typeof s === 'string' ? swapWords(s) : s)
      for (const b of blocks) {
        b.title = put(b.title) as string
        const c = b.config as Obj
        for (const [holder, keys] of [[c, ['text']], [c.tile, ['caption']], [c.supersum, ['caption']], [c.timechart, ['subtitle']], [c.summary, ['template']], [c.alert, ['template']], [c, ['titleTemplate', 'groupHeading', 'countLabel']]] as [unknown, string[]][]) if (isObj(holder)) for (const k of keys) if (typeof holder[k] === 'string') holder[k] = put(holder[k])
      }
    }
  }
  return { page: { ...clone(page), id, name: o.name, blocks }, swapped, untouched }
}
