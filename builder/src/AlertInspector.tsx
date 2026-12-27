import { useEffect, useState } from 'react'
import { alertProblems, COUNT_LABELS } from './alert-core'
import { getConnections } from './api'
import type { ConnInfo } from './api'
import { DateScopeControl } from './DateScopeInspector'
import { getColumns } from './nocodb'
import { FigureCard, newFigure } from './SuperSumInspector'
import type { AlertConfig, AlertTest, Block, ColumnMeta, SSFigure } from './types'

function Test({ t, figs, onChange, onRemove }: { t: AlertTest; figs: SSFigure[]; onChange: (t: AlertTest) => void; onRemove: () => void }) {
  return (
    <div className="frow">
      <select value={t.figure} aria-label="Figure" onChange={(e) => onChange({ ...t, figure: e.target.value })}>
        {!figs.some((f) => f.name === t.figure) && <option value={t.figure}>{t.figure || 'figure…'}</option>}
        {figs.map((f) => <option key={f.id} value={f.name}>{f.label || f.name}</option>)}
      </select>
      <select value={t.count} aria-label="Compared how" onChange={(e) => onChange({ ...t, count: e.target.value as AlertTest['count'] })}>{Object.entries(COUNT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <input type="number" step="any" aria-label="Number" value={t.value} onChange={(e) => onChange({ ...t, value: Number(e.target.value) })} />
      <button type="button" className="x" aria-label="Remove" onClick={onRemove}>✕</button>
    </div>
  )
}

/** Settings of an alert: its figures, when it shows, and what it says. */
export function AlertInspector({ block, onChange, pageHasRange }: { block: Block; onChange: (b: Block) => void; pageHasRange: boolean }) {
  const [conns, setConns] = useState<ConnInfo[]>([]), [fields, setFields] = useState<ColumnMeta[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c: AlertConfig = block.config.alert ?? { figures: [], showWhen: [] }, figs = c.figures, texts = c.texts ?? []
  const set = (p: Partial<AlertConfig>) => onChange({ ...block, config: { ...block.config, alert: { ...c, ...p } } })
  const key = JSON.stringify([...new Set(figs.filter((f) => f.tableId).map((f) => JSON.stringify([f.connectionId ?? '', f.tableId])))])
  useEffect(() => {
    let on = true
    Promise.all((JSON.parse(key) as string[]).map((t) => { const [conn, table] = JSON.parse(t) as [string, string]; return getColumns(table, conn || undefined).catch(() => [] as ColumnMeta[]) }))
      .then((all) => { if (on) setFields([...new Map(all.flat().map((x) => [x.title, x])).values()]) })
    return () => { on = false }
  }, [key])
  const rename = (from: string, to: string) => {
    const words = (t?: string) => t?.replace(new RegExp(`\\{\\s*${from}\\s*\\}`, 'gi'), `{${to}}`), test = (t: AlertTest) => (t.figure === from ? { ...t, figure: to } : t)
    set({ figures: figs.map((f) => (f.name === from ? { ...f, name: to } : f)), showWhen: c.showWhen.map(test), template: words(c.template), ...(c.texts ? { texts: texts.map((x) => ({ when: test(x.when), template: words(x.template) ?? '' })) } : {}) })
  }
  const add = (): AlertTest => ({ figure: figs[0]?.name ?? '', count: 'gt', value: 0 }), problems = alertProblems(c)
  return (
    <>
      <small className="hint">A banner people see only when it matters. When a figure can’t be read, the banner says so.</small>
      <details className="sect" open><summary>1 · Figures{figs.length ? ` (${figs.length})` : ''}</summary>
        <div className="stack">
          {figs.map((f, i) => <FigureCard key={f.id} fig={f} index={i} conns={conns} blockId={block.id} scope={block.config.dateScope} taken={figs.map((x) => x.name)}
            onChange={(n) => set({ figures: figs.map((x) => (x.id === f.id ? n : x)) })} onRename={(to) => rename(f.name, to)} onRemove={() => set({ figures: figs.filter((x) => x.id !== f.id) })} />)}
          <button type="button" onClick={() => { const f: SSFigure = { ...newFigure(figs.map((x) => x.name)), agg: 'count' }; set({ figures: [...figs, f], ...(c.showWhen.length ? {} : { showWhen: [{ figure: f.name, count: 'gt', value: 0 }] }) }) }}>+ Add a figure</button>
          <DateScopeControl block={block} columns={fields} onChange={onChange} pageHasRange={pageHasRange} />
        </div>
      </details>
      <details className="sect" open><summary>2 · When it shows</summary>
        <div className="stack">
          {c.showWhen.map((t, i) => <Test key={i} t={t} figs={figs} onChange={(n) => set({ showWhen: c.showWhen.map((x, j) => (j === i ? n : x)) })} onRemove={() => set({ showWhen: c.showWhen.filter((_, j) => j !== i) })} />)}
          <button type="button" onClick={() => set({ showWhen: [...c.showWhen, add()] })}>+ Add a condition</button>
          {c.showWhen.length > 1 && <label>Shown when<select value={c.match ?? 'any'} onChange={(e) => set({ match: e.target.value === 'all' ? 'all' : undefined })}><option value="any">any one of these is true</option><option value="all">all of these are true</option></select></label>}
        </div>
      </details>
      <details className="sect" open><summary>3 · What it says</summary>
        <div className="stack">
          <label>Words<textarea rows={2} value={c.template ?? ''} placeholder="Closed today, but {people} people are booked" onChange={(e) => set({ template: e.target.value })} /></label>
          {figs.length > 0 && <small className="hint">Put a figure in with its name: {figs.map((f) => <code key={f.id}>{`{${f.name}}`} </code>)}</small>}
          {texts.map((x, i) => (
            <fieldset key={i}><legend>Other words when</legend>
              <Test t={x.when} figs={figs} onChange={(when) => set({ texts: texts.map((y, j) => (j === i ? { ...y, when } : y)) })} onRemove={() => set({ texts: texts.length > 1 ? texts.filter((_, j) => j !== i) : undefined })} />
              <textarea rows={2} aria-label="Other words" value={x.template} onChange={(e) => set({ texts: texts.map((y, j) => (j === i ? { ...y, template: e.target.value } : y)) })} />
            </fieldset>
          ))}
          <button type="button" onClick={() => set({ texts: [...texts, { when: add(), template: '' }] })}>+ Other words for a case</button>
          <label>Colour<select value={c.tone ?? 'danger'} onChange={(e) => set({ tone: e.target.value as AlertConfig['tone'] })}><option value="danger">Red</option><option value="warning">Orange</option><option value="info">Blue</option><option value="success">Green</option></select></label>
          {problems.map((p) => <small key={p} className="ss-err">{p}</small>)}
        </div>
      </details>
    </>
  )
}
