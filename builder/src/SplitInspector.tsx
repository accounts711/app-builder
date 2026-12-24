import { useMemo, useState } from 'react'
import { readSplit, splitKey, splitKind, splitLines, splitNoun, splitValues, SPLIT_MAX, SPLIT_PARTS } from './breakdown-core'
import { tidy } from './DrillInspector'
import { useSSState } from './SuperSumBlock'
import type { Block, BreakdownConfig, BreakdownPart, ColumnMeta, SuperSumConfig } from './types'

const PART_LABEL: Record<BreakdownPart, string> = { amount: 'Amount', share: 'Share of the total', change: 'Change' }
const SPLITTABLE = ['SingleSelect', 'SingleLineText', 'LinkToAnotherRecord', 'Links', 'Lookup', 'Formula', 'MultiSelect', 'User', 'Checkbox', 'Year', 'Number']
type Item = { value: string; label?: string }

/** "Split by": the number of a super sum listed per department. Amounts beside the values come from the rows the tile has read. */
export function SplitInspector({ block, cfg, fields, pages, onChange }: { block: Block; cfg: SuperSumConfig; fields: ColumnMeta[]; pages: { id: string; name: string }[]; onChange: (b: BreakdownConfig | undefined) => void }) {
  const state = useSSState(block.id), split = useMemo(() => readSplit(cfg), [cfg]), kind = useMemo(() => splitKind(cfg), [cfg])
  const [drag, setDrag] = useState<number>(), [over, setOver] = useState<number>()
  const b = cfg.breakdown, noun = split ? splitNoun(split.by) : 'department'
  const set = (p: Partial<BreakdownConfig>) => onChange(tidy({ ...(b as BreakdownConfig), ...p }))
  const columns = [...new Set(fields.filter((c) => !c.pk && SPLITTABLE.includes(c.uidt)).map((c) => c.title))]
  const rows = state?.rows ?? {}, read = JSON.stringify(Object.entries(rows).map(([k, v]) => [k, v.length]))
  const every = useMemo(() => (split ? splitLines({ ...cfg, breakdown: { by: split.by, show: ['amount'], hideZero: false, sort: 'value' } }, { rows, total: NaN, sign: state?.currency?.sign }) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg, split, read, state?.result])
  const amounts = new Map((every?.lines ?? []).map((l) => [l.key, l.warn ? 'two currencies' : l.amount ?? '']))
  // names as they were typed: the tile trims them, but a space being typed must stay in the box
  const typed = new Map((Array.isArray(b?.items) ? b.items : []).filter((x) => x && typeof x === 'object' && typeof x.label === 'string').map((x) => [splitKey(String(x.value)), x.label] as const).reverse())
  const chosen: Item[] = (split?.items ?? []).map((i) => { const label = typed.get(splitKey(i.value)); return label ? { value: i.value, label } : { value: i.value } }), picking = chosen.length > 0
  const known = split ? [...(every?.lines ?? []).map((l) => l.label), ...splitValues(split.by, rows), ...fields.filter((c) => c.title === split.by).flatMap((c) => (c.options ?? []).map(String))] : []
  const others = [...new Map(known.map((v) => [splitKey(v), v])).values()].filter((v) => !chosen.some((i) => splitKey(i.value) === splitKey(v)))
  const items = (list: Item[]) => set(list.length ? { items: list } : { items: undefined, sort: undefined })
  const move = (from: number, to: number) => { if (to < 0 || to >= chosen.length || from === to) return; const l = [...chosen]; l.splice(to, 0, ...l.splice(from, 1)); onChange(tidy({ ...(b as BreakdownConfig), items: l, sort: 'items' })) }
  const link = (value: string, page: string) => {
    const rest = Object.fromEntries(Object.entries(b?.linkPage ?? {}).filter(([k]) => splitKey(k) !== splitKey(value)))
    const next = page ? { ...rest, [value]: page } : rest
    set({ linkPage: Object.keys(next).length ? next : undefined })
  }
  const linkable = picking ? chosen.map((i) => i.value) : (every?.lines ?? []).map((l) => l.label)
  return (
    <details className="sect" open={!!b} data-split="">
      <summary>Split by{split ? ` · ${split.by}` : ''}</summary>
      <div className="stack">
        <small className="hint">Lists under the number how much each department, shop or channel adds. It uses the rows already read, so nothing more is loaded.</small>
        <label>Column
          <select value={b?.by ?? ''} data-split-setting="by" onChange={(e) => onChange(e.target.value ? tidy({ ...b, by: e.target.value, items: undefined, linkPage: undefined, sort: undefined }) as BreakdownConfig : undefined)}>
            <option value="">— no split —</option>
            {b?.by && !columns.includes(b.by) && <option value={b.by}>{b.by}{fields.length ? ' (not in these tables)' : ''}</option>}
            {columns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        {split && (
          <>
            {every?.problem && <small className="ss-err">{every.problem}</small>}
            {kind !== 'sum' && <small className="hint">This number is not a plain sum, so each line is worked out on its own rows, and there are no shares or bars.</small>}
            <label>Lines
              <select value={picking ? 'pick' : ''} data-split-setting="lines" onChange={(e) => items(e.target.value ? others.map((value) => ({ value })) : [])}>
                <option value="">Every value in the rows</option>
                <option value="pick" disabled={!picking && !others.length}>Only the ones I pick, with my own names</option>
              </select>
            </label>
            {!picking && amounts.size > 0 && <ul className="split-now">{(every?.lines ?? []).slice(0, 12).map((l) => <li key={l.key}><span>{l.label}</span><b>{amounts.get(l.key)}</b></li>)}</ul>}
            {picking && (
              <ul className="split-items" aria-label="Lines, in order">
                {chosen.map((it, i) => (
                  <li key={it.value} className={over === i && drag !== undefined && drag !== i ? 'over' : undefined}
                    onDragOver={(e) => { if (drag === undefined) return; e.preventDefault(); setOver(i) }} onDrop={(e) => { if (drag === undefined) return; e.preventDefault(); e.stopPropagation(); move(drag, i); setDrag(undefined); setOver(undefined) }}>
                    <span className="grip" draggable title="Drag to put it in another place" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.value); setDrag(i) }} onDragEnd={() => { setDrag(undefined); setOver(undefined) }}>⋮⋮</span>
                    <label className="check"><input type="checkbox" checked disabled={chosen.length === 1} onChange={() => items(chosen.filter((_, j) => j !== i))} /><span>{it.value}</span></label>
                    <b>{amounts.get(splitKey(it.value)) ?? ''}</b>
                    <button type="button" aria-label={`Move ${it.value} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
                    <button type="button" aria-label={`Move ${it.value} down`} disabled={i === chosen.length - 1} onClick={() => move(i, i + 1)}>↓</button>
                    <input value={it.label ?? ''} placeholder="Shown as (its own name)" aria-label={`${it.value}: shown as`} onChange={(e) => set({ items: chosen.map((x, j) => (j === i ? { value: x.value, ...(e.target.value ? { label: e.target.value } : {}) } : x)) })} />
                  </li>
                ))}
                {others.map((v) => <li key={'+' + v} className="off"><label className="check"><input type="checkbox" checked={false} onChange={() => items([...chosen, { value: v }])} /><span>{v}</span></label><b>{amounts.get(splitKey(v)) ?? ''}</b></li>)}
              </ul>
            )}
            <label>One line for everything else
              <input value={b?.rest ?? ''} data-split-setting="rest" placeholder="e.g. Everything else" onChange={(e) => set({ rest: e.target.value || undefined })} />
              <small>For rows with no {noun}{picking ? ', or one not ticked above' : ''}. Empty: they are left out{kind === 'sum' ? ', and a small line says how much that is' : ''}.</small>
            </label>
            <fieldset><legend>Each line shows</legend>
              {SPLIT_PARTS.map((p) => {
                const next = SPLIT_PARTS.filter((x) => (x === p ? !split.show.includes(p) : split.show.includes(x)))
                return <label className="check" key={p}><input type="checkbox" checked={split.show.includes(p)} disabled={!next.length} onChange={() => set({ show: next.length === SPLIT_PARTS.length ? undefined : next })} />{PART_LABEL[p]}</label>
              })}
              <label className="check"><input type="checkbox" checked={split.bars} onChange={(e) => set({ bars: e.target.checked ? undefined : false })} />A bar behind it, as long as its share</label>
              {split.show.includes('change') && (!cfg.delta || cfg.delta.against === 'none') && <small className="hint">For the change, first choose what to compare with under “Dates and change”.</small>}
            </fieldset>
            <div className="frow">
              <label style={{ flex: 1.4 }}>Order
                <select value={split.sort} onChange={(e) => set({ sort: e.target.value === 'items' ? 'items' : undefined })}><option value="value">Largest first</option><option value="items">{picking ? 'As listed above' : 'As found in the rows'}</option></select>
              </label>
              <label style={{ flex: 1 }}>Lines before “Show all”
                <input type="number" min={1} max={50} value={b?.max ?? ''} placeholder={String(SPLIT_MAX)} onChange={(e) => set({ max: e.target.value === '' ? undefined : Math.max(1, Math.min(50, Math.round(+e.target.value) || SPLIT_MAX)) })} />
              </label>
            </div>
            <label className="check"><input type="checkbox" checked={split.hideZero} onChange={(e) => set({ hideZero: e.target.checked ? undefined : false })} />Leave out lines that are 0 now and before</label>
            {linkable.length > 0 && pages.length > 1 && (
              <details className="ss-help"><summary>Open a page when a line is clicked{split.pages.size ? ` (${split.pages.size})` : ''}</summary>
                <div className="stack">
                  {linkable.map((v) => <label key={v}>{v}<select value={split.pages.get(splitKey(v)) ?? ''} onChange={(e) => link(v, e.target.value)}><option value="">— the rows behind it —</option>{pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}
                  <small>It opens on the same dates. Without a page, a click lists the rows behind the line, when “Rows behind a tile” is set up.</small>
                </div>
              </details>
            )}
          </>
        )}
      </div>
    </details>
  )
}
