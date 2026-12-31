// "Related records" in a popup (a small table of the rows of another table that belong to this record), the records of a link
// field as clickable chips, and the popup that opens on top when one of them is clicked.
import { Loading, Skeleton } from './Loading'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { askConfirm } from './dialogs'
import { runListAction, updateRelatedRecord } from './api'
import { notSaved, useSaving } from './saving'
import { cellId, heldValue, holdCell, shownValue } from './saving-core'
import { ConnContext, Thumbs, attachments, pictureItems } from './attachments'
import { cellText, showText } from './data'
import { CellEditor, EditCtx, QuickSelect, TouchEditor, clickFor, editClickOf, editKind, editTip, isEditableType, isTicked } from './editing'
import { FiltersEditor } from './FilterEditor'
import { LINKABLE_TYPES } from './link-core'
import { notify } from './n8n'
import { isSlim, WAITING } from './grid-fields'
import { getColumns, getLinked, getRecord } from './nocodb'
import { RecordSheet, RecordView, linkText, saidValue } from './RecordView'
import { RELATED_LIMIT, cleanPaths, isLinkCol, loadRelated, pathTables } from './related-core'
import type { Related, RelatedRow } from './related-core'
import { actionState, tooEarly } from './relatedlist-core'
import { filterMatches } from './filter-core'
import { headingText, sectionsOf } from './heading-core'
import { linesOf, wordsOf } from './card-core'
import './css/cards.css'
import { ListActionSettings } from './ListActionSettings'
import { oneTap, SAME } from './one-tap'
import { useTouch } from './touch'
import type { Block, ColumnMeta, EditClick, NcRecord, PopupView, RecordItem, RecordLayout, RelatedHop, RelatedSetup } from './types'
import { saved, savedText } from './undo'

/** The app's saved popup layouts, for rows and chips that open a record on top. */
export const PopupViewsCtx = createContext<PopupView[]>([])
/**
 * Where a popup's edits go and whether this person may edit in it. A "Related records" list lets people change the fields it
 * allows (e.g. Checked In) only where they may edit the popup it is in; the server checks it all again.
 */
export const RelatedEditCtx = createContext<{ blockId?: string; sourceId?: string; allowed?: boolean }>({})

const columnsOf = (conn?: string) => (t: string) => getColumns(t, conn)

/** A value in the list: linked records by name, dates with times written out, ticks as ✓, pictures and web links as small
 * pictures and link chips (which open only themselves, not the row). */
function cellOf(v: unknown, col?: ColumnMeta, conn?: string): ReactNode {
  if (col?.uidt === 'Checkbox') return v === true || v === 1 || v === 'true' ? '✓' : ''
  // Only by the field's type: a linked record that happens to have a "url" field must still show by name, not as a file.
  const pics = col?.uidt === 'Attachment' ? attachments(v, conn) : col && LINKABLE_TYPES.has(col.uidt) ? pictureItems(v, conn) : []
  if (pics.length) return <Thumbs items={pics} size="small" />
  if (Array.isArray(v) || (v && typeof v === 'object')) return linkText(v)
  return showText(v, col)
}

/** The popups open on top, newest last: only the top one answers the keyboard. */
const layers: object[] = []

/**
 * A record of another table in a popup on top of this one: its saved popup layout if one is chosen, else all its fields. The
 * record is read fresh (rows in a list carry only the fields shown). Read only: buttons and editing stay in that table's own
 * pages, and lists inside it cannot be changed. It is drawn at the end of the page (a portal), and clicks and keys in it never
 * reach the popup underneath (which would otherwise start editing a value, or step to the next record).
 */
export function StackedRecord({ tableId, recordKey, viewId, onClose }: { tableId: string; recordKey: unknown; viewId?: string; onClose: () => void }) {
  const conn = useContext(ConnContext)
  const views = useContext(PopupViewsCtx)
  const [state, setState] = useState<{ row?: NcRecord; cols?: ColumnMeta[]; err?: string }>({})
  useEffect(() => {
    let on = true
    setState({})
    Promise.all([getColumns(tableId, conn), getRecord(tableId, recordKey, conn)])
      .then(([cols, row]) => on && setState({ cols, row }))
      .catch((e: Error) => on && setState({ err: /403|access/i.test(e.message) ? 'You cannot open these records here.' : e.message }))
    return () => { on = false }
  }, [tableId, recordKey, conn])
  const close = useRef(onClose)
  close.current = onClose
  const touch = useTouch()
  useEffect(() => {
    if (touch) return   // the panel for a finger has its own keys
    const me = {}
    layers.push(me)
    const k = (e: KeyboardEvent) => {
      if (layers[layers.length - 1] !== me || document.querySelector('.lightbox')) return // a picture viewer or a higher popup answers first
      if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close.current() }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopImmediatePropagation() // not "next record" in the popup underneath
    }
    window.addEventListener('keydown', k, true)
    return () => { window.removeEventListener('keydown', k, true); layers.splice(layers.indexOf(me), 1) }
  }, [touch])
  const view = viewId ? views.find((v) => v.id === viewId) : undefined
  const layout: RecordLayout | undefined = view?.layout
  const block: Block = { id: `rel-${tableId}`, type: 'grid', title: '', span: 12, tableId, connectionId: conn, config: { actions: [] } }
  const stop = (e: SyntheticEvent) => e.stopPropagation()
  // drawn inside the app's themed frame (its colours, fonts and dark mode), at its end
  const anchor = useRef<HTMLSpanElement>(null)
  const [host, setHost] = useState<Element>()
  useLayoutEffect(() => setHost(anchor.current?.closest('.themed') ?? document.body), [])
  if (touch) {
    return (
      <RelatedEditCtx.Provider value={{}}>
        <RecordSheet className="stacked" row={state.cols && state.row} cols={state.cols} layout={layout ?? { titleField: state.cols?.find((c) => !c.pk && !c.system && !['CreatedTime', 'LastModifiedTime'].includes(c.uidt))?.title }} block={block} onClose={onClose}
          note={state.err ? <span className="err">{state.err}</span> : state.row ? undefined : <Skeleton kind="list" say="Loading the record…" />} />
      </RelatedEditCtx.Provider>
    )
  }
  if (!host) return <span ref={anchor} hidden />
  return createPortal(
    <div className="modal-bg stacked" onClick={(e) => { e.stopPropagation(); onClose() }} onDoubleClick={stop} onKeyDown={stop} onPointerDown={stop}>
      <div className="modal" onClick={stop}>
        <RelatedEditCtx.Provider value={{}}>
          {state.err ? (
            <><header><b>Record</b><button type="button" onClick={onClose} aria-label="Close">✕</button></header><p className="err">{state.err}</p></>
          ) : !state.row || !state.cols ? (
            <><header><b>Record</b><button type="button" onClick={onClose} aria-label="Close">✕</button></header><Skeleton kind="list" say="Loading the record…" /></>
          ) : (
            <RecordView row={state.row} cols={state.cols} layout={layout ?? { titleField: state.cols.find((c) => !c.pk && !c.system && !['CreatedTime', 'LastModifiedTime'].includes(c.uidt))?.title }} block={block} onClose={onClose} />
          )}
        </RelatedEditCtx.Provider>
      </div>
    </div>,
    host,
  )
}

/**
 * A link field's records as chips (NocoDB gives a "many" link as a count): their names, read when the popup opens. A click opens
 * the record on top. A link to one record shows its name straight away.
 */
export function LinkChips({ row, col, block }: { row: NcRecord; col: ColumnMeta; block?: Block }) {
  const conn = useContext(ConnContext)
  const v = row[col.title]
  const tableId = block?.tableId
  const [cols, setCols] = useState<ColumnMeta[]>()
  const pkField = cols?.find((c) => c.pk)?.title
  useEffect(() => { if (tableId) getColumns(tableId, conn).then(setCols, () => setCols([])) }, [tableId, conn])
  const parentKey = pkField ? row[pkField] : undefined
  const given = Array.isArray(v) ? (v as unknown[]) : v && typeof v === 'object' ? [v] : undefined
  const count = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined
  const [list, setList] = useState<NcRecord[]>()
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<unknown>()
  // the linked table's key field (when this person may read that table; else NocoDB's usual Id / id)
  const [targetPk, setTargetPk] = useState<string>()
  useEffect(() => { setTargetPk(undefined); if (col.linkTo) getColumns(col.linkTo, conn).then((c) => setTargetPk(c.find((x) => x.pk)?.title), () => {}) }, [col.linkTo, conn])
  useEffect(() => {
    setList(undefined); setErr('')
    if (given || !count || !tableId || !col.id || parentKey == null) return
    let on = true
    getLinked(tableId, col.id, parentKey, { limit: 50, conn }).then((l) => on && setList(l), (e: Error) => on && setErr(e.message))
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, col.id, String(parentKey), count, conn, String(row.UpdatedAt ?? '')])   // (one taken off and one added: as many as before)
  if (v === WAITING) return <>{WAITING}</>   // not read yet: a dash would say nothing is linked
  const records = (given as NcRecord[] | undefined) ?? list
  if (!records) return <>{err ? <span className="hint" title={err}>{count} linked</span> : count ? <span className="hint">{count} linked…</span> : '—'}</>
  if (!records.length) return <>—</>
  const keyOf = (r: NcRecord) => (targetPk && r[targetPk] != null ? r[targetPk] : r.Id ?? r.id)
  return (
    <span className="link-chips">
      {records.map((r, i) => {
        const k = r && typeof r === 'object' ? keyOf(r) : undefined
        const name = linkText(r) || `Record ${i + 1}`
        return col.linkTo && k != null
          ? <button key={i} type="button" className="link-chip" onClick={(e) => { e.stopPropagation(); setOpen(k) }} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} title="Open this record">{name}</button>
          : <span key={i} className="link-chip">{name}</span>
      })}
      {count && count > records.length ? <small className="hint">+{count - records.length} more</small> : null}
      {open !== undefined && col.linkTo && <StackedRecord tableId={col.linkTo} recordKey={open} onClose={() => setOpen(undefined)} />}
    </span>
  )
}

/** The fields of a related list's tables that people may change right in it: plain values only (not links, pictures or keys). */
export const relatedEditable = (c?: ColumnMeta) => !!c && isEditableType(c) && !isLinkCol(c) && c.uidt !== 'Attachment'

/** The list itself, in the popup (and the editor's preview, which shows it read only). */
export function RelatedList({ it, row, cols, block, preview, click: popupClick }: { it: RecordItem; row: NcRecord; cols: ColumnMeta[]; block?: Block; preview?: boolean; click?: EditClick }) {
  const r = it.related
  const conn = useContext(ConnContext)
  const tableId = block?.tableId
  const pk = cols.find((c) => c.pk)?.title
  const parentKey = pk ? row[pk] : undefined
  const [state, setState] = useState<RelatedState>({ rows: [], total: 0, problems: [], truncated: false, loading: true })
  const setup = JSON.stringify(r ?? {})
  const which = `${tableId}|${String(parentKey)}|${setup}`
  const shownFor = useRef(which)
  // `row` itself: a live update of the record reads the list again. Not when only the rest of the same record came in.
  const [seen, setSeen] = useState({ row, n: 0 })
  if (seen.row !== row) setSeen({ row, n: seen.n + (isSlim(seen.row) && !isSlim(row) ? 0 : 1) })
  useEffect(() => {
    if (!r || !tableId || parentKey == null || !cleanPaths(r).length) { setState({ rows: [], total: 0, problems: [], truncated: false, loading: false }); return }
    let on = true
    const fresh = shownFor.current !== which
    shownFor.current = which
    setState((s) => (fresh ? { rows: [], total: 0, problems: [], truncated: false, loading: true } : { ...s, loading: true }))
    loadRelated(tableId, parentKey, r, { columns: columnsOf(conn), linked: (t, c, k, fields) => getLinked(t, c, k, { fields, conn, limit: 1000 }) })
      .then((res) => {
        if (!on) return
        setState({ ...res, loading: false })
      }, (e: Error) => on && setState({ rows: [], total: 0, problems: [], truncated: false, err: e.message, loading: false }))
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup, tableId, String(parentKey), conn, seen.n])
  if (!r) return null
  return <RelatedTable it={it} state={state} which={which} parentKeyOf={() => parentKey} block={block} preview={preview} click={popupClick} early={!!r.action?.notBefore && tooEarly(row[r.action.notBefore], Date.now())}
    onRow={(x, now) => setState((s) => ({ ...s, rows: patched(s.rows, x, now) }))} />
}

export interface RelatedState extends Related { err?: string; loading: boolean }
/** The rows with one of them changed. */
export const patched = (rows: RelatedRow[], x: RelatedRow, now: NcRecord) => rows.map((y) => (y.tableId === x.tableId && y.key === x.key ? { ...y, row: { ...y.row, ...now } } : y))

/**
 * The rows of a related list as a table, wherever they were read: in a popup (RelatedList) or on a page (RelatedListBlock).
 * `which` = whose list this is (another one starts afresh); `parentKeyOf` = the record a row is linked to, for the server's check.
 */
export function RelatedTable({ it, state, which, parentKeyOf, onRow, block, preview, click: popupClick, bare, early, spread }: { it: RecordItem; state: RelatedState; which: string; parentKeyOf: (x: RelatedRow) => unknown; onRow: (x: RelatedRow, now: NcRecord) => void; block?: Block; preview?: boolean; click?: EditClick; bare?: boolean; early?: boolean /* the button is for a day still to come */; spread?: boolean /* every group open: found by a search, or printing */ }) {
  const r = it.related
  const conn = useContext(ConnContext)
  const edit = useContext(RelatedEditCtx)
  const app = useContext(EditCtx)
  const touch = useTouch() && !preview
  const [open, setOpen] = useState<RelatedRow>()
  const [ed, setEd] = useState<{ key: string; field: string }>()
  useEffect(() => { setEd(undefined) }, [which])   // (only the same list again: what is being typed stays)
  // with a mouse the editor is in the row: gone with it (a finger's is a sheet, which keeps what is being typed)
  useEffect(() => { if (!touch) setEd((e) => (e && state.rows.some((x) => `${x.tableId}|${String(x.key)}` === e.key) ? e : undefined)) }, [state.rows, touch])
  const rowId = (x: RelatedRow) => `${x.tableId}|${String(x.key)}`
  useSaving()
  const busyNow = useRef(new Set<string>()), [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set()), [bad, setBad] = useState('')
  const [groups, setGroups] = useState<ReadonlySet<string>>(() => new Set())   // groups opened by hand
  const [ticking, setTicking] = useState<Record<string, boolean>>({})   // for a finger: ticks shown at once, while they are being saved
  const kept = useRef<RelatedRow>(undefined)
  const wish = useRef(new Map<string, boolean | undefined>())   // per tick box being saved: what was tapped meanwhile (the last tap counts)
  if (!r) return null
  const fields = r.fields ?? []
  const paths = cleanPaths(r)
  const canEdit = !preview && !!edit.allowed && app.appId != null && !!edit.blockId && (r.editFields?.length ?? 0) > 0
  // one click or a double-click (a dropdown: always one click), the same as the popup's own values (record review and calendar keep it per table, so it
  // comes from the popup's editing; the block's setting otherwise)
  const click: EditClick = popupClick ?? (block ? editClickOf(block.config, 'popup') : 'double')
  const heldId = (x: RelatedRow, field: string) => cellId(conn, x.tableId, x.key, field)
  /** The value of a field, or the new one that is being saved right now. */
  const valueOf = (x: RelatedRow, field: string) => { const h = heldValue(heldId(x, field)); return h ? shownValue(x.cols.find((c) => c.title === field), x.row[field], h.v, x.tableId) : x.row[field] }
  const save = async (x: RelatedRow, field: string, value: unknown): Promise<void> => {
    try {
      const res = await holdCell(heldId(x, field), value, () => updateRelatedRecord(app.appId!, { blockId: edit.blockId!, sourceId: edit.sourceId }, { itemId: it.id, parentKey: parentKeyOf(x), tableId: x.tableId }, x.key, { [field]: value }))
      const show = (now: NcRecord) => onRow(x, now)
      show(res.row)
      if (touch) saved(savedText(field, saidValue(x.cols.find((c) => c.title === field), value)), res.undo, show)
    } catch (e) { notSaved(field, value, e, () => save(x, field, value)) }
  }
  const tick = async (x: RelatedRow, field: string, on: boolean) => {
    const id = `${x.tableId}|${String(x.key)}|${field}`
    oneTap(undefined, SAME)
    setTicking((t) => ({ ...t, [id]: on }))
    if (wish.current.has(id)) { wish.current.set(id, on); return }
    for (let now: boolean | undefined = on; now !== undefined; now = wish.current.get(id)) { wish.current.set(id, undefined); await save(x, field, now) }
    wish.current.delete(id)
    setTicking((t) => { const n = { ...t }; delete n[id]; return n })
  }
  // ---------- the button on rows and groups ----------
  const act = r.action?.label && r.action.set && Object.keys(r.action.set).length && r.action.doneWhen?.field ? r.action : undefined
  // the smaller second button ("No show"): only with a first one, and only on one person at a time
  const act2 = act && r.second?.label && r.second.set && Object.keys(r.second.set).length && r.second.doneWhen?.field ? r.second : undefined
  const isSecond = (x: RelatedRow) => !!act2 && filterMatches(x.row, act2.doneWhen)
  /** Those the first button is for: everyone but the ones marked with the second (unless they came after all). */
  const expected = (xs: RelatedRow[]) => (act2 && xs.length > 1 ? xs.filter((x) => !isSecond(x) || filterMatches(x.row, act!.doneWhen)) : xs)
  const mayPress = !!act && !preview && !!edit.allowed && app.appId != null && !!edit.blockId
  const press = async (xs: RelatedRow[], on: boolean, second = false) => {
    const a = second ? act2! : act!
    // a whole group's first button leaves out the ones marked with the second (they did not come); one person's does not (came late)
    const todo = xs.filter((x) => !busyNow.current.has(rowId(x)) && filterMatches(x.row, a.doneWhen) !== on && (second || !on || xs.length === 1 || !isSecond(x)))
    if (!todo.length) return
    const names = todo.map((x) => showText(x.row[fields[0]], x.cols.find((c) => c.title === fields[0]))).filter(Boolean).join(', ') || 'That row'
    if (on && a.confirm?.trim() && !(await askConfirm(a.confirm.replace(/\{names\}/g, () => names), { ok: a.label, danger: second }))) return
    todo.forEach((x) => busyNow.current.add(rowId(x))); setBusy(new Set(busyNow.current)); setBad('')
    try {
      const res = await runListAction(app.appId!, { blockId: edit.blockId!, sourceId: edit.sourceId }, it.id, a, on, todo.map((x) => ({ tableId: x.tableId, key: x.key, parentKey: parentKeyOf(x) })), second)
      for (const n of res.rows) { const x = todo.find((y) => y.tableId === n.tableId && String(y.key) === String(n.key)); if (x) onRow(x, n.row) }
      if (res.notes?.length) setBad(`${names}: ${res.notes.join(' ')}`)
    } catch (e) { setBad(`${names}: ${on ? `“${a.label}” was not saved.` : 'the undo was not saved.'} ${(e as Error).message}`) }
    finally { todo.forEach((x) => busyNow.current.delete(rowId(x))); setBusy(new Set(busyNow.current)) }
  }
  const buttons = (xs: RelatedRow[]) => {
    const saving = xs.some((x) => busy.has(rowId(x))), undo = !!act!.undo && Object.keys(act!.undo).length > 0
    // one person marked with the second button: that, and its Undo (the first button stays, for someone who came late)
    const one = xs.length === 1 ? xs[0] : undefined, mainDone = !!one && filterMatches(one.row, act!.doneWhen)
    const marked = !!one && !mainDone && isSecond(one), undo2 = !!act2?.undo && Object.keys(act2.undo).length > 0
    // on a group, the ones marked with the second button are left out of its first button (and out of its count)
    const rest = expected(xs), away = xs.length - rest.length
    const st = actionState(act!, rest.map((x) => x.row))
    return (
      <div className="rel-act" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {marked && <span className="rel-done rel-done2">{saving ? 'Saving…' : `✕ ${act2!.doneLabel?.trim() || act2!.label}`}</span>}
        {marked && undo2 && mayPress && !saving && <button type="button" className="rel-undo" onClick={() => void press(xs, false, true)}>Undo</button>}
        {!rest.length ? <span className="rel-done rel-done2">{`✕ ${act2!.doneLabel?.trim() || act2!.label}`}</span>
          : st.left ? <button type="button" className={'rel-do' + (marked ? ' rel-late' : '')} style={act!.color ? { ['--do' as string]: act!.color } : undefined} disabled={!mayPress || early || saving} title={early ? 'This opens on the day itself' : undefined} onClick={() => void press(xs, true)}>{saving && !marked ? 'Saving…' : st.label}</button>
          : <span className="rel-done">{saving ? 'Saving…' : `✓ ${act!.doneLabel?.trim() || 'Done'}`}</span>}
        {away > 0 && rest.length > 0 && <span className="rel-done rel-done2 rel-away">{`✕ ${away} ${act2!.doneLabel?.trim() || act2!.label}`}</span>}
        {undo && rest.length > 0 && !st.left && mayPress && !saving && <button type="button" className="rel-undo" onClick={() => void press(xs, false)}>Undo</button>}
        {act2 && one && !mainDone && !marked && <button type="button" className="rel-do2" style={act2.color ? { ['--do' as string]: act2.color } : undefined} disabled={!mayPress || early || saving} onClick={() => void press(xs, true, true)}>{act2.label}</button>}
      </div>
    )
  }
  /** One party (or one person) in the people look. */
  const party = (g: { key: string; name: string; rows: RelatedRow[] }) => {
    const p = r.people!, rs = g.rows.map((x) => x.row), cols = g.rows[0].cols, many = g.rows.length > 1, own = fields[0] ? cellText(rs[0][fields[0]]) : '', st = act && actionState(act, expected(g.rows).map((x) => x.row)), came = !!st && !st.left && st.done > 0
    const shut = many && !spread && !groups.has(g.key), noted = (xs: NcRecord[]) => (Array.isArray(p.notes) ? p.notes : []).flatMap((f) => [...new Set(xs.map((x) => showText(x[f], cols.find((c) => c.title === f)).trim()).filter(Boolean))].map((t) => ({ f, t })))
    const notes = (xs: NcRecord[]) => noted(xs).map((n) => <span key={n.f + n.t} className="pp-note"><span className="sr-only">{n.f}: </span>{n.t}</span>), side = linesOf(p.side, g.name, rs, cols)
    const name = (words: string, x: RelatedRow) => <button type="button" className="pp-name" title="Open this record" onClick={(e) => { e.stopPropagation(); setOpen(x) }}>{words || '(no name)'}</button>
    return (
      <div key={g.key} className={'pp' + (came ? ' done' : '') + (side.length ? ' has-side' : '')}>
        <div className="pp-main">
          {name(wordsOf(p.title, g.name, rs, cols, own), g.rows[0])}{many && <span className="pp-count">×{g.rows.length}</span>}
          {linesOf(p.under, g.name, rs, cols).map((l, n) => <p key={n}>{l}</p>)}
          {many && !spread && <button type="button" className="pp-open" aria-expanded={!shut} onClick={(e) => { e.stopPropagation(); setGroups((o) => { const n = new Set(o); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n }) }}><span className="group-chev" aria-hidden="true">▾</span>{(typeof p.openWords === 'string' && p.openWords.trim()) || 'Show each one'}</button>}
          {notes(rs)}
        </div>
        {side.length > 0 && <div className="pp-side">{side.map((l, n) => <p key={n}>{l}</p>)}</div>}
        {act && <div className="pp-act">{buttons(g.rows)}{many && st?.progress && st.done > 0 && st.left > 0 && <span className="rel-progress">{st.progress}</span>}</div>}
        {many && !shut && <ul className="pp-each">{g.rows.map((x) => (
          <li key={rowId(x)} className={act && filterMatches(x.row, act.doneWhen) ? 'done' : undefined}>
            <div className="pp-main">{name(wordsOf(p.title, '', [x.row], x.cols, fields[0] ? cellText(x.row[fields[0]]) : ''), x)}{linesOf(p.each, '', [x.row], x.cols).map((l, n) => <p key={n}>{l}</p>)}</div>
            {act && <div className="pp-act">{buttons([x])}</div>}
          </li>
        ))}</ul>}
      </div>
    )
  }
  const title = bare ? '' : r.title ?? ''
  // the value being changed with a finger: its editor is a sheet over the list, not a box in the cell
  // (kept while it is open, also when the list was read again without that record)
  const idOf = (x?: RelatedRow) => x && `${x.tableId}|${String(x.key)}`
  const found = touch && ed ? state.rows.find((x) => idOf(x) === ed.key) : undefined
  if (found) kept.current = found
  const edRow = found ?? (touch && ed && idOf(kept.current) === ed.key ? kept.current : undefined), edCol = edRow?.cols.find((c) => c.title === ed!.field)
  // with a mouse: when every column shown takes the click itself (dropdowns, tick boxes), the row gets a button to open its record by
  const taken = (x: RelatedRow, f: string) => { const c = x.cols.find((y) => y.title === f); return canEdit && !!r.editFields?.includes(f) && relatedEditable(c) && (editKind(c) === 'check' || clickFor(click, c) === 'single') }
  // rows of one party or order sit together, under a heading
  const byRow = new Map(state.rows.map((x) => [x.row, x]))
  const sections = r.groupBy ? sectionsOf(state.rows.map((x) => x.row), r.groupBy, state.rows[0]?.cols.find((c) => c.title === r.groupBy)).map((g) => ({ ...g, rows: g.rows.map((x) => byRow.get(x)!) })) : undefined
  const openBtn = !touch && state.rows.some((x) => fields.every((f) => taken(x, f)))
  return (
    <div className="rel-list">
      {!bare && (title || r.showCount) && <div className="rel-title">{title}{r.showCount && !state.loading && <small> ({state.total})</small>}</div>}
      {!paths.length ? <p className="hint">Choose which link fields to follow (in the designer).</p>
        : !fields.length && !r.people?.title ? <p className="hint">Choose the columns to show (in the designer).</p>
        : state.err ? <p className="err">{state.err}</p>
        : (
          <div className="rel-scroll">
            {early && act && state.rows.length > 0 && <p className="hint">“{act.label}” opens on the day itself.</p>}
            {r.people ? <div className="pps">{(sections ?? state.rows.map((x) => ({ key: rowId(x), name: '', rows: [x] }))).map(party)}</div>
            : <table className={'rel-table' + (act ? ' has-act' : '')}>
              <thead><tr>{fields.map((f) => <th key={f}>{f}</th>)}{act && <th aria-label={act.label} />}{(touch || openBtn) && <th className={openBtn ? 'open-cell' : undefined} aria-label="Open" />}</tr></thead>
              <tbody>
                {(sections ?? [{ key: '', name: '', rows: state.rows }]).map((g) => {
                  const solo = !!r.expandable && g.rows.length === 1, folds = !!r.expandable && !solo, shut = !!sections && folds && !spread && !groups.has(g.key), st = act && actionState(act, expected(g.rows).map((x) => x.row))
                  const says = sections && (r.groupHeading?.trim() ? headingText(r.groupHeading, g.name, g.rows.map((x) => x.row), g.rows[0].cols) : g.name)
                  return [sections && !solo && <tr key={'g|' + g.key} className={'rel-group' + (st && !st.left && st.done ? ' done' : '')}><td colSpan={fields.length + (touch || openBtn ? 1 : 0)}>
                    {folds && !spread ? <button type="button" className="rel-fold" aria-expanded={!shut} onClick={() => setGroups((o) => { const n = new Set(o); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n })}><span className="group-chev" aria-hidden="true">▾</span>{says}</button> : says}
                    {st?.progress && <span className="rel-progress">{st.progress}</span>}
                  </td>{act && <td className="rel-actcell">{buttons(g.rows)}</td>}</tr>, ...(shut ? [] : g.rows).map((x) => (
                  <tr key={`${x.tableId}|${String(x.key)}`} className={[act && filterMatches(x.row, act.doneWhen) ? 'done' : '', sections && !solo ? 'in-group' : ''].filter(Boolean).join(' ') || undefined} onClick={() => !ed && setOpen(x)} title="Open this record">
                    {fields.map((f) => {
                      const col = x.cols.find((c) => c.title === f)
                      const can = canEdit && !!r.editFields?.includes(f) && relatedEditable(col)
                      const v = can ? valueOf(x, f) : x.row[f], wait = can && heldValue(heldId(x, f)) ? ' is-saving' : ''
                      if (can && touch) {
                        const id = `${x.tableId}|${String(x.key)}|${f}`, on = ticking[id] ?? isTicked(v)
                        return (
                          <td key={f} data-label={f} className={'rel-ed' + wait} onClick={(e) => e.stopPropagation()}>
                            {col!.uidt === 'Checkbox' ? <label className="rel-tick"><input type="checkbox" checked={on} aria-label={f} onChange={() => void tick(x, f, !on)} /></label>
                              : <button type="button" className="rel-go" data-ed={editKind(col)} aria-label={`Change ${f}`} onClick={() => setEd({ key: `${x.tableId}|${String(x.key)}`, field: f })}>{cellOf(v, col, conn) || <i>Add</i>}</button>}
                          </td>
                        )
                      }
                      if (can && col!.uidt === 'Checkbox') {
                        const on = v === true || v === 1 || v === 'true'
                        return <td key={f} data-label={f} className={'rel-check' + wait} onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={on} aria-label={f} onChange={() => { setEd(undefined); void save(x, f, !on) }} /></td>
                      }
                      const me = ed && ed.key === `${x.tableId}|${String(x.key)}` && ed.field === f
                      const pick = can && me && editKind(col) === 'select' && col?.uidt !== 'MultiSelect'   // a dropdown lies over its cell, so nothing in the list moves
                      if (can && me) return <td key={f} data-label={f} className={pick ? 'ed-cell one picking' : 'editing'} data-ed={pick ? 'select' : undefined} onClick={(e) => e.stopPropagation()}>{pick && cellOf(v, col, conn)}<CellEditor col={col!} value={v} onCancel={() => setEd(undefined)} onCommit={(nv) => { setEd(undefined); void save(x, f, nv) }} /></td>
                      const how = clickFor(click, col)
                      const start = (e: React.MouseEvent) => { e.stopPropagation(); setEd({ key: `${x.tableId}|${String(x.key)}`, field: f }) }
                      return (
                        <td key={f} data-label={f} className={can ? 'ed-cell' + (how === 'single' ? ' one' : '') + wait : undefined} data-ed={can ? editKind(col) : undefined} title={can ? editTip(how) : undefined}
                          onClick={can && how === 'single' ? start : undefined} onDoubleClick={can ? start : undefined}>
                          {cellOf(v, col, conn)}{can && <QuickSelect col={col} value={v} onPick={(nv) => void save(x, f, nv)} />}
                        </td>
                      )
                    })}
                    {act && <td className="rel-actcell">{buttons([x])}</td>}
                    {openBtn && <td className="open-cell" onClick={(e) => e.stopPropagation()}><button type="button" className="row-open" title="Open this record" aria-label="Open this record" onClick={() => setOpen(x)}>⤢</button></td>}
                    {touch && <td className="row-go"><button type="button" aria-label="Open this record" onClick={(e) => { e.stopPropagation(); setOpen(x) }}>›</button></td>}
                  </tr>
                ))]
                })}
              </tbody>
            </table>}
            {state.loading && !state.rows.length && <p className="hint"><Loading>Loading…</Loading></p>}
            {!state.loading && !state.rows.length && !state.problems.length && <p className="hint">{preview && which.split('|')[1] === 'undefined' ? 'Rows appear here for a real record.' : 'None yet.'}</p>}
            {state.total > state.rows.length && <p className="hint">Showing {state.rows.length} of {state.total}.</p>}
            {state.truncated && <p className="hint">Only the first 200 linked records at each step were followed.</p>}
          </div>
        )}
      {bad && <p className="rel-bad" role="alert"><span>{bad}</span><button type="button" onClick={() => setBad('')}>OK</button></p>}
      {state.problems.map((p) => <p key={p} className="hint warn">{p}</p>)}
      {edRow && edCol && <TouchEditor col={edCol} value={edRow.row[edCol.title]} onCommit={(v) => { setEd(undefined); void save(edRow, edCol.title, v) }} onClose={() => setEd(undefined)} />}
      {open && <StackedRecord tableId={open.tableId} recordKey={open.key} viewId={r.recordViewId} onClose={() => setOpen(undefined)} />}
    </div>
  )
}

/** Link fields of a table, for choosing the steps of a path. */
function useLinkFields(tableId: string | undefined, conn?: string) {
  const [cols, setCols] = useState<ColumnMeta[]>()
  useEffect(() => { setCols(undefined); if (tableId) getColumns(tableId, conn).then(setCols, () => setCols([])) }, [tableId, conn])
  return cols
}

/** One path: a chain of link fields, each chosen from the table the step before leads to. */
function PathPicker({ rootTable, path, conn, onChange, onRemove }: { rootTable: string; path: RelatedHop[]; conn?: string; onChange: (p: RelatedHop[]) => void; onRemove: () => void }) {
  const tables = [rootTable, ...path.map((h) => h.tableId)]
  return (
    <div className="rel-path">
      {[...path, undefined].slice(0, 3).map((hop, i) => (
        <HopSelect key={i} tableId={tables[i]} conn={conn} value={hop?.linkField} first={i === 0}
          onChange={async (lf) => {
            const next = lf ? [...path.slice(0, i), { linkField: lf }] : path.slice(0, i)
            onChange(await pathTables(rootTable, next, columnsOf(conn)))
          }} />
      ))}
      <button type="button" className="x" onClick={onRemove} aria-label="Remove this path" title="Remove this path">✕</button>
    </div>
  )
}

function HopSelect({ tableId, conn, value, first, onChange }: { tableId?: string; conn?: string; value?: string; first: boolean; onChange: (lf?: string) => void }) {
  const cols = useLinkFields(tableId, conn)
  if (!tableId) return null
  const links = (cols ?? []).filter(isLinkCol)
  if (cols && !links.length && !value) return first ? <small className="hint">This table has no link fields.</small> : null
  return (
    <>
      {!first && <span className="rel-arrow">→</span>}
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label={first ? 'Link field' : 'Then the link field'}>
        <option value="">{first ? '— choose a link field —' : '(stop here)'}</option>
        {value && !links.some((c) => c.title === value) && <option value={value}>{value} (not a link field now)</option>}
        {links.map((c) => <option key={c.title} value={c.title}>{c.title}</option>)}
      </select>
    </>
  )
}

/** The builder's settings for a "Related records" element (in the popup designer's side panel). */
export function RelatedSetupPanel({ it, rootTable, conn, popupViews, onChange, onPage }: { it: RecordItem; rootTable?: string; conn?: string; popupViews: PopupView[]; onPage?: boolean /* a list on a page has its own headings */; onChange: (r: RelatedSetup) => void }) {
  const r: RelatedSetup = it.related ?? { paths: [], fields: [] }
  // fields people may change are always among the columns shown (a column taken off stops being changeable)
  const set = (p: Partial<RelatedSetup>) => {
    const n = { ...r, ...p }
    const ed = n.editFields?.filter((f) => (n.fields ?? []).includes(f))
    onChange({ ...n, editFields: ed?.length ? ed : undefined })
  }
  // the tables the paths end in: their fields are the ones that can be shown (a field shows wherever a table has it)
  const ends = useMemo(() => [...new Set(cleanPaths(r).map((p) => p[p.length - 1].tableId).filter((t): t is string => !!t))], [r])
  const [endCols, setEndCols] = useState<ColumnMeta[]>([])
  useEffect(() => {
    let on = true
    Promise.all(ends.map((t) => getColumns(t, conn).catch(() => [] as ColumnMeta[]))).then((lists) => {
      if (!on) return
      const seen = new Map<string, ColumnMeta>()
      for (const l of lists) for (const c of l) if (!seen.has(c.title)) seen.set(c.title, c)
      setEndCols([...seen.values()])
    })
    return () => { on = false }
  }, [ends.join('|'), conn]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!rootTable) return <small className="hint">Choose the block's table first.</small>
  const shown = r.fields ?? []
  const toggle = (list: string[], f: string, on: boolean) => (on ? [...list.filter((x) => x !== f), f] : list.filter((x) => x !== f))
  const choosable = endCols.filter((c) => (!c.pk && !c.system) || shown.includes(c.title))
  const missing = shown.filter((f) => endCols.length > 0 && !endCols.some((c) => c.title === f))
  return (
    <div className="stack rel-setup">
      {!onPage && <><label>Name above the list<input value={r.title ?? ''} placeholder="e.g. Attendees" onChange={(e) => set({ title: e.target.value || undefined })} /></label>
      <label className="check"><input type="checkbox" checked={!!r.showCount} onChange={(e) => set({ showCount: e.target.checked || undefined })} />Show how many, e.g. “Attendees (12)”</label></>}
      <fieldset><legend>Which records</legend>
        <small className="hint">Follow link fields from this record. Two steps reach records linked to the linked ones (a session's listings, then their attendees). Add more paths to list several tables together.</small>
        {(r.paths ?? []).map((p, i) => (
          <PathPicker key={i} rootTable={rootTable} path={p} conn={conn}
            onChange={(np) => set({ paths: r.paths.map((x, j) => (j === i ? np : x)) })}
            onRemove={() => set({ paths: r.paths.filter((_, j) => j !== i) })} />
        ))}
        <button type="button" onClick={() => set({ paths: [...(r.paths ?? []), []] })}>+ {r.paths?.length ? 'Another path' : 'Choose a path'}</button>
      </fieldset>
      {ends.length > 0 && (
        <fieldset><legend>Columns (in the order ticked)</legend>
          {missing.map((f) => <label key={f} className="check"><input type="checkbox" checked onChange={() => set({ fields: shown.filter((x) => x !== f) })} />{f} <small className="hint">(not in these tables now)</small></label>)}
          {choosable.map((c) => <label key={c.title} className="check"><input type="checkbox" checked={shown.includes(c.title)} onChange={(e) => set({ fields: toggle(shown, c.title, e.target.checked), editFields: e.target.checked ? r.editFields : r.editFields?.filter((x) => x !== c.title) })} />{c.title}</label>)}
        </fieldset>
      )}
      {ends.length > 0 && (
        <>
          <div className="frow">
            <label>Sort by
              <select value={r.sort?.[0]?.field ?? ''} onChange={(e) => set({ sort: e.target.value ? [{ field: e.target.value, dir: r.sort?.[0]?.dir ?? 'asc' }] : undefined })}>
                <option value="">— as linked —</option>
                {endCols.map((c) => <option key={c.title}>{c.title}</option>)}
              </select>
            </label>
            {r.sort?.[0] && (
              <label>Order
                <select value={r.sort[0].dir} onChange={(e) => set({ sort: [{ ...r.sort![0], dir: e.target.value as 'asc' | 'desc' }] })}>
                  <option value="asc">A → Z, 1 → 9</option><option value="desc">Z → A, 9 → 1</option>
                </select>
              </label>
            )}
          </div>
          <label>Put rows together by
            <select value={r.groupBy ?? ''} onChange={(e) => set({ groupBy: e.target.value || undefined, ...(e.target.value ? {} : { groupHeading: undefined }) })}>
              <option value="">— one list —</option>
              {endCols.filter((c) => !c.pk).map((c) => <option key={c.title}>{c.title}</option>)}
            </select>
          </label>
          {r.groupBy && <label>Heading of each group
            <input value={r.groupHeading ?? ''} placeholder="{name}" onChange={(e) => set({ groupHeading: e.target.value || undefined })} />
            <small className="hint">e.g. <code>{'{first:Attendee Name} · party of {count}'}</code>. Empty = the value itself.</small>
          </label>}
          {r.groupBy && <label className="check"><input type="checkbox" checked={!!r.expandable} onChange={(e) => set({ expandable: e.target.checked || undefined })} />A group is one line that opens to its rows (a group of one is just its row)</label>}
          <FiltersEditor filters={r.filters ?? []} columns={endCols} onChange={(f) => set({ filters: f.length ? f : undefined })} legend="Only rows where (all must match)" hint="e.g. Ticket Status is not Cancelled." />
          <label>Most rows shown
            <input type="number" min={1} max={1000} value={r.limit ?? RELATED_LIMIT} onChange={(e) => set({ limit: Math.max(1, Math.min(1000, +e.target.value || RELATED_LIMIT)) })} />
          </label>
          <label>Clicking a row opens
            <select value={r.recordViewId ?? ''} onChange={(e) => set({ recordViewId: e.target.value || undefined })}>
              <option value="">All its fields</option>
              {popupViews.map((v) => <option key={v.id} value={v.id}>Saved: {v.name}</option>)}
            </select>
          </label>
          {shown.some((f) => relatedEditable(endCols.find((c) => c.title === f))) && (
            <fieldset><legend>People can change right in the list</legend>
              <small className="hint">Only people who may edit {onPage ? 'here (under Editing below)' : 'in this popup (its block\'s or table\'s Editing section)'}, only on records in this list. A tick box changes with one click.</small>
              {shown.filter((f) => relatedEditable(endCols.find((c) => c.title === f))).map((f) => (
                <label key={f} className="check"><input type="checkbox" checked={!!r.editFields?.includes(f)} onChange={(e) => set({ editFields: (() => { const n = toggle(r.editFields ?? [], f, e.target.checked); return n.length ? n : undefined })() })} />{f}</label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {ends.length > 0 && <ListActionSettings r={r} cols={endCols} rootTable={rootTable} conn={conn} onChange={(action) => set({ action })} />}
      <small className="hint">Needs a NocoDB connection. People who use the app can read the tables these steps lead to.</small>
    </div>
  )
}
