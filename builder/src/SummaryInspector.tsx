import { useEffect, useRef, useState } from 'react'
import { getConnections } from './api'
import type { ConnInfo } from './api'
import { DateScopeControl } from './DateScopeInspector'
import { getColumns } from './nocodb'
import { FigureCard, newFigure } from './SuperSumInspector'
import { starterTemplate, templateProblems } from './summary-core'
import { isRealDateField } from './timechart-core'
import type { Block, ColumnMeta, SummaryConfig, SummaryFigure } from './types'

const PIECES: { word: string; label: string; help: string }[] = [
  { word: 'value', label: 'number', help: 'the number itself' }, { word: 'dir', label: 'up / down', help: '“up”, “down” or “flat”' },
  { word: 'pct', label: '% change', help: 'how much it changed, in percent' }, { word: 'change', label: 'change', help: 'how much it changed, as an amount' }, { word: 'prev', label: 'before', help: 'the number in the earlier days' },
]
/** Settings of a summary: its figures, and the sentence with the figures marked in it. */
export function SummaryInspector({ block, onChange, pageHasRange }: { block: Block; onChange: (b: Block) => void; pageHasRange: boolean }) {
  const [conns, setConns] = useState<ConnInfo[]>([]), [fields, setFields] = useState<ColumnMeta[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c: SummaryConfig = block.config.summary ?? { figures: [] }, figs = c.figures, box = useRef<HTMLTextAreaElement>(null)
  const set = (p: Partial<SummaryConfig>) => onChange({ ...block, config: { ...block.config, summary: { ...c, ...p } } })
  const upd = (id: string, p: Partial<SummaryFigure>) => set({ figures: figs.map((f) => (f.id === id ? { ...f, ...p } : f)) })
  const key = JSON.stringify([...new Set(figs.filter((f) => f.tableId).map((f) => JSON.stringify([f.connectionId ?? '', f.tableId])))])
  useEffect(() => {
    let on = true
    Promise.all((JSON.parse(key) as string[]).map((t) => { const [conn, table] = JSON.parse(t) as [string, string]; return getColumns(table, conn || undefined).catch(() => [] as ColumnMeta[]) }))
      .then((all) => { if (on) setFields([...new Map(all.flat().map((x) => [x.title + '|' + isRealDateField(x), x])).values()]) })
    return () => { on = false }
  }, [key])
  const insert = (t: string) => {
    const el = box.current, cur = c.template ?? '', a = el?.selectionStart ?? cur.length, b = el?.selectionEnd ?? cur.length
    set({ template: cur.slice(0, a) + t + cur.slice(b) })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + t.length, a + t.length) })
  }
  const problems = templateProblems(c.template ?? '', figs)
  return (
    <>
      <small className="hint">A sentence written from real numbers. You write the words and mark where the numbers go; nothing is made up.</small>
      <details className="sect" open><summary>1 · Figures{figs.length ? ` (${figs.length})` : ''}</summary>
        <div className="stack">
          {figs.map((f, i) => (
            <div key={f.id} className="sum-fig">
              <FigureCard fig={f} index={i} conns={conns} blockId={block.id} scope={block.config.dateScope} taken={figs.map((x) => x.name)}
                onChange={(n) => upd(f.id, n)}
                onRename={(to) => set({ figures: figs.map((x) => (x.id === f.id ? { ...x, name: to } : x)), template: c.template?.replace(new RegExp(`(\\{\\s*(?:[A-Za-z]+\\s*\\(\\s*)?)${f.name}(?=\\s*[,)}])`, 'g'), (_, a: string) => a + to) })}
                onRemove={() => set({ figures: figs.filter((x) => x.id !== f.id) })} />
              <div className="frow">
                <label>{f.name} is written as
                  <select value={f.format ?? 'number'} onChange={(e) => upd(f.id, { format: e.target.value === 'number' ? undefined : (e.target.value as SummaryFigure['format']), ...(e.target.value === 'currency' && !f.currency ? { currency: 'auto', decimals: f.decimals ?? 0 } : {}) })}>
                    <option value="number">Number</option><option value="currency">Money</option><option value="percent">Percent</option><option value="compact">Short (12.5K)</option>
                  </select>
                </label>
                {f.format === 'currency' && <label>Currency<select value={f.currency ?? 'auto'} onChange={(e) => upd(f.id, { currency: e.target.value as SummaryFigure['currency'] })}><option value="auto">Of the rows</option><option value="EUR">€</option><option value="GBP">£</option><option value="USD">$</option></select></label>}
                <label>Good news is
                  <select value={f.goodWhen ?? ''} onChange={(e) => upd(f.id, { goodWhen: (e.target.value || undefined) as SummaryFigure['goodWhen'] })}><option value="">No colour</option><option value="up">up</option><option value="down">down</option></select>
                </label>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => set({ figures: [...figs, newFigure(figs.map((f) => f.name))] })}>+ Add a figure</button>
        </div>
      </details>
      <details className="sect" open><summary>2 · Dates</summary>
        <div className="stack">
          <DateScopeControl block={block} columns={fields} onChange={onChange} pageHasRange={pageHasRange} />
          <label>Changes are against
            <select value={c.against ?? ''} onChange={(e) => set({ against: (e.target.value || undefined) as 'prev' | undefined })}><option value="">What the page compares with (else the period before)</option><option value="prev">The period before</option><option value="lastYear">The same time last year</option></select>
            <small>Only finished days are compared, with the same number of days on both sides.</small>
          </label>
        </div>
      </details>
      <details className="sect" open><summary>3 · The sentence</summary>
        <div className="stack">
          <textarea ref={box} rows={5} aria-label="The sentence" data-summary-template="" className={problems.length ? 'bad' : ''} value={c.template ?? ''} placeholder="Orders are {dir(orders)} {pct(orders)} on {before}." onChange={(e) => set({ template: e.target.value })} />
          {problems.map((p) => <small key={p} className="ss-err">{p}</small>)}
          {!c.template?.trim() && figs.some((f) => f.tableId) && <button type="button" onClick={() => set({ template: starterTemplate(figs.filter((f) => f.tableId)) })}>Write a first sentence for me</button>}
          {figs.map((f) => <div key={f.id} className="ss-chips" aria-label={`Insert ${f.label || f.name}`}><small>{f.label || f.name}:</small>{PIECES.map((p) => <button type="button" key={p.word} className="ss-chip" title={p.help} onClick={() => insert(p.word === 'value' ? `{${f.name}}` : `{${p.word}(${f.name})}`)}>{p.label}</button>)}</div>)}
          <div className="ss-chips"><small>Dates:</small><button type="button" className="ss-chip" title="“the 7 days before”" onClick={() => insert('{before}')}>compared with</button><button type="button" className="ss-chip" title="“1 Dec to 22 Dec 2026”" onClick={() => insert('{dates}')}>dates</button></div>
          <small className="hint">Your own words for up, down and flat: <code>{'{dir(orders, grew, fell, held steady)}'}</code></small>
        </div>
      </details>
    </>
  )
}
