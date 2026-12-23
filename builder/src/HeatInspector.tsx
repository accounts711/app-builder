import { ConnectionPick, tidy, useTable } from './DrillInspector'
import { FiltersEditor } from './FilterEditor'
import { heatLegend, heatShade, HEAT_WINDOW, HEAT_WINDOW_MAX } from './heat-core'
import { TablePicker } from './TablePicker'
import { isRealDateField } from './timechart-core'
import type { Block, CalendarConfig, HeatConfig, PopupView } from './types'
import './css/results.css'

const NUMERIC = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'Formula', 'Lookup', 'Rollup']
/** Settings of a heat calendar: one number per day, coloured against what is usual. */
export function HeatInspector({ block, popupViews, onChange }: { block: Block; popupViews: PopupView[]; onChange: (b: Block) => void }) {
  const cal: CalendarConfig = block.config.calendar ?? { sources: [] }, h: HeatConfig = cal.heat ?? {}, { conns, tables, columns } = useTable(h.connectionId, h.tableId)
  const setCal = (p: Partial<CalendarConfig>) => onChange({ ...block, config: { ...block.config, calendar: { ...cal, ...p } } })
  const set = (p: Partial<HeatConfig>) => setCal({ heat: tidy({ ...h, ...p }) })
  const dates = columns.filter(isRealDateField), numbers = columns.filter((c) => !c.pk && NUMERIC.includes(c.uidt)), gone = { viewId: undefined, dateField: undefined, valueField: undefined, filters: undefined, label: undefined, sublabel: undefined, currencyField: undefined }
  const Pick = ({ label, k, list }: { label: string; k: 'dateField' | 'valueField'; list: { title: string }[] }) => (
    <label>{label}
      <select value={h[k] ?? ''} data-heat-setting={k} onChange={(e) => set({ [k]: e.target.value || undefined })}>
        <option value="">— choose —</option>
        {h[k] && !list.some((c) => c.title === h[k]) && <option value={h[k]}>{h[k]}{columns.length ? ' (not in this table)' : ''}</option>}
        {list.map((c) => <option key={c.title}>{c.title}</option>)}
      </select>
    </label>
  )
  const scale = h.scale === 'blueOrange' ? 'bo' : 'rg'
  return (
    <div className="stack" data-heat-settings="">
      <small className="hint">One number per day, coloured by how it compares with what is usual. Clicking a day opens its record.</small>
      <ConnectionPick conns={conns} value={h.connectionId} onChange={(connectionId) => set({ connectionId, tableId: undefined, ...gone })} />
      <label>Table<TablePicker value={h.tableId} tables={tables} conn={h.connectionId} onChange={(tableId) => set({ tableId, ...gone })} /></label>
      {h.tableId && (
        <>
          <div className="frow">{Pick({ label: 'Date of a row', k: 'dateField', list: dates })}{Pick({ label: 'Number to show', k: 'valueField', list: numbers })}</div>
          <FiltersEditor filters={h.filters ?? []} columns={columns} onChange={(filters) => set({ filters })} legend="Only rows where…" />
          <label>Compared with
            <select value={h.compare ?? 'sameWeekday'} data-heat-setting="compare" onChange={(e) => set({ compare: e.target.value === 'sameWeekday' ? undefined : (e.target.value as HeatConfig['compare']) })}>
              <option value="sameWeekday">The same weekday in earlier weeks</option><option value="rolling">Every day of the earlier weeks</option><option value="fixed">Fixed amounts</option>
            </select>
          </label>
          {h.compare === 'fixed' ? (
            <div className="frow">
              <label>Lowest<input type="number" step="any" value={h.min ?? ''} placeholder="0" onChange={(e) => set({ min: e.target.value === '' ? undefined : +e.target.value })} /></label>
              <label>Highest<input type="number" step="any" value={h.max ?? ''} onChange={(e) => set({ max: e.target.value === '' ? undefined : +e.target.value })} />{!((h.max ?? 0) > (h.min ?? 0)) && <small className="ss-err">Must be more than the lowest.</small>}</label>
            </div>
          ) : (
            <label>How many weeks back<input type="number" min={2} max={HEAT_WINDOW_MAX} value={h.window ?? ''} placeholder={String(HEAT_WINDOW)} onChange={(e) => set({ window: e.target.value === '' ? undefined : Math.max(2, Math.min(HEAT_WINDOW_MAX, Math.round(+e.target.value) || HEAT_WINDOW)) })} /><small>The middle one of those days is “usual”, so one very good or bad day does not move it.</small></label>
          )}
          <div className="frow">
            <label>Colours
              <select value={h.scale ?? 'redGreen'} data-heat-setting="scale" onChange={(e) => set({ scale: e.target.value === 'blueOrange' ? 'blueOrange' : undefined })}>
                <option value="redGreen">Red to green</option><option value="blueOrange">Orange to blue (easier for colour-blind people)</option>
              </select>
            </label>
            <label>It is good when it is
              <select value={h.goodWhen ?? 'up'} onChange={(e) => set({ goodWhen: e.target.value === 'down' ? 'down' : undefined })}><option value="up">high</option><option value="down">low (costs)</option></select>
            </label>
          </div>
          <ul className="heat-legend">{heatLegend(h).map((l) => <li key={l.step} title={l.detail || undefined}><i className={`${scale}${heatShade(h, l.step)}`} />{l.label}</li>)}</ul>
          <div className="frow">
            <label>Written as
              <select value={h.format ?? 'number'} data-heat-setting="format" onChange={(e) => set({ format: e.target.value === 'number' ? undefined : (e.target.value as HeatConfig['format']) })}>
                <option value="number">Number</option><option value="currency">Money</option><option value="percent">Percent</option><option value="compact">Short (1.2K)</option>
              </select>
            </label>
            <label>Decimals<input type="number" min={0} max={4} value={h.decimals ?? ''} placeholder="auto" onChange={(e) => set({ decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(4, +e.target.value)) })} /></label>
          </div>
          {h.format === 'currency' && (
            <div className="frow">
              <label>Currency
                <select value={h.currency ?? 'EUR'} onChange={(e) => set({ currency: e.target.value as HeatConfig['currency'] })}><option value="EUR">Euro (€)</option><option value="GBP">Pound (£)</option><option value="USD">US dollar ($)</option><option value="auto">The currency of the rows</option></select>
              </label>
              {h.currency === 'auto' && <label>Field with it<select value={h.currencyField ?? ''} onChange={(e) => set({ currencyField: e.target.value || undefined })}><option value="">Currency</option>{columns.filter((c) => !c.pk).map((c) => <option key={c.title}>{c.title}</option>)}</select></label>}
            </div>
          )}
          <label>Text in a day<input value={h.label ?? ''} placeholder="{value}" onChange={(e) => set({ label: e.target.value || undefined })} /><small><code>{'{value}'}</code> the number, <code>{'{usual}'}</code> what is usual, <code>{'{change}'}</code> the difference, or any field of the table.</small></label>
          <label>Smaller line under it<input value={h.sublabel ?? ''} placeholder="e.g. {Orders} orders" onChange={(e) => set({ sublabel: e.target.value || undefined })} /></label>
          {popupViews.length > 0 && <label>Clicking a day opens<select value={h.recordViewId ?? ''} onChange={(e) => set({ recordViewId: e.target.value || undefined })}><option value="">All fields of its record</option>{popupViews.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
        </>
      )}
      <label>Week starts on<select value={cal.weekStart ?? 1} onChange={(e) => setCal({ weekStart: +e.target.value as 0 | 1 })}><option value={1}>Monday</option><option value={0}>Sunday</option></select></label>
      <label className="check"><input type="checkbox" checked={cal.showWeekends ?? true} onChange={(e) => setCal({ showWeekends: e.target.checked })} />Show weekends</label>
      <label className="check"><input type="checkbox" checked={cal.legend ?? true} onChange={(e) => setCal({ legend: e.target.checked })} />Show what the colours mean</label>
    </div>
  )
}
