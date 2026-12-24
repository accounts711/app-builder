// "Chart over time" settings for charts that read a table's columns directly: the numbers to show (one line each, with its own
// unit and scale), and which rows and which date each table uses. Plus the words around the chart and the change at each point.
import { useEffect, useState } from 'react'
import { FiltersEditor, isDateCol } from './FilterEditor'
import { getColumns, getTableTitle } from './nocodb'
import { asMoney, MAX_MEASURES, MAX_MEASURES_ALL, MAX_TARGETS, exprProblem, measureLabel, readsCurrency, tableKey, TC_PALETTE, type FieldMap, type TcFull, type TcMeasureItem, TcTarget, type TcSource } from './timechart-core'
import type { ColumnMeta } from './types'

const NUMERIC = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'Year', 'Formula', 'Lookup', 'Rollup', 'Count', 'Links', 'Checkbox']
export type SourceInfo = Record<string, { title: string; columns: ColumnMeta[]; error?: string }>
/** The name and columns of every table of a chart, by tableKey. */
export function useSourceInfo(sources: TcSource[], on: boolean): SourceInfo {
  const [info, setInfo] = useState<SourceInfo>({})
  const want = on ? JSON.stringify([...new Set(sources.map(tableKey))]) : '[]'
  useEffect(() => {
    let live = true
    for (const s of on ? sources : []) {
      const key = tableKey(s), put = (v: SourceInfo[string]) => { if (live) setInfo((i) => ({ ...i, [key]: v })) }
      Promise.all([getTableTitle(s.tableId, s.connectionId).catch(() => ''), getColumns(s.tableId, s.connectionId)])
        .then(([title, columns]) => put({ title: title || s.tableId, columns }), (e) => put({ title: s.tableId, columns: [], error: (e as Error).message }))
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
  return info
}
export const dateColumns = (cols: ColumnMeta[] | undefined) => (cols ?? []).filter(isDateCol)
/** A sensible first date column: a real date before the ones the database fills in itself. */
export const firstDate = (cols: ColumnMeta[] | undefined): string | undefined => { const d = dateColumns(cols); return (d.find((c) => c.uidt === 'Date') ?? d.find((c) => c.uidt === 'DateTime') ?? d[0])?.title }
export const numberColumns = (cols: ColumnMeta[] | undefined) => (cols ?? []).filter((c) => NUMERIC.includes(c.uidt) && !c.pk)

const FORMATS: { value: NonNullable<TcMeasureItem['format']>; label: string }[] = [
  { value: 'number', label: 'Number (1,234)' }, { value: 'compact', label: 'Short number (1.2k)' }, { value: 'currency', label: 'Money (€ or £)' },
  { value: 'percent', label: 'Percent (31%)' }, { value: 'hours', label: 'Hours (42.5 hours)' },
]
/** A new number for the list: the next numeric column that isn't on the chart yet, written the way its column is. */
export function newMeasure(cols: ColumnMeta[] | undefined, have: TcMeasureItem[]): TcMeasureItem {
  let n = have.length + 1
  while (have.some((m) => m.id === `m${n}`)) n++
  const c = numberColumns(cols).find((x) => !have.some((m) => m.field === x.title))
  return c ? { id: `m${n}`, agg: 'sum', field: c.title, ...formatOf(c) } : { id: `m${n}`, agg: 'count' }
}
const formatOf = (c: ColumnMeta | undefined): Partial<TcMeasureItem> => (c?.uidt === 'Currency' ? { format: 'currency' } : c?.uidt === 'Percent' ? { format: 'percent', agg: 'avg' } : { format: 'number' })

/** The numbers a chart draws: not those that only feed a formula or wait for their source. */
export const drawnMeasures = (c: Pick<TcFull, 'measures'>): TcMeasureItem[] => (c.measures ?? []).filter((m) => !m.hidden && !m.placeholder)

/** "Numbers to show": one card per line of the chart. */
export function MeasuresEditor({ c, fm, info, set }: { c: TcFull; fm: FieldMap; info: SourceInfo; set: (p: Partial<TcFull>) => void }) {
  const list = c.measures ?? [], full = list.length >= MAX_MEASURES_ALL || list.filter((m) => !m.hidden && !m.placeholder).length >= MAX_MEASURES
  const cols = [...new Map(c.sources.flatMap((s) => info[tableKey(s)]?.columns ?? []).map((x) => [x.title, x])).values()]
  const numbers = numberColumns(cols), upd = (i: number, p: Partial<TcMeasureItem>) => set({ measures: list.map((m, j) => (j === i ? { ...m, ...p } : m)) })
  const move = (i: number, d: number) => { const next = [...list], [x] = next.splice(i, 1); next.splice(i + d, 0, x); set({ measures: next }) }
  return (
    <fieldset className="fs" data-chart-setting="measures" aria-label="Numbers to show">
      <legend>Numbers to show</legend>
      {list.map((m, i) => {
        const name = measureLabel(m, fm), kind = m.placeholder ? 'later' : m.expr !== undefined ? 'expr' : m.agg, wrong = kind === 'expr' ? exprProblem(m, list) : null, missing = m.agg !== 'count' && m.field && cols.length > 0 && !cols.some((x) => x.title === m.field)
        return (
          <div key={m.id} className="fcard tc-meas" role="group" aria-label={`Number ${i + 1}: ${name}`} data-measure={m.id}>
            <div className="row">
              <b className="tc-meas-n">{name}</b>
              <button type="button" className="mini" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="mini" aria-label={`Move ${name} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="mini" aria-label={`Remove ${name}`} disabled={list.length === 1} onClick={() => set({ measures: list.filter((_, j) => j !== i), ...(c.headline?.measure === m.id ? { headline: { ...c.headline, measure: undefined } } : {}) })}>✕</button>
            </div>
            <div className="frow">
              <label className="fld"><span>Work out</span>
                <select aria-label="Work out" data-measure-setting="agg" value={kind} onChange={(e) => {
                  if (e.target.value === 'expr') { const a = list.filter((x) => x.id !== m.id && x.expr === undefined && !x.placeholder); upd(i, { expr: a.length > 1 ? `pct(${a[0].id}, ${a[1].id})` : '', agg: 'sum', field: undefined, common: undefined, placeholder: undefined, format: 'percent', currency: undefined, hidden: undefined }); return }
                  if (e.target.value === 'later') { upd(i, { placeholder: { label: m.label ?? 'New source', note: 'not connected yet' }, expr: undefined, hidden: undefined, smooth: undefined }); return }
                  const agg = e.target.value as TcMeasureItem['agg'], was = { expr: undefined, placeholder: undefined }
                  if (kind === 'expr' || kind === 'later') { upd(i, { ...newMeasure(cols, list.filter((x) => x.id !== m.id)), id: m.id, agg, ...(agg !== 'count' && !m.field ? { field: numbers[0]?.title } : {}), ...was }); return }
                  upd(i, { agg, ...(agg !== 'count' && !m.field && !m.common ? { field: numbers[0]?.title } : {}) }) }}>
                  <option value="sum">Total</option><option value="avg">Average</option><option value="count">Number of rows</option>
                  <option value="expr">From the other numbers (formula)</option><option value="later">Nothing yet: not connected</option>
                </select>
              </label>
              {m.agg !== 'count' && kind !== 'expr' && kind !== 'later' && (
                <label className="fld"><span>Column</span>
                  <select aria-label="Column" data-measure-setting="field" value={m.field ?? ''} onChange={(e) => { const col = cols.find((x) => x.title === e.target.value); upd(i, { field: e.target.value || undefined, common: undefined, ...(m.format ? {} : formatOf(col)), agg: m.agg }) }}>
                    <option value="">{m.common ? `${name} (from Matching fields)` : '— choose —'}</option>
                    {numbers.map((x) => <option key={x.title}>{x.title}</option>)}
                    {m.field && !numbers.some((x) => x.title === m.field) && <option value={m.field}>{m.field}{missing ? ' (not in the table)' : ''}</option>}
                  </select>
                </label>
              )}
            </div>
            {m.placeholder && (
              <>
                <div className="frow">
                  <label className="fld"><span>Name in the legend</span><input aria-label="Name in the legend" data-measure-setting="placeholderLabel" value={m.placeholder.label} onChange={(e) => upd(i, { placeholder: { ...m.placeholder!, label: e.target.value } })} /></label>
                  <label className="fld"><span>Note beside it</span><input aria-label="Note beside it" data-measure-setting="placeholderNote" value={m.placeholder.note ?? ''} placeholder="not connected yet" onChange={(e) => upd(i, { placeholder: { ...m.placeholder!, note: e.target.value || undefined } })} /></label>
                </div>
                <small className="hint">Greyed in the legend, and draws nothing.</small>
              </>
            )}
            {kind === 'expr' && (
              <>
                <label className="fld"><span>Formula</span><input aria-label="Formula" data-measure-setting="expr" spellCheck={false} className={wrong ? 'bad' : ''} value={m.expr} placeholder="pct(wages, sales)" onChange={(e) => upd(i, { expr: e.target.value })} /></label>
                <div className="ss-chips">{list.filter((x) => x.id !== m.id && !x.placeholder).map((x) => <button type="button" key={x.id} className="ss-chip" title={`Add ${measureLabel(x, fm)} to the formula`} onClick={() => upd(i, { expr: `${m.expr}${x.id}` })}>{x.id} = {measureLabel(x, fm)}</button>)}</div>
                {wrong ? <small className="ss-err" role="status">{wrong}.</small> : <small className="hint">Worked out from each period’s totals. Nothing to divide by leaves a gap, not a zero. <code>pct(a, b)</code> is a as a percentage of b, <code>div(a, b)</code> is a ÷ b, <code>coalesce(a, 0)</code> counts a missing number as 0.</small>}
              </>
            )}
            {!m.placeholder && <>
            <label className="fld"><span>Name on the chart</span><input aria-label="Name on the chart" data-measure-setting="label" value={m.label ?? ''} placeholder={measureLabel({ ...m, label: undefined }, fm)} onChange={(e) => upd(i, { label: e.target.value || undefined })} /></label>
            <div className="frow">
              <label className="fld"><span>Written as</span>
                <select aria-label="Written as" data-measure-setting="format" value={asMoney(m, fm).format ?? 'number'} onChange={(e) => upd(i, { format: e.target.value as TcMeasureItem['format'] })}>
                  {FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </label>
              <label className="fld"><span>Decimals</span>
                <select aria-label="Decimals" data-measure-setting="decimals" value={m.decimals ?? ''} onChange={(e) => upd(i, { decimals: e.target.value === '' ? undefined : +e.target.value })}>
                  <option value="">Automatic</option>{[0, 1, 2].map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </label>
            </div>
            {asMoney(m, fm).format === 'currency' && (
              <div className="frow">
                <label className="fld"><span>Currency</span>
                  <select aria-label="Currency" data-measure-setting="currency" value={m.currency ?? 'auto'} onChange={(e) => upd(i, { format: 'currency', currency: e.target.value as TcMeasureItem['currency'] })}>
                    <option value="auto">From each row</option><option value="EUR">€ Euro</option><option value="GBP">£ Pound</option><option value="USD">$ Dollar</option>
                  </select>
                </label>
                {readsCurrency(asMoney(m, fm)) && (
                  <label className="fld"><span>Currency column</span>
                    <select aria-label="Currency column" data-measure-setting="currencyField" value={m.currencyField ?? 'Currency'} onChange={(e) => upd(i, { currencyField: e.target.value === 'Currency' ? undefined : e.target.value })}>
                      {!cols.some((x) => x.title === (m.currencyField ?? 'Currency')) && <option value={m.currencyField ?? 'Currency'}>{m.currencyField ?? 'Currency'} (not in the table)</option>}
                      {cols.filter((x) => !x.pk).map((x) => <option key={x.title}>{x.title}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            {kind !== 'expr' && readsCurrency(asMoney(m, fm)) && <small className="hint">Different currencies get a line each. They are never added together.</small>}
            <div className="frow">
              <label className="fld"><span>Scale</span>
                <select aria-label="Scale" data-measure-setting="axis" value={m.axis ?? ''} onChange={(e) => upd(i, { axis: (e.target.value || undefined) as TcMeasureItem['axis'] })}>
                  <option value="">Automatic</option><option value="left">Left</option><option value="right">Right</option>
                </select>
              </label>
              {!m.hidden && <label className="fld"><span>Colour</span><input type="color" aria-label={`Colour of ${name}`} data-measure-setting="color" value={m.color ?? TC_PALETTE[drawnMeasures(c).indexOf(m) % TC_PALETTE.length].hex} onChange={(e) => upd(i, { color: e.target.value })} /></label>}
            </div>
            <div className="frow">
              <label className="fld"><span>Rolling average</span>
                <select aria-label="Rolling average" data-measure-setting="smooth" value={m.smooth?.window ?? ''} onChange={(e) => upd(i, { smooth: e.target.value ? { type: 'movingAverage', window: +e.target.value } : undefined })}>
                  <option value="">Off</option>{[...new Set([3, 4, 7, 14, 28, ...(m.smooth ? [m.smooth.window] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>Over {n} points</option>)}
                </select>
              </label>
              <label className="fld"><span>Good news is</span>
                <select aria-label="Good news for this number" data-measure-setting="goodWhen" value={m.goodWhen ?? ''} onChange={(e) => upd(i, { goodWhen: (e.target.value || undefined) as TcMeasureItem['goodWhen'] })}>
                  <option value="">As the chart</option><option value="up">Going up</option><option value="down">Going down</option>
                </select>
              </label>
            </div>
            {m.smooth && <small className="hint">Over 7 points on a chart by day is a 7-day average. The numbers themselves stay behind it, faint.</small>}
            <label className="check"><input type="checkbox" data-measure-setting="hidden" checked={m.hidden ?? false} onChange={(e) => upd(i, { hidden: e.target.checked || undefined })} /><span>Only used in a formula: don’t draw it</span></label>
            </>}
          </div>
        )
      })}
      <div className="row"><button type="button" className="mini" data-chart-action="add-measure" disabled={full} onClick={() => set({ measures: [...list, newMeasure(cols, list)] })}>+ Add a number</button></div>
      <p className="hint">Numbers in different units each get their own scale: the first on the left, the other on the right. Put a much smaller number on the “Right” scale to see it next to a big one.{full ? ` ${MAX_MEASURES} is the most one chart can show.` : ''}</p>
    </fieldset>
  )
}

/** Lines at a value people aim for, such as "Target 30%". */
export function TargetsEditor({ c, fm, set }: { c: TcFull; fm: FieldMap; set: (p: Partial<TcFull>) => void }) {
  const list = c.targets ?? [], ms = drawnMeasures(c)
  const put = (t: TcTarget[]) => set({ targets: t.length ? t : undefined }), upd = (i: number, p: Partial<TcTarget>) => put(list.map((t, j) => (j === i ? { ...t, ...p } : t)))
  return (
    <details className="sect" data-chart-setting="targets" open={list.length > 0 || undefined}>
      <summary>Targets{list.length ? ` (${list.length})` : ''}</summary>
      <div className="stack">
        {list.map((t, i) => (
          <div key={i} className="fcard" role="group" aria-label={`Target ${i + 1}`}>
            <div className="frow">
              <label className="fld"><span>Value</span><input type="number" step="any" aria-label="Target value" data-target-setting="value" value={t.value} onChange={(e) => { if (e.target.value !== '') upd(i, { value: +e.target.value }) }} /></label>
              <label className="fld"><span>Line</span><select aria-label="Target line" data-target-setting="style" value={t.style ?? 'dashed'} onChange={(e) => upd(i, { style: e.target.value as TcTarget['style'] })}><option value="dashed">Dashed</option><option value="dotted">Dotted</option><option value="solid">Solid</option></select></label>
              <button type="button" className="mini" aria-label={`Remove target ${i + 1}`} onClick={() => put(list.filter((_, j) => j !== i))}>✕</button>
            </div>
            <label className="fld"><span>Name</span><input aria-label="Target name" data-target-setting="label" value={t.label ?? ''} placeholder="Target" onChange={(e) => upd(i, { label: e.target.value || undefined })} /></label>
            {ms.length > 1 && <label className="fld"><span>For</span><select aria-label="Target for" data-target-setting="measure" value={t.measure ?? ''} onChange={(e) => upd(i, { measure: e.target.value || undefined })}><option value="">{measureLabel(ms[0], fm)} (the first)</option>{ms.slice(1).map((m) => <option key={m.id} value={m.id}>{measureLabel(m, fm)}</option>)}</select></label>}
          </div>
        ))}
        <div className="row"><button type="button" className="mini" data-chart-action="add-target" disabled={list.length >= MAX_TARGETS} onClick={() => put([...list, { value: 0, ...(ms.length > 1 ? { measure: ms[0].id } : {}) }])}>+ Add a target</button></div>
        <p className="hint">A line across the chart at a value. Shown with “Amounts”.</p>
      </div>
    </details>
  )
}

/** Green or red between two of the chart's lines. */
export function GapFillEditor({ c, fm, set }: { c: TcFull; fm: FieldMap; set: (p: Partial<TcFull>) => void }) {
  const ms = drawnMeasures(c), g = c.gapFill
  if (ms.length < 2 && !g) return null
  const opts = ms.map((m) => <option key={m.id} value={m.id}>{measureLabel(m, fm)}</option>), name = (id?: string) => { const m = ms.find((x) => x.id === id); return m ? measureLabel(m, fm) : '' }
  const put = (p: Partial<NonNullable<TcFull['gapFill']>>) => { const n = { ...g!, ...p }; if (n.a === n.b) { if (p.a) n.b = g!.a; else n.a = g!.b } set({ gapFill: n }) }
  return (
    <details className="sect" data-chart-setting="gapFill" open={!!g || undefined}>
      <summary>Shade between two lines{g ? ' · on' : ''}</summary>
      <div className="stack">
        <label className="check"><input type="checkbox" data-gap-setting="on" checked={!!g} disabled={!g && ms.length < 2} onChange={(e) => set({ gapFill: e.target.checked ? { a: ms[0].id, b: ms[1].id, good: 'aAbove' } : undefined })} /><span>Colour the space between two lines</span></label>
        {g && <>
          <div className="frow">
            <label className="fld"><span>First line</span><select aria-label="First line" data-gap-setting="a" value={g.a} onChange={(e) => put({ a: e.target.value })}>{!name(g.a) && <option value={g.a}>(not on the chart)</option>}{opts}</select></label>
            <label className="fld"><span>Second line</span><select aria-label="Second line" data-gap-setting="b" value={g.b} onChange={(e) => put({ b: e.target.value })}>{!name(g.b) && <option value={g.b}>(not on the chart)</option>}{opts}</select></label>
          </div>
          <label className="fld"><span>Green when</span><select aria-label="Green when" data-gap-setting="good" value={g.good ?? 'aAbove'} onChange={(e) => put({ good: e.target.value as 'aAbove' })}><option value="aAbove">{name(g.a) || 'The first'} is above</option><option value="bAbove">{name(g.b) || 'The second'} is above</option></select></label>
        </>}
        <p className="hint">For example sales over costs: green in the weeks that made money, red in the ones that didn’t. Both need to be lines of the same kind (money, or a count) on the same scale.</p>
      </div>
    </details>
  )
}

/** Which rows of each table count, and by which date. Works for every chart, matched fields or not. */
export function SourceRows({ c, fm, info, set }: { c: TcFull; fm: FieldMap; info: SourceInfo; set: (p: Partial<TcFull>) => void }) {
  const upd = (s: TcSource, p: Partial<TcSource>) => set({ sources: c.sources.map((x) => (x.id === s.id ? { ...x, ...p } : x)) })
  return (
    <>
      {c.sources.map((s) => {
        const i = info[tableKey(s)], tm = fm.tables.find((t) => tableKey(t) === tableKey(s)), dates = dateColumns(i?.columns), n = s.filters?.length ?? 0
        const matched = c.dateField === 'created' ? 'the date it was added' : tm?.cells.date?.field
        return (
          <details key={s.id} className="sect tc-rows" data-source-rows={s.id} open={(!!c.measures && !s.dateField && !matched) || undefined}>
            <summary>Rows and date: {tm?.title ?? i?.title ?? s.tableId}{n ? ` · ${n} filter${n === 1 ? '' : 's'}` : ''}</summary>
            <div className="stack">
              {i?.error && <p className="err" role="alert">Its columns couldn’t be read: {i.error}</p>}
              <label className="fld"><span>Date column</span>
                <select aria-label="Date column" data-source-setting="dateField" value={s.dateField ?? ''} onChange={(e) => upd(s, { dateField: e.target.value || undefined })}>
                  <option value="">{matched ? `As matched (${matched})` : '— choose —'}</option>
                  {dates.map((d) => <option key={d.title}>{d.title}</option>)}
                  {s.dateField && !dates.some((d) => d.title === s.dateField) && <option value={s.dateField}>{s.dateField}{i ? ' (not a date in the table)' : ''}</option>}
                </select>
              </label>
              <FiltersEditor legend="Only use rows where" hint="Only matching rows are read from the database, which also makes the chart faster." filters={s.filters ?? []} columns={i?.columns ?? []}
                onChange={(filters) => upd(s, { filters: filters.length ? filters : undefined })} />
            </div>
          </details>
        )
      })}
    </>
  )
}

/** "Words and changes": the sentence, the big number, the small print, and "▲ 12%" at the points. */
export function WordsAndChanges({ c, fm, set, fieldSplit }: { c: TcFull; fm: FieldMap; set: (p: Partial<TcFull>) => void; fieldSplit: boolean }) {
  const ms = drawnMeasures(c), h = c.headline, d = c.pointDelta, sub = c.subtitle
  const shown = h ? h.show : ms.length < 2, setH = (p: Partial<NonNullable<TcFull['headline']>>) => set({ headline: { show: shown, ...h, ...p } })
  const setD = (p: Partial<NonNullable<TcFull['pointDelta']>>) => d && set({ pointDelta: { ...d, ...p } })
  return (
    <details className="sect" data-words>
      <summary>Words, big number and changes</summary>
      <div className="stack">
        <label className="fld"><span>Sentence under the title</span>
          <select data-chart-setting="subtitle" aria-label="Sentence under the title" value={sub === false ? 'none' : sub === undefined ? 'auto' : 'own'} onChange={(e) => set({ subtitle: e.target.value === 'none' ? false : e.target.value === 'auto' ? undefined : 'Your sentence' })}>
            <option value="auto">Written for you</option><option value="own">My own words</option><option value="none">None</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" data-chart-setting="autoSummary" checked={c.autoSummary ?? false} onChange={(e) => set({ autoSummary: e.target.checked || undefined })} /><span>Say what the numbers show</span></label>
        <small className="hint">Adds a line such as “Last week Harbour sold the most (€12,000, ▲ 8%).” It is written again whenever the numbers change, and left out when a “Summary in words” is right beside the chart.</small>
        {typeof sub === 'string' && <label className="fld"><span>Your sentence</span><textarea rows={2} aria-label="Your sentence" data-chart-setting="subtitleText" value={sub} onChange={(e) => set({ subtitle: e.target.value })} /></label>}
        <label className="check"><input type="checkbox" data-chart-setting="headlineShow" checked={shown} onChange={(e) => setH({ show: e.target.checked, ...(e.target.checked && ms.length > 1 && !h?.measure ? { measure: ms[0].id } : {}) })} /><span>Show the big number</span></label>
        {shown && (
          <>
            {ms.length > 1 && (
              <label className="fld"><span>Which number</span>
                <select aria-label="Which number" data-chart-setting="headlineMeasure" value={h?.measure ?? ''} onChange={(e) => setH({ measure: e.target.value || undefined })}>
                  <option value="">— choose —</option>{ms.map((m) => <option key={m.id} value={m.id}>{measureLabel(m, fm)}</option>)}
                </select>
              </label>
            )}
            <label className="fld"><span>Shows the</span>
              <select aria-label="Shows the" data-chart-setting="headlineAgg" value={h?.agg ?? 'sum'} onChange={(e) => setH({ agg: e.target.value === 'avg' ? 'avg' : undefined })}>
                <option value="sum">Whole time range</option><option value="avg">Average per day, week or month</option>
              </select>
            </label>
            <label className="fld"><span>Words under the big number</span><input aria-label="Words under the big number" data-chart-setting="headlineLabel" value={h?.label ?? ''} placeholder="Written for you" onChange={(e) => setH({ label: e.target.value || undefined })} /></label>
          </>
        )}
        <label className="check"><input type="checkbox" data-chart-setting="showBasedOn" checked={c.showBasedOn !== false} onChange={(e) => set({ showBasedOn: e.target.checked ? undefined : false })} /><span>Show “Based on… rows” at the bottom</span></label>
        {fieldSplit && (
          <>
            <label className="check"><input type="checkbox" data-chart-setting="hideZero" checked={c.legend?.hideZero !== false} onChange={(e) => set({ legend: { ...c.legend, hideZero: e.target.checked } })} /><span>Leave out lines with nothing in the dates shown</span></label>
            <label className="check"><input type="checkbox" data-chart-setting="hideBlank" checked={c.legend?.hideBlank !== false} onChange={(e) => set({ legend: { ...c.legend, hideBlank: e.target.checked } })} /><span>Leave out the line for rows with no value</span></label>
          </>
        )}
        <label className="fld"><span>Change at each point</span>
          <select aria-label="Change at each point" data-chart-setting="pointDelta" value={d?.against ?? ''} onChange={(e) => set({ pointDelta: e.target.value ? { labels: 'last', ...d, against: e.target.value as 'prevPoint' } : undefined })}>
            <option value="">Not shown</option><option value="prevPoint">Against the point before</option><option value="samePointLastYear">Against the same point last year</option>
          </select>
          <small>In the box under the pointer, like “▲ 28% on w/c 7 Dec”. An unfinished day, week or month never gets one.</small>
        </label>
        {d && (
          <>
            {c.cumulative && <p className="hint warn">Not used with “Running total”.</p>}
            <label className="fld"><span>Also on the chart</span>
              <select aria-label="Also on the chart" data-chart-setting="pointDeltaLabels" value={d.labels ?? 'none'} onChange={(e) => setD({ labels: e.target.value as 'last' })}>
                <option value="none">No, only under the pointer</option><option value="last">At the last finished point</option><option value="all">At every point that has room</option>
              </select>
            </label>
            <div className="frow">
              <label className="fld"><span>Show it as</span>
                <select aria-label="Show it as" data-chart-setting="pointDeltaShow" value={d.show ?? 'percent'} onChange={(e) => setD({ show: e.target.value as 'percent' })}>
                  <option value="percent">Percent</option><option value="amount">Amount</option><option value="both">Both</option>
                </select>
              </label>
              <label className="fld"><span>Good news is</span>
                <select aria-label="Good news is" data-chart-setting="pointDeltaGood" value={d.goodWhen ?? 'up'} onChange={(e) => setD({ goodWhen: e.target.value as 'up' })}>
                  <option value="up">Going up (green)</option><option value="down">Going down (green)</option>
                </select>
              </label>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
