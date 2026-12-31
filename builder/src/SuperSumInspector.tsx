import { useEffect, useId, useRef, useState } from 'react'
import { findConn, getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { ColorInput } from './CalendarInspector'
import { DateScopeControl } from './DateScopeInspector'
import { isRealDateField } from './timechart-core'
import { getColumns, listTables, listViews } from './nocodb'
import { useSSState } from './SuperSumBlock'
import { AGG_LABEL, checkFormula, FIGURE_LIMIT, FIGURE_LIMIT_MAX, formatResult, formulaCode, FUNCTION_HELP, OP_SYMBOL, parse, renameInCode, renameInTerms, validName } from './supersum-core'
import { FiltersEditor } from './FilterEditor'
import { TablePicker } from './TablePicker'
import { SplitInspector } from './SplitInspector'
import { SPARK_DEFAULT, SPARK_MAX, sparkProblem } from './spark-core'
import type { Block, BlockConfig, ColumnMeta, CurrencyChoice, DateScope, DeltaConfig, FigAgg, SSColorRule, SSFigure, SSNode, SSOp, SSTerm, SuperSumConfig, TableMeta, ViewMeta } from './types'
import { checkWhere } from './where'

const NUMERIC = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'Year', 'AutoNumber', 'Formula', 'Lookup', 'Rollup']
const AGGS: FigAgg[] = ['sum', 'count', 'avg', 'min', 'max', 'distinct']
const uid = () => Math.random().toString(36).slice(2, 9)

/** a, b, c … so a new figure is ready to use in a formula straight away. */
function nextName(taken: string[]): string {
  const t = new Set(taken.map((x) => x.toLowerCase()))
  for (let i = 0; i < 26; i++) { const n = String.fromCharCode(97 + i); if (!t.has(n)) return n }
  let k = 1
  while (t.has(`figure_${k}`)) k++
  return `figure_${k}`
}
export const newFigure = (taken: string[]): SSFigure => ({ id: uid(), name: nextName(taken), agg: 'sum' })

const WHERE_HELP = [
  '(Status,eq,Ready)', '(Total,gt,20)~and(Item,like,mug)', '((Status,eq,Ready)~or(Status,eq,Firing))~and(Total,gt,0)',
  '~not(Status,eq,Collected)', '(Item,in,Mug,Bowl)', '(Total,btw,10,50)', '(Due,lt,today)', '(Due,gte,daysAgo,30)', '(Notes,is,blank)',
]

// ---------------------------------------- one figure ----------------------------------------
export function FigureCard({ fig, index, conns, taken, onChange, onRename, onRemove, blockId, scope }: {
  fig: SSFigure; index: number; conns: ConnInfo[]; taken: string[]; blockId: string; scope?: DateScope
  onChange: (f: SSFigure) => void; onRename: (to: string) => void; onRemove: () => void
}) {
  const [tables, setTables] = useState<TableMeta[]>([])
  const [columns, setColumns] = useState<ColumnMeta[]>([])
  const [views, setViews] = useState<ViewMeta[]>([])
  const [nm, setNm] = useState(fig.name)
  const state = useSSState(blockId)?.figures[fig.id]
  useEffect(() => setNm(fig.name), [fig.name])
  useEffect(() => { listTables(fig.connectionId).then(setTables).catch(() => setTables([])) }, [fig.connectionId])
  useEffect(() => {
    setColumns([]); setViews([])
    if (!fig.tableId) return
    getColumns(fig.tableId, fig.connectionId).then(setColumns).catch(() => {})
    listViews(fig.tableId, fig.connectionId).then(setViews).catch(() => {})
  }, [fig.tableId, fig.connectionId])

  const set = (p: Partial<SSFigure>) => onChange({ ...fig, ...p })
  const names = columns.map((c) => c.title)
  const numeric = columns.filter((c) => !c.pk && NUMERIC.includes(c.uidt))
  const others = columns.filter((c) => !c.pk && !NUMERIC.includes(c.uidt) && c.uidt !== 'Attachment')
  const dbs = conns.filter((x) => isDb(x.type))
  const defaultDb = dbs.find((x) => x.isDefault)
  const filters = fig.filters ?? []
  const nameErr = nm === fig.name ? '' : !validName(nm) ? 'Use letters, numbers and _ only, starting with a letter.' : taken.some((t) => t.toLowerCase() === nm.toLowerCase() && t !== fig.name) ? 'Another figure already has that name.' : ''
  const whereErr = checkWhere(fig.where, names)
  let rowErr = ''
  if (fig.rowExpr?.trim()) { try { parse(fig.rowExpr) } catch (e) { rowErr = (e as Error).message } }
  const needsField = fig.agg !== 'count'
  const noDate = fig.dateField ? { dateField: undefined } : {}   // another table: its date field means nothing there
  const dates = columns.filter(isRealDateField).map((c) => c.title)
  const dateField = fig.dateField || scope?.field
  const wrongDate = columns.length > 0 && !!dateField && !dates.includes(dateField)
  const tableName = tables.find((t) => t.id === fig.tableId)?.title

  return (
    <details className="fcard ss-fig" open={!fig.tableId || index === 0}>
      <summary>
        <code className="ss-chip">{fig.name}</code>
        <b>{fig.label || (tableName ? `${AGG_LABEL[fig.agg]}${fig.field ? ` of ${fig.field}` : ''}` : 'choose a table')}</b>
        <span className="mute">{state ? (Number.isFinite(state.value) ? state.value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—') : ''}</span>
        <button type="button" onClick={(e) => { e.preventDefault(); onRemove() }} aria-label={`Remove figure ${fig.name}`}>✕</button>
      </summary>
      <div className="stack">
        <div className="frow">
          <label style={{ flex: 1 }}>Name in the formula
            <input value={nm} className={nameErr ? 'bad' : ''} spellCheck={false}
              onChange={(e) => { const v = e.target.value; setNm(v); if (validName(v) && !taken.some((t) => t.toLowerCase() === v.toLowerCase() && t !== fig.name)) onRename(v) }} />
          </label>
          <label style={{ flex: 1.3 }}>Shown as (optional)
            <input value={fig.label ?? ''} placeholder="e.g. Income this month" onChange={(e) => set({ label: e.target.value || undefined })} />
          </label>
        </div>
        {nameErr && <small className="ss-err">{nameErr}</small>}
        {dbs.length > 1 && (
          <label>Database connection
            <select value={findConn(conns, fig.connectionId)?.id ?? fig.connectionId ?? ''} onChange={(e) => set({ connectionId: e.target.value || undefined, tableId: undefined, viewId: undefined, field: undefined, filters: [], where: undefined, ...noDate })}>
              <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
              {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label>Table
          <TablePicker value={fig.tableId} tables={tables} conn={fig.connectionId} onChange={(id) => set({ tableId: id, viewId: undefined, field: undefined, rowExpr: undefined, filters: [], where: undefined, ...noDate })} />
        </label>
        {fig.tableId && (
          <>
            <label>Source view
              <select value={fig.viewId ?? ''} onChange={(e) => set({ viewId: e.target.value || undefined })}>
                <option value="">Table (all rows)</option>
                {views.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
              </select>
            </label>
            <div className="frow">
              <label style={{ flex: 1 }}>Work out the
                <select value={fig.agg} onChange={(e) => set({ agg: e.target.value as FigAgg })}>
                  {AGGS.map((a) => <option key={a} value={a}>{AGG_LABEL[a].toLowerCase()}</option>)}
                </select>
              </label>
              <label style={{ flex: 1.3 }}>{fig.agg === 'count' ? 'of rows with a value in' : 'of the field'}
                <select value={fig.field ?? ''} disabled={!!fig.rowExpr?.trim()} onChange={(e) => set({ field: e.target.value || undefined })}>
                  <option value="">{fig.agg === 'count' ? '— every row —' : '— choose —'}</option>
                  {fig.agg === 'count' || fig.agg === 'distinct'
                    ? <optgroup label="Fields">{[...numeric, ...others].map((c) => <option key={c.title}>{c.title}</option>)}</optgroup>
                    : <>
                        {numeric.length > 0 && <optgroup label="Number fields">{numeric.map((c) => <option key={c.title}>{c.title}</option>)}</optgroup>}
                        {others.length > 0 && <optgroup label="Other fields (numbers typed as text)">{others.map((c) => <option key={c.title}>{c.title}</option>)}</optgroup>}
                      </>}
                </select>
              </label>
            </div>
            {fig.agg !== 'count' && fig.agg !== 'distinct' && (
              <label>…or a formula worked out for every row
                <input className={rowErr ? 'bad' : ''} value={fig.rowExpr ?? ''} spellCheck={false} placeholder="[Quantity] * [Price]" onChange={(e) => set({ rowExpr: e.target.value || undefined })} />
                <small>Use [Field name] for a field. It replaces the field above, e.g. adds up quantity × price for every row.</small>
                {rowErr && <small className="ss-err">{rowErr}</small>}
              </label>
            )}
            {needsField && !fig.field && !fig.rowExpr?.trim() && <small className="ss-err">Choose the field to {fig.agg === 'distinct' ? 'count different values of' : 'work out'}.</small>}

            {scope && scope.mode !== 'none' && (
              <div className="frow">
                <label style={{ flex: 1.2 }}>Dates
                  <select value={fig.dateScope ?? ''} onChange={(e) => set({ dateScope: (e.target.value || undefined) as SSFigure['dateScope'] })}>
                    <option value="">The dates of this element</option>
                    <option value="previous">Read the period before instead</option>
                    <option value="none">Every date</option>
                  </select>
                </label>
                {fig.dateScope !== 'none' && (
                  <label style={{ flex: 1 }}>Date field
                    <select value={fig.dateField ?? ''} onChange={(e) => set({ dateField: e.target.value || undefined })}>
                      <option value="">{scope.field ? `${scope.field} (the element’s)` : '— choose —'}</option>
                      {fig.dateField && !dates.includes(fig.dateField) && <option value={fig.dateField}>{fig.dateField} (not a date field here)</option>}
                      {dates.map((d) => <option key={d}>{d}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            {scope && scope.mode !== 'none' && fig.dateScope !== 'none' && (wrongDate || !dateField) && (
              <small className="ss-err">{wrongDate ? `“${dateField}” is not a date field in this table. Pick one of its own${dates.length ? '' : ' (it has none: choose “Every date”)'}.` : 'Until a date field is picked, this figure reads every date.'}</small>
            )}

            <FiltersEditor filters={filters} columns={columns} onChange={(fs) => set({ filters: fs })} legend="Only rows where… (point and click)" />

            <label>…and/or filter code
              <textarea className={'code' + (whereErr ? ' bad' : '')} rows={2} spellCheck={false} value={fig.where ?? ''}
                placeholder="((Status,eq,Ready)~or(Status,eq,Firing))~and(Total,gt,0)"
                onChange={(e) => set({ where: e.target.value || undefined })} />
              {whereErr ? <small className="ss-err">{whereErr}</small> : fig.where?.trim() ? <small className="ss-ok">✓ Filter code looks right</small> : null}
              <small>The same filter language NocoDB uses: <code>(Field,operator,value)</code> joined with <code>~and</code> / <code>~or</code>. Added to the filters above.</small>
            </label>
            <details className="ss-help">
              <summary>Filter code examples</summary>
              <ul>{WHERE_HELP.map((w) => <li key={w}><button type="button" className="linkish" title="Use this example" onClick={() => set({ where: w })}><code>{w}</code></button></li>)}</ul>
              <small>
                Operators: <code>eq neq gt ge lt le like nlike is isnot in btw nbtw</code> (<code>allof anyof</code> work on NocoDB, not Postgres).
                <code> is</code> takes <code>blank notblank null notnull true false</code>. Dates take <code>today yesterday tomorrow oneWeekAgo oneWeekFromNow oneMonthAgo oneMonthFromNow daysAgo,N daysFromNow,N exactDate,YYYY-MM-DD</code>.
                Put brackets round <code>~and</code> / <code>~or</code> groups when you mix them.
              </small>
            </details>
            <label>Most rows read
              <input type="number" min={100} max={FIGURE_LIMIT_MAX} step={100} value={fig.limit ?? FIGURE_LIMIT} onChange={(e) => set({ limit: Math.max(100, Math.min(FIGURE_LIMIT_MAX, +e.target.value || FIGURE_LIMIT)) })} />
              <small>Totals are worked out from the rows read. If a table has more, the block shows a warning rather than a wrong total.</small>
            </label>
            <small className="ss-live">{state?.error ? <span className="ss-err">⚠ {state.error}</span> : state ? <>Now: <b>{Number.isFinite(state.value) ? state.value.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—'}</b> from {state.rows.toLocaleString()} row{state.rows === 1 ? '' : 's'}{state.truncated ? ' (limit reached)' : ''}</> : 'Loading…'}</small>
          </>
        )}
      </div>
    </details>
  )
}

// ---------------------------------------- the point-and-click formula ----------------------------------------
function Terms({ terms, figs, onChange, nested }: { terms: SSTerm[]; figs: SSFigure[]; onChange: (t: SSTerm[]) => void; nested?: boolean }) {
  const first = (): SSNode => ({ k: 'fig', name: figs[0]?.name ?? '' })
  const upd = (i: number, p: Partial<SSTerm>) => onChange(terms.map((t, j) => (j === i ? { ...t, ...p } : t)))
  const add = (node: SSNode) => onChange([...terms, { op: terms.length ? '+' : undefined, node }])
  const remove = (i: number) => onChange(terms.filter((_, j) => j !== i).map((t, j) => (j === 0 ? { node: t.node } : t)))
  const kind = (i: number, k: SSNode['k']) => upd(i, { node: k === 'fig' ? first() : k === 'num' ? { k: 'num', value: 0 } : { k: 'group', terms: [{ node: first() }] } })
  return (
    <div className={'ss-terms' + (nested ? ' nested' : '')}>
      {terms.map((t, i) => (
        <div className="ss-term" key={i}>
          {i > 0 ? (
            <select className="ss-op" aria-label="Operator" value={t.op ?? '+'} onChange={(e) => upd(i, { op: e.target.value as SSOp })}>
              {(['+', '-', '*', '/'] as SSOp[]).map((o) => <option key={o} value={o}>{OP_SYMBOL[o]}</option>)}
            </select>
          ) : <span className="ss-op ss-op0">{nested ? '(' : ''}</span>}
          <div className="ss-node">
            <select value={t.node.k} aria-label="Kind" onChange={(e) => kind(i, e.target.value as SSNode['k'])}>
              <option value="fig">figure</option><option value="num">number</option><option value="group">( brackets )</option>
            </select>
            {t.node.k === 'fig' && (
              <select value={figs.some((f) => f.name === (t.node as { name: string }).name) ? t.node.name : ''} aria-label="Figure" onChange={(e) => upd(i, { node: { k: 'fig', name: e.target.value } })}>
                <option value="">— choose —</option>
                {figs.map((f) => <option key={f.id} value={f.name}>{f.label ? `${f.label} (${f.name})` : f.name}</option>)}
              </select>
            )}
            {t.node.k === 'num' && <input type="number" step="any" aria-label="Number" value={t.node.value} onChange={(e) => upd(i, { node: { k: 'num', value: Number(e.target.value) || 0 } })} />}
            {t.node.k === 'group' && <Terms nested terms={t.node.terms} figs={figs} onChange={(g) => upd(i, { node: { k: 'group', terms: g } })} />}
          </div>
          <button type="button" aria-label="Remove this step" onClick={() => remove(i)}>✕</button>
        </div>
      ))}
      <div className="ss-add">
        <button type="button" disabled={!figs.length} onClick={() => add(first())}>+ figure</button>
        <button type="button" onClick={() => add({ k: 'num', value: 100 })}>+ number</button>
        <button type="button" disabled={!figs.length} onClick={() => add({ k: 'group', terms: [{ node: first() }] })}>+ ( brackets )</button>
      </div>
    </div>
  )
}

// ---------------------------------------- the whole inspector ----------------------------------------
export function SuperSumInspector({ block, onChange, pageHasRange = false, pages = [] }: { block: Block; onChange: (b: Block) => void; pageHasRange?: boolean; pages?: { id: string; name: string }[] }) {
  const [conns, setConns] = useState<ConnInfo[]>([])
  const codeRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c = block.config
  const cfg: SuperSumConfig = c.supersum ?? { figures: [] }
  const state = useSSState(block.id)
  const setCfg = (p: Partial<SuperSumConfig>) => onChange({ ...block, config: { ...c, supersum: { ...cfg, ...p } } as BlockConfig })
  const figs = cfg.figures
  const mode = cfg.mode ?? 'builder'
  const code = formulaCode(cfg)
  const codeErr = code ? checkFormula(code, figs) : null
  const colors = cfg.colors ?? []
  const updColor = (i: number, p: Partial<SSColorRule>) => setCfg({ colors: colors.map((r, j) => (j === i ? { ...r, ...p } : r)) })
  const live = state && !state.loading ? (state.currency?.mixed ?? formatResult(state.result.value, state.currency ? { ...cfg, prefix: state.currency.sign } : cfg)) : '…'
  // The fields of every figure's table: date fields for the element's dates, and the names a currency field can have.
  const [fields, setFields] = useState<ColumnMeta[]>([])
  const fieldList = useId()
  const tablesKey = JSON.stringify([...new Set(figs.filter((f) => f.tableId).map((f) => JSON.stringify([f.connectionId ?? '', f.tableId])))])
  useEffect(() => {
    let on = true
    const tables = (JSON.parse(tablesKey) as string[]).map((t) => JSON.parse(t) as [string, string])
    Promise.all(tables.map(([conn, table]) => getColumns(table, conn || undefined).catch(() => [] as ColumnMeta[]))).then((all) => {
      if (on) setFields([...new Map(all.flat().map((x) => [x.title + '|' + isRealDateField(x), x])).values()])
    })
    return () => { on = false }
  }, [tablesKey])
  const delta: DeltaConfig = cfg.delta ?? { against: 'none' }
  const setDelta = (p: Partial<DeltaConfig>) => { const n = { ...delta, ...p }; setCfg({ delta: n.against === 'none' && Object.keys(n).length === 1 ? undefined : n }) }

  const rename = (i: number, to: string) => {
    const from = figs[i].name
    if (from === to) return
    setCfg({
      figures: figs.map((f, j) => (j === i ? { ...f, name: to } : f)),
      ...(cfg.terms ? { terms: renameInTerms(cfg.terms, from, to) } : {}),
      ...(cfg.code ? { code: renameInCode(cfg.code, from, to) } : {}),
    })
  }
  const insert = (text: string) => {
    const el = codeRef.current, cur = cfg.code ?? ''
    const a = el?.selectionStart ?? cur.length, b = el?.selectionEnd ?? cur.length
    setCfg({ mode: 'code', code: cur.slice(0, a) + text + cur.slice(b) })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + text.length, a + text.length) })
  }
  const chip = (n: string) => (validName(n) ? n : `[${n}]`)

  return (
    <>
      <small className="hint">A KPI worked out from figures. Each figure is one number from a table, and the formula combines them. Figures can come from different tables.</small>

      <details className="sect" open>
        <summary>1 · Figures{figs.length ? ` (${figs.length})` : ''}</summary>
        <div className="stack">
          {figs.map((f, i) => (
            <FigureCard key={f.id} fig={f} index={i} conns={conns} blockId={block.id} scope={c.dateScope} taken={figs.map((x) => x.name)}
              onChange={(n) => setCfg({ figures: figs.map((x) => (x.id === f.id ? n : x)) })}
              onRename={(to) => rename(i, to)}
              onRemove={() => setCfg({ figures: figs.filter((x) => x.id !== f.id) })} />
          ))}
          <button type="button" onClick={() => setCfg({ figures: [...figs, newFigure(figs.map((f) => f.name))] })}>+ Add a figure</button>
        </div>
      </details>

      <details className="sect" open>
        <summary>2 · Formula</summary>
        <div className="stack">
          <div className="seg ss-seg" role="tablist">
            <button type="button" className={mode === 'builder' ? 'on' : ''} onClick={() => setCfg({ mode: 'builder' })}>Point and click</button>
            <button type="button" className={mode === 'code' ? 'on' : ''} onClick={() => setCfg({ mode: 'code', code: cfg.code ?? (cfg.terms?.length ? formulaCode({ mode: 'builder', terms: cfg.terms }) : '') })}>Code</button>
          </div>
          {mode === 'builder' ? (
            <>
              {!figs.length && <small className="hint">Add at least one figure first.</small>}
              <Terms terms={cfg.terms ?? []} figs={figs} onChange={(terms) => setCfg({ terms })} />
              <div className="ss-code"><code>{code || 'empty'}</code></div>
              <button type="button" disabled={!code} onClick={() => setCfg({ mode: 'code', code })}>Edit as code →</button>
            </>
          ) : (
            <>
              <textarea ref={codeRef} className={'code' + (codeErr ? ' bad' : '')} rows={3} spellCheck={false} value={cfg.code ?? ''}
                placeholder="(income - costs) / income * 100" onChange={(e) => setCfg({ code: e.target.value })} />
              <div className="ss-chips" aria-label="Insert a figure">
                {figs.map((f) => <button type="button" key={f.id} className="ss-chip" title={f.label || f.name} onClick={() => insert(chip(f.name))}>{f.name}</button>)}
                {['+', '−', '×', '÷', '(', ')'].map((o) => <button type="button" key={o} className="ss-chip op" onClick={() => insert(o === '−' ? ' - ' : o === '×' ? ' * ' : o === '÷' ? ' / ' : o)}>{o}</button>)}
              </div>
              <details className="ss-help">
                <summary>What can I write?</summary>
                <small>
                  Figure names, numbers, <code>+ − * / % ^</code>, brackets, comparisons <code>{'< > <= >= == !='}</code> and <code>and / or / not</code>.
                  Names with spaces go in square brackets: <code>[Total income]</code>.
                  Dividing by zero or a missing value shows the fallback text instead of a wrong number.
                </small>
                <ul>{FUNCTION_HELP.map((f) => <li key={f.name}><code>{f.name}</code> <small>{f.help}</small></li>)}</ul>
              </details>
            </>
          )}
          {codeErr && <small className="ss-err">⚠ {codeErr}</small>}
          <small className="ss-live">Result now: <b>{live}</b>{state?.result.error && !codeErr ? <span className="ss-err"> · {state.result.error}</span> : null}</small>
        </div>
      </details>

      <details className="sect" open={!!c.dateScope || delta.against !== 'none'}>
        <summary>3 · Dates and change</summary>
        <div className="stack">
          <DateScopeControl block={block} columns={fields} onChange={onChange} pageHasRange={pageHasRange} />
          <label>Show the change against
            <select value={delta.against ?? 'page'} onChange={(e) => setDelta({ against: e.target.value === 'page' ? undefined : e.target.value as DeltaConfig['against'] })}>
              <option value="none">Nothing</option><option value="prev">The period before</option><option value="lastYear">The same time last year</option>
              {(pageHasRange || !delta.against) && <option value="page">What the page compares with</option>}
            </select>
          </label>
          {delta.against !== 'none' && (
            <>
              <div className="frow">
                <label style={{ flex: 1 }}>Shown as
                  <select value={delta.show ?? 'percent'} onChange={(e) => setDelta({ show: e.target.value as DeltaConfig['show'] })}>
                    <option value="percent">Percent</option><option value="amount">Amount</option><option value="both">Both</option>
                  </select>
                </label>
                <label style={{ flex: 1 }}>It is good when it
                  <select value={delta.goodWhen ?? 'up'} onChange={(e) => setDelta({ goodWhen: e.target.value as DeltaConfig['goodWhen'] })}>
                    <option value="up">goes up</option><option value="down">goes down</option>
                  </select>
                </label>
              </div>
              <label>Ignore changes smaller than (%)
                <input type="number" min={0} max={100} step="any" value={delta.neutralBand ?? ''} placeholder="0" onChange={(e) => setDelta({ neutralBand: e.target.value === '' ? undefined : Math.max(0, Math.min(100, +e.target.value || 0)) })} />
                <small>Smaller changes are grey, with no arrow.</small>
              </label>
              {state?.deltaProblem
                ? <small className="ss-err" role="status">{state.deltaProblem}</small>
                : <small className="hint">Only finished days are compared, and both sides have the same days. Today is never counted.</small>}
            </>
          )}
        </div>
      </details>

      <SplitInspector block={block} cfg={cfg} fields={fields} pages={pages} onChange={(breakdown) => { const { breakdown: _was, ...rest } = cfg; onChange({ ...block, config: { ...c, supersum: breakdown ? { ...rest, breakdown } : rest } }) }} />

      <details className="sect" open>
        <summary>4 · How it looks</summary>
        <div className="stack">
          <div className="frow">
            <label style={{ flex: 1.2 }}>Show as
              <select value={cfg.format ?? 'number'} onChange={(e) => setCfg({ format: e.target.value as SuperSumConfig['format'] })}>
                <option value="number">Number</option><option value="currency">Money</option><option value="percent">Percent</option><option value="compact">Short (12.5K)</option>
              </select>
            </label>
            <label style={{ flex: 1 }}>Decimals
              <input type="number" min={0} max={8} value={cfg.decimals ?? ''} placeholder="auto" onChange={(e) => setCfg({ decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(8, +e.target.value)) })} />
            </label>
          </div>
          {cfg.format === 'currency' && (
            <label>Currency
              <select value={cfg.currency ?? ''} onChange={(e) => setCfg({ currency: (e.target.value || undefined) as CurrencyChoice | undefined })}>
                <option value="">As typed under “Before”</option>
                <option value="EUR">Euro (€)</option><option value="GBP">Pound (£)</option><option value="USD">US dollar ($)</option>
                <option value="auto">The currency of the rows</option>
              </select>
            </label>
          )}
          {cfg.format === 'currency' && cfg.currency === 'auto' && (
            <label>Field with each row’s currency
              <input list={fieldList} value={cfg.currencyField ?? ''} placeholder="Currency" onChange={(e) => setCfg({ currencyField: e.target.value || undefined })} />
              <datalist id={fieldList}>{fields.filter((x) => !x.pk).map((x) => <option key={x.title + x.uidt} value={x.title} />)}</datalist>
              <small>Two currencies are never added together: a warning shows instead of the number.</small>
              {state?.currency?.none && !state.loading && <small className="ss-err">No currency was found in these rows.</small>}
            </label>
          )}
          <div className="frow">
            <label style={{ flex: 1 }}>Before
              <input value={cfg.prefix ?? ''} disabled={cfg.format === 'currency' && !!cfg.currency} placeholder={cfg.format === 'currency' && !cfg.currency ? '€' : ''} onChange={(e) => setCfg({ prefix: e.target.value || undefined })} />
            </label>
            <label style={{ flex: 1 }}>After
              <input value={cfg.suffix ?? ''} placeholder="e.g. orders" onChange={(e) => setCfg({ suffix: e.target.value || undefined })} />
            </label>
          </div>
          <label>Text under the number<input value={cfg.caption ?? ''} placeholder="e.g. Average order value" onChange={(e) => setCfg({ caption: e.target.value || undefined })} /></label>
          <label>When it can’t be worked out, show<input value={cfg.fallback ?? ''} placeholder="—" onChange={(e) => setCfg({ fallback: e.target.value || undefined })} /></label>
          <label>Show the workings (the formula and each figure’s value)
            <select value={cfg.showWorkings === 'builder' ? 'builder' : cfg.showWorkings ? 'all' : ''} data-workings="" onChange={(e) => setCfg({ showWorkings: e.target.value === 'builder' ? 'builder' : e.target.value === 'all' ? true : undefined })}>
              <option value="">No</option><option value="builder">Only here, while editing</option><option value="all">To everyone</option>
            </select>
            {cfg.showWorkings === true && !!cfg.breakdown?.by && <small>With “Split by” on, people using the app see the split instead of the workings.</small>}
          </label>
          <label>Number colour<ColorInput value={cfg.color} onChange={(v) => setCfg({ color: v || undefined })} /></label>
          <fieldset><legend>Colour by value</legend>
            {colors.map((r, i) => (
              <div key={i} className="rule-row">
              <div className="frow">
                <select value={r.op} aria-label="When" onChange={(e) => updColor(i, { op: e.target.value as SSColorRule['op'] })}>
                  <option value="lt">below</option><option value="lte">at most</option><option value="gt">above</option><option value="gte">at least</option><option value="eq">exactly</option><option value="neq">not</option>
                </select>
                <input type="number" step="any" aria-label="Value" value={r.value} onChange={(e) => updColor(i, { value: Number(e.target.value) || 0 })} />
                <ColorInput value={r.color} onChange={(v) => updColor(i, { color: v })} />
                <button type="button" onClick={() => setCfg({ colors: colors.filter((_, j) => j !== i) })}>✕</button>
              </div>
                {cfg.statusDot && <input value={r.label ?? ''} aria-label="What it means" placeholder="What it means, e.g. On target" onChange={(e) => updColor(i, { label: e.target.value || undefined })} />}
              </div>
            ))}
            {colors.length > 0 && <label className="check"><input type="checkbox" checked={cfg.statusDot ?? false} data-status-dot="" onChange={(e) => setCfg({ statusDot: e.target.checked || undefined })} />Show a small dot with what it means in words</label>}
            <button type="button" onClick={() => setCfg({ colors: [...colors, { op: 'lt', value: 0, color: '#dc2626' }] })}>+ Colour rule</button>
            <small className="hint">The first rule that matches wins. Example: below 20 → red, at least 50 → green.</small>
          </fieldset>
          <fieldset><legend>Small line of the last days</legend>
            <label className="check"><input type="checkbox" checked={!!cfg.spark} data-spark="" onChange={(e) => setCfg({ spark: e.target.checked ? { period: 'day', points: SPARK_DEFAULT } : undefined })} />Show a small line under the number</label>
            {cfg.spark && (
              <div className="frow">
                <label style={{ flex: 1 }}>The last<input type="number" min={2} max={SPARK_MAX} value={cfg.spark.points ?? SPARK_DEFAULT} onChange={(e) => setCfg({ spark: { ...cfg.spark, points: Math.max(2, Math.min(SPARK_MAX, Math.round(+e.target.value) || SPARK_DEFAULT)) } })} /></label>
                <label style={{ flex: 1.3 }}>finished
                  <select value={cfg.spark.period ?? 'day'} onChange={(e) => setCfg({ spark: { ...cfg.spark, period: e.target.value as 'day' } })}><option value="day">days</option><option value="week">weeks</option><option value="month">months</option></select>
                </label>
              </div>
            )}
            {sparkProblem(cfg, c.dateScope) && <small className="ss-err">{sparkProblem(cfg, c.dateScope)}</small>}
          </fieldset>
          <label>Live updates
            <select value={c.refreshSec ?? 'auto'} onChange={(e) => onChange({ ...block, config: { ...c, refreshSec: e.target.value === 'auto' ? undefined : +e.target.value } })}>
              <option value="auto">Instant (as fast as the database connection checks)</option><option value={0}>Off (manual reload)</option><option value={10}>Check every 10 seconds</option><option value={30}>Check every 30 seconds</option><option value={60}>Check every minute</option>
            </select>
          </label>
        </div>
      </details>
    </>
  )
}
