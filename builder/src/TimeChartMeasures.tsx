// "Chart over time" settings for charts that read a table's columns directly: the numbers to show (one line each, with its own
// unit and scale), and which rows and which date each table uses. Plus the words around the chart and the change at each point.
import { useEffect, useState } from 'react'
import { FiltersEditor, isDateCol } from './FilterEditor'
import { getColumns, getTableTitle } from './nocodb'
import { asMoney, MAX_MEASURES, measureLabel, readsCurrency, tableKey, TC_PALETTE, type FieldMap, type TcFull, type TcMeasureItem, type TcSource } from './timechart-core'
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

/** "Numbers to show": one card per line of the chart. */
export function MeasuresEditor({ c, fm, info, set }: { c: TcFull; fm: FieldMap; info: SourceInfo; set: (p: Partial<TcFull>) => void }) {
  const list = c.measures ?? []
  const cols = [...new Map(c.sources.flatMap((s) => info[tableKey(s)]?.columns ?? []).map((x) => [x.title, x])).values()]
  const numbers = numberColumns(cols), upd = (i: number, p: Partial<TcMeasureItem>) => set({ measures: list.map((m, j) => (j === i ? { ...m, ...p } : m)) })
  const move = (i: number, d: number) => { const next = [...list], [x] = next.splice(i, 1); next.splice(i + d, 0, x); set({ measures: next }) }
  return (
    <fieldset className="fs" data-chart-setting="measures" aria-label="Numbers to show">
      <legend>Numbers to show</legend>
      {list.map((m, i) => {
        const name = measureLabel(m, fm), missing = m.agg !== 'count' && m.field && cols.length > 0 && !cols.some((x) => x.title === m.field)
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
                <select aria-label="Work out" data-measure-setting="agg" value={m.agg} onChange={(e) => { const agg = e.target.value as TcMeasureItem['agg']; upd(i, { agg, ...(agg !== 'count' && !m.field && !m.common ? { field: numbers[0]?.title } : {}) }) }}>
                  <option value="sum">Total</option><option value="avg">Average</option><option value="count">Number of rows</option>
                </select>
              </label>
              {m.agg !== 'count' && (
                <label className="fld"><span>Column</span>
                  <select aria-label="Column" data-measure-setting="field" value={m.field ?? ''} onChange={(e) => { const col = cols.find((x) => x.title === e.target.value); upd(i, { field: e.target.value || undefined, common: undefined, ...(m.format ? {} : formatOf(col)), agg: m.agg }) }}>
                    <option value="">{m.common ? `${name} (from Matching fields)` : '— choose —'}</option>
                    {numbers.map((x) => <option key={x.title}>{x.title}</option>)}
                    {m.field && !numbers.some((x) => x.title === m.field) && <option value={m.field}>{m.field}{missing ? ' (not in the table)' : ''}</option>}
                  </select>
                </label>
              )}
            </div>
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
            {readsCurrency(asMoney(m, fm)) && <small className="hint">Different currencies get a line each. They are never added together.</small>}
            <div className="frow">
              <label className="fld"><span>Scale</span>
                <select aria-label="Scale" data-measure-setting="axis" value={m.axis ?? ''} onChange={(e) => upd(i, { axis: (e.target.value || undefined) as TcMeasureItem['axis'] })}>
                  <option value="">Automatic</option><option value="left">Left</option><option value="right">Right</option>
                </select>
              </label>
              <label className="fld"><span>Colour</span><input type="color" aria-label={`Colour of ${name}`} data-measure-setting="color" value={m.color ?? TC_PALETTE[i % TC_PALETTE.length].hex} onChange={(e) => upd(i, { color: e.target.value })} /></label>
            </div>
          </div>
        )
      })}
      <div className="row"><button type="button" className="mini" data-chart-action="add-measure" disabled={list.length >= MAX_MEASURES} onClick={() => set({ measures: [...list, newMeasure(cols, list)] })}>+ Add a number</button></div>
      <p className="hint">Numbers in different units each get their own scale: the first on the left, the other on the right. Put a much smaller number on the “Right” scale to see it next to a big one.{list.length >= MAX_MEASURES ? ` ${MAX_MEASURES} is the most one chart can show.` : ''}</p>
    </fieldset>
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
  const ms = c.measures ?? [], h = c.headline, d = c.pointDelta, sub = c.subtitle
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
