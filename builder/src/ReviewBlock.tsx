import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { heightPx } from './height-core'
import type { CSSProperties } from 'react'
import { updateRecord } from './api'
import { ConnContext, firstImage } from './attachments'
import { ActionCtx, canEditBlock, EditCtx, makeEditApi, sourceAsBlock } from './editing'
import type { EditApi } from './editing'
import { startLive } from './live'
import { getColumns, getRecords, getSignature } from './nocodb'
import { RecordHistory } from './RecordHistory'
import { applyBar, emptyBar, FilterBar } from './FilterBar'
import type { BarState } from './FilterBar'
import type { HistoryCtx } from './RecordHistory'
import { RecordView, resolveRecord } from './RecordView'
import { RelatedEditCtx } from './RelatedRecords'
import { Badge } from './review-icons'
import { badgeStates, clampLimit, mergeColumns, rowKey, searchText, subtitlesOf, titleOf } from './review-core'
import type { Block, ColumnMeta, NcRecord, PopupView, ReviewSource } from './types'

interface Loaded { rows: NcRecord[]; cols: ColumnMeta[]; err?: string }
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
  const listRef = useRef<HTMLDivElement>(null)
  const sec = block.config.refreshSec
  const ctx = useContext(EditCtx)

  // What identifies each table's query, so a changed setting reloads only that table.
  const keyAll = sources.map((s) => JSON.stringify([s.id, s.connectionId, s.tableId, s.viewId, s.filters, s.sort, s.limit])).join('|')

  const loadOne = useCallback(async (s: ReviewSource) => {
    try {
      const [cols, rows] = await Promise.all([
        getColumns(s.tableId!, s.connectionId),
        getRecords(s.tableId!, clampLimit(s.limit), { viewId: s.viewId, filters: s.filters, sort: s.sort, conn: s.connectionId }),
      ])
      setData((d) => ({ ...d, [s.id]: { rows, cols } }))
    } catch (e) {
      setData((d) => ({ ...d, [s.id]: { rows: [], cols: [], err: String((e as Error).message ?? e) } }))
    }
    setSynced(new Date())
  }, [])

  useEffect(() => { sources.forEach((s) => { void loadOne(s) }) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keyAll, loadOne])

  // Live updates: the server tells us when a table changes (or we check every `refreshSec` seconds); only that table is reloaded.
  useEffect(() => startLive(
    sources.filter((s) => s.tableId).map((s) => ({
      id: s.id, tableId: s.tableId!, conn: s.connectionId, reload: () => { void loadOne(s) },
      signature: () => getSignature(s.tableId!, { viewId: s.viewId, filters: s.filters, conn: s.connectionId }),
    })), sec),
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
    return it.title.toLowerCase().includes(q) || searchText(it.row).includes(q)
  }), [all, hidden, q, passing])

  // Keep a valid record selected: the first one in the list when nothing (or something that is no longer listed) is chosen.
  // When the chosen record leaves the list (an edit made it fail a filter, say), the one that took its place is chosen, not the top.
  const current = items.find((it) => it.key === sel)
  const lastPos = useRef(0)
  if (current) lastPos.current = items.indexOf(current)
  useEffect(() => { if (!current && items.length) setSel(items[Math.min(lastPos.current, items.length - 1)].key) }, [current, items])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [current?.key])

  // Editing the record panel: only in the finished app and Preview (never on the builder canvas), only for tables that allow it.
  const save = useCallback(async (src: ReviewSource, cols: ColumnMeta[], row: NcRecord, field: string, value: unknown) => {
    const keyField = cols.find((c) => c.pk)?.title
    if (!keyField || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[keyField]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, 'popup', { id: src.id, tableId: src.tableId })
    setData((d) => d[src.id] ? { ...d, [src.id]: { ...d[src.id], rows: d[src.id].rows.map((r) => (r[keyField] === key ? { ...r, ...res.row } : r)) } } : d)
  }, [ctx.appId, block])
  const editFor = (it: Item): EditApi | undefined => {
    if (ctx.appId == null) return undefined
    const sb = sourceAsBlock(block, it.src)
    return canEditBlock(sb, ctx.role, ctx.user) ? makeEditApi(sb, it.cols, (r, f, v) => save(it.src, it.cols, r, f, v), 'popup', it.src.id) : undefined
  }

  /** Record buttons that change a record: which table the server should look in, and how the list and panel show the new values. */
  const actionScope = (it: Item) => ({
    blockId: block.id,
    sourceId: it.src.id,
    reload: () => { void loadOne(it.src) },
    next: () => go(1),   // "then go to the next record" buttons step down the list
    applyRow: (key: unknown, row: NcRecord) => {
      const k = it.cols.find((c) => c.pk)?.title
      if (!k) return
      setData((d) => d[it.src.id] ? { ...d, [it.src.id]: { ...d[it.src.id], rows: d[it.src.id].rows.map((r) => (r[k] === key ? { ...r, ...row } : r)) } } : d)
    },
  })

  const histShown = !!block.config.history && histOpen
  /** Where the history panel (or a History element in the record layout) finds this record's edits. */
  const historyFor = (it: Item): HistoryCtx => {
    const k = it.cols.find((c) => c.pk)?.title
    return { appId: ctx.appId ?? null, block, source: { id: it.src.id, tableId: it.src.tableId }, recordKey: k ? it.row[k] : undefined, version: JSON.stringify(it.row) }
  }
  const pos = current ? items.findIndex((it) => it.key === current.key) : -1
  const go = (n: number) => { const next = items[Math.max(0, Math.min(items.length - 1, (pos < 0 ? 0 : pos) + n))]; if (next) setSel(next.key) }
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
        style={{ '--c': accentOf(it.src, it.index) } as CSSProperties} onClick={() => setSel(it.key)}>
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
      </div>
    )
  }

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
          {items.length === 0 && <div className="empty">{all.length === 0 && !errors.length ? 'Loading…' : q && passing ? 'No records match your search and filters.' : q ? 'No records match your search.' : passing ? 'No records match these filters.' : 'No records.'}</div>}
        </div>
        <div className="rv-foot">
          {items.length} record{items.length === 1 ? '' : 's'}
          {sec !== 0 && errors.length === 0 && <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}> ●</span>}
        </div>
      </div>

      <div className={'rv-detail' + (histShown ? ' with-hist' : '')}>
        <div className="rv-dmain">
          {current ? <ActionCtx.Provider value={actionScope(current)}><RelatedEditCtx.Provider value={{ blockId: block.id, sourceId: current.src.id, allowed: ctx.appId != null && canEditBlock(sourceAsBlock(block, current.src), ctx.role, ctx.user) }}><Detail key={current.key} item={current} views={popupViews} editing={editFor(current)} pos={pos} total={items.length} labels={showBadgeLabels}
            onPrev={() => go(-1)} onNext={() => go(1)} historyCtx={historyFor(current)} history={block.config.history ? { open: histShown, toggle: () => setHistOpen(!histShown) } : undefined} /></RelatedEditCtx.Provider></ActionCtx.Provider> : <div className="empty">Choose a record on the left.</div>}
        </div>
        {histShown && current && (
          <RecordHistory ctx={{ ...historyFor(current), from: 'panel' }} onClose={() => setHistOpen(false)} />
        )}
      </div>
    </div>
  )
}

function Detail({ item, views, editing, pos, total, labels, onPrev, onNext, history, historyCtx }: {
  item: Item; views: PopupView[]; editing?: EditApi; pos: number; total: number; labels: boolean; onPrev: () => void; onNext: () => void; history?: { open: boolean; toggle: () => void }; historyCtx: HistoryCtx
}) {
  const s = item.src
  // The record view: this table's own designed layout, or a saved popup layout shared with other elements.
  const pseudo: Block = { id: `review-${s.id}`, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, viewId: s.viewId, config: { recordViewId: s.recordViewId, record: s.record, actions: s.actions } }
  const r = resolveRecord(pseudo, views)
  const designed = !!(r.layout?.items?.length || r.layout?.titleField)   // a designed view places its own heading
  return (
    <ConnContext.Provider value={s.connectionId}>
      <div className="rv-dhead">
        <span className="rv-chip" style={{ '--c': accentOf(s, item.index) } as CSSProperties}><span className="cal-sw" />{s.label}</span>
        {editing && <span className="editchip" title={`${editing.click === 'single' ? 'Click' : 'Double-click'} a value to edit it. Changes save straight to the database.`}>✎ Editable</span>}
        {history && <button type="button" className="rv-hbtn" aria-pressed={history.open} onClick={history.toggle} title="Who changed what, and when">🕘 History</button>}
        <span className="rv-nav">
          <button type="button" onClick={onPrev} disabled={pos <= 0} aria-label="Previous record">‹</button>
          <small>{pos >= 0 ? `${pos + 1} of ${total}` : ''}</small>
          <button type="button" onClick={onNext} disabled={pos >= total - 1} aria-label="Next record">›</button>
        </span>
      </div>
      {!designed && <h3 className="rv-dtitle">{item.title}</h3>}
      {item.badges.length > 0 && (
        <div className="rv-dbadges">
          {item.badges.map(({ badge, on }) => <Badge key={badge.id} icon={badge.icon} emoji={badge.emoji} label={badge.label} color={badge.color} on={on} size={26} showLabel={labels} />)}
        </div>
      )}
      <RecordView row={item.row} cols={item.cols} layout={r.layout} block={r.block} editing={editing} history={historyCtx} sourceId={item.src.id} />
    </ConnContext.Provider>
  )
}
