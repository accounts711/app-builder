import { Loading, Skeleton } from './Loading'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { heightPx } from './height-core'
import type { CSSProperties, ReactNode } from 'react'
import { updateRecord } from './api'
import { ConnContext, firstImage } from './attachments'
import { ActionCtx, canEditBlock, EditCtx, makeEditApi, sourceAsBlock } from './editing'
import type { EditApi } from './editing'
import { startLive } from './live'
import { LiveScopeCtx } from './page-ctx'
import { getColumns, getPage, getSignature } from './nocodb'
import { barNode, searchNode } from './bar-where'
import { textHas } from './search-core'
import type { WhereNode } from './where'
import { RecordHistory } from './RecordHistory'
import { applyBar, emptyBar, FilterBar, liveConds } from './FilterBar'
import type { BarState } from './FilterBar'
import type { HistoryCtx } from './RecordHistory'
import { RecordButtons, RecordSheet, RecordView, resolveRecord, saidValue, useTopKeys } from './RecordView'
import { RelatedEditCtx } from './RelatedRecords'
import { Badge } from './review-icons'
import { badgeStates, clampLimit, mergeColumns, rowKey, searchText, subtitlesOf, titleOf } from './review-core'
import { Sheet } from './Sheet'
import { OverCtx, useTouch, useUpright } from './touch'
import type { Block, ColumnMeta, NcRecord, PopupView, ReviewSource } from './types'
import { saved, savedText } from './undo'

interface Loaded {
  rows: NcRecord[]; cols: ColumnMeta[]; err?: string; from?: number /* when its reading began */
  // how many records the table has (`total`) and how many of them were read (`read`); with a search or filters: how many match
  // (`found`) and how many of those were read (`foundRead`); `local` = the database could not be asked, so only the records read were looked through
  total?: number; read?: number; found?: number; foundRead?: number; local?: boolean
  about?: boolean   // the database was asked a little more than the search and filters mean, so `found` is only "about"
  asked?: string    // the search and filters this answers
}
/** The most records of one table a review reads, however often "Load more" is pressed. */
const MOST = 10000
interface Item {
  key: string
  src: ReviewSource
  index: number            // position of the table in the block (for its default colour)
  row: NcRecord
  cols: ColumnMeta[]
  title: string
  subs: string[]
  badges: ReturnType<typeof badgeStates>
}

const usable = (s: ReviewSource) => !!s.tableId
// A thumbnail can come from a link field now, and a link to a web page (not a picture) would show a broken image: hide it
// instead. Keyed by address at the call site, so a new address gets a fresh try.
function Thumb({ src }: { src: string }) {
  const [broken, setBroken] = useState(false)
  return broken ? null : <img className="rv-thumb" src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
}

const accentOf = (s: ReviewSource, i: number) => s.color || ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#dc2626', '#ca8a04', '#db2777'][i % 8]

/**
 * Record review: the records of one or more tables in a list on the left, the chosen record in full on the right.
 * Every record in the list carries up to five badges that are filled in or hollow depending on its data.
 */
export function ReviewBlock({ block, popupViews }: { block: Block; popupViews: PopupView[] }) {
  const cfg = block.config.review
  const sources = useMemo(() => (cfg?.sources ?? []).filter(usable), [cfg?.sources])
  const [data, setData] = useState<Record<string, Loaded>>({})
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [bar, setBar] = useState<BarState>(emptyBar)   // the filters people can change, as this person has set them
  const [sel, setSel] = useState<string>()
  const [histOpen, setHistOpenRaw] = useState(() => { try { return localStorage.getItem('rv-history') === '1' } catch { return false } }) // remembered on this device
  const setHistOpen = (v: boolean) => { setHistOpenRaw(v); try { localStorage.setItem('rv-history', v ? '1' : '0') } catch { /* ignore */ } }
  const [synced, setSynced] = useState<Date>()
  // The search and the filters are asked of the database too, a moment after the last change: a review only reads the newest
  // few hundred records of each table, and what someone is looking for is often older than that.
  const [asking, setAsking] = useState<{ bar: BarState; query: string }>({ bar: emptyBar, query: '' })
  useEffect(() => { const t = window.setTimeout(() => setAsking({ bar, query }), 300); return () => window.clearTimeout(t) }, [bar, query])
  const [more, setMore] = useState(0)   // "Load more" was pressed this many times
  const askKey = JSON.stringify([asking.bar, asking.query.trim()])
  useEffect(() => { setMore(0) }, [askKey])
  // (the filters people can change, as the builder set them up: a change there is a new question too)
  const barKey = JSON.stringify([block.config.filterBar, block.config.filterMatch, block.config.filterMatchLocked])
  const now = useRef({ asking, more, sources, config: block.config, askKey })
  now.current = { asking, more, sources, config: block.config, askKey }
  const turn = useRef<Record<string, number>>({})   // only the last answer asked for counts
  const listRef = useRef<HTMLDivElement>(null)
  const sec = block.config.refreshSec
  const ctx = useContext(EditCtx)
  // For a finger: held upright there is only room for the list, so a record opens in a panel; the history always opens in one.
  const touch = useTouch(), turned = useUpright() && touch
  const [panel, setPanel] = useState(false)
  const [histPanel, setHistPanel] = useState(false)
  // Turning the tablet swaps the panel beside the list for one from the bottom (or back). Not while something is open on top of
  // the record: the swap would close it, with what is being typed in it.
  const [upright, setUpright] = useState(turned)
  /** Is an editor, a question or another record open over the one on screen? (Not the filters, or a panel of another element.) */
  const over = useRef({ n: 0 })
  const overRecord = () => over.current.n > (upright && panel ? 1 : 0)   // (upright, the record's own panel is one of them)
  const busyOver = () => touch && (overRecord() || !!document.querySelector('.dialog-bg'))
  const waited = useRef(false)
  useEffect(() => {
    if (turned === upright) { waited.current = false; return }
    const swap = () => {
      if (busyOver()) { waited.current ||= overRecord(); return }
      if (turned && waited.current) setPanel(true)   // they were working on this record: it stays in view
      waited.current = false
      setUpright(turned)
    }
    swap()
    const t = window.setInterval(swap, 250)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turned, upright, panel])

  // What identifies each table's query, so a changed setting reloads only that table.
  const keyAll = sources.map((s) => JSON.stringify([s.id, s.connectionId, s.tableId, s.viewId, s.filters, s.sort, s.limit])).join('|')

  const loadOne = useCallback(async (s: ReviewSource) => {
    const from = Date.now()
    const n = (turn.current[s.id] = (turn.current[s.id] ?? 0) + 1), mine = () => turn.current[s.id] === n
    const { asking, more, sources: every, config, askKey: asked } = now.current
    const limit = Math.min(MOST, clampLimit(s.limit) * (1 + more))
    const q = { viewId: s.viewId, filters: s.filters, sort: s.sort, conn: s.connectionId }
    try {
      const cols = await getColumns(s.tableId!, s.connectionId, true)
      // The filters stand for the same thing in every table of the review (see mergeColumns), so they are read against all of them.
      const merged = mergeColumns(await Promise.all(every.map((x) => (x.id === s.id ? cols : getColumns(x.tableId!, x.connectionId, true).catch(() => [] as ColumnMeta[])))))
      const { live, any } = liveConds(config, asking.bar, merged)
      const fromBar = live.length ? barNode(live, any, cols) : {}
      const text = asking.query.trim()
      const wanted = live.length > 0 || !!text
      const tries: WhereNode[] = []
      for (const safe of [false, true]) {
        const kids = [fromBar.node, text ? searchNode(text, cols, safe) : undefined].filter((x): x is WhereNode => !!x)
        if (!kids.length || (text && kids.length < (fromBar.node ? 2 : 1))) continue
        const node: WhereNode = kids.length === 1 ? kids[0] : { t: 'and', kids }
        if (!tries.some((t) => JSON.stringify(t) === JSON.stringify(node))) tries.push(node)
      }
      const narrowed = async () => {
        if (fromBar.none) return { rows: [] as NcRecord[], total: 0 }   // a filter on a field this table does not have: none of its records pass
        for (const node of tries) {
          try { return await getPage(s.tableId!, limit, { ...q, extra: node }) } catch (e) { if ([401, 403].includes((e as { status?: number }).status ?? 0)) throw e }
        }
        return undefined
      }
      const [base, found] = await Promise.all([getPage(s.tableId!, limit, { ...q, saved: true }), wanted ? narrowed() : undefined])
      // the records that match come first; the ones read anyway follow, so nothing that was listed before is lost
      // (told apart by their key, or by everything in them when the table has none)
      const pks = cols.filter((c) => c.pk).map((c) => c.title)
      const id = (r: NcRecord) => (pks.some((k) => r[k] != null) ? JSON.stringify(pks.map((k) => r[k])) : JSON.stringify(r))
      const seen = found ? new Set(found.rows.map(id)) : undefined
      const rows = found ? [...found.rows, ...base.rows.filter((r) => !seen!.has(id(r)))] : base.rows
      if (mine()) setData((d) => ({ ...d, [s.id]: { rows, cols, from, asked, total: base.total, read: base.rows.length, found: found?.total, foundRead: found?.rows.length, about: !!fromBar.wide || !!text, local: wanted && !found } }))
    } catch (e) {
      if (mine()) setData((d) => ({ ...d, [s.id]: { rows: [], cols: [], from, asked, err: String((e as Error).message ?? e) } }))
    }
    if (mine()) setSynced(new Date())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { sources.forEach((s) => { void loadOne(s) }) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, askKey, barKey, more, loadOne])

  // Live updates: the server tells us when a table changes (or we check every `refreshSec` seconds); only that table is reloaded.
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => startLive(
    sources.filter((s) => s.tableId).map((s) => ({
      id: s.id, tableId: s.tableId!, conn: s.connectionId, reload: () => { void loadOne(s) },
      signature: () => getSignature(s.tableId!, { viewId: s.viewId, filters: s.filters, conn: s.connectionId }),
    })), sec, liveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, sec, loadOne])

  // Every record of every table, with its title and badges worked out once.
  const all = useMemo<Item[]>(() => sources.flatMap((s, index) => {
    const d = data[s.id]
    if (!d) return []
    return d.rows.map((row, i) => ({
      key: `${s.id}:${rowKey(row, d.cols, i)}`, src: s, index, row, cols: d.cols,
      title: titleOf(s, row, d.cols), subs: subtitlesOf(s, row), badges: badgeStates(s, row),
    }))
  }), [sources, data])
  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const it of all) m[it.src.id] = (m[it.src.id] ?? 0) + 1
    return m
  }, [all])

  // Filters people can change (the same bar as grids, kanbans and galleries), over the fields of every table in the review.
  const barOn = !!(block.config.filterBar?.length || block.config.allowFilters)
  const barCols = useMemo(() => mergeColumns(sources.map((s) => data[s.id]?.cols ?? [])), [sources, data])
  const allRows = useMemo(() => all.map((it) => it.row), [all])
  const passing = useMemo(() => {
    if (!barOn) return null
    const kept = applyBar(allRows, block.config, bar, barCols)
    return kept.length === allRows.length ? null : new Set(kept)
  }, [barOn, allRows, block.config, bar, barCols])

  const q = query.trim().toLowerCase()
  const items = useMemo(() => all.filter((it) => {
    if (hidden.has(it.src.id)) return false
    if (passing && !passing.has(it.row)) return false
    if (!q) return true
    return textHas(it.title.toLowerCase(), q) || textHas(searchText(it.row), q)   // (a phone number typed as digits finds it however it is spaced)
  }), [all, hidden, q, passing])

  // What the list is part of: said under it, with a button to read more, so 1,000 bookings never pass for all of them.
  const narrowing = !!q || !!passing || liveConds(block.config, bar, barCols).live.length > 0
  // (true from the first key typed until every table has answered that very question)
  const searching = narrowing && (asking.bar !== bar || asking.query !== query || sources.some((s) => !hidden.has(s.id) && !!data[s.id] && data[s.id].asked !== askKey))
  const rest = useMemo(() => {
    let left = 0, unsearched = 0, canMore = false, about = false
    for (const s of sources) {
      const d = data[s.id]
      if (!d || d.err || hidden.has(s.id)) continue
      const all = narrowing && !d.local ? d.found : d.total, got = narrowing && !d.local ? d.foundRead : d.read
      if (all === undefined || got === undefined || all <= got) continue
      if (narrowing && d.local) unsearched += all - got; else { left += all - got; if (narrowing && d.about) about = true }
      if (got < MOST) canMore = true
    }
    const n = (x: number) => x.toLocaleString()
    if (unsearched) return { text: `${n(unsearched)} older record${unsearched === 1 ? ' was' : 's were'} not looked through.`, more: canMore }
    return left ? { text: `${about ? 'About ' : ''}${n(left)} more ${narrowing ? (about ? 'that may match' : 'that match') : `record${left === 1 ? '' : 's'}`} not ${about ? 'looked through' : 'listed'} yet.`, more: canMore } : undefined
  }, [sources, data, hidden, narrowing])

  // Keep a valid record selected: the first one in the list when nothing (or something that is no longer listed) is chosen.
  // When the chosen record leaves the list (an edit made it fail a filter, say), the one that took its place is chosen, not the top.
  // With a finger, a record that leaves the list because of a colleague stays on screen until the person moves on: a panel that
  // changed by itself would throw away what is being typed, and put another record under the finger. (Their own change moves on.)
  const listed = items.find((it) => it.key === sel)
  const looking = JSON.stringify([q, bar, [...hidden]])
  const held = useRef<{ it: Item; looking: string }>(undefined), mine = useRef({ key: '', at: 0 })
  if (listed) held.current = { it: listed, looking }
  // ...unless something has been opened over the record since: then it stays too, until what is typed there is saved (which is a new
  // change of their own) or the person moves on.
  if (!listed && mine.current.key === sel && busyOver()) mine.current = { key: '', at: 0 }
  // Read again since their change and still listed: that change did not take it out, so whatever does so later is a colleague's.
  if (listed && mine.current.key === sel && (data[listed.src.id]?.from ?? 0) > mine.current.at) mine.current = { key: '', at: 0 }
  const onList = useRef(new Set<string>())
  onList.current = useMemo(() => new Set(items.map((it) => it.key)), [items])
  const last = held.current, kept = !listed && touch && last && last.it.key === sel && last.looking === looking && mine.current.key !== sel ? last.it : undefined
  const current = listed ?? (kept && (all.find((it) => it.key === sel) ?? kept))
  // (their own change to a record that is only being kept, or taking one back, does not send it away)
  const own = (it: Item, now?: NcRecord) => { if (onList.current.has(it.key)) mine.current = { key: it.key, at: Date.now() }; const h = held.current; if (now && h?.it.key === it.key) h.it = { ...h.it, row: { ...h.it.row, ...now } } }
  const lastPos = useRef(0)
  if (listed) lastPos.current = items.indexOf(listed)
  useEffect(() => {
    if (current) return
    if (items.length) setSel(items[Math.min(lastPos.current, items.length - 1)].key)
    else if (touch) { held.current = undefined; setPanel(false); setHistPanel(false) }   // the last one is done: it must not come back when a new record arrives
  }, [current, items, touch])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [current?.key])

  // Editing the record panel: only in the finished app and Preview (never on the builder canvas), only for tables that allow it.
  const save = useCallback(async (it: Item, src: ReviewSource, cols: ColumnMeta[], row: NcRecord, field: string, value: unknown) => {
    const keyField = cols.find((c) => c.pk)?.title
    if (!keyField || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[keyField]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, 'popup', { id: src.id, tableId: src.tableId })
    const show = (now: NcRecord) => setData((d) => d[src.id] ? { ...d, [src.id]: { ...d[src.id], rows: d[src.id].rows.map((r) => (r[keyField] === key ? { ...r, ...now } : r)) } } : d)
    own(it, res.row)
    show(res.row)
    if (touch) saved(savedText(field, saidValue(cols.find((c) => c.title === field), value)), res.undo, show)
  }, [ctx.appId, block, touch])
  const editFor = (it: Item): EditApi | undefined => {
    if (ctx.appId == null) return undefined
    const sb = sourceAsBlock(block, it.src)
    return canEditBlock(sb, ctx.role, ctx.user) ? makeEditApi(sb, it.cols, (r, f, v) => save(it, it.src, it.cols, r, f, v), 'popup', it.src.id) : undefined
  }

  /** Record buttons that change a record: which table the server should look in, and how the list and panel show the new values. */
  const actionScope = (it: Item) => ({
    blockId: block.id,
    sourceId: it.src.id,
    reload: () => { own(it); void loadOne(it.src) },
    next: () => go(1),   // "then go to the next record" buttons step down the list
    applyRow: (key: unknown, row: NcRecord) => {
      const k = it.cols.find((c) => c.pk)?.title
      if (!k) return
      own(it, row)
      setData((d) => d[it.src.id] ? { ...d, [it.src.id]: { ...d[it.src.id], rows: d[it.src.id].rows.map((r) => (r[k] === key ? { ...r, ...row } : r)) } } : d)
    },
  })

  const histShown = !!block.config.history && histOpen && !touch
  /** Where the history panel (or a History element in the record layout) finds this record's edits. */
  const historyFor = (it: Item): HistoryCtx => {
    const k = it.cols.find((c) => c.pk)?.title
    return { appId: ctx.appId ?? null, block, source: { id: it.src.id, tableId: it.src.tableId }, recordKey: k ? it.row[k] : undefined, version: JSON.stringify(it.row) }
  }
  const pos = current ? items.findIndex((it) => it.key === current.key) : -1
  // (no longer in the list: the one that took its place is "next")
  const from = pos >= 0 ? pos : current ? lastPos.current - 0.5 : 0
  const go = (n: number) => { const next = items[Math.max(0, Math.min(items.length - 1, n > 0 ? Math.floor(from + n) : Math.ceil(from + n)))]; if (next) setSel(next.key) }
  const onKey = (e: React.KeyboardEvent) => {
    // Keys typed in the search box or the filter controls (selects, buttons) belong to them, not to the list.
    if ((e.target as HTMLElement).closest('input, select, textarea, button, .filterbar')) return
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); go(1) }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); go(-1) }
  }

  if (!sources.length) return <div className="empty">Add a table to this record review in the inspector →</div>

  const errors = sources.filter((s) => data[s.id]?.err)
  const showBadgeLabels = cfg?.badgeLabels !== false
  const style = { height: cfg?.fill ? 'max(440px, calc(100vh - 150px))' : heightPx(block), '--rv-list': `${cfg?.listWidth ?? 320}px` } as CSSProperties
  const multi = sources.filter((s) => !hidden.has(s.id)).length > 1

  const card = (it: Item) => {
    const img = it.src.imageField ? firstImage(it.row[it.src.imageField], it.src.connectionId) : undefined
    return (
      <div key={it.key} role="option" aria-selected={current?.key === it.key} className={'rv-card' + (current?.key === it.key ? ' sel' : '')}
        style={{ '--c': accentOf(it.src, it.index) } as CSSProperties} onClick={() => { setSel(it.key); if (upright) setPanel(true) }}>
        {img && <Thumb key={img.thumb} src={img.thumb} />}
        <div className="rv-main">
          <b className="rv-title">{it.title}</b>
          {it.subs.map((s, i) => <small key={i} className="rv-sub">{s}</small>)}
          {it.badges.length > 0 && (
            <div className="rv-badges">
              {it.badges.map(({ badge, on }) => <Badge key={badge.id} icon={badge.icon} emoji={badge.emoji} label={badge.label} color={badge.color} on={on} />)}
            </div>
          )}
        </div>
        {upright && <span className="rv-go" aria-hidden="true">›</span>}
      </div>
    )
  }
  const around = (it: Item, inside: ReactNode) => <OverCtx.Provider value={over.current}><ActionCtx.Provider value={actionScope(it)}><RelatedEditCtx.Provider value={{ blockId: block.id, sourceId: it.src.id, allowed: ctx.appId != null && canEditBlock(sourceAsBlock(block, it.src), ctx.role, ctx.user) }}>{inside}</RelatedEditCtx.Provider></ActionCtx.Provider></OverCtx.Provider>
  const hist = !block.config.history ? undefined : touch ? { open: histPanel, toggle: () => setHistPanel(!histPanel) } : { open: histShown, toggle: () => setHistOpen(!histShown) }

  return (
    <div className="rv" style={style} onClick={(e) => e.stopPropagation()}>
      <div className="rv-list" onKeyDown={onKey}>
        {cfg?.search !== false && (
          <input className="rv-search" type="search" placeholder="Search records…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search records" />
        )}
        {barOn && <FilterBar block={block} columns={barCols} rows={allRows} state={bar} onChange={setBar} />}
        {cfg?.legend !== false && sources.length > 1 && (
          <div className="cal-legend">
            {sources.map((s, i) => {
              const off = hidden.has(s.id)
              const canHide = cfg?.allowHide !== false
              return (
                <button key={s.id} type="button" className={'cal-key' + (off ? ' off' : '')} disabled={!canHide}
                  onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })}
                  title={canHide ? (off ? 'Show these records' : 'Hide these records') : undefined}>
                  <span className="cal-sw" style={{ background: accentOf(s, i) }} />{s.label}<small>{counts[s.id] ?? 0}</small>
                </button>
              )
            })}
          </div>
        )}
        {errors.map((s) => <div key={s.id} className="empty err">{s.label}: {data[s.id].err}</div>)}
        <div className="rv-scroll" ref={listRef} role="listbox" tabIndex={0} aria-label="Records">
          {sources.filter((s) => !hidden.has(s.id)).map((s) => {
            const mine = items.filter((it) => it.src.id === s.id)
            if (!mine.length) return null
            return (
              <div key={s.id} className="rv-group">
                {multi && <div className="rv-ghead" style={{ '--c': accentOf(s, sources.indexOf(s)) } as CSSProperties}><span className="cal-sw" />{s.label}<small>{mine.length}</small></div>}
                {mine.map(card)}
              </div>
            )
          })}
          {items.length === 0 && sources.some((s) => s.tableId && !data[s.id]) ? <Skeleton kind="list" say="Loading the records…" /> : items.length === 0 && <div className="empty">{searching ? <Loading inline>Looking through every record…</Loading> : q && passing ? 'No records match your search and filters.' : q ? 'No records match your search.' : passing ? 'No records match these filters.' : 'No records.'}</div>}
        </div>
        {(searching || rest) && (
          <div className="list-part rv-part" role="note">
            <span>{searching ? <Loading inline>Looking through every record…</Loading> : rest!.text}</span>
            {!searching && rest!.more && <button type="button" className="linkbtn" onClick={() => setMore((m) => m + 1)}>Load more</button>}
          </div>
        )}
        <div className="rv-foot">
          {items.length} record{items.length === 1 ? '' : 's'}
          {sec !== 0 && errors.length === 0 && <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}> ●</span>}
        </div>
      </div>

      <div className={'rv-detail' + (histShown ? ' with-hist' : '')}>
        <div className="rv-dmain">
          {upright ? null : current ? around(current, <Detail key={current.key} item={current} views={popupViews} editing={editFor(current)} pos={pos} total={items.length} labels={showBadgeLabels}
            onPrev={() => go(-1)} onNext={() => go(1)} historyCtx={historyFor(current)} history={hist} />) : <div className="empty">Choose a record on the left.</div>}
        </div>
        {histShown && current && (
          <RecordHistory ctx={{ ...historyFor(current), from: 'panel' }} onClose={() => setHistOpen(false)} />
        )}
      </div>
      {upright && panel && current && around(current, <DetailSheet item={current} views={popupViews} editing={editFor(current)} pos={pos} total={items.length} labels={showBadgeLabels}
        onStep={go} historyCtx={historyFor(current)} history={hist} onClose={() => setPanel(false)} />)}
      {touch && histPanel && current && around(current, <HistorySheet ctx={{ ...historyFor(current), from: 'panel' }} title={current.title} onClose={() => setHistPanel(false)} />)}
    </div>
  )
}

/** The table's own designed layout for a record, or a saved popup layout shared with other elements. */
function layoutOf(s: ReviewSource, views: PopupView[]) {
  const pseudo: Block = { id: `review-${s.id}`, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, viewId: s.viewId, config: { recordViewId: s.recordViewId, record: s.record, actions: s.actions } }
  const r = resolveRecord(pseudo, views)
  return { ...r, designed: !!(r.layout?.items?.length || r.layout?.titleField) }   // a designed view places its own heading
}
const Badges = ({ item, labels }: { item: Item; labels: boolean }) => item.badges.length > 0 && (
  <div className="rv-dbadges">
    {item.badges.map(({ badge, on }) => <Badge key={badge.id} icon={badge.icon} emoji={badge.emoji} label={badge.label} color={badge.color} on={on} size={26} showLabel={labels} />)}
  </div>
)

/** The chosen record in a panel from the bottom: a tablet held upright, or a phone. */
function DetailSheet({ item, views, editing, pos, total, labels, onStep, history, historyCtx, onClose }: {
  item: Item; views: PopupView[]; editing?: EditApi; pos: number; total: number; labels: boolean; onStep: (d: -1 | 1) => void; history?: { open: boolean; toggle: () => void }; historyCtx: HistoryCtx; onClose: () => void
}) {
  const r = layoutOf(item.src, views)
  return (
    <ConnContext.Provider value={item.src.connectionId}>
      <RecordSheet row={item.row} name={item.title} cols={item.cols} layout={r.layout} block={r.block} editing={editing} history={historyCtx} sourceId={item.src.id} at={pos} gone={pos < 0} count={total} onStep={onStep} onClose={onClose}
        head={history && <button type="button" className="rv-hbtn" onClick={history.toggle}>History</button>}
        above={<>{!r.designed && <h3 className="rv-dtitle">{item.title}</h3>}<Badges item={item} labels={labels} /></>} />
    </ConnContext.Provider>
  )
}

/** Who changed what, in a panel of its own (for a finger). */
function HistorySheet({ ctx, title, onClose }: { ctx: HistoryCtx; title: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useTopKeys(box, onClose)
  return <Sheet className="hist-sheet" width={520} title="History" sub={title} onClose={onClose}><div ref={box} className="hist-in"><RecordHistory ctx={ctx} /></div></Sheet>
}

function Detail({ item, views, editing, pos, total, labels, onPrev, onNext, history, historyCtx }: {
  item: Item; views: PopupView[]; editing?: EditApi; pos: number; total: number; labels: boolean; onPrev: () => void; onNext: () => void; history?: { open: boolean; toggle: () => void }; historyCtx: HistoryCtx
}) {
  const s = item.src
  const r = layoutOf(s, views), touch = useTouch()
  return (
    <ConnContext.Provider value={s.connectionId}>
      <div className="rv-dhead">
        <span className="rv-chip" style={{ '--c': accentOf(s, item.index) } as CSSProperties}><span className="cal-sw" />{s.label}</span>
        {editing && !touch && <span className="editchip" title={`${editing.click === 'single' ? 'Click a value' : 'Click a dropdown, or double-click any other value,'} to edit it. Changes save straight to the database.`}>✎ Editable</span>}
        {history && <button type="button" className="rv-hbtn" aria-pressed={history.open} onClick={history.toggle} title="Who changed what, and when">{touch ? 'History' : '🕘 History'}</button>}
        <span className="rv-nav">
          <button type="button" onClick={onPrev} disabled={pos <= 0} aria-label="Previous record">‹</button>
          <small>{pos >= 0 ? `${pos + 1} of ${total}` : ''}</small>
          <button type="button" onClick={onNext} disabled={pos >= total - 1} aria-label="Next record">›</button>
        </span>
      </div>
      {!r.designed && <h3 className="rv-dtitle">{item.title}</h3>}
      <Badges item={item} labels={labels} />
      <RecordView row={item.row} cols={item.cols} layout={r.layout} block={r.block} editing={editing} history={historyCtx} sourceId={item.src.id} pinned={touch} />
      {touch && <RecordButtons layout={r.layout} block={r.block} row={item.row} />}
    </ConnContext.Provider>
  )
}
