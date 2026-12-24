// "Chart over time": reading a pasted design ("Paste design" in the settings). Every mistake is said in plain words and nothing
// is applied while there are any. (Only pure files at run time: the tests run this file straight from the TypeScript source.)
import {
  CHART_TYPE_OPTIONS, cleanFieldMap, COMPARE_OPTIONS, COMPARE_STYLES, exprProblem, findTable, LINES_OPTIONS, MAX_MEASURES, MAX_MEASURES_ALL, MAX_SMOOTH, MAX_TARGETS, measureFromKey, measureList, PARTIAL_OPTIONS,
  MAX_GROUPS_MOST, ORDER_OPTIONS, PERIOD_OPTIONS, RANGE_OPTIONS, SHOW_AS_OPTIONS, isDiff, showAsReason, TC_REFRESH_SECONDS, tableKey, tcConfig,
  type FieldMap, type TcFull, type TcMeasureItem, type TcSource,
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
  chartType: CHART_TYPE_OPTIONS.map((o) => o.value), partial: PARTIAL_OPTIONS.map((o) => o.value), dateField: ['sale', 'created'], weekStart: [1, 0], legendOrder: ORDER_OPTIONS.map((o) => o.value),
}
const BOOLS = ['periodAuto', 'cumulative', 'zeros', 'viewerPeriod', 'viewerCompare', 'viewerLines', 'totalLine', 'compareFocusOnly', 'autoSummary', 'viewerDates']
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const M_KEYS: Record<string, { ok: (v: unknown) => boolean; say: string }> = {
  id: { ok: (v) => typeof v === 'string' && !!v, say: 'a short name of its own' }, label: { ok: (v) => typeof v === 'string', say: 'text' },
  agg: { ok: (v) => ['sum', 'count', 'avg'].includes(v as string), say: '"sum", "count" or "avg"' },
  field: { ok: (v) => typeof v === 'string' && !!v, say: 'a column of the table' }, common: { ok: (v) => typeof v === 'string' && !!v, say: 'a common field like "money"' },
  format: { ok: (v) => ['currency', 'number', 'percent', 'hours', 'compact'].includes(v as string), say: '"currency", "number", "percent", "hours" or "compact"' },
  currency: { ok: (v) => ['EUR', 'GBP', 'USD', 'auto'].includes(v as string), say: '"EUR", "GBP", "USD" or "auto"' }, currencyField: { ok: (v) => typeof v === 'string' && !!v, say: 'a column of the table' },
  decimals: { ok: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4, say: 'a whole number from 0 to 4' },
  axis: { ok: (v) => v === 'left' || v === 'right', say: '"left" or "right"' }, color: { ok: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), say: 'a colour like "#1c7ed6"' },
  expr: { ok: (v) => typeof v === 'string', say: 'a formula like "pct(wages, sales)"' }, hidden: { ok: (v) => typeof v === 'boolean', say: 'true or false' },
  goodWhen: { ok: (v) => v === 'up' || v === 'down', say: '"up" or "down"' },
  smooth: { ok: (v) => isObj(v) && (v.type === undefined || v.type === 'movingAverage') && Number.isInteger(v.window) && (v.window as number) >= 2 && (v.window as number) <= MAX_SMOOTH, say: `like {"type":"movingAverage","window":7} (2 to ${MAX_SMOOTH} points)` },
  placeholder: { ok: (v) => isObj(v) && typeof v.label === 'string' && (v.note == null || typeof v.note === 'string'), say: 'like {"label":"Card till","note":"not connected yet"}' },
}
function readMeasures(v: unknown, map: FieldMap, errors: string[]): unknown[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > MAX_MEASURES_ALL) { errors.push(`"measures" must be a list of 1 to ${MAX_MEASURES} numbers to draw (${MAX_MEASURES_ALL} with the hidden ones), like [{"id":"sales","label":"Sales","agg":"sum","field":"Sales","format":"currency"}].`); return undefined }
  v.forEach((m, i) => {
    const at = `Number ${i + 1} in "measures"`
    if (!isObj(m)) { errors.push(`${at} must be a group of settings in { }.`); return }
    for (const k of Object.keys(m)) { const r = Object.hasOwn(M_KEYS, k) ? M_KEYS[k] : undefined; if (!r) errors.push(`${at}: unknown setting "${k}".`); else if (m[k] != null && !r.ok(m[k])) errors.push(`${at}: "${k}" must be ${r.say}.`) }
    if (typeof m.expr === 'string') { const why = exprProblem(m as unknown as TcMeasureItem, v.filter(isObj) as unknown as TcMeasureItem[]); if (why) errors.push(`${at}: the formula can’t be worked out. ${why}.`); return }
    if (m.placeholder) return
    if (m.agg !== 'count' && !m.field && !m.common) errors.push(`${at} needs "field": the column to add up (or "agg":"count" for the number of rows).`)
    if (!m.field && typeof m.common === 'string' && !map.common.some((x) => x.key === m.common)) errors.push(`${at}: "${m.common}" isn’t a common field in “Matching fields”. Use "field" for a column of the table.`)
  })
  const ids = v.flatMap((m) => (isObj(m) && typeof m.id === 'string' ? [m.id] : []))
  if (new Set(ids).size < ids.length) errors.push('Two numbers in "measures" have the same "id".')
  if (v.filter((m) => isObj(m) && !m.hidden && !m.placeholder).length > MAX_MEASURES) errors.push(`"measures": at most ${MAX_MEASURES} numbers can be drawn. Set "hidden": true on those that only feed a formula.`)
  return v
}
function readTargets(v: unknown, errors: string[]): unknown[] | undefined {
  if (v == null) return undefined
  if (!Array.isArray(v) || v.length > MAX_TARGETS) { errors.push(`"targets" must be a list of at most ${MAX_TARGETS}, like [{"measure":"share","value":30,"label":"Target 30%"}].`); return undefined }
  v.forEach((t, i) => {
    const at = `Target ${i + 1} in "targets"`
    if (!isObj(t)) { errors.push(`${at} must be a group of settings in { }.`); return }
    for (const k of Object.keys(t)) if (!["measure", "value", "label", "style", "color"].includes(k)) errors.push(`${at}: unknown setting "${k}".`)
    if (typeof t.value !== 'number' || !Number.isFinite(t.value)) errors.push(`${at}: "value" must be a number.`)
    if (t.style != null && !['dashed', 'dotted', 'solid'].includes(t.style as string)) errors.push(`${at}: "style" must be "dashed", "dotted" or "solid".`)
    if (t.color != null && !M_KEYS.color.ok(t.color)) errors.push(`${at}: "color" must be ${M_KEYS.color.say}.`)
  })
  return v
}
/** The small groups of settings: which keys each has, and what they may be. */
const GROUPS: Record<string, Record<string, readonly unknown[] | 'text' | 'yesno'>> = {
  headline: { show: 'yesno', measure: 'text', agg: ['sum', 'avg'], label: 'text' }, legend: { hideZero: 'yesno', hideBlank: 'yesno' },
  pointDelta: { against: ['prevPoint', 'samePointLastYear'], show: ['percent', 'amount', 'both'], labels: ['none', 'last', 'all'], goodWhen: ['up', 'down'] },
  gapFill: { a: 'text', b: 'text', good: ['aAbove', 'bAbove'] },
}
function readGroup(k: string, v: unknown, errors: string[]): unknown {
  if (v == null) return undefined
  if (!isObj(v)) { errors.push(`"${k}" must be a group of settings in { }.`); return undefined }
  for (const x of Object.keys(v)) {
    const r = Object.hasOwn(GROUPS[k], x) ? GROUPS[k][x] : undefined
    if (!r) errors.push(`"${k}": unknown setting "${x}".`)
    else if (v[x] != null && !(r === 'text' ? typeof v[x] === 'string' : r === 'yesno' ? typeof v[x] === 'boolean' : r.includes(v[x]))) errors.push(`"${k}": "${x}" must be ${r === 'text' ? 'text' : r === 'yesno' ? 'true or false' : 'one of: ' + r.join(', ')}.`)
  }
  if (k === 'gapFill' && (!v.a || !v.b || v.a === v.b)) errors.push('"gapFill" needs "a" and "b": the ids of two different numbers in "measures", like {"a":"sales","b":"costs","good":"aAbove"}.')
  if (k === 'pointDelta' && !v.against) errors.push('"pointDelta" needs "against": "prevPoint" or "samePointLastYear".')
  return v
}
const badFilter = (f: unknown): boolean => !isObj(f) || (Array.isArray(f.any) ? f.any.some(badFilter) : typeof f.field !== 'string' || !f.field || typeof f.op !== 'string')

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
  const direct = Array.isArray(c.measures)          // numbers by column name: a table needs no “Matching fields”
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
        if (!hit && !(direct && tableId)) { ok = false; continue }
        const src: TcSource = { id: isObj(s) && typeof s.id === 'string' && s.id ? s.id : newSourceId(tableId, srcs), tableId }
        if (hit ? hit.conn : conn) src.connectionId = hit ? hit.conn : conn
        if (isObj(s) && Array.isArray(s.departments)) src.departments = s.departments.filter((d): d is string => typeof d === 'string')
        if (isObj(s) && s.filters != null) {
          if (!Array.isArray(s.filters) || s.filters.some(badFilter)) errors.push(`Table "${tableId}": "filters" must be a list like [{"field":"Shop","op":"eq","value":"North"}].`)
          else if (s.filters.length) src.filters = s.filters as TcSource['filters']
        }
        if (isObj(s) && s.dateField != null) { if (typeof s.dateField === 'string' && s.dateField) src.dateField = s.dateField; else errors.push(`Table "${tableId}": "dateField" must be the name of a date column.`) }
        if (direct && !src.dateField && !findTable(map, src)?.cells.date) errors.push(`Table "${tableId}" needs "dateField": the date column that puts its rows on the chart.`)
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
    else if (k === 'maxGroups' || k === 'startShown') { const lo = k === 'maxGroups' ? 2 : 1; if (v == null || (Number.isInteger(v) && (v as number) >= lo && (v as number) <= MAX_GROUPS_MOST)) out[k] = v ?? undefined; else errors.push(`"${k}" must be a whole number from ${lo} to ${MAX_GROUPS_MOST}.`) }
    else if (k === 'splitExclude') { if (v == null || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) out.splitExclude = v ?? undefined; else errors.push('"splitExclude" must be a list of names, like ["Shared costs"].') }
    else if (k === 'labels') { if (v == null || (isObj(v) && Object.values(v).every((x) => typeof x === 'string'))) out.labels = v ?? undefined; else errors.push('"labels" must be short names by value, like {"The long name":"Short"}.') }
    else if (k === 'linkPage') { if (v == null || typeof v === 'string' || (isObj(v) && Object.values(v).every((x) => typeof x === 'string'))) out.linkPage = v ?? undefined; else errors.push('"linkPage" must be the id of a page, or a page id for each value, like {"Harbour":"<page id>"}.') }
    else if (k === 'from' || k === 'to') { if (v == null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)))) out[k] = v ?? undefined; else errors.push(`"${k}" must be a date like 2026-12-01, or null.`) }
    else if (k === 'refreshSec') { if (v == null || TC_REFRESH_SECONDS.includes(v as number)) out.refreshSec = v ?? undefined; else errors.push(`"refreshSec" must be ${TC_REFRESH_SECONDS.join(', ')} (seconds), or null for instant updates.`) }
    else if (k === 'measures') { const m = v == null ? undefined : readMeasures(v, map, errors); if (m) out.measures = m }
    else if (k === 'targets') { const t = readTargets(v, errors); if (t) out.targets = t }
    else if (Object.hasOwn(GROUPS, k)) { const g = readGroup(k, v, errors); if (g) out[k] = g }
    else if (k === 'subtitle') { if (v == null || v === false || typeof v === 'string') out.subtitle = v ?? undefined; else errors.push('"subtitle" must be your own sentence, or false for none.') }
    else if (k === 'showBasedOn') { if (v == null || typeof v === 'boolean') out.showBasedOn = v ?? undefined; else errors.push('"showBasedOn" must be true or false.') }
    else if (k === 'describe' && v === false) out.subtitle ??= false
    else if (k === 'describe') { if (v == null || typeof v === 'string') out.describe = v ?? undefined; else errors.push('"describe" must be text.') }
    else if (!(c === obj && ['type', 'title', 'tableId', 'config', 'fieldMap'].includes(k))) errors.push(`Unknown setting "${k}".`)
  }
  if (out.range === 'custom' && (!out.from || !out.to)) errors.push('Custom dates need "from" and "to" (like 2026-12-01).')
  // the numbers in "measures" take the place of "measure"
  const avg = (Array.isArray(out.measures) && out.measures.length ? (out.measures as { agg?: string }[]) : [(out.measure ?? {}) as { agg?: string }]).some((m) => m.agg === 'avg')
  if (out.chartType === 'stacked' && out.compare && out.compare !== 'none') errors.push('Stacked bars can’t show a comparison. Set "compare" to "none" or "chartType" to "line".')
  if (out.chartType === 'stacked' && (out.showAs === 'index' || avg)) errors.push('Stacked bars add the lines up, so they can’t show an index or an average. Set "chartType" to "line".')
  const ms = Array.isArray(out.measures) ? (out.measures as { id?: string }[]) : [], hm = (out.headline as { measure?: string } | undefined)?.measure
  for (const t of Array.isArray(out.targets) ? (out.targets as { measure?: string }[]) : []) if (t?.measure && !ms.some((m) => m.id === t.measure)) errors.push(`"targets": there is no number with the id "${t.measure}" in "measures".`)
  if (ms.filter((m) => !(m as TcMeasureItem).hidden && !(m as TcMeasureItem).placeholder).length > 1 && out.splitBy && out.splitBy !== 'none') errors.push('A chart can show several "measures", or split one into lines with "splitBy", not both.')
  if (ms.length && hm && !ms.some((m) => m.id === hm)) errors.push(`"headline": there is no number with the id "${hm}" in "measures".`)
  const gap = out.gapFill as { a?: string; b?: string } | undefined
  for (const id of [gap?.a, gap?.b]) if (gap && id && !(ms as TcMeasureItem[]).some((m) => m.id === id && !m.hidden && !m.placeholder)) errors.push(`"gapFill": there is no drawn number with the id "${id}" in "measures".`)
  const full = tcConfig(out), why = isDiff(full.showAs) ? showAsReason(full) : ''
  if (why) errors.push(`"showAs": "${full.showAs}" can’t be used here. ${why}`)
  if (direct && !out.sources) errors.push('"sources" is needed: the tables to read, like [{"tableId":"…","dateField":"Date"}].')
  if (errors.length) return { errors }
  // the departments of a design with one "departments" list go to each table that takes them from a field
  const departments = out.departments; delete out.departments
  if (!out.sources) out.sources = map.tables.filter((t) => t.cells.date).map((t) => ({ id: newSourceId(t.tableId, []) + (t.connectionId ? '_' + t.connectionId.slice(0, 6) : ''), tableId: t.tableId, ...(t.connectionId ? { connectionId: t.connectionId } : {}) }))
  if (Array.isArray(departments)) for (const s of out.sources as TcSource[]) { const tm = findTable(map, s); if (tm?.deptField) s.departments = [...departments] }
  return { cfg: tcConfig(out), fm, title: typeof obj.title === 'string' ? obj.title : undefined, errors }
}
