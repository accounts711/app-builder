import { Loading, Skeleton, Spinner } from './Loading'
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ContextType, CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { ActionBtn } from './Actions'
import { getLinked, updateRecord } from './api'
import type { LinkedData } from './api'
import { ConnContext } from './attachments'
import { addDays, buildEntries, CAL_PALETTE, cleanColor, dayKey, groupByDay, parseWhen, startOfDay, timeLabel, titleOf } from './calendar'
import type { Entry } from './calendar'
import { canHide, displayName, perDay, startsHidden } from './calendar-core'
import { daysFilters, joined } from './calendar-window-core'
import { FOUND_ROWS, inOrder, LISTED, rowHit, searchedFields, searchTries, withFound } from './calendar-search-core'
import './css/calendar-search.css'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import './css/daterange.css'
import { calendarDay } from './datescope-core'
import { heightOf } from './height-core'
import { cellText, showText } from './data'
import { ActionCtx, canEditBlock, EditCtx, makeEditApi, sourceAsBlock } from './editing'
import { startLive } from './live'
import { LiveScopeCtx, PageSearchCtx } from './page-ctx'
import { ymd } from './filter-core'
import { isDateColumn } from './timeline-core'
import { isSlim, markSlim, waitingRow, wholeRow } from './grid-fields'
import { fullRow, getColumns, getPage, questionSignature } from './nocodb'
import type { QueryOpts, RowsPage } from './nocodb'
import { calendarFields, calendarFieldsKey } from './read-fields'
import { RecordSheet, RecordView, resolveRecord, saidValue } from './RecordView'
import { RelatedEditCtx } from './RelatedRecords'
import { readDateValue } from './timechart-core'
import { useTouch } from './touch'
import { dotsFor, openDay, whenText } from './touch-calendar-core'
import './css/touch-calendar.css'
import type { Block, CalSource, ColumnMeta, Filter, NcRecord, PopupView } from './types'
import { saved, savedText } from './undo'

type View = 'month' | 'week' | 'agenda'
/** What was read of one table: `win` = the weeks it was read for; `newest` = it could only be read the old way (its newest entries, whatever the month); `total` = how many entries there are for those weeks (or in all); `days` = only the days on screen are here yet, the weeks around them are on their way. */
interface Loaded { rows: NcRecord[]; cols: ColumnMeta[]; err?: string; win?: string; newest?: boolean; total?: number; days?: { from: Date; to: Date } }
/** What a search found in one table, whatever the month. `total` = how many match in all; `near` = its fields can't be asked for, so only the entries loaded were looked through. */
interface Found { rows: NcRecord[]; total?: number; err?: string; near?: boolean }
const NO_FINDS: { key: string; by: Record<string, Found> } = { key: '', by: {} }
/** The most entries of one table read for the weeks on screen. */
const WINDOW_ROWS = 5000

/** Has every record its key? (A view can hide it; two records can't be told apart then, and one can't be completed later.) */
const keyed = (rows: NcRecord[], cols: ColumnMeta[]) => { const pk = cols.find((c) => c.pk)?.title; return !!pk && rows.every((r) => r[pk] != null) }
/** Entries of one table with only the fields the calendar uses, or with every field where that can't be told. */
async function readEntries(s: CalSource, cols: ColumnMeta[], search: boolean, most: number, q: QueryOpts): Promise<RowsPage> {
  const fields = calendarFields(s, cols, search), page = await getPage(s.tableId!, most, { ...q, fields })
  if (fields && !keyed(page.rows, cols)) return getPage(s.tableId!, most, q)
  return { rows: markSlim(page.rows, fields), total: page.total }
}

/** The days that show a grey entry while the real ones are read. */
const greyDay = (d: Date) => (d.getDate() * 7 + d.getMonth()) % 5 < 2
const usable = (s: CalSource) => !!(s.tableId && s.startField)
/** Entries that point at a main record, with at least one of its fields chosen to be shown. */
const hasMain = (s: CalSource) => !!(s.linked?.linkField && s.linked.tableId && s.linked.fields?.length)
type Main = LinkedData & { err?: string }

function RecordModal({ entry, block, views, main, missing, scope, waiting, onClose }: {
  entry: Entry; block: Block; views: PopupView[]; main: [string, string][]; missing: boolean; scope: ContextType<typeof ActionCtx>; onClose: () => void
  waiting?: ReactNode   // some fields are still being read (or could not be): said above the record, with no buttons and no editing meanwhile
}) {
  const ctx = useContext(EditCtx), touch = useTouch()
  const s = entry.src
  const pseudo: Block = { id: `cal-${s.id}`, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, config: { recordViewId: s.recordViewId, actions: waiting ? [] : s.actions } }
  const r = resolveRecord(pseudo, views)
  // The record view's header shows the buttons not placed on the layout. Only a layout with that header switched off needs them underneath.
  const items = r.layout?.items
  const unplaced = r.layout?.headerButtons === false && items?.length && !waiting ? (s.actions ?? []).filter((a) => a.inRecord !== false && !items.some((i) => i.kind === 'button' && i.buttonId === a.id)) : []
  // Editing in the popup: the same rules as a grid block's popup (who, which fields), set per table. Only in the finished app and Preview.
  const sb = sourceAsBlock(block, s)
  const save = async (row: NcRecord, field: string, value: unknown, _move?: boolean, again?: boolean) => {
    const pk = entry.cols.find((c) => c.pk)?.title
    if (!pk || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[pk]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, 'popup', { id: s.id, tableId: s.tableId }, false, again ? { [field]: row[field] ?? null } : undefined)
    scope.applyRow?.(key, res.row) // the entry on the calendar and in this popup show the new value at once
    if (touch) saved(savedText(field, saidValue(entry.cols.find((c) => c.title === field), value)), res.undo, (old) => scope.applyRow?.(key, old))
  }
  const editing = !waiting && ctx.appId != null && canEditBlock(sb, ctx.role, ctx.user) ? makeEditApi(sb, entry.cols, save, 'popup') : undefined
  const related = { blockId: block.id, sourceId: s.id, allowed: !waiting && ctx.appId != null && canEditBlock(sb, ctx.role, ctx.user) }
  const linked = (main.length > 0 || missing) && (
    <div className="dup-linked">
      <h4>From the main record</h4>
      {missing ? <small>The main record could not be found.</small> : <dl>{main.map(([f, v]) => <Fragment key={f}><dt>{f}</dt><dd>{v || '—'}</dd></Fragment>)}</dl>}
    </div>
  )
  const buttons = unplaced.length > 0 && <div className="rec-actions">{unplaced.map((a) => <ActionBtn key={a.id} button={a} block={r.block} row={entry.row} />)}</div>
  if (touch) return (   // for a finger: the same panel at the side as every other record
    <ConnContext.Provider value={s.connectionId}><ActionCtx.Provider value={scope}><RelatedEditCtx.Provider value={related}>
      <RecordSheet row={entry.row} name={titleOf(s, entry.row, entry.cols)} cols={entry.cols} layout={r.layout} block={r.block} editing={editing} sourceId={s.id} note={waiting} onClose={onClose}
        above={(linked || buttons) && <>{linked}{buttons}</>} />
    </RelatedEditCtx.Provider></ActionCtx.Provider></ConnContext.Provider>
  )
  return (
    <div className="modal-bg" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {waiting && <p className="hint" role="status">{waiting}</p>}
        <ConnContext.Provider value={s.connectionId}>
          <ActionCtx.Provider value={scope}>
            <RelatedEditCtx.Provider value={related}>
              <RecordView row={entry.row} cols={entry.cols} layout={r.layout} block={r.block} editing={editing} onClose={onClose} sourceId={s.id} />
            </RelatedEditCtx.Provider>
            {editing && <p className="cal-edit-hint">{editing.click === 'single' ? 'Click a value to change it.' : 'Click a dropdown, or double-click any other value, to change it.'}</p>}
            {linked}
            {buttons}
          </ActionCtx.Provider>
        </ConnContext.Provider>
      </div>
    </div>
  )
}

/** One calendar showing the rows of several tables, each coloured by its own rules. */
export function CalendarBlock({ block, popupViews }: { block: Block; popupViews: PopupView[] }) {
  const cfg = block.config.calendar
  const sources = useMemo(() => (cfg?.sources ?? []).map((s, i) => ({ ...s, label: displayName(s, i) })).filter(usable), [cfg?.sources])
  const [data, setData] = useState<Record<string, Loaded>>({})
  // Tables set to start hidden are off when the page opens (people switch them on from the legend). If the builder changes
  // which ones start hidden, the calendar starts again from that.
  const startHiddenKey = (cfg?.sources ?? []).filter((s) => startsHidden(cfg, s)).map((s) => s.id).join(',')
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(startHiddenKey ? startHiddenKey.split(',') : []))
  const [hiddenFor, setHiddenFor] = useState(startHiddenKey)
  if (hiddenFor !== startHiddenKey) { setHiddenFor(startHiddenKey); setHidden(new Set(startHiddenKey ? startHiddenKey.split(',') : [])) }
  const [view, setView] = useState<View>(cfg?.view ?? 'month')
  // A calendar that follows dates opens on the month the range ends in, and moves there when another range is picked. It never
  // hides entries, and people can still page to any month (so the day changing at midnight doesn't move it either).
  const page = useContext(DateRangeCtx)
  const sel = scopeSel(block.config.dateScope, page?.sel)
  const asked = useToday(!!sel)
  const selKey = sel ? JSON.stringify(sel) : ''
  const [cursor, setCursor] = useState(() => (sel ? calendarDay(sel, asked) : startOfDay(new Date())))
  const [cursorFor, setCursorFor] = useState(selKey)
  if (cursorFor !== selKey) { setCursorFor(selKey); if (sel) setCursor(calendarDay(sel, asked)) }
  const [open, setOpen] = useState<Entry>()
  const [moreDay, setMoreDay] = useState<string>()
  const [synced, setSynced] = useState<Date>()
  const touch = useTouch(), [tappedDay, setTappedDay] = useState<Date>()   // with a finger: the month shows dots, and the day tapped is listed beside it
  // What people look for: typed in the calendar's own box, and in the page's. The days then show only what matches, and the
  // list under the box what was found in any month.
  const pageSearch = useContext(PageSearchCtx), [typed, setTyped] = useState('')
  const ownText = cfg?.search ? typed.trim() : '', pageText = block.config.pageSearch !== false ? pageSearch.trim() : ''
  const texts = useMemo(() => [...new Set([ownText, pageText].filter(Boolean))], [ownText, pageText])
  const textKey = texts.length ? JSON.stringify(texts) : '', searching = texts.length > 0
  const [askedKey, setAskedKey] = useState('')   // the search the database was asked, a moment after the typing stops
  useEffect(() => { const t = window.setTimeout(() => setAskedKey(textKey), textKey ? 300 : 0); return () => window.clearTimeout(t) }, [textKey])
  const [finds, setFinds] = useState(NO_FINDS), [again, setAgain] = useState(0)
  const [foundAt, setFoundAt] = useState<string>()   // the find someone picked: marked on its day
  const box = useRef<HTMLDivElement>(null), toFind = useRef(false)
  const sec = block.config.refreshSec
  const weekStart = cfg?.weekStart ?? 1
  const weekends = cfg?.showWeekends ?? true
  const weekChip = cfg?.weekChip ?? 'compact'
  const showTime = cfg?.showTime ?? true

  useEffect(() => { setView(cfg?.view ?? 'month') }, [cfg?.view])
  // the day's list is under the month on an upright screen: its first entry comes into view when a day is tapped
  const dayList = useRef<HTMLElement>(null)
  useEffect(() => { if (tappedDay) dayList.current?.children[1]?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [tappedDay])

  const canSearch = !!cfg?.search || block.config.pageSearch !== false   // (what a search looks through is read with the entries)
  // What identifies each source's query, so a changed setting reloads only what it must.
  const keys = sources.map((s) => JSON.stringify([s.id, s.connectionId, s.tableId, s.viewId, s.filters, s.startField, s.endField, s.limit, calendarFieldsKey(s, canSearch)]))
  const keyAll = keys.join('|')

  // The entries are read for the month on screen with two weeks either side (every week or month that can be shown while the
  // calendar stays in that month), and read again when it moves to another month. Before, only the newest 500 entries were
  // read, whatever the month, so an older month of a busy table looked empty.
  const winFrom = addDays(new Date(cursor.getFullYear(), cursor.getMonth(), 1), -14)
  const winTo = addDays(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0), 14)
  const winKey = `${ymd(winFrom)}..${ymd(winTo)}`
  // The days on screen of those weeks: they are read first, and the weeks around them once those are shown.
  const seen = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1), last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0), start = (d: Date) => addDays(d, -((d.getDay() - weekStart + 7) % 7))
    return view === 'agenda' ? { from: first, to: last } : view === 'week' ? { from: start(cursor), to: addDays(start(cursor), 6) } : { from: start(first), to: addDays(start(last), 6) }
  }, [view, cursor, weekStart])
  const win = useRef({ key: winKey, from: winFrom, to: winTo, seen, canSearch })
  win.current = { key: winKey, from: winFrom, to: winTo, seen, canSearch }
  const shownWin = useRef<Record<string, string>>({})   // per table: the question its entries on screen answer (asked again, it is read in one go)
  const turn = useRef<Record<string, number>>({})   // answers can land out of order when months are paged quickly: only the last one asked counts

  const loadOne = useCallback(async (s: CalSource) => {
    const w = win.current, n = (turn.current[s.id] = (turn.current[s.id] ?? 0) + 1)
    const mine = () => turn.current[s.id] === n
    const q: QueryOpts = { viewId: s.viewId, sort: { field: s.startField!, dir: 'desc' as const }, conn: s.connectionId, saved: true }
    try {
      const cols = await getColumns(s.tableId!, s.connectionId, true), pk = cols.filter((c) => c.pk).length === 1 ? cols.find((c) => c.pk)!.title : undefined
      const read = (most: number, filters?: Filter[]) => readEntries(s, cols, w.canSearch, most, { ...q, filters })
      const question = JSON.stringify([w.key, s])
      let got: Loaded
      try {
        const isDate = (f?: string) => { const c = cols.find((x) => x.title === f); return !!c && isDateColumn(c) }
        if (!isDate(s.startField)) throw new Error('not a date field')   // can't be asked for by date: read the old way, below
        // Entries that start in these weeks. With an end date: also the ones that started earlier and have not ended before them
        // (a course, a term), however long ago they began.
        const daysRead = (from: Date, to: Date) => read(WINDOW_ROWS, [...(s.filters ?? []), ...daysFilters(s, from, to, !!s.endField && isDate(s.endField))])
        if (pk && shownWin.current[s.id] !== question) {
          // Nothing of these weeks is shown yet: the days on screen first, then the weeks before and after them.
          const first = await daysRead(w.seen.from, w.seen.to)
          if (!mine()) return
          setData((d) => ({ ...d, [s.id]: { rows: first.rows, cols, win: w.key, total: first.total, days: w.seen } }))
          try {
            const [after, before] = await Promise.all([daysRead(addDays(w.seen.to, 1), w.to), daysRead(w.from, addDays(w.seen.from, -1))])
            const parts = [after, first, before]
            got = { ...(parts.every((p) => keyed(p.rows, cols)) ? joined(parts, pk) : await daysRead(w.from, w.to)), cols, win: w.key }
          } catch (e) {
            // the days on screen stay; what is missing is said
            if (mine()) { setData((d) => ({ ...d, [s.id]: { ...d[s.id], err: `The weeks around these days could not be read: ${String((e as Error).message ?? e)}` } })); setSynced(new Date()) }
            return
          }
        } else got = { ...await daysRead(w.from, w.to), cols, win: w.key }
      } catch (e) {
        if ([401, 403].includes((e as { status?: number }).status ?? 0)) throw e
        // The start field can't be asked for by date (text, or worked out by a formula): the newest entries, as before, and the
        // calendar says so when an older month is opened.
        const page = await read(Math.min(s.limit ?? 500, 1000), s.filters)
        got = { rows: page.rows, cols, win: w.key, newest: true, total: page.total }
      }
      if (mine()) { shownWin.current[s.id] = question; setData((d) => ({ ...d, [s.id]: got })) }
    } catch (e) {
      if (mine()) setData((d) => ({ ...d, [s.id]: { rows: [], cols: [], win: w.key, err: String((e as Error).message ?? e) } }))
    }
    if (mine()) setSynced(new Date())
  }, [])

  useEffect(() => { sources.forEach((s) => { void loadOne(s) }) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, winKey, loadOne])

  // Live updates: the server tells us when a table changes (or we check every `refreshSec` seconds); only that table is reloaded.
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => startLive(
    sources.filter((s) => s.tableId).map((s) => ({
      id: s.id, tableId: s.tableId!, conn: s.connectionId, reload: () => { void loadOne(s); setAgain((n) => n + 1) },   // (a search in force is asked again too)
      signature: () => questionSignature(s.tableId!, { viewId: s.viewId, filters: s.filters, conn: s.connectionId }),
    })), sec, liveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, sec, loadOne])

  // The search, asked of every table that is switched on. The answers are checked again below, so they may hold a little too much.
  const searched = sources.filter((s) => !(hidden.has(s.id) && canHide(cfg, s)))
  const searchKey = JSON.stringify(searched.map((s) => [calendarFieldsKey(s, true), s.id, s.connectionId, s.tableId, s.viewId, s.filters, s.startField, s.titleField, s.titleTemplate, s.detailFields, s.searchFields]))
  const findTurn = useRef(0)
  useEffect(() => {
    const n = ++findTurn.current
    if (!askedKey) { setFinds(NO_FINDS); return }
    const asked = JSON.parse(askedKey) as string[]
    const lookUp = async (s: CalSource): Promise<Found> => {
      try {
        const cols = await getColumns(s.tableId!, s.connectionId), tries = searchTries(asked, searchedFields(s, cols))
        if (!tries.length) return { rows: [], near: true }
        for (const [i, extra] of tries.entries()) {
          try {
            const got = await readEntries(s, cols, true, FOUND_ROWS, { viewId: s.viewId, conn: s.connectionId, sort: { field: s.startField!, dir: 'desc' }, filters: [...(s.filters ?? []), { field: s.startField!, op: 'notblank' }], extra })
            return { rows: got.rows, total: got.total }
          } catch (e) { if (i === tries.length - 1 || [401, 403].includes((e as { status?: number }).status ?? 0)) throw e }
        }
        return { rows: [], near: true }
      } catch (e) { return { rows: [], err: String((e as Error).message ?? e) } }
    }
    for (const s of searched) void lookUp(s).then((got) => { if (findTurn.current === n) setFinds((f) => ({ key: askedKey, by: { ...(f.key === askedKey ? f.by : {}), [s.id]: got } })) })
    return () => { findTurn.current++ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedKey, searchKey, again])
  const looking = searching && (textKey !== askedKey || searched.some((s) => finds.key !== askedKey || !finds.by[s.id]))
  /** Every record held of each table: the weeks on screen, and what a search found in other months. */
  const all = useMemo(() => Object.fromEntries(sources.map((s) => {
    const d = data[s.id]
    return [s.id, withFound(d?.rows ?? [], finds.by[s.id]?.rows ?? [], d?.cols.find((c) => c.pk)?.title)]
  })) as Record<string, NcRecord[]>, [sources, data, finds])
  /** The same, narrowed to what is being looked for. */
  const held = useMemo(() => (!texts.length ? all : Object.fromEntries(sources.map((s) => {
    const cols = data[s.id]?.cols ?? [], look = searchedFields(s, cols)
    return [s.id, all[s.id].filter((r) => rowHit(r, look, titleOf(s, r, cols), texts))]
  })) as Record<string, NcRecord[]>), [sources, data, all, texts])

  // Details of the main records some entries point at (extra days of an event). The server hands back only the ticked fields.
  const { appId } = useContext(EditCtx)
  const [mains, setMains] = useState<Record<string, Main>>({})
  const mainKeys = (s: CalSource) => [...new Set((all[s.id] ?? []).map((r) => String(r[s.linked!.linkField!] ?? '')).filter(Boolean))].sort()
  const withMain = sources.filter(hasMain)
  const mainAll = JSON.stringify(withMain.map((s) => [s.id, s.connectionId, s.linked, mainKeys(s)]))
  const readMain = (s: CalSource) => { const keys = mainKeys(s); return keys.length ? getLinked(appId, block.id, s.id, s.linked!, keys) : Promise.resolve<LinkedData>({ fields: [], records: {} }) }
  const mainText = useRef<Record<string, string>>({})   // what is shown, as the live check below compares it
  const loadMain = (s: CalSource) => {
    readMain(s)
      .then((d) => { mainText.current[s.id] = JSON.stringify(d); setMains((m) => ({ ...m, [s.id]: d })) })
      .catch((e) => setMains((m) => ({ ...m, [s.id]: { fields: [], records: {}, err: String((e as Error).message ?? e) } })))
  }
  useEffect(() => { withMain.forEach(loadMain) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mainAll, appId])
  useEffect(() => startLive(
    withMain.map((s) => ({
      id: `${s.id}~main`, tableId: s.linked!.tableId!, conn: s.connectionId, reload: () => loadMain(s),
      shown: () => mainText.current[s.id], signature: async () => JSON.stringify(await readMain(s)), // people need not be able to read that table themselves
    })), sec, liveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mainAll, sec, appId])
  /** The main record's ticked fields for an entry, as text. */
  const mainOf = (e: Entry): [string, string][] => {
    const field = e.src.linked?.linkField, d = hasMain(e.src) ? mains[e.src.id] : undefined
    const rec = d && field ? d.records[String(e.row[field] ?? '')] : undefined
    return rec ? d!.fields.map((f) => [f, showText(rec[f])]) : []
  }
  const mainMissing = (e: Entry) => {
    const field = e.src.linked?.linkField, d = hasMain(e.src) ? mains[e.src.id] : undefined
    const key = field ? String(e.row[field] ?? '') : ''
    return !!(d && !d.err && d.fields.length && key && !d.records[key])
  }
  /** What the buttons in an entry's popup need: where the server finds them, and how to refresh afterwards. */
  const scopeFor = (s: CalSource): ContextType<typeof ActionCtx> => ({
    blockId: block.id, sourceId: s.id, keyField: data[s.id]?.cols.find((c) => c.pk)?.title,
    reload: () => { sources.forEach((x) => { void loadOne(x) }); setAgain((n) => n + 1) }, // new rows may land in this table or another one shown here
    applyRow: (key: unknown, row: NcRecord) => {
      const pk = data[s.id]?.cols.find((c) => c.pk)?.title
      if (!pk) return
      setData((d) => ({ ...d, [s.id]: { ...d[s.id], rows: d[s.id].rows.map((r) => (r[pk] === key ? { ...r, ...row } : r)) } }))
      setFinds((f) => (f.by[s.id] ? { ...f, by: { ...f.by, [s.id]: { ...f.by[s.id], rows: f.by[s.id].rows.map((r) => (r[pk] === key ? { ...r, ...row } : r)) } } } : f))
      setOpen((o) => (o && o.src.id === s.id && o.row[pk] === key ? { ...o, row: { ...o.row, ...row } } : o))
    },
  })

  // An entry read with only some of its fields is completed when it opens: until then the popup shows "…" for the rest.
  const slim = isSlim(open?.row), openPk = open?.cols.find((c) => c.pk)?.title, openKey = open && openPk ? open.row[openPk] : undefined
  const [openErr, setOpenErr] = useState('')
  useEffect(() => {
    if (!slim || !open || !openPk) return
    const s = open.src
    let on = true
    setOpenErr('')
    fullRow(s.tableId!, openPk, openKey, { viewId: s.viewId, conn: s.connectionId })
      .then((r) => { if (on) setOpen((o) => (o && o.src.id === s.id && o.row[openPk] === openKey ? { ...o, row: wholeRow(o.row, r) } : o)) })
      .catch((e) => { if (on) setOpenErr(String((e as Error).message ?? e)) })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slim, open?.src.id, openPk, openKey])
  const openEntry = useMemo(() => (open && isSlim(open.row) ? { ...open, row: waitingRow(open.row, open.cols) } : open), [open])

  const entries = useMemo(
    () => sources.flatMap((s, i) => (hidden.has(s.id) && canHide(cfg, s) ? [] : buildEntries(s, i, held[s.id] ?? [], data[s.id]?.cols ?? [], cfg?.radius))),
    [sources, data, held, hidden, cfg?.radius, cfg?.allowHide],
  )
  const errors = sources.filter((s) => data[s.id]?.err)
  const mainErrors = withMain.filter((s) => mains[s.id]?.err)

  // ---- date range being shown ----
  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const gridStart = (d: Date) => addDays(d, -((d.getDay() - weekStart + 7) % 7))
  const range = useMemo(() => {
    if (view === 'week') { const a = gridStart(cursor); return { from: a, to: addDays(a, 6) } }
    if (view === 'agenda') return { from: monthStart, to: new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0) }
    const a = gridStart(monthStart)
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0)
    const weeks = Math.ceil((((+gridStart(last) - +a) / 86400000) + 7) / 7)
    return { from: a, to: addDays(a, weeks * 7 - 1) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cursor, weekStart])
  // How many entries each table has on the days shown. Undefined until that table has answered for these weeks: the legend then
  // shows "…" and not 0, which looked like "no bookings" while a slow table was still on its way.
  const counts = useMemo(() => {
    const m: Record<string, number | undefined> = {}
    sources.forEach((s, i) => {
      const d = data[s.id]
      m[s.id] = !d || (!d.err && (d.win !== winKey || (d.days && (d.days.from > range.from || d.days.to < range.to)))) ? undefined : buildEntries(s, i, held[s.id] ?? [], d.cols).filter((e) => +e.firstDay <= +range.to && +e.lastDay >= +range.from).length
    })
    return m
  }, [sources, data, held, winKey, range])
  const waiting = sources.some((s) => !(hidden.has(s.id) && canHide(cfg, s)) && counts[s.id] === undefined)
  // Entries that are not on screen although they exist: said in words, or the days just look empty.
  const older = useMemo(() => sources.flatMap((s) => {
    const d = data[s.id], rows = d?.rows ?? []
    if (!d || d.err || (hidden.has(s.id) && canHide(cfg, s))) return []
    if (!d.newest) return d.total !== undefined && d.total > rows.length ? [`Only ${rows.length.toLocaleString()} of the ${d.total.toLocaleString()} entries of “${s.label}” around this month are loaded, so some days can look emptier than they are.`] : []
    // read the old way: past the oldest entry that was read there is nothing to show
    if (rows.length < Math.min(s.limit ?? 500, 1000)) return []
    const first = Math.min(...rows.map((r) => readDateValue(r[s.startField!])).filter((t) => !Number.isNaN(t)))
    return Number.isFinite(first) && first > +range.from ? [`Only the newest ${rows.length.toLocaleString()} entries of “${s.label}” are loaded, so days before ${new Date(first).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} can look empty.`] : []
  }), [sources, data, hidden, range, cfg])
  const bare = waiting && !searching && !entries.some((e) => e.firstDay <= range.to && e.lastDay >= range.from)   // no entry to show yet: grey ones on some days
  const byDay = useMemo(() => groupByDay(entries, range.from, range.to), [entries, range])

  // the entry picked from the finds comes into view once its day is drawn
  useEffect(() => {
    const el = toFind.current && foundAt ? box.current?.querySelector('[data-found]') : undefined
    if (!el) return
    toFind.current = false
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [foundAt, byDay, view])
  /** To the day of a find. A weekend the calendar doesn't show has no day to go to: its record opens instead. */
  const goTo = (e: Entry) => {
    const day = e.firstDay, off = !weekends && view !== 'agenda' && [0, 6].includes(day.getDay())
    toFind.current = !off
    setCursor(day); setTappedDay(day); setMoreDay(dayKey(day)); setFoundAt(e.key)
    if (off) setOpen(e)
  }

  const step = (n: number) => { setFoundAt(undefined); setTappedDay(undefined); setCursor((c) => view === 'week' ? addDays(c, 7 * n) : new Date(c.getFullYear(), c.getMonth() + n, 1)) }
  const goToday = () => { setFoundAt(undefined); setTappedDay(undefined); setCursor(startOfDay(new Date())) }
  const today = startOfDay(new Date())
  const title = view === 'week'
    ? `${range.from.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${range.to.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

  if (!sources.length) return <div className="empty">Add a table to this calendar in the inspector →</div>

  const days: Date[] = []
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) if (weekends || (d.getDay() !== 0 && d.getDay() !== 6)) days.push(d)
  const cols = weekends ? 7 : 5
  const weekdayNames = days.slice(0, cols).map((d) => d.toLocaleDateString(undefined, { weekday: 'short' }))

  const chip = (e: Entry, day: Date, compact = false) => {
    const contL = +e.firstDay < +day, contR = +e.lastDay > +day
    const pairs = [...(e.src.detailFields ?? []).map((f): [string, string] => [f, showText(e.row[f], e.cols.find((c) => c.title === f))]), ...mainOf(e)].filter(([, v]) => v)
    const detail = pairs.map(([f, v]) => `${f}: ${v}`)
    const title = [e.title, e.src.label, ...detail].join('\n')
    const pick = (ev: ReactMouseEvent) => { ev.stopPropagation(); setOpen(e) }
    // Week view: an entry can be a card showing its time, table and details, or its title on up to two lines.
    const look = view === 'week' ? weekChip : 'compact'
    if (look !== 'compact') {
      const time = showTime && e.hasTime && !contL ? timeLabel(e) : ''
      const meta = [contL ? '◂ continued' : time, sources.length > 1 ? e.src.label : '', contR ? 'continues ▸' : ''].filter(Boolean).join(' · ')
      return (
        <button key={e.key + dayKey(day)} data-found={e.key === foundAt ? '' : undefined} className={'cal-chip big ' + look + (e.style.fontWeight ? ' b' : '')} style={e.style} title={title} onClick={pick}>
          <span className="cal-t">{e.title}</span>
          {meta && <span className="cal-meta">{meta}</span>}
          {look === 'card' && pairs.length > 0 && (
            <span className="cal-dets">
              {pairs.map(([f, v], i) => <span key={`${i}:${f}`} className="cal-det"><small>{f}</small><span>{v}</span></span>)}
            </span>
          )}
        </button>
      )
    }
    return (
      <button key={e.key + dayKey(day)} data-found={e.key === foundAt ? '' : undefined} className={'cal-chip' + (contL ? ' cl' : '') + (contR ? ' cr' : '')} style={e.style} title={title} onClick={pick}>
        {contL && <span className="cal-arr">◂</span>}
        {showTime && !contL && e.hasTime && <span className="cal-time">{timeLabel(e)}</span>}
        <span className="cal-t">{e.title}</span>
        {!compact && contR && <span className="cal-arr">▸</span>}
      </button>
    )
  }

  const dayCell = (d: Date) => {
    const k = dayKey(d), list = byDay.get(k) ?? []
    const expanded = moreDay === k
    const maxPerDay = perDay(cfg, view === 'week' ? 'week' : 'month')
    const shown = expanded ? list : list.slice(0, maxPerDay)
    const other = view === 'month' && d.getMonth() !== cursor.getMonth()
    return (
      <div key={k} className={'cal-day' + (other ? ' other' : '') + (+d === +today ? ' today' : '') + (view === 'week' ? ' tall' + (cfg?.weekText === 'large' ? ' large' : '') : '')}>
        <div className="cal-num">{view === 'week' ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) : d.getDate()}</div>
        {shown.map((e) => chip(e, d))}
        {bare && greyDay(d) && <i className="sk" style={{ width: `${60 + (d.getDate() * 7) % 38}%` }} aria-hidden="true" />}
        {!expanded && list.length > shown.length && <button className="cal-more" onClick={() => setMoreDay(k)}>+{list.length - shown.length} more</button>}
        {expanded && list.length > maxPerDay && <button className="cal-more" onClick={() => setMoreDay(undefined)}>show less</button>}
      </div>
    )
  }

  /** For fingers: one entry as a tall row with everything the chips and their tooltips say, in full. */
  const entryRow = (e: Entry) => {
    const end = e.src.endField ? parseWhen(e.row[e.src.endField]) : undefined
    const when = whenText({ start: e.start, startTime: e.hasTime, end: end?.date, endTime: end?.hasTime }, showTime)
    const more = [sources.length > 1 ? e.src.label : '', ...(e.src.detailFields ?? []).map((f) => showText(e.row[f], e.cols.find((c) => c.title === f))), ...mainOf(e).filter(([, v]) => v).map(([f, v]) => `${f}: ${v}`)].filter(Boolean).join(' · ')
    return (
      <button key={e.key} type="button" data-found={e.key === foundAt ? '' : undefined} className="tcal-row" style={{ ['--c' as string]: e.accent }} onClick={() => setOpen(e)}>
        <span><b>{e.title}</b>{(when || more) && <small>{when && <em>{when}</em>}{when && more ? ' · ' : ''}{more}</small>}</span>
        <i aria-hidden="true">›</i>
      </button>
    )
  }
  const touchMonth = () => {
    const sel = openDay(days, monthStart, today, tappedDay), list = byDay.get(dayKey(sel)) ?? []
    return (
      <div className="tcal">
        <div className="tcal-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ...(heightOf(block).value ? { ['--cal-day-h' as string]: `${heightOf(block).value}px` } : {}) }}>
          {weekdayNames.map((n, i) => <div key={i} className="tcal-wd" aria-hidden="true">{n}</div>)}
          {days.map((d) => {
            const k = dayKey(d), on = +d === +sel, all = byDay.get(k) ?? [], { dots, more } = dotsFor(all)
            return (
              <button key={k} type="button" className={'tcal-day' + (d.getMonth() !== monthStart.getMonth() ? ' other' : '') + (+d === +today ? ' today' : '') + (on ? ' on' : '')} aria-pressed={on} aria-current={+d === +today ? 'date' : undefined}
                aria-label={`${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}, ${all.length === 0 ? 'nothing' : all.length === 1 ? '1 entry' : `${all.length} entries`}`} onClick={() => setTappedDay(d)}>
                <b>{d.getDate()}</b>
                {bare && greyDay(d) && <span className="tcal-dots"><i className="sk" /></span>}
                {dots.length > 0 && <span className="tcal-dots">{dots.map((e) => <i key={e.key} style={{ background: e.accent }} />)}{more > 0 && <small>+{more}</small>}</span>}
              </button>
            )
          })}
        </div>
        <section ref={dayList} className="tcal-list" aria-live="polite" aria-label="The day's entries">
          <h3>{sel.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          {list.length ? list.map(entryRow) : waiting ? <Skeleton kind="list" say="Loading the entries…" /> : <p>{searching ? 'Nothing that matches on this day.' : 'Nothing on this day.'}</p>}
        </section>
      </div>
    )
  }

  // ---- what was found, in any month ----
  const finding = () => {
    const { next, past } = inOrder(entries, today), n = entries.length
    const first = next.slice(0, LISTED), rest = past.slice(0, LISTED - first.length)
    const off = sources.filter((s) => !searched.includes(s))
    const more = searched.filter((s) => { const f = finds.by[s.id]; return f && !f.err && f.total !== undefined && f.total > f.rows.length })
    const names = (l: CalSource[]) => l.map((s) => `“${s.label}”`).join(', ')
    const row = (e: Entry) => {
      const detail = [sources.length > 1 ? e.src.label : '', ...(e.src.detailFields ?? []).map((f) => showText(e.row[f], e.cols.find((c) => c.title === f)))].filter(Boolean).join(' · ')
      return (
        <li key={e.key} className={'cal-hit' + (e.key === foundAt ? ' on' : '')}>
          <button type="button" className="cal-hit-go" title="Go to this day" onClick={() => goTo(e)}>
            <i style={{ background: e.accent }} aria-hidden="true" />
            <span className="cal-hit-t"><b>{e.title}</b>{detail && <small>{detail}</small>}</span>
            <span className="cal-hit-when">{e.start.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}{showTime && e.hasTime ? `, ${timeLabel(e)}` : ''}</span>
          </button>
          <button type="button" className="cal-hit-open" aria-label={`Open ${e.title}`} onClick={() => setOpen(e)}>Open</button>
        </li>
      )
    }
    const failed = searched.filter((s) => finds.by[s.id]?.err), near = searched.filter((s) => finds.by[s.id]?.near)
    return (
      <section className="cal-hits" aria-label="What was found">
        <p className="cal-hits-n" role="status">{looking ? <Loading inline>{n ? `${n} found so far, looking in other months…` : 'Looking in every month…'}</Loading> : n ? `${n}${more.length ? '+' : ''} found` : `Nothing found for “${texts.join('” and “')}”.`}</p>
        {n > 0 && <div className="cal-hits-list">
          {first.length > 0 && <><h4>Today and later</h4><ul>{first.map(row)}</ul></>}
          {rest.length > 0 && <><h4>Earlier</h4><ul>{rest.map(row)}</ul></>}
        </div>}
        {!looking && (more.length > 0 || n > LISTED) && <p className="warn">There are more matches than are listed. Type more to narrow it down.</p>}
        {failed.map((s) => <p key={s.id} className="warn" role="alert">Other months of “{s.label}” could not be searched: {finds.by[s.id].err}</p>)}
        {near.length > 0 && <p className="warn">Only the entries around this month were searched in {names(near)}.</p>}
        {off.length > 0 && <p className="warn">Not searched, because it is switched off: {names(off)}.</p>}
      </section>
    )
  }

  const agendaDays = [...byDay.keys()].sort()

  return (
    <div className="cal" ref={box} onClick={(e) => e.stopPropagation()}>
      <div className="cal-bar">
        <div className="cal-nav">
          <button onClick={() => step(-1)} aria-label="Previous">‹</button>
          {touch ? <b className="cal-title">{title}</b> : <button onClick={goToday}>Today</button>}
          <button onClick={() => step(1)} aria-label="Next">›</button>
          {touch && <button onClick={goToday}>Today</button>}
        </div>
        {!touch && <b className="cal-title">{title}</b>}
        {sec !== 0 && errors.length === 0 && <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}>●</span>}
        <div className="cal-views">
          {(['month', 'week', 'agenda'] as View[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} aria-pressed={touch ? view === v : undefined} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>
          ))}
        </div>
      </div>

      {(cfg?.search || searching) && (
        <div className="cal-find">
          {cfg?.search && <div className="cal-find-box" role="search">
            <input type="search" value={typed} aria-label="Search this calendar" placeholder="Search every month: a name, phone or number" autoComplete="off" enterKeyHint="search"
              onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setTyped('') }} />
            {typed && <button type="button" onClick={() => setTyped('')}>Clear</button>}
          </div>}
          {searching && finding()}
        </div>
      )}

      {waiting && <div className="dr-note" role="status"><Loading inline>Loading this month’s entries…</Loading></div>}
      {older.map((t) => <div key={t} className="dr-note warn" role="note">{t}</div>)}

      {cfg?.legend !== false && (
        <div className="cal-legend">
          {sources.map((s, i) => {
            const swatch = swatchOf(s, i)
            const allowed = canHide(cfg, s)                 // the builder decides, per calendar
            const off = allowed && hidden.has(s.id)
            return (
              <button key={s.id} className={'cal-key' + (off ? ' off' : '')} disabled={!allowed} aria-pressed={touch && allowed ? !off : undefined}
                onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })}
                title={allowed ? (off ? 'Show on the calendar' : 'Hide from the calendar') : undefined}>
                <span className="cal-sw" style={swatch} />{s.label}<small aria-label={counts[s.id] === undefined ? 'Loading' : undefined}>{counts[s.id] ?? <Spinner />}</small>
              </button>
            )
          })}
        </div>
      )}
      {errors.map((s) => <div key={s.id} className="empty err">{s.label}: {data[s.id].err}</div>)}
      {mainErrors.map((s) => <div key={`m${s.id}`} className="empty err">{s.label}, details from the main record: {mains[s.id].err}</div>)}

      {view === 'agenda' ? (
        <div className="cal-agenda">
          {agendaDays.length === 0 && (waiting ? <Skeleton kind="list" say="Loading the entries…" /> : <div className="empty">{searching ? 'Nothing that matches this month.' : 'Nothing on the calendar this month.'}</div>)}
          {agendaDays.map((k) => {
            const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10))
            return (
              <div key={k} className={'cal-arow' + (+d === +today ? ' today' : '')}>
                <div className="cal-adate"><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { weekday: 'short' })}</small></div>
                <div className="cal-alist">
                  {touch ? byDay.get(k)!.map(entryRow) : byDay.get(k)!.map((e) => (
                    <button key={e.key} data-found={e.key === foundAt ? '' : undefined} className="cal-aitem" onClick={() => setOpen(e)}>
                      <span className="cal-bar-mark" style={{ background: e.accent, ...(e.style.border ? { outline: String(e.style.border) } : {}) }} />
                      <span className="cal-atext">
                        <b>{e.title}</b>
                        <small>{[e.src.label, timeLabel(e), ...(e.src.detailFields ?? []).map((f) => showText(e.row[f], e.cols.find((c) => c.title === f))), ...mainOf(e).filter(([, v]) => v).map(([f, v]) => `${f}: ${v}`)].filter(Boolean).join(' · ')}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : touch && view === 'month' ? touchMonth() : (
        <div className="cal-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ...(heightOf(block).value ? { ['--cal-day-h' as string]: `${heightOf(block).value}px` } : {}) }}>
          {weekdayNames.map((n, i) => <div key={i} className="cal-wd">{n}</div>)}
          {days.map(dayCell)}
        </div>
      )}
      {open && openEntry && <RecordModal entry={openEntry} waiting={!slim ? undefined : openErr ? `The rest of this record could not be loaded (${openErr}). Close it and open it again.` : <Loading inline>Loading the rest of this record…</Loading>} block={block} views={popupViews} main={mainOf(open)} missing={mainMissing(open)} scope={scopeFor(open.src)} onClose={() => setOpen(undefined)} />}
    </div>
  )
}

/** A small sample of how this table's entries look, for the legend (own-colour tables show a colour wheel). */
function swatchOf(s: CalSource, i: number): CSSProperties {
  const base = CAL_PALETTE[i % CAL_PALETTE.length]
  const f = s.fill
  let first = base
  let bg = base
  if (f.mode === 'fixed') { first = bg = cleanColor(f.color) ?? base }
  else if (f.mode === 'option') {
    const cs = Object.values(f.map ?? {}).map(cleanColor).filter((x): x is string => !!x)
    if (cs.length) { first = cs[0]; bg = cs.length > 1 ? `conic-gradient(${[...cs, cs[0]].join(',')})` : cs[0] }
  } else { bg = 'conic-gradient(#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7,#ef4444)' }
  const line = s.border.mode === 'fixed' ? cleanColor(s.border.color) : s.border.mode === 'same' ? first : undefined
  const st: CSSProperties = (s.fillStyle ?? 'solid') === 'solid' ? { background: bg } : { background: 'var(--panel)', border: `2px solid ${first}` }
  if (line && (s.fillStyle ?? 'solid') === 'solid') st.border = `2px ${s.borderStyle ?? 'solid'} ${line}`
  return st
}
