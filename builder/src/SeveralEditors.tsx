// The editors of a value that holds several things at once: ticks for a field with several choices, and the records a link field with
// several links points at. Nothing is changed until Save, and what was linked already stays unless its cross is pressed.
import { useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { linkOptions } from './api'
import { Choices } from './Choices'
import { EditCtx } from './editing'
import { linkTitle } from './form-core'
import { Loading } from './Loading'
import { getColumns, getLinked } from './nocodb'
import { Sheet } from './Sheet'
import { choicesOf } from './touch-edit-core'
import { solid } from './select-colors'
import type { Block, ColumnMeta, NcRecord } from './types'

type Done = (v?: { v: unknown }) => void
/** In a cell or a popup with a mouse: a box with Cancel and Save under it. Esc gives up. */
function CellBox({ onSave, onCancel, disabled, children }: { onSave: () => void; onCancel: () => void; disabled?: boolean; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [onCancel])
  return (
    <div className="cell-upl" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
      <div className="cell-row"><button type="button" onClick={onCancel}>Cancel</button><button type="button" className="primary" disabled={disabled} onClick={onSave}>Save</button></div>
    </div>
  )
}

/** Ticks for a field that can hold several choices, saved together. `touch`: in a sheet, for a finger. */
export function MultiEditor({ col, value, title, touch, onDone }: { col: ColumnMeta; value: unknown; title: string; touch?: boolean; onDone: Done }) {
  const [start] = useState(() => choicesOf(value))
  const [on, setOn] = useState(start)
  const all = [...(col.options ?? []), ...start.filter((x) => !col.options?.includes(x))]
  const list = all.filter((x) => on.includes(x))
  const save = () => onDone(list.length !== start.length || list.some((x) => !start.includes(x)) ? { v: list.join(',') || null } : undefined)
  const ticks = <Choices multi label={title} picked={on} options={all.map((o) => ({ value: o, label: o, color: solid(col.colors?.[o])?.bg }))} onPick={(o) => setOn(on.includes(o) ? on.filter((x) => x !== o) : [...on, o])} />
  if (!touch) return <CellBox onSave={save} onCancel={() => onDone()}>{ticks}</CellBox>
  return (
    <Sheet kind="choose" className="touch-ed choices" title={title} sub="Tap all that apply" onClose={() => onDone()}
      footer={<><button type="button" onClick={() => onDone()}>Cancel</button><button type="button" className="primary" onClick={save}>Save</button></>}>{ticks}</Sheet>
  )
}

/** Can this link field hold several records? (Then it has the editor below instead of a list to choose one from.) */
export const holdsMany = (col: ColumnMeta) => col.linkType === 'mm' || col.linkType === 'hm'
const MOST = 200
interface Linked { key: string; title: string }

/** The records a link field with several links points at: each with a cross, and a search to add more. */
export function LinksEditor({ col, row, title, block, sourceId, touch, onDone }: { col: ColumnMeta; row: NcRecord; title: string; block: Block; sourceId?: string; touch?: boolean; onDone: Done }) {
  const { appId } = useContext(EditCtx)
  const [now, setNow] = useState<Linked[]>(), [off, setOff] = useState<string[]>([]), [add, setAdd] = useState<Linked[]>([])
  const [q, setQ] = useState(''), [got, setGot] = useState<{ options: Linked[]; more: boolean }>(), [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    const read = async () => {
      const [mine, theirs] = await Promise.all([getColumns(block.tableId ?? '', block.connectionId), col.linkTo ? getColumns(col.linkTo, block.connectionId).catch(() => []) : []])
      const key = row[mine.find((c) => c.pk)?.title ?? 'Id'], pk = theirs.find((c) => c.pk)?.title ?? 'Id'
      return (await getLinked(block.tableId ?? '', col.id ?? '', key, { limit: MOST, conn: block.connectionId })).map((r) => ({ key: String(r[pk] ?? r.Id ?? r.id), title: linkTitle(r) }))
    }
    read().then((l) => { if (on) setNow(l) }, (e: Error) => { if (on) setErr(e.message || 'Could not load the linked records.') })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.tableId, block.connectionId, col.id, col.linkTo])
  useEffect(() => {
    let on = true
    const t = window.setTimeout(() => {
      linkOptions(appId, block, col.title, q, sourceId ? { id: sourceId } : undefined).then((r) => { if (on) { setGot(r); setErr('') } }, (e: Error) => { if (on) setErr(e.message || 'Could not load the records.') })
    }, q ? 250 : 0)
    return () => { on = false; window.clearTimeout(t) }
  }, [q, appId, block, col.title, sourceId])

  const changed = add.length > 0 || off.length > 0
  const save = () => onDone(changed ? { v: { add: add.map((x) => x.key), remove: off } } : undefined)
  const chips = [...(now ?? []).filter((x) => !off.includes(x.key)), ...add]
  const left = (got?.options ?? []).filter((o) => !chips.some((x) => x.key === o.key))
  const take = (o: Linked) => (off.includes(o.key) ? setOff(off.filter((k) => k !== o.key)) : setAdd([...add, o]))
  const drop = (o: Linked) => (add.some((x) => x.key === o.key) ? setAdd(add.filter((x) => x.key !== o.key)) : setOff([...off, o.key]))
  const body = <>
    <div className="link-chips several" aria-label={`Linked in ${title}`}>
      {!now && !err ? <Loading inline>Loading…</Loading> : !chips.length ? <span className="hint">Nothing linked.</span> : chips.map((x) => <button key={x.key} type="button" className="link-chip" aria-label={`Take off ${x.title || `record ${x.key}`}`} title="Take off" disabled={!now} onClick={() => drop(x)}>{x.title || `Record ${x.key}`} ✕</button>)}
      {now && now.length >= MOST && <small className="hint">The first {MOST} are shown.</small>}
    </div>
    <input type="search" className={touch ? 'te-find' : undefined} placeholder="Search to add" aria-label="Search the records to add" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className={touch ? 'te-rows' : 'linkpick-list'}>
      {left.map((o) => <button key={o.key} type="button" className={touch ? 'te-row' : undefined} disabled={!now} onClick={() => take(o)}><span>+ {o.title || `Record ${o.key}`}</span></button>)}
    </div>
    <p className="hint" role="status">{err || (!got ? <Loading inline>Looking…</Loading> : !left.length ? (q ? 'Nothing else matches.' : 'No more records to add.') : got.more ? 'There are more: type to narrow them down.' : '')}</p>
  </>
  if (!touch) return <CellBox onSave={save} onCancel={() => onDone()} disabled={!changed}>{body}</CellBox>
  return (
    <Sheet className="touch-ed" title={title} sub="Those already linked stay, unless you take them off" onClose={() => onDone()}
      footer={<><button type="button" onClick={() => onDone()}>Cancel</button><button type="button" className="primary" disabled={!changed} onClick={save}>Save</button></>}>{body}</Sheet>
  )
}
