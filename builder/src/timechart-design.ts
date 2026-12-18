// "Chart over time": reading a pasted design ("Paste design" in the settings). Every mistake is said in plain words and nothing
// is applied while there are any. (Only pure files at run time: the tests run this file straight from the TypeScript source.)
import {
  CHART_TYPE_OPTIONS, cleanFieldMap, COMPARE_OPTIONS, COMPARE_STYLES, findTable, LINES_OPTIONS, measureFromKey, measureList, PARTIAL_OPTIONS,
  PERIOD_OPTIONS, RANGE_OPTIONS, SHOW_AS_OPTIONS, TC_REFRESH_SECONDS, tableKey, tcConfig,
  type FieldMap, type TcFull, type TcSource,
} from './timechart-core.ts'

/** A new source id for a table, not used by any of `taken`. */
export function newSourceId(tableId: string, taken: TcSource[]): string {
  let id = `s_${tableId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 't'}`
  while (taken.some((s) => s.id === id)) id += '_'
  return id
}

export interface DesignResult { cfg?: TcFull; fm?: FieldMap; title?: string; errors: string[] }
const ENUMS: Record<string, readonly unknown[]> = {
  range: RANGE_OPTIONS.map((o) => o.value), period: PERIOD_OPTIONS.map((o) => o.value), compare: COMPARE_OPTIONS.map((o) => o.value),
  lines: LINES_OPTIONS.map((o) => o.value), showAs: SHOW_AS_OPTIONS.map((o) => o.value), compareStyle: COMPARE_STYLES,
  chartType: CHART_TYPE_OPTIONS.map((o) => o.value), partial: PARTIAL_OPTIONS.map((o) => o.value), dateField: ['sale', 'created'], weekStart: [1, 0],
}
const BOOLS = ['periodAuto', 'cumulative', 'zeros', 'viewerPeriod', 'viewerCompare', 'viewerLines', 'totalLine', 'compareFocusOnly']
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
/** Reads a pasted design: every mistake is said in plain words (nothing is applied while there are any). */
export function readDesign(obj: unknown, current: FieldMap): DesignResult {
  const errors: string[] = []
  if (!isObj(obj)) return { errors: ['That isn’t a design. Paste the text from “Copy design”.'] }
  if (obj.type != null && obj.type !== 'timechart') errors.push('"type" must be "timechart".')
  let fm: FieldMap | undefined
  if (obj.fieldMap != null) {
    const m = obj.fieldMap
    if (!isObj(m) || !Array.isArray(m.common) || !Array.isArray(m.tables)) errors.push('Matching fields: "fieldMap" needs "common" (a list) and "tables" (a list).')
    else {
      const bad = m.tables.filter((t) => !isObj(t) || typeof t.tableId !== 'string' || !t.tableId).length
      if (bad) errors.push(`Matching fields: ${bad} table${bad === 1 ? ' has' : 's have'} no "tableId".`)
      for (const c of m.common) {
        if (!isObj(c) || typeof c.key !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(c.key)) { errors.push('Matching fields: each common field needs a "key" (letters, numbers, _ or -) and a "label".'); continue }
        if (!['date', 'money', 'number', 'choice', 'label'].includes(String(c.kind))) errors.push(`Matching fields: common field "${c.key}" needs "kind" (date, money, number, choice or label).`)
      }
      if (!errors.length) fm = cleanFieldMap(m)
    }
  }
  const map = fm ?? current
  const c = isObj(obj.config) ? obj.config : obj
  const out: Record<string, unknown> = {}
  const keyOf = (s: { connectionId?: string; tableId: string }) => tableKey(s)
  const known = map.tables.map((t) => ({ key: keyOf(t), id: t.tableId, conn: t.connectionId }))
  for (const k of Object.keys(c)) {
    const v = c[k]
    if (k === 'measure') {
      const key = typeof v === 'string' ? v : isObj(v) ? (v.agg === 'count' ? 'count' : `${String(v.agg)}:${String(v.common ?? v.field ?? '')}`) : ''
      if (measureList(map).some((x) => x.key === key)) out.measure = measureFromKey(key)
      else errors.push(`"measure" can't be ${JSON.stringify(v)}. Use {"agg":"sum","common":"money"}, {"agg":"sum","common":"tickets"}, {"agg":"avg","common":"money"} or {"agg":"count"} (or an added common field).`)
    } else if (k === 'sources' || k === 'tables') {
      // sources: [{ id?, connectionId?, tableId, departments? }]; tables (older designs): a list of table ids
      const list = Array.isArray(v) ? v : null
      const srcs: TcSource[] = []
      let ok = !!list
      for (const s of list ?? []) {
        const tableId = typeof s === 'string' ? s : isObj(s) && typeof s.tableId === 'string' ? s.tableId : ''
        const conn = isObj(s) && typeof s.connectionId === 'string' ? s.connectionId : undefined
        const hit = known.find((t) => t.id === tableId && (conn === undefined || (t.conn ?? '') === conn))
        if (!hit) { ok = false; continue }
        const src: TcSource = { id: isObj(s) && typeof s.id === 'string' && s.id ? s.id : newSourceId(tableId, srcs), tableId }
        if (hit.conn) src.connectionId = hit.conn
        if (isObj(s) && Array.isArray(s.departments)) src.departments = s.departments.filter((d): d is string => typeof d === 'string')
        srcs.push(src)
      }
      if (ok) out.sources = srcs
      else errors.push(`"${k}" must be a list of tables from “Matching fields”: ${known.map((t) => t.id).join(', ') || '(none yet)'}.`)
    } else if (k === 'departments') {
      if (v !== null && !(Array.isArray(v) && v.every((d) => typeof d === 'string'))) errors.push('"departments" must be null (all) or a list of department names.')
      else out.departments = v
    } else if (k === 'splitBy') {
      const okv = typeof v === 'string' && (v === 'none' || v === 'department' || v === 'Department' || v === 'Channel' || /^field:./.test(v) || map.common.some((x) => x.key === v && x.kind === 'choice'))
      if (okv) out.splitBy = v; else errors.push(`"splitBy" must be "none", "department", ${map.common.filter((x) => x.kind === 'choice').map((x) => `"${x.key}"`).join(', ')} or "field:<a field of the one table>".`)
    } else if (k === 'focus') { if (v == null || typeof v === 'string') out.focus = v || undefined; else errors.push('"focus" must be a department name or null.') }
    else if (k === 'weekStart') { const w = v === 'mon' ? 1 : v === 'sun' ? 0 : v; if (w === 0 || w === 1) out.weekStart = w; else errors.push('"weekStart" must be 1 (Monday) or 0 (Sunday).') }
    else if (k === 'dateField') { const d = v === 'Sold' ? 'sale' : v === 'Created' ? 'created' : v; if (d === 'sale' || d === 'created') out.dateField = d; else errors.push('"dateField" must be "sale" or "created".') }
    else if (Object.hasOwn(ENUMS, k)) { if (ENUMS[k].includes(v)) out[k] = v; else errors.push(`"${k}" can't be ${JSON.stringify(v)}. Use one of: ${ENUMS[k].join(', ')}.`) }
    else if (BOOLS.includes(k)) { if (typeof v === 'boolean') out[k] = v; else errors.push(`"${k}" must be true or false.`) }
    else if (k === 'maxLines') { if (typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= 12) out.maxLines = v; else errors.push('"maxLines" must be a whole number from 2 to 12.') }
    else if (k === 'from' || k === 'to') { if (v == null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)))) out[k] = v ?? undefined; else errors.push(`"${k}" must be a date like 2026-12-01, or null.`) }
    else if (k === 'refreshSec') { if (v == null || TC_REFRESH_SECONDS.includes(v as number)) out.refreshSec = v ?? undefined; else errors.push(`"refreshSec" must be ${TC_REFRESH_SECONDS.join(', ')} (seconds), or null for instant updates.`) }
    else if (k === 'describe') { if (v == null || typeof v === 'string') out.describe = v ?? undefined; else errors.push('"describe" must be text.') }
    else if (!(c === obj && ['type', 'title', 'tableId', 'config', 'fieldMap'].includes(k))) errors.push(`Unknown setting "${k}".`)
  }
  if (out.range === 'custom' && (!out.from || !out.to)) errors.push('Custom dates need "from" and "to" (like 2026-12-01).')
  const agg = (out.measure as { agg?: string } | undefined)?.agg
  if (out.chartType === 'stacked' && out.compare && out.compare !== 'none') errors.push('Stacked bars can’t show a comparison. Set "compare" to "none" or "chartType" to "line".')
  if (out.chartType === 'stacked' && (out.showAs === 'index' || agg === 'avg')) errors.push('Stacked bars add the lines up, so they can’t show an index or an average. Set "chartType" to "line".')
  if (errors.length) return { errors }
  // the departments of a design with one "departments" list go to each table that takes them from a field
  const departments = out.departments; delete out.departments
  if (!out.sources) out.sources = map.tables.filter((t) => t.cells.date).map((t) => ({ id: newSourceId(t.tableId, []) + (t.connectionId ? '_' + t.connectionId.slice(0, 6) : ''), tableId: t.tableId, ...(t.connectionId ? { connectionId: t.connectionId } : {}) }))
  if (Array.isArray(departments)) for (const s of out.sources as TcSource[]) { const tm = findTable(map, s); if (tm?.deptField) s.departments = [...departments] }
  return { cfg: tcConfig(out), fm, title: typeof obj.title === 'string' ? obj.title : undefined, errors }
}
