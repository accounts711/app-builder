import { Fragment, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ContextType, CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import { ActionBtn } from './Actions'
import { getLinked, updateRecord } from './api'
import type { LinkedData } from './api'
import { ConnContext } from './attachments'
import { addDays, buildEntries, CAL_PALETTE, cleanColor, dayKey, groupByDay, startOfDay, timeLabel } from './calendar'
import type { Entry } from './calendar'
import { canHide, displayName, perDay, startsHidden } from './calendar-core'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import './css/daterange.css'
import { calendarDay } from './datescope-core'
import { heightOf } from './height-core'
import { cellText, showText } from './data'
import { ActionCtx, canEditBlock, EditCtx, makeEditApi, sourceAsBlock } from './editing'
import { startLive } from './live'
import { getColumns, getRecords, getSignature } from './nocodb'
import { RecordView, resolveRecord } from './RecordView'
import { RelatedEditCtx } from './RelatedRecords'
import { readDateValue } from './timechart-core'
import type { Block, CalSource, ColumnMeta, NcRecord, PopupView } from './types'

type View = 'month' | 'week' | 'agenda'
interface Loaded { rows: NcRecord[]; cols: ColumnMeta[]; err?: string }

const usable = (s: CalSource) => !!(s.tableId && s.startField)
/** Entries that point at a main record, with at least one of its fields chosen to be shown. */
const hasMain = (s: CalSource) => !!(s.linked?.linkField && s.linked.tableId && s.linked.fields?.length)
type Main = LinkedData & { err?: string }

function RecordModal({ entry, block, views, main, missing, scope, onClose }: {
  entry: Entry; block: Block; views: PopupView[]; main: [string, string][]; missing: boolean; scope: ContextType<typeof ActionCtx>; onClose: () => void
}) {
  const ctx = useContext(EditCtx)
  const s = entry.src
  const pseudo: Block = { id: `cal-${s.id}`, type: 'grid', title: s.label, span: 12, tableId: s.tableId, connectionId: s.connectionId, config: { recordViewId: s.recordViewId, actions: s.actions } }
  const r = resolveRecord(pseudo, views)
  // The record view's header shows the buttons not placed on the layout. Only a layout with that header switched off needs them underneath.
  const items = r.layout?.items
  const unplaced = r.layout?.headerButtons === false && items?.length ? (s.actions ?? []).filter((a) => a.inRecord !== false && !items.some((i) => i.kind === 'button' && i.buttonId === a.id)) : []
  // Editing in the popup: the same rules as a grid block's popup (who, which fields), set per table. Only in the finished app and Preview.
  const sb = sourceAsBlock(block, s)
  const save = async (row: NcRecord, field: string, value: unknown) => {
    const pk = entry.cols.find((c) => c.pk)?.title
    if (!pk || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[pk]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, 'popup', { id: s.id, tableId: s.tableId })
    scope.applyRow?.(key, res.row) // the entry on the calendar and in this popup show the new value at once
  }
  const editing = ctx.appId != null && canEditBlock(sb, ctx.role, ctx.user) ? makeEditApi(sb, entry.cols, save, 'popup') : undefined
  return (
    <div className="modal-bg" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ConnContext.Provider value={s.connectionId}>
          <ActionCtx.Provider value={scope}>
            <RelatedEditCtx.Provider value={{ blockId: block.id, sourceId: s.id, allowed: ctx.appId != null && canEditBlock(sb, ctx.role, ctx.user) }}>
              <RecordView row={entry.row} cols={entry.cols} layout={r.layout} block={r.block} editing={editing} onClose={onClose} sourceId={s.id} />
            </RelatedEditCtx.Provider>
            {editing && <p className="cal-edit-hint">{editing.click === 'single' ? 'Click a value to change it.' : 'Double-click a value to change it.'}</p>}
            {(main.length > 0 || missing) && (
              <div className="dup-linked">
                <h4>From the main record</h4>
                {missing ? <small>The main record could not be found.</small> : <dl>{main.map(([f, v]) => <Fragment key={f}><dt>{f}</dt><dd>{v || '—'}</dd></Fragment>)}</dl>}
              </div>
            )}
            {unplaced.length > 0 && <div className="rec-actions">{unplaced.map((a) => <ActionBtn key={a.id} button={a} block={r.block} row={entry.row} />)}</div>}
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
  const sec = block.config.refreshSec
  const weekStart = cfg?.weekStart ?? 1
  const weekends = cfg?.showWeekends ?? true
  const weekChip = cfg?.weekChip ?? 'compact'
  const showTime = cfg?.showTime ?? true

  useEffect(() => { setView(cfg?.view ?? 'month') }, [cfg?.view])

  // What identifies each source's query, so a changed setting reloads only what it must.
  const keys = sources.map((s) => JSON.stringify([s.id, s.connectionId, s.tableId, s.viewId, s.filters, s.startField, s.limit]))
  const keyAll = keys.join('|')

  const loadOne = useCallback(async (s: CalSource) => {
    try {
      const [cols, rows] = await Promise.all([
        getColumns(s.tableId!, s.connectionId),
        // newest first, so a busy table keeps the entries around today and later
        getRecords(s.tableId!, Math.min(s.limit ?? 500, 1000), { viewId: s.viewId, filters: s.filters, sort: { field: s.startField!, dir: 'desc' }, conn: s.connectionId }),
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

  // Details of the main records some entries point at (extra days of an event). The server hands back only the ticked fields.
  const { appId } = useContext(EditCtx)
  const [mains, setMains] = useState<Record<string, Main>>({})
  const mainKeys = (s: CalSource) => [...new Set((data[s.id]?.rows ?? []).map((r) => String(r[s.linked!.linkField!] ?? '')).filter(Boolean))].sort()
  const withMain = sources.filter(hasMain)
  const mainAll = JSON.stringify(withMain.map((s) => [s.id, s.connectionId, s.linked, mainKeys(s)]))
  const readMain = (s: CalSource) => { const keys = mainKeys(s); return keys.length ? getLinked(appId, block.id, s.id, s.linked!, keys) : Promise.resolve<LinkedData>({ fields: [], records: {} }) }
  const loadMain = (s: CalSource) => {
    readMain(s)
      .then((d) => setMains((m) => ({ ...m, [s.id]: d })))
      .catch((e) => setMains((m) => ({ ...m, [s.id]: { fields: [], records: {}, err: String((e as Error).message ?? e) } })))
  }
  useEffect(() => { withMain.forEach(loadMain) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mainAll, appId])
  useEffect(() => startLive(
    withMain.map((s) => ({
      id: `${s.id}~main`, tableId: s.linked!.tableId!, conn: s.connectionId, reload: () => loadMain(s),
      signature: async () => JSON.stringify(await readMain(s)), // people need not be able to read that table themselves
    })), sec),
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
    blockId: block.id, sourceId: s.id,
    reload: () => { sources.forEach((x) => { void loadOne(x) }) }, // new rows may land in this table or another one shown here
    applyRow: (key: unknown, row: NcRecord) => {
      const pk = data[s.id]?.cols.find((c) => c.pk)?.title
      if (!pk) return
      setData((d) => ({ ...d, [s.id]: { ...d[s.id], rows: d[s.id].rows.map((r) => (r[pk] === key ? { ...r, ...row } : r)) } }))
      setOpen((o) => (o && o.src.id === s.id && o.row[pk] === key ? { ...o, row: { ...o.row, ...row } } : o))
    },
  })

  const entries = useMemo(
    () => sources.flatMap((s, i) => (hidden.has(s.id) && canHide(cfg, s) ? [] : buildEntries(s, i, data[s.id]?.rows ?? [], data[s.id]?.cols ?? [], cfg?.radius))),
    [sources, data, hidden, cfg?.radius, cfg?.allowHide],
  )
  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    sources.forEach((s, i) => { m[s.id] = buildEntries(s, i, data[s.id]?.rows ?? [], data[s.id]?.cols ?? []).length })
    return m
  }, [sources, data])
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
  // A calendar moved to an older month by the page's dates may be past the oldest entry that was read: say so, or it looks like nothing happened
  const older = useMemo(() => (!selKey ? [] : sources.flatMap((s) => {
    const rows = data[s.id]?.rows ?? []
    if (rows.length < Math.min(s.limit ?? 500, 1000) || (hidden.has(s.id) && canHide(cfg, s))) return []
    const first = Math.min(...rows.map((r) => readDateValue(r[s.startField!])).filter((t) => !Number.isNaN(t)))
    return Number.isFinite(first) && first > +range.from ? [`Only the newest ${rows.length.toLocaleString()} entries of “${s.label}” are loaded, so days before ${new Date(first).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} can look empty.`] : []
  })), [selKey, sources, data, hidden, range, cfg])
  const byDay = useMemo(() => groupByDay(entries, range.from, range.to), [entries, range])

  const step = (n: number) => setCursor((c) => view === 'week' ? addDays(c, 7 * n) : new Date(c.getFullYear(), c.getMonth() + n, 1))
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
        <button key={e.key + dayKey(day)} className={'cal-chip big ' + look + (e.style.fontWeight ? ' b' : '')} style={e.style} title={title} onClick={pick}>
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
      <button key={e.key + dayKey(day)} className={'cal-chip' + (contL ? ' cl' : '') + (contR ? ' cr' : '')} style={e.style} title={title} onClick={pick}>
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
        {!expanded && list.length > shown.length && <button className="cal-more" onClick={() => setMoreDay(k)}>+{list.length - shown.length} more</button>}
        {expanded && list.length > maxPerDay && <button className="cal-more" onClick={() => setMoreDay(undefined)}>show less</button>}
      </div>
    )
  }

  const agendaDays = [...byDay.keys()].sort()

  return (
    <div className="cal" onClick={(e) => e.stopPropagation()}>
      <div className="cal-bar">
        <div className="cal-nav">
          <button onClick={() => step(-1)} aria-label="Previous">‹</button>
          <button onClick={() => setCursor(startOfDay(new Date()))}>Today</button>
          <button onClick={() => step(1)} aria-label="Next">›</button>
        </div>
        <b className="cal-title">{title}</b>
        {sec !== 0 && errors.length === 0 && <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}>●</span>}
        <div className="cal-views">
          {(['month', 'week', 'agenda'] as View[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>
          ))}
        </div>
      </div>

      {older.map((t) => <div key={t} className="dr-note warn" role="note">{t}</div>)}

      {cfg?.legend !== false && (
        <div className="cal-legend">
          {sources.map((s, i) => {
            const swatch = swatchOf(s, i)
            const allowed = canHide(cfg, s)                 // the builder decides, per calendar
            const off = allowed && hidden.has(s.id)
            return (
              <button key={s.id} className={'cal-key' + (off ? ' off' : '')} disabled={!allowed}
                onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })}
                title={allowed ? (off ? 'Show on the calendar' : 'Hide from the calendar') : undefined}>
                <span className="cal-sw" style={swatch} />{s.label}<small>{counts[s.id] ?? 0}</small>
              </button>
            )
          })}
        </div>
      )}
      {errors.map((s) => <div key={s.id} className="empty err">{s.label}: {data[s.id].err}</div>)}
      {mainErrors.map((s) => <div key={`m${s.id}`} className="empty err">{s.label}, details from the main record: {mains[s.id].err}</div>)}

      {view === 'agenda' ? (
        <div className="cal-agenda">
          {agendaDays.length === 0 && <div className="empty">Nothing on the calendar this month.</div>}
          {agendaDays.map((k) => {
            const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10))
            return (
              <div key={k} className={'cal-arow' + (+d === +today ? ' today' : '')}>
                <div className="cal-adate"><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { weekday: 'short' })}</small></div>
                <div className="cal-alist">
                  {byDay.get(k)!.map((e) => (
                    <button key={e.key} className="cal-aitem" onClick={() => setOpen(e)}>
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
      ) : (
        <div className="cal-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ...(heightOf(block).value ? { ['--cal-day-h' as string]: `${heightOf(block).value}px` } : {}) }}>
          {weekdayNames.map((n, i) => <div key={i} className="cal-wd">{n}</div>)}
          {days.map(dayCell)}
        </div>
      )}
      {open && <RecordModal entry={open} block={block} views={popupViews} main={mainOf(open)} missing={mainMissing(open)} scope={scopeFor(open.src)} onClose={() => setOpen(undefined)} />}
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
