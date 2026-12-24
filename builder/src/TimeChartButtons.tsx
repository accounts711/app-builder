import { useState } from 'react'
import { departmentsOf, distinctValues, MAX_GROUPS, MAX_GROUPS_MOST, ORDER_OPTIONS, SHARED_NAME, splitOptions, valueIn } from './timechart-core'
import type { ChartModel, FieldMap, TcFull, TcOrder } from './timechart-core'
import type { NcRecord } from './types'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const without = <T,>(map: Record<string, T> | undefined, name: string) => Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => !same(k, name)))
const count = (n: number, from: number) => Array.from({ length: n - from + 1 }, (_, i) => i + from)
const orNone = <T extends object>(x: T): T | undefined => (Object.keys(x).length ? x : undefined)

/** Every value the chart is split by: from the rows it has read, or its field map. '' = rows with nothing in that field. */
function valuesOf(c: TcFull, fm: FieldMap, rows: Record<string, NcRecord[] | undefined> | undefined): string[] {
  const field = c.splitBy.startsWith('field:') ? c.splitBy.slice(6) : ''
  const found = field ? c.sources.flatMap((s) => distinctValues(rows?.[s.id] ?? [], field).map(([v]) => String(v ?? ''))) : c.splitBy === 'department' ? departmentsOf(fm, c.sources, rows).map((d) => d.name) : fm.common.find((x) => x.key === c.splitBy)?.values ?? []
  const out: string[] = []
  for (const v of [...found.map((x) => (x.trim() ? x : '')), ...(c.splitExclude ?? []), ...Object.keys(c.labels ?? {})]) if (!out.some((x) => same(x, v))) out.push(v)
  return out.sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b, 'en', { numeric: true })))
}

/** "Department buttons": which lines there are, what they are called, their colours and the order of their buttons. */
export function DepartmentButtons({ c, fm, rows, model, set, colours, onColours, pages }: {
  c: TcFull; fm: FieldMap; rows?: Record<string, NcRecord[] | undefined>; model: ChartModel; set: (p: Partial<TcFull>) => void
  colours?: Record<string, string>; onColours?: (c: Record<string, string> | undefined) => void; pages: { id: string; name: string }[]
}) {
  const values = valuesOf(c, fm, rows), out = c.splitExclude ?? [], isOut = (v: string) => out.some((x) => same(x, v))
  const by = splitOptions(fm, c).find((o) => o.value === c.splitBy)?.label ?? 'the field'
  const mine = (v: string) => Object.entries(colours ?? {}).find(([k]) => same(k, v))?.[1], drawn = (v: string) => model.lines.find((L) => same(L.raw ?? L.name, v))?.color
  const colour = (v: string, hex?: string) => onColours?.(orNone({ ...without(colours, v), ...(hex ? { [v]: hex } : {}) }))
  const left = values.filter((v) => v && !isOut(v)), n = left.length, [open, setOpen] = useState(() => !!(c.maxGroups || c.splitExclude || c.labels || c.legendOrder || c.startShown))   // only how it starts: emptying a box must not fold it away
  const unset = left.filter((v) => !mine(v) && /^#/.test(drawn(v) ?? ''))
  return (
    <details className="sect tc-buttons" data-chart-buttons="" open={open} onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open) }}>
      <summary>Department buttons</summary>
      <div className="stack">
        <label className="fld"><span>Most department lines before “Other”</span>
          <select data-chart-setting="maxGroups" aria-label="Most department lines before “Other”" value={c.maxGroups ?? MAX_GROUPS} onChange={(e) => set({ maxGroups: +e.target.value === MAX_GROUPS ? undefined : +e.target.value })}>
            {count(MAX_GROUPS_MOST, 2).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <small>The smallest ones after that go together in “Other”. People can tap “Other” to see them.{n ? ` There are ${n} now.` : ''}</small>
        </label>
        <label className="fld"><span>Order of the buttons</span>
          <select data-chart-setting="legendOrder" aria-label="Order of the buttons" value={c.legendOrder ?? 'fixed'} onChange={(e) => set({ legendOrder: e.target.value === 'fixed' ? undefined : e.target.value as TcOrder })}>{ORDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <small>How the buttons above the chart are lined up. People can change it for themselves.</small>
        </label>
        <label className="fld"><span>Start with</span>
          <select data-chart-setting="startShown" aria-label="Start with" value={c.startShown ?? ''} onChange={(e) => set({ startShown: e.target.value ? +e.target.value : undefined })}>
            <option value="">All of them shown</option>{count(MAX_GROUPS_MOST, 1).map((x) => <option key={x} value={x}>{x === 1 ? 'Only the biggest one' : `Only the biggest ${x}`}</option>)}
          </select>
          <small>A calmer chart to begin with. The others are one tap away.</small>
        </label>
        {pages.length > 1 && <label className="fld"><span>“See the rows” opens</span>
          <select data-chart-setting="linkPage" aria-label="“See the rows” opens" value={typeof c.linkPage === 'object' ? '*' : c.linkPage ?? ''} onChange={(e) => { if (e.target.value !== '*') set({ linkPage: e.target.value || undefined }) }}>
            <option value="">A list of the rows, when that is set up</option>{typeof c.linkPage === 'object' && <option value="*">A page for each department</option>}
            {typeof c.linkPage === 'string' && !pages.some((p) => p.id === c.linkPage) && <option value={c.linkPage}>(a page that is gone)</option>}{pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <small>The page opens on the week that was tapped, and on that department when it is a column of the table.</small>
        </label>}
        {values.length ? (
          <div className="tc-vals" role="group" aria-label={`Values of ${by}`}>
            <p className="hint">Give long names a short one. Tick “Isn’t a department” for things like shared costs: they become one dotted grey line, “{SHARED_NAME}”, and still count in the total. A colour is the same on every chart of the app.</p>
            {values.map((v) => {
              const name = v || 'Rows with no name'
              return (
                <div key={v} className="tc-val" data-split-value={v}>
                  <b>{name}</b>
                  {v && !isOut(v) && <div className="frow">
                    <label className="fld"><span>Short name</span><input data-value-setting="label" aria-label={`Short name for ${name}`} value={valueIn(c.labels, v) ?? ''} placeholder={v} onChange={(e) => set({ labels: orNone({ ...without(c.labels, v), ...(e.target.value ? { [v]: e.target.value } : {}) }) })} /></label>
                    {onColours && <label className="fld col"><span>Colour</span><input type="color" data-value-setting="colour" aria-label={`Colour of ${name}`} value={mine(v) ?? (/^#/.test(drawn(v) ?? '') ? drawn(v) : '#7b8496')} onChange={(e) => colour(v, e.target.value)} /></label>}
                    {onColours && mine(v) && <button type="button" className="mini" aria-label={`Automatic colour for ${name}`} title="Back to the automatic colour" onClick={() => colour(v)}>✕</button>}
                  </div>}
                  <label className="check"><input type="checkbox" data-value-setting="exclude" checked={isOut(v)} onChange={(e) => set({ splitExclude: ((l) => (l.length ? l : undefined))(e.target.checked ? [...out, v] : out.filter((x) => !same(x, v))) })} /><span>Isn’t a department</span></label>
                </div>
              )
            })}
            {onColours && unset.length > 0 && <button type="button" className="mini" data-chart-action="keep-colours" onClick={() => onColours({ ...colours, ...Object.fromEntries(unset.map((v) => [v, drawn(v)!])) })}>Use these colours on every chart</button>}
          </div>
        ) : <p className="hint">The names appear here when the chart has read its rows.</p>}
      </div>
    </details>
  )
}
