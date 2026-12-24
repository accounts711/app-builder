// Settings for "Chart over time", in the approved mockup's order: Data (tables, Matching fields, notes), what it shows (the
// summary sentence; each bold part jumps to its setting), Quick start, Describe your chart, every setting, More options, and
// the design file. Labels, options and data-chart-* hooks are the mockup's, so the AI guide stays true. Native controls only.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import './css/charts-editor.css'
import { getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { FieldMapEditor } from './FieldMapEditor'
import { getColumns, getRecords, listTables } from './nocodb'
import { TablePicker } from './TablePicker'
import { dateColumns, firstDate, drawnMeasures, GapFillEditor, MeasuresEditor, TargetsEditor, newMeasure, SourceRows, useSourceInfo, WordsAndChanges } from './TimeChartMeasures'
import { DepartmentButtons } from './TimeChartButtons'
import { useTcState } from './TimeChartBlock'
import {
  bothIsOne, buildChart, CHART_TYPE_OPTIONS, cleanFieldMap, commonOf, COMPARE_OPTIONS, COMPARE_STYLE_LABELS, COMPARE_STYLES, DATE_FIELD_OPTIONS,
  departmentsOf, distinctValues, effectivePeriod, isDiff, findTable, fmtInt, guessCount, guessFieldMap, isAverage, LINES_OPTIONS, MAX_LINES_OPTIONS,
  measureCoverage, measureFromKey, measureKey, measureList, OTHER_COLOR, PARTIAL_OPTIONS, PERIOD_OPTIONS, periodOptions, PRESETS, presetConfig,
  presetMatches, RANGE_OPTIONS, rangeOf, SHOW_AS_HINT, SHOW_AS_OPTIONS, showAsReason, splitOptions, tableKey, tcConfig, WEEK_START_OPTIONS, withScopeDate, ymd,
  type FieldMap, type TcCompare, type TcCompareStyle, type TcFull, type TcPeriod, type TcSource, type TcTableMap, type TimeChartConfig,
} from './timechart-core'
import {
  applyParse, EXAMPLE_SENTENCES, parseContextFor, parseDescription, parseStatusText, TEST_SENTENCES, type TcParseResult,
} from './timechart-parse'
import { newSourceId, readDesign } from './timechart-design'
import type { Block, BlockConfig, ColumnMeta, NcRecord, TableMeta } from './types'

// ---------------------------------------- what the block on the canvas loaded (rows, truncation) ----------------------------------------
/** The rows, truncation and load progress the chart's block on the canvas published (undefined until it has drawn once). */
function useTcLive(blockId: string) {
  const st = useTcState(blockId)
  return useMemo(() => {
    if (!st) return undefined
    const truncated: Record<string, boolean> = {}
    for (const [id, x] of Object.entries(st.sources)) truncated[id] = x.truncated
    return { rows: st.rowsBySource, truncated, loading: st.loading, sources: st.sources }
  }, [st])
}

type TcBlockConfig = BlockConfig & { timechart?: TimeChartConfig }
const rawOf = (b: Block): TimeChartConfig | undefined => (b.config as TcBlockConfig).timechart
const own = <T,>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined)
const titleOf = (tm: TcTableMap) => tm.title ?? tm.name ?? tm.tableId

/** Stacked bars add the lines up: never with a comparison, an index or an average. */
function normalise(c: TcFull): TcFull {
  // shading goes with the two numbers it is between
  const g = c.gapFill, drawn = (id: string) => !!c.measures?.some((m) => m.id === id && !m.hidden && !m.placeholder)
  if (g && !(drawn(g.a) && drawn(g.b))) return normalise({ ...c, gapFill: undefined })
  // a difference needs one thing to take it from
  if (isDiff(c.showAs) && c.compare !== 'prev' && c.compare !== 'lastYear') return normalise({ ...c, showAs: 'amount' })
  if (c.chartType === 'stacked' && (c.compare !== 'none' || c.showAs === 'index' || isAverage(c))) return { ...c, chartType: 'auto' }
  return c
}
/** The summary's chips: each one jumps to its setting. */
const CHIP_TARGET: Record<string, string> = {
  measure: '[data-chart-setting="measure"], [data-chart-setting="measures"] select', period: '[data-chart-setting="period"] input:checked', range: '[data-chart-setting="range"]',
  splitBy: '[data-chart-setting="splitBy"]', compare: '[data-chart-setting="compare"] input:checked', chartType: '[data-chart-setting="chartType"] input:checked',
  cumulative: '[data-chart-setting="cumulative"]', dateField: '[data-chart-setting="dateField"]', tables: '[data-tables-list] input',
  lines: '[data-chart-setting="lines"] input:checked', showAs: '[data-chart-setting="showAs"] input:checked', totalLine: '[data-chart-setting="totalLine"]',
  compareFocusOnly: '[data-chart-setting="compareFocusOnly"]',
}
function flash(el: Element | null | undefined) {
  if (!el) return
  el.classList.remove('tc-flash'); void (el as HTMLElement).offsetWidth; el.classList.add('tc-flash')
}
/** A small drawn sample of a comparison line's look. */
function StyleSample({ style }: { style: TcCompareStyle }) {
  return (
    <svg width="22" height="8" aria-hidden="true" className="tc-sample">
      <line x1="1" y1="4" x2="21" y2="4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeDasharray={style === 'dashed' ? '5 3' : style === 'dotted' ? '0.5 3.5' : undefined} opacity={style === 'faded' ? 0.45 : 1} />
    </svg>
  )
}

// ---------------------------------------- small native controls ----------------------------------------
function Check({ k, label, checked, disabled, onPick }: { k: string; label: string; checked: boolean; disabled?: boolean; onPick: (v: boolean) => void }) {
  return (
    <label className="check" data-wrap={k}>
      <input type="checkbox" data-chart-setting={k} aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onPick(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}
function Sel({ k, label, value, opts, onPick }: { k: string; label: string; value: string; opts: { value: string; label: string }[]; onPick: (v: string) => void }) {
  return (
    <label className="fld" data-wrap={k}><span>{label}</span>
      <select data-chart-setting={k} aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
        {opts.map((o) => <option key={o.value} value={o.value} data-value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}
/** Radio buttons drawn as a segmented control (data-chart-setting on the fieldset, data-value on each option). */
function Seg({ k, label, name, value, opts, cols, span, disabled, extra, onPick, onClickOpt, children }: {
  k: string; label: string; name: string; value: string; opts: { value: string; label: string }[]; cols: number
  span?: (v: string) => string; disabled?: (v: string) => boolean; extra?: (v: string) => ReactNode
  onPick: (v: string) => void; onClickOpt?: (v: string) => void; children?: ReactNode
}) {
  return (
    <fieldset className="fs" data-chart-setting={k} aria-label={label}>
      <legend>{label}</legend>
      <div className={`segr c${cols}`}>
        {opts.map((o) => (
          <label key={o.value} className={`opt ${span?.(o.value) ?? ''}`}>
            <input type="radio" name={name} value={o.value} data-value={o.value} aria-label={o.label} checked={value === o.value}
              disabled={disabled?.(o.value)} onChange={() => onPick(o.value)} onClick={() => onClickOpt?.(o.value)} />
            <span>{extra?.(o.value)}{o.label}</span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  )
}


// ---------------------------------------- the inspector ----------------------------------------
interface Snapshot { cfg: TcFull; title: string; fm?: FieldMap }
export interface TimeChartInspectorProps {
  block: Block
  onChange: (b: Block) => void
  /** The app's shared "Matching fields" (layout.fieldMap); missing = none yet. */
  fieldMap?: FieldMap
  onFieldMapChange: (fm: FieldMap) => void
  /** The app's own colour for each department, the same on every chart. */
  colours?: Record<string, string>
  onColours?: (c: Record<string, string> | undefined) => void
  pages?: { id: string; name: string }[]
}

export function TimeChartInspector(props: TimeChartInspectorProps) {
  // a new element gets a fresh panel (undo, the last "Describe" result, open sheets)
  return <TcInspector key={props.block.id} {...props} />
}

function TcInspector({ block, onChange, fieldMap, onFieldMapChange, colours, onColours, pages }: TimeChartInspectorProps) {
  const raw = rawOf(block)
  const scopeField = block.config.dateScope?.field
  const fm = useMemo(() => cleanFieldMap(fieldMap), [fieldMap])
  const c = useMemo(() => withScopeDate(tcConfig(raw ?? { sources: [] }), scopeField, fm), [raw, scopeField, fm])
  const live = useTcLive(block.id)
  const rows = live?.rows, truncated = live?.truncated
  const root = useRef<HTMLDivElement>(null)
  const fmButton = useRef<HTMLButtonElement>(null)
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000))
  useEffect(() => { const t = setInterval(() => setMinute(Math.floor(Date.now() / 60000)), 30000); return () => clearInterval(t) }, [])
  const now = useMemo(() => Date.now(), [c, fm, rows, minute])   // eslint-disable-line react-hooks/exhaustive-deps
  // the tables' own columns: for numbers read straight from them, filters and date columns
  const info = useSourceInfo(c.sources, true)
  const names = useMemo(() => Object.fromEntries(c.sources.map((x) => [x.id, info[tableKey(x)]?.title])), [c.sources, info])
  // the model the panel reads (its own, from the rows the block loaded: the block's view controls never change the panel)
  const M = useMemo(() => buildChart({ cfg: c, fieldMap: fm, rows: rows ?? {}, truncated: truncated ?? {}, now, names, colours }), [c, fm, rows, truncated, now, names, colours])

  const [undo, setUndo] = useState<Snapshot | null>(null)
  const [parse, setParse] = useState<TcParseResult | null>(null)
  const [describe, setDescribe] = useState(c.describe ?? '')
  const [sheet, setSheet] = useState(false)
  const [designOut, setDesignOut] = useState('')
  const [designIn, setDesignIn] = useState('')
  const [designErr, setDesignErr] = useState<string[]>([])
  const [designStatus, setDesignStatus] = useState('')

  const save = (next: TcFull, title = block.title) =>
    onChange({ ...block, title, config: { ...block.config, timechart: normalise(next) } as BlockConfig })
  const set = (patch: Partial<TcFull>) => save({ ...c, ...patch })
  const snapshot = (withMap = false): Snapshot => ({ cfg: c, title: block.title, ...(withMap ? { fm } : {}) })

  // ---------- derived ----------
  const r = rangeOf(c, now)
  const eff: TcPeriod = r.error ? c.period : effectivePeriod(c, r)
  const pOpts = r.error ? null : periodOptions(r, c.weekStart)
  const splitNote = M.notes.find((t) => /needs exactly that one table/.test(t)) ?? ''
  const split = c.splitBy !== 'none' && !splitNote
  const sourceFor = (tm: TcTableMap) => c.sources.find((s) => tableKey(s) === tableKey(tm))
  const tmOf = (s: TcSource) => findTable(fm, s)
  const deptName = (id: string) => { const s = c.sources.find((x) => x.id === id), tm = s && tmOf(s); return tm ? (tm.deptField ? titleOf(tm) : tm.name) : s?.tableId ?? id }
  const allDepts = useMemo(() => departmentsOf(fm, c.sources, rows), [fm, c.sources, rows])
  const colorOf = (name: string) => allDepts.find((d) => d.name.toLowerCase() === name.toLowerCase())?.color ?? OTHER_COLOR
  /** A mixed table's departments: its field's values in the loaded rows, else its colour list and every whole-table department. */
  const deptsOfTable = (tm: TcTableMap): string[] => {
    const s = sourceFor(tm), got = s && rows ? own(rows, s.id) : undefined
    const fromRows = got && tm.deptField ? distinctValues(got, tm.deptField).map(([v]) => String(v ?? '').trim() || 'No department') : []
    const list = fromRows.length ? fromRows : [...Object.keys(tm.deptColors ?? {}), ...fm.tables.filter((t) => !t.deptField).map((t) => t.name)]
    // a department ticked before stays in the list, so it can be unticked
    const seen = new Set<string>(), out: string[] = []
    for (const d of [...list, ...(s?.departments ?? [])]) { const k = d.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(d) } }
    return out
  }

  const infoOf = (s: TcSource) => info[tableKey(s)]
  const hasDate = (s: TcSource) => !!s.dateField || !!tmOf(s)?.cells.date
  const allOwnDates = c.sources.length > 0 && c.sources.every((s) => s.dateField)   // then “Date field” decides nothing
  /** Numbers from the matched fields, or straight from the tables' columns. */
  const lastColumns = useRef<Pick<TcFull, 'measures' | 'headline'> | null>(null)   // so a look at the other choice loses nothing
  const setNumbersFrom = (columns: boolean) => {
    if (columns === !!c.measures) return
    setUndo(snapshot())
    if (!columns) { lastColumns.current = { measures: c.measures, headline: c.headline }; set({ measures: undefined, headline: c.headline?.measure ? { ...c.headline, measure: undefined } : c.headline }); return }
    const cols = c.sources.flatMap((s) => infoOf(s)?.columns ?? [])
    set({ ...(lastColumns.current ?? { measures: [newMeasure(cols, [])] }), sources: c.sources.map((s) => (hasDate(s) || !firstDate(infoOf(s)?.columns) ? s : { ...s, dateField: firstDate(infoOf(s)?.columns) })) })
  }

  // one table only: its own short fields can split the chart
  const one = c.sources.length === 1 ? c.sources[0] : undefined
  const [oneData, setOneData] = useState<{ key: string; title: string; columns: ColumnMeta[]; rows: NcRecord[] }>()
  useEffect(() => {
    if (!one) return
    let alive = true
    const key = tableKey(one), tm = tmOf(one)
    ;(async () => {
      try {
        const columns = await getColumns(one.tableId, one.connectionId)
        const pk = columns.find((x) => x.pk)?.title
        const sample = await getRecords(one.tableId, 200, { conn: one.connectionId, sort: pk ? { field: pk, dir: 'desc' } : undefined })
        if (alive) setOneData({ key, title: tm ? titleOf(tm) : one.tableId, columns, rows: sample })
      } catch { /* no extra split choices */ }
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one?.tableId, one?.connectionId])
  const splitOpts = splitOptions(fm, c, one && oneData?.key === tableKey(one) ? oneData : undefined)

  // ---------- tables ----------
  const ordered = (keys: Set<string>, keep: TcSource[]): TcSource[] => {
    const out: TcSource[] = []
    for (const tm of fm.tables) {
      if (!keys.has(tableKey(tm))) continue
      const old = keep.find((s) => tableKey(s) === tableKey(tm))
      out.push(old ?? { id: newSourceId(tm.tableId, [...keep, ...out]), tableId: tm.tableId, ...(tm.connectionId ? { connectionId: tm.connectionId } : {}) })
    }
    for (const s of keep) if (keys.has(tableKey(s)) && !findTable(fm, s)) out.push(s)   // a chosen table that isn't in Matching fields yet stays
    return out
  }
  const tick = (tm: TcTableMap, on: boolean) => {
    const keys = new Set(c.sources.map(tableKey))
    if (on) keys.add(tableKey(tm)); else keys.delete(tableKey(tm))
    set({ sources: ordered(keys, c.sources) })
  }
  const tickDept = (tm: TcTableMap, name: string, on: boolean) => {
    const s = sourceFor(tm); if (!s) return
    const all = deptsOfTable(tm)
    const cur = Array.isArray(s.departments) ? s.departments : all
    const next = on ? [...new Set([...cur, name])] : cur.filter((d) => d.toLowerCase() !== name.toLowerCase())
    const full = all.every((d) => next.some((x) => x.toLowerCase() === d.toLowerCase()))
    set({ sources: c.sources.map((x) => (x.id !== s.id ? x : full ? (({ departments: _d, ...rest }) => rest)(x) : { ...x, departments: next })) })
  }

  // ---------- + Add a table ----------
  const [adding, setAdding] = useState(false)
  const [conns, setConns] = useState<ConnInfo[]>([])
  const [addConn, setAddConn] = useState<string>()
  const [addTables, setAddTables] = useState<TableMeta[]>([])
  const [addId, setAddId] = useState<string>()
  const [addBusy, setAddBusy] = useState(false)
  const [addErr, setAddErr] = useState('')
  useEffect(() => { if (adding) getConnections().then(setConns).catch(() => {}) }, [adding])
  useEffect(() => { if (adding) listTables(addConn).then(setAddTables).catch(() => setAddTables([])) }, [adding, addConn])
  const dbs = conns.filter((x) => isDb(x.type)), defaultDb = dbs.find((x) => x.isDefault)
  /** Guesses a table's fields from its columns and 50 of its rows, adds it to Matching fields and ticks it in this chart. */
  const addTable = async (conn: string | undefined, tableId: string, title?: string) => {
    setAddBusy(true); setAddErr('')
    try {
      if (c.measures) {
        // its columns are picked by name, so nothing has to be matched
        const columns = await getColumns(tableId, conn)
        if (!dateColumns(columns).length) throw new Error('it has no date column, which a chart over time needs')
        const next: TcSource = { id: newSourceId(tableId, c.sources), tableId, ...(conn ? { connectionId: conn } : {}), dateField: firstDate(columns) }
        const none = c.measures.length === 1 && c.measures[0].agg === 'count' && !c.sources.length
        if (!c.sources.some((s) => tableKey(s) === tableKey(next))) set({ sources: [...c.sources, next], ...(none ? { measures: [newMeasure(columns, [])] } : {}) })
        setAdding(false); setAddId(undefined)
        return
      }
      const key = tableKey({ connectionId: conn, tableId })
      let map = fm
      if (!findTable(fm, { connectionId: conn, tableId })) {
        const columns = await getColumns(tableId, conn)
        const pk = columns.find((x) => x.pk)?.title
        const sample = await getRecords(tableId, 50, { conn, sort: pk ? { field: pk, dir: 'desc' } : undefined })
        const name = title ?? addTables.find((t) => t.id === tableId)?.title ?? tableId
        map = guessFieldMap([{ connectionId: conn, tableId, title: name, columns, sample: [...sample].reverse() }], fm)
        setUndo(snapshot(true))
        onFieldMapChange(map)
      }
      const keys = new Set([...c.sources.map(tableKey), key])
      const keep = c.sources
      const out: TcSource[] = []
      for (const tm of map.tables) if (keys.has(tableKey(tm))) out.push(keep.find((s) => tableKey(s) === tableKey(tm)) ?? { id: newSourceId(tm.tableId, [...keep, ...out]), tableId: tm.tableId, ...(tm.connectionId ? { connectionId: tm.connectionId } : {}) })
      set({ sources: out })
      setAdding(false); setAddId(undefined)
    } catch (e) {
      setAddErr(`That table could not be used: ${(e as Error).message || 'unknown error'}`)
    } finally { setAddBusy(false) }
  }

  // ---------- Describe your chart ----------
  const ctxRows = useMemo(() => {
    const out: Record<string, NcRecord[]> = {}
    for (const s of c.sources) { const got = rows ? own(rows, s.id) : undefined; if (got) out[tableKey(s)] = got }
    return out
  }, [c.sources, rows])
  const doApply = () => {
    const text = describe.trim()
    const p = parseDescription(text, parseContextFor(fm, now, { weekStart: c.weekStart, rows: ctxRows }))
    setParse(p)
    // a description that says what to measure means the matched fields
    if (p.status !== 'failed') { setUndo(snapshot()); save({ ...applyParse(c, p), describe: text, ...(p.changes.measure ? { measures: undefined } : {}) }) }
    else set({ describe: text })
  }
  const resolveCheck = (key: string, opt: { label: string; value: string; changes: Partial<TimeChartConfig> }) => {
    set(opt.changes as Partial<TcFull>)
    if (!parse) return
    const checks = parse.checks.filter((x) => x.key !== key)
    const used = parse.used.map((u) => (u.setting === 'What to measure' && /to check$/.test(u.value) ? { ...u, value: `What to measure: ${opt.label} (you chose)` } : u))
    const things = checks.length + parse.unused.length
    setParse({ ...parse, checks, used, status: !used.length ? 'failed' : things ? 'check' : 'ok' })
  }
  const examples = useMemo(() => {
    const whole = fm.tables.filter((t) => !t.deptField).map((t) => t.name.toLowerCase())
    const first = whole.length >= 2 ? `Compare ${whole[0]} and ${whole[1]} weekly for the last 12 weeks vs last year` : null
    return first ? [first, TEST_SENTENCES[18], TEST_SENTENCES[1]] : whole.length ? EXAMPLE_SENTENCES.slice(1) : [TEST_SENTENCES[1], TEST_SENTENCES[4]]
  }, [fm])

  // ---------- design file ----------
  const copyDesign = async () => {
    const json = JSON.stringify({ type: 'timechart', title: block.title, config: c, fieldMap: fm }, null, 2)
    setDesignOut(json)
    let copied = false
    try { await navigator.clipboard.writeText(json); copied = true } catch { /* no permission */ }
    setDesignStatus(copied ? 'Copied to the clipboard. It is also shown below.' : 'Shown below: select it and copy (Ctrl+C / ⌘+C).')
  }
  const useDesign = () => {
    setDesignStatus('')   // an old "Design applied" must not stay next to a new error
    let obj: unknown
    try { obj = JSON.parse(designIn) } catch { setDesignErr(['That isn’t valid design text. Paste everything from the first { to the last }.']); return }
    const res = readDesign(obj, fm)
    if (res.errors.length || !res.cfg) { setDesignErr(res.errors.length ? res.errors : ['That design could not be applied, so nothing was changed.']); return }
    setDesignErr([])
    const newMap = res.fm && JSON.stringify(res.fm) !== JSON.stringify(fm) ? res.fm : undefined   // the same map pasted back changes nothing
    setUndo(snapshot(!!newMap))
    if (newMap) onFieldMapChange(newMap)
    save(res.cfg, res.title ?? block.title)   // a design without its own "title" keeps the Title already typed
    setParse(null)
    setDesignStatus(`Design applied${newMap ? ', and Matching fields replaced' : ''}. “Undo apply” puts the old settings back.`)
  }
  const doUndo = () => {
    if (!undo) return
    if (undo.fm) onFieldMapChange(undo.fm)
    save(undo.cfg, undo.title)
    setUndo(null); setParse(null)
  }

  // ---------- chips ----------
  const jump = (key: string) => {
    const t = root.current?.querySelector<HTMLElement>(CHIP_TARGET[key] ?? `[data-chart-setting="${key}"]`); if (!t) return
    const det = t.closest('details'); if (det) det.open = true
    t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.focus({ preventScroll: true })
    flash(t.closest('.fld,.fs,.check') ?? t)
  }

  // ---------- notes about the tables ----------
  const warnNotes = [...M.leftOut.filter((t) => !M.info.includes(t)), ...(splitNote ? [splitNote] : [])]
  const infoNotes = M.info
  const splitCommon = c.splitBy !== 'none' && c.splitBy !== 'department' ? commonOf(fm, c.splitBy) : undefined
  const measureMiss = M.leftOut.filter((t) => / left out: no /.test(t) && !(splitCommon && t.endsWith(`no ${splitCommon.label}`)))
  const guesses = guessCount(fm)
  const stat = (s: TcSource | undefined) => (s ? M.sourceStats.find((x) => x.sourceId === s.id) : undefined)

  // ---------- settings: lists ----------
  const mKey = measureKey(c.measure)
  const measureOpts = measureList(fm).map((x) => {
    const cv = measureCoverage(x.measure, c, fm)
    let t = x.label
    if (cv.of && cv.n < cv.of) t += ` — ${cv.n} of ${cv.of} tables`
    if (cv.each.length) t += ` (${cv.each.map(deptName).join(', ')} count${cv.each.length === 1 ? 's' : ''} each row as 1)`
    return { value: x.key, label: t }
  })
  if (!measureOpts.some((o) => o.value === mKey)) measureOpts.push({ value: mKey, label: `${mKey} (not in Matching fields)` })
  const reasons: string[] = []
  for (const o of pOpts ?? []) if (!o.ok) reasons.push(o.reason)
  const selP = pOpts?.find((x) => x.value === eff)
  if (!c.periodAuto && selP && !selP.ok) reasons.splice(reasons.indexOf(selP.reason), 1, `The chosen “${selP.label}” doesn’t fit this range. ${selP.reason}.`)
  const datesOnly = M.leftOut.filter((t) => /dates only/.test(t))
  if ((eff === 'hour' || eff === 'hourOfDay') && datesOnly.length) reasons.push(datesOnly.join(' · ') + '.')
  const oneCmp = !r.error && r.prev.months === 12   // This year so far, Last 12 months: the period before is last year
  const cmpNotes = [...M.compareNote]
  if (oneCmp && c.compare !== 'both') cmpNotes.push('“Both” is off for this range: the period before is last year, so Both would draw the same line twice.')
  const shareWhy = showAsReason(c, 'share', fm)
  const tlWhy = c.showAs === 'share' ? 'Not with “Share of the total”: the total is always 100%.' : M.type !== 'line' && M.type !== 'table' ? 'The total line shows when the chart is drawn as Lines (and in the table).' : ''
  const noun = M.noun && M.noun !== 'line' ? M.noun : 'department', fN = M.lines.filter((L) => !L.isTotal).length
  const focusNames = M.lines.filter((L) => !L.isTotal).map((L) => L.name)
  const focusOpts = [{ value: '', label: 'None' }, ...focusNames.map((n) => ({ value: n, label: n }))]
  if (c.focus && !focusNames.includes(c.focus)) focusOpts.push({ value: c.focus, label: `${c.focus} (not in this chart)` })
  const diffWhy = showAsReason(c, 'difference', fm), needsCompare = c.compare !== 'prev' && c.compare !== 'lastYear'
  const noStack = [c.compare !== 'none' && 'a comparison', c.showAs === 'index' && 'an index', isAverage(c) && 'an average'].filter(Boolean) as string[]
  const nextStyle = COMPARE_STYLES[(COMPARE_STYLES.indexOf(c.compareStyle) + 1) % 3]
  const maxOpts = [...new Set([...MAX_LINES_OPTIONS, c.maxLines])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))
  const name = (k: string) => `tc-${block.id}-${k}`

  const setRange = (v: string) => {
    const next: Partial<TcFull> = { range: v as TcFull['range'] }
    if (v === 'custom' && (!c.from || !c.to)) { next.from = ymd(r.error ? now : r.start); next.to = ymd(r.error ? now : Math.max(r.start, r.cut - 1)) }
    set(next)
  }
  const fixPeriod = (v: string) => { if (c.periodAuto && !r.error && v === eff) set({ period: v as TcPeriod, periodAuto: false }) }

  return (
    <div className="tci" ref={root}>
      {/* ---------- Data ---------- */}
      <section className="grp" aria-labelledby={name('data-h')}>
        <h4 id={name('data-h')}>Data</h4>
        <fieldset className="fs" data-chart-setting="tables" aria-label="Tables in this chart">
          <legend>Tables in this chart</legend>
          <div className="tbls" data-tables-list>
            {fm.tables.map((tm) => {
              const s = sourceFor(tm), title = titleOf(tm), st = stat(s), mixed = !!tm.deptField
              const depts = mixed ? deptsOfTable(tm) : []
              const count = !tm.cells.date && c.dateField !== 'created' ? 'Sale date not matched'
                : st?.loaded ? (r.error ? '' : st.inRange ? `${fmtInt(st.inRange)} rows in this range` : 'no rows in this range') + (st.truncated ? ` · only the newest ${fmtInt(st.rows)} rows` : '')
                : s && live?.sources[s.id]?.error ? `couldn’t be read: ${live.sources[s.id].error}`
                : s && live?.sources[s.id]?.loading ? `reading… ${fmtInt(live.sources[s.id].loaded)}${live.sources[s.id].total ? ` of ${fmtInt(live.sources[s.id].total!)}` : ''} rows` : ''
              return (
                <div key={tableKey(tm)} className="tblwrap">
                  <label className="check tblrow">
                    <input type="checkbox" value={tableKey(tm)} data-value={tm.tableId} aria-label={title} checked={!!s} onChange={(e) => tick(tm, e.target.checked)} />
                    <span className="sws" aria-hidden="true">
                      {mixed ? depts.slice(0, 8).map((d) => <i key={d} className="tci-sw" style={{ background: colorOf(d) }} />) : <i className="tci-sw" style={{ background: tm.color }} />}
                    </span>
                    <span><b>{title}</b><small> · {mixed ? `departments from “${tm.deptField}”` : tm.name}{count ? ' · ' : ''}<span data-count={tm.tableId}>{count}</span></small></span>
                  </label>
                  {mixed && s && depts.length > 0 && (
                    <div className="tbl-depts" role="group" aria-label={`Departments taken from ${title}`} data-tables-depts={tm.tableId}>
                      <small>Departments taken from it:</small>
                      {depts.map((d) => (
                        <label key={d} className="check">
                          <input type="checkbox" data-chart-dept={d} aria-label={`${d} from ${title}`}
                            checked={!Array.isArray(s.departments) || s.departments.some((x) => x.toLowerCase() === d.toLowerCase())} onChange={(e) => tickDept(tm, d, e.target.checked)} />
                          <i className="tci-sw" style={{ background: colorOf(d) }} /><span>{d}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {c.sources.filter((s) => !tmOf(s)).map((s) => (
              <div key={s.id} className="tblwrap">
                <label className="check tblrow">
                  <input type="checkbox" value={tableKey(s)} data-value={s.tableId} checked onChange={() => set({ sources: c.sources.filter((x) => x.id !== s.id) })} />
                  <span><b>{infoOf(s)?.title ?? s.tableId}</b><small> · {c.measures ? (stat(s)?.loaded ? `${fmtInt(stat(s)!.inRange)} rows in this range` : 'its columns are used directly') : 'not in “Matching fields…” yet'}</small></span>
                </label>
                {!c.measures && <button type="button" className="mini" disabled={addBusy} onClick={() => addTable(s.connectionId, s.tableId)}>Guess its fields</button>}
              </div>
            ))}
            {!fm.tables.length && !c.sources.length && <p className="hint">No tables yet. Add one with “+ Add a table”.</p>}
          </div>
          <div className="row">
            <button type="button" className="mini" data-chart-action="tables-all" onClick={() => set({ sources: ordered(new Set([...fm.tables, ...c.sources].map(tableKey)), c.sources.map((s) => (({ departments: _d, ...rest }) => rest)(s))) })}>Select all</button>
            <button type="button" className="mini" data-chart-action="tables-none" onClick={() => set({ sources: [] })}>None</button>
            {!adding && <button type="button" className="mini" data-chart-action="add-table" onClick={() => setAdding(true)}>+ Add a table</button>}
          </div>
        </fieldset>
        {adding && (
          <div className="fcard tc-add" role="group" aria-label="Add a table">
            {dbs.length > 1 && (
              <label className="fld"><span>Database connection</span>
                <select aria-label="Database connection" value={addConn ?? ''} onChange={(e) => { setAddConn(e.target.value || undefined); setAddId(undefined) }}>
                  <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
                  {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            )}
            <label className="fld"><span>Table</span><TablePicker value={addId} tables={addTables} conn={addConn} onChange={setAddId} /></label>
            <small className="hint">{c.measures ? 'Its columns are used directly. Pick them in “Numbers to show”.' : 'Its fields are guessed from its columns and its newest rows. Check them in “Matching fields…”.'}</small>
            <div className="row">
              <button type="button" className="primary" data-chart-action="add-table-confirm" disabled={!addId || addBusy} onClick={() => addId && addTable(addConn, addId)}>{addBusy ? 'Reading the table…' : 'Add'}</button>
              <button type="button" onClick={() => { setAdding(false); setAddErr('') }}>Don’t add</button>
            </div>
            {addErr && <p className="err" role="alert">{addErr}</p>}
          </div>
        )}
        <div className="row"><button type="button" ref={fmButton} data-chart-action="fieldmap" aria-haspopup="dialog" onClick={() => setSheet(true)}>Matching fields…</button></div>
        <p className="fmstat" data-fieldmap-status aria-live="polite">
          Matching fields: {fm.tables.length} table{fm.tables.length === 1 ? '' : 's'} · {guesses ? <b>{guesses} guess{guesses === 1 ? '' : 'es'} to check</b> : 'all checked'}
        </p>
        <ul className="tci-notes" data-chart-leftout-list aria-label="Notes about the tables">
          {warnNotes.map((t) => <li key={'w' + t}>{t}</li>)}
          {infoNotes.map((t) => <li key={'i' + t} className="info">{t}</li>)}
        </ul>
        <SourceRows c={c} fm={fm} info={info} set={set} />
      </section>

      {/* ---------- What it shows ---------- */}
      <div className="sumbox">
        <div className="cap">What it shows</div>
        <p data-chart-summary aria-live="polite">
          {M.summary.parts.map((p, i) => (typeof p === 'string' ? <span key={i}>{p}</span> : (
            <button key={i} type="button" className="chip" data-chart-chip={p.key} aria-label={`Change ${p.label}: ${p.text}`} onClick={() => jump(p.key)}>{p.text}</button>
          )))}
        </p>
      </div>

      {/* ---------- Quick start ---------- */}
      <section className="grp" aria-labelledby={name('qs-h')}>
        <h4 id={name('qs-h')}>Quick start</h4>
        <div className="tci-presets">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="tci-preset" data-chart-preset={p.id} aria-pressed={presetMatches(p.id, c, now)}
              onClick={() => { setUndo(snapshot()); const next = presetConfig(p.id, c, now); save(drawnMeasures(c).length > 1 ? { ...next, splitBy: 'none' } : next) }}>
              <b>{p.title}</b><span>{p.line}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ---------- Describe your chart ---------- */}
      <section className="grp">
        <label className="fld"><span>Describe your chart</span>
          <textarea data-chart-setting="describe" aria-label="Describe your chart" rows={3} value={describe}
            placeholder="e.g. Compare classes and workshops weekly for the last 12 weeks vs last year, money taken"
            onChange={(e) => setDescribe(e.target.value)}
            onBlur={() => { if (describe !== (c.describe ?? '')) set({ describe }) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doApply() } }} />
        </label>
        <div className="row">
          <button type="button" className="primary" data-chart-action="apply" onClick={doApply}>Apply</button>
          <button type="button" data-chart-action="undo" disabled={!undo} onClick={doUndo}>Undo apply</button>
          <small className="kbd">or Ctrl+Enter / ⌘+Enter</small>
        </div>
        <p className="hint">Anything you don’t mention goes back to the usual setting. “Undo apply” brings your old settings back.</p>
        {parse && (
          <div className="parse">
            <p className="pstat" data-chart-parse={parse.status}><span className="ico" aria-hidden="true">{parse.status === 'ok' ? '✓' : parse.status === 'check' ? '!' : '✕'}</span>{parseStatusText(parse)}</p>
            {parse.checks.filter((x) => x.kind !== 'note').map((x, i) => (
              x.kind === 'choose' ? (
                <div key={i} className="amber" data-chart-check={x.key}>
                  <span>{x.why} Using <span className="q">{x.question}</span></span>
                  <div className="row">
                    {x.options.map((o) => <button key={o.value} type="button" data-chart-resolve={o.value} aria-pressed={mKey === o.value} onClick={() => resolveCheck(x.key, o)}>{o.label}</button>)}
                  </div>
                </div>
              ) : <div key={i} className="amber" data-chart-check={x.key}><span>{x.question}</span></div>
            ))}
            {parse.used.length > 0 && (
              <ul className="used" aria-label="What was understood">
                {parse.used.map((u, i) => <li key={i}><q>{u.phrase}</q> → {u.value}</li>)}
              </ul>
            )}
            {parse.checks.filter((x) => x.kind === 'note').map((x, i) => <p key={i} className="unused" data-chart-unused>Didn’t use: '{x.said}' — {x.question}</p>)}
            {parse.unused.length > 0 && <p className="unused" data-chart-unused>Didn’t use: {parse.unused.map((w) => `'${w}'`).join(', ')}</p>}
          </div>
        )}
        <div className="examples">
          <small>Examples (click to fill the box):</small>
          {examples.map((t) => (
            <button key={t} type="button" className="ex" data-chart-example={t}
              onClick={() => { setDescribe(t); root.current?.querySelector<HTMLElement>('[data-chart-setting="describe"]')?.focus() }}>{t}</button>
          ))}
        </div>
      </section>

      {/* ---------- every setting ---------- */}
      <Sel k="numbersFrom" label="Take the numbers from" value={c.measures ? 'columns' : 'matched'} opts={[{ value: 'matched', label: 'Matching fields (sales, tickets…)' }, { value: 'columns', label: 'Columns I pick (one or more numbers)' }]} onPick={(v) => setNumbersFrom(v === 'columns')} />
      {c.measures ? <MeasuresEditor c={c} fm={fm} info={info} set={set} /> : <Sel k="measure" label="What to measure" value={mKey} opts={measureOpts} onPick={(v) => set({ measure: measureFromKey(v) })} />}
      {!c.measures && measureMiss.length > 0 && <p className="hint warn" data-hint="measure">{measureMiss.join(' · ')}</p>}
      {!allOwnDates && (c.dateField === 'created' || !c.measures) && <Sel k="dateField" label="Date field" value={c.dateField} opts={DATE_FIELD_OPTIONS} onPick={(v) => set({ dateField: v === 'created' ? 'created' : 'sale' })} />}
      {c.dateField === 'created' && !allOwnDates && <p className="hint warn" data-hint="dateField">Usually not what you want: rows imported in bulk all land on the import day.</p>}
      <Sel k="range" label="Time range" value={c.range} opts={RANGE_OPTIONS} onPick={setRange} />
      {block.config.dateScope?.mode === 'page' && <p className="hint" data-hint="range">This chart follows the page’s dates. This range is used only if the page has none.</p>}
      {c.range === 'custom' && (
        <div className="frow" data-custom>
          <label className="fld"><span>From</span><input type="date" data-chart-setting="from" aria-label="From" value={c.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} /></label>
          <label className="fld"><span>To</span><input type="date" data-chart-setting="to" aria-label="To" value={c.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} /></label>
        </div>
      )}
      {c.range === 'custom' && r.error && <p className="err" data-err="custom">{r.error}</p>}

      <Seg k="period" label="Show it by" name={name('period')} value={eff} cols={6} opts={PERIOD_OPTIONS}
        span={(v) => (v === 'weekday' || v === 'hourOfDay' ? 's3' : 's2')}
        disabled={(v) => !!pOpts && !pOpts.find((x) => x.value === v)?.ok}
        onPick={(v) => set({ period: v as TcPeriod, periodAuto: false })} onClickOpt={fixPeriod}>
        <Check k="periodAuto" label="Pick automatically" checked={c.periodAuto}
          onPick={(on) => set(on ? { periodAuto: true } : { periodAuto: false, period: eff })} />
        {reasons.length > 0 && <ul className="reasons" data-reasons="period">{reasons.map((t) => <li key={t}>{t}</li>)}</ul>}
      </Seg>

      {drawnMeasures(c).length < 2 || c.splitBy !== 'none'
        ? <Sel k="splitBy" label="Split into lines by" value={c.splitBy} opts={splitOpts} onPick={(v) => set({ splitBy: v })} />
        : <p className="hint" data-hint="splitBy">Each number is a line of its own. To split one number into lines, keep only that number.</p>}
      {splitNote && <p className="hint warn" data-hint="splitBy">{splitNote}</p>}

      {split && (
        <Seg k="lines" label="Lines for each department" name={name('lines')} value={c.lines} cols={1} opts={LINES_OPTIONS} onPick={(v) => set({ lines: v as TcFull['lines'] })}>
          <p className="hint" data-hint="lines">
            {c.lines === 'overlay' ? 'Departments drawn together so they compare directly. The buttons above the chart show and hide them.'
              : c.lines === 'small' ? 'One small chart per department, all on the same scale.'
              : `Together up to ${c.maxLines} lines (“Most lines before small charts”), small charts above that. Now: ${M.lineCount || 1} lines.`}
          </p>
        </Seg>
      )}
      {split && <Check k="totalLine" label="Add a total line (all departments)" checked={c.totalLine} disabled={c.showAs === 'share'} onPick={(on) => set({ totalLine: on })} />}
      {split && tlWhy && <p className="hint" data-hint="totalLine">{tlWhy}</p>}

      <Seg k="showAs" label="Show as" name={name('showAs')} value={c.showAs} cols={1} opts={SHOW_AS_OPTIONS}
        disabled={(v) => v === 'share' && !!shareWhy} onPick={(v) => set({ showAs: v as TcFull['showAs'], ...(v === 'share' ? { totalLine: false } : {}), ...(isDiff(v as TcFull['showAs']) && needsCompare ? { compare: 'prev' as const } : {}) })}>
        <p className="hint" data-hint="showAs">{SHOW_AS_HINT[c.showAs]}{shareWhy ? ` Share isn’t available: ${shareWhy}` : ''}{isDiff(c.showAs) && diffWhy ? ` ${diffWhy}` : !isDiff(c.showAs) && needsCompare ? ' Choosing a difference also sets “Compare with” to the period before.' : ''}</p>
      </Seg>

      <Seg k="compare" label="Compare with" name={name('compare')} value={c.compare} cols={2} opts={COMPARE_OPTIONS}
        disabled={(v) => v === 'both' && oneCmp} onPick={(v) => set({ compare: v as TcCompare })}>
        <p className="hint" data-chart-compare-note>{cmpNotes.map((t, i) => <span key={i}>{i > 0 && <br />}{t}</span>)}</p>
      </Seg>
      {split && c.compare !== 'none' && (
        <>
          <Check k="compareFocusOnly" label="Show the comparison only for the focused department" checked={c.compareFocusOnly} onPick={(on) => set({ compareFocusOnly: on })} />
          <p className="hint" data-hint="compareFocusOnly">
            {M.manyLines ? `On now: ${fN} ${noun}s, each with ${M.cmps.map((x) => x.phrase).join(' and ')}, make ${M.lineCount} lines — more than ${c.maxLines}. Staff press “compare” on a button, or click a line, to switch which one shows its comparison.`
              : `Used when there are more than ${c.maxLines} lines (now ${M.lineCount || 1}) and they are together on one chart.`}
          </p>
        </>
      )}
      {split && <Sel k="focus" label="Department focused at first" value={c.focus ?? ''} opts={focusOpts} onPick={(v) => set({ focus: v || undefined })} />}
      {c.compare !== 'none' && (
        <Seg k="compareStyle" label="Comparison line looks" name={name('compareStyle')} value={c.compareStyle} cols={3}
          opts={COMPARE_STYLES.map((s) => ({ value: s, label: COMPARE_STYLE_LABELS[s] }))} extra={(v) => <StyleSample style={v as TcCompareStyle} />}
          onPick={(v) => set({ compareStyle: v as TcCompareStyle })}>
          {c.compare === 'both' && !bothIsOne(c, r) && <p className="hint" data-hint="both">With “Both”: the period before is {c.compareStyle}, last year is {nextStyle}.</p>}
        </Seg>
      )}
      <Seg k="chartType" label="Chart type" name={name('chartType')} value={c.chartType} cols={6} opts={CHART_TYPE_OPTIONS}
        span={(v) => (v === 'stacked' || v === 'table' ? 's3' : 's2')} disabled={(v) => v === 'stacked' && noStack.length > 0}
        onPick={(v) => set({ chartType: v as TcFull['chartType'] })}>
        {noStack.length > 0 && <p className="hint" data-reasons="chartType">Stacked bars add the lines up, so they can’t show {noStack.join(' or ')}. Use Lines{c.compare !== 'none' ? ', or turn Compare off' : ''}.</p>}
      </Seg>

      {split && <DepartmentButtons c={c} fm={fm} rows={rows} model={M} set={set} colours={colours} onColours={onColours} pages={pages ?? []} />}
      <TargetsEditor c={c} fm={fm} set={set} />
      <GapFillEditor c={c} fm={fm} set={set} />
      <WordsAndChanges c={c} fm={fm} set={set} fieldSplit={c.splitBy.startsWith('field:')} />

      {/* ---------- More options ---------- */}
      <details className="sect" data-more>
        <summary>More options</summary>
        <div className="stack">
          <Sel k="weekStart" label="Weeks start on" value={String(c.weekStart)} opts={WEEK_START_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))} onPick={(v) => set({ weekStart: v === '0' ? 0 : 1 })} />
          <Sel k="partial" label="The unfinished period" value={c.partial} opts={PARTIAL_OPTIONS} onPick={(v) => set({ partial: v as TcFull['partial'] })} />
          <Check k="cumulative" label="Running total (is it on track?)" checked={c.cumulative} onPick={(on) => set({ cumulative: on })} />
          {c.cumulative && (eff === 'weekday' || eff === 'hourOfDay') && <p className="hint" data-hint="cumulative">A running total isn’t used with “Day of the week” or “Time of day”.</p>}
          <Check k="zeros" label="Days with nothing count as zero" checked={c.zeros} onPick={(on) => set({ zeros: on })} />
          {isAverage(c) && <p className="hint" data-hint="zeros">Averages always leave a gap on days with nothing: there is nothing to average.</p>}
          <Sel k="maxLines" label="Most lines before small charts" value={String(c.maxLines)} opts={maxOpts} onPick={(v) => set({ maxLines: +v })} />
          <p className="hint">Used by “Automatic” in “Lines for each department”, and for when to show a comparison for the focused department only.</p>
          <Check k="viewerPeriod" label="Let staff switch Day / Week / Month on the page" checked={c.viewerPeriod} onPick={(on) => set({ viewerPeriod: on })} />
          <Check k="viewerDates" label="Let staff pick other dates on the page" checked={c.viewerDates ?? c.viewerPeriod} onPick={(on) => set({ viewerDates: on })} />
          <Check k="viewerCompare" label="Let staff turn the comparison on and off" checked={c.viewerCompare} onPick={(on) => set({ viewerCompare: on })} />
          <Check k="viewerLines" label="Let staff pick which departments to show" checked={c.viewerLines} onPick={(on) => set({ viewerLines: on })} />
          <label className="fld" data-wrap="refreshSec"><span>Live updates</span>
            <select data-chart-setting="refreshSec" aria-label="Live updates" value={c.refreshSec ?? 'auto'} onChange={(e) => set({ refreshSec: e.target.value === 'auto' ? undefined : +e.target.value })}>
              <option value="auto">Instant (as fast as the database connection checks)</option>
              <option value={30}>Check every 30 seconds</option>
              <option value={60}>Check every minute</option>
              <option value={300}>Check every 5 minutes</option>
            </select>
            <small>A table that changes is read again at most once every 20 seconds; the chart keeps showing the old numbers until then.</small>
          </label>
        </div>
      </details>

      {/* ---------- Design file ---------- */}
      <section className="grp">
        <h4>Design file</h4>
        <button type="button" data-chart-action="copy-design" onClick={copyDesign}>Copy design (for an AI or a design file)</button>
        {designStatus && <p className="ok-text" data-design-status>{designStatus}</p>}
        {designOut && <textarea className="code" data-chart-design="out" aria-label="Design (read only)" readOnly value={designOut}
          style={{ height: Math.min(420, 18 * designOut.split('\n').length + 16) }} onFocus={(e) => e.currentTarget.select()} />}
        <label className="fld"><span>Paste design</span>
          <textarea className="code" data-chart-design="in" aria-label="Paste design" value={designIn} onChange={(e) => setDesignIn(e.target.value)}
            placeholder={'{ "type": "timechart", "config": { … }, "fieldMap": { … } }'} />
        </label>
        <div className="row"><button type="button" data-chart-action="use-design" onClick={useDesign}>Use this design</button></div>
        <p className="hint">“fieldMap” is the app’s shared “Matching fields”. Leave it out to keep the current one.</p>
        {designErr.length > 0 && <p className="err" data-design-err role="alert">{designErr.map((t, i) => <span key={i}>{i > 0 && <br />}{t}</span>)}</p>}
      </section>

      {sheet && (
        <FieldMapEditor fieldMap={fm}
          onCancel={() => { setSheet(false); fmButton.current?.focus() }}
          onDone={(next) => {
            setSheet(false)
            setUndo(snapshot(true))
            onFieldMapChange(next)
            // a measure of a common field that is gone goes back to money taken
            if (!measureList(next).some((x) => x.key === mKey)) set({ measure: { agg: 'sum', common: 'money' } })
            fmButton.current?.focus()
          }} />
      )}
    </div>
  )
}

