import { Loading } from './Loading'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ConnContext } from './attachments'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { calendarDay, rowsOfDays } from './datescope-core'
import { windowFilters } from './daterange-core'
import { DrillPanel } from './DrillPanel'
import { buildHeat, heatFields, heatLegend, HEAT_MARK, heatNote, heatReads, heatReady, heatShade } from './heat-core'
import type { HeatDay } from './heat-core'
import { heightOf } from './height-core'
import { startLive } from './live'
import { LiveScopeCtx } from './page-ctx'
import { getColumns, getRecords, questionSignature } from './nocodb'
import { StackedRecord } from './RelatedRecords'
import { TapCard } from './TapCard'
import { addDays, floorP, parseYMD, ymd } from './timechart-core'
import { useTouch } from './touch'
import type { Block, ColumnMeta, Filter, HeatConfig, NcRecord } from './types'
import './css/daterange.css'
import './css/results.css'

const LIMIT = 5000
const EMPTY: HeatConfig = {}
/** A month with one number per day, coloured against what is usual for that day. Clicking a day opens its record. */
export function HeatCalendarBlock({ block, editor }: { block: Block; editor?: boolean }) {
  const cal = block.config.calendar, c = cal?.heat ?? EMPTY, ws = cal?.weekStart ?? 1
  const page = useContext(DateRangeCtx), sel = scopeSel(block.config.dateScope, page?.sel), now = useToday(), selKey = sel ? JSON.stringify(sel) : ''
  const start = () => { const d = sel ? calendarDay(sel, now) : new Date(now); return new Date(d.getFullYear(), d.getMonth(), 1).getTime() }
  const [month, setMonth] = useState(start), [monthFor, setMonthFor] = useState(selKey)
  if (monthFor !== selKey) { setMonthFor(selKey); if (sel) setMonth(start()) }     // the page's dates moved: open the month they end in
  const m = new Date(month), from = floorP(month, 'week', ws), endOfMonth = new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime(), lastWeek = floorP(addDays(endOfMonth, -1), 'week', ws), to = addDays(lastWeek, 7)
  const need = heatReads(c, from, to), ready = heatReady(c)
  const [data, setData] = useState<{ key: string; rows: NcRecord[]; cols: ColumnMeta[]; err?: string; cut?: boolean }>()
  const key = JSON.stringify([c.connectionId, c.tableId, c.viewId, c.dateField, c.filters, heatFields(c), ymd(need.start), ymd(need.end)])
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!ready) return
    let on = true
    const days = { field: c.dateField!, start: need.start, end: need.end }, filters = [...(c.filters ?? []), ...windowFilters(days.field, days)]
    getColumns(c.tableId!, c.connectionId, true).then(async (cols) => {
      const has = new Set(cols.map((x) => x.title)), fields = heatFields(c, cols.find((x) => x.pk)?.title).filter((f) => has.has(f))
      const ask = (f: Filter[]) => getRecords(c.tableId!, LIMIT, { saved: true, viewId: c.viewId, conn: c.connectionId, filters: f, fields, sort: { field: c.dateField!, dir: 'desc' } })
      const { rows } = await rowsOfDays(ask, filters, days, LIMIT)
      if (on) setData({ key, rows, cols, cut: rows.length >= LIMIT })
    }).catch((e: Error) => { if (on) setData({ key, rows: [], cols: [], err: e.message }) })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, again])
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => (ready ? startLive([{ id: block.id, tableId: c.tableId!, conn: c.connectionId, reload: () => setAgain((n) => n + 1), signature: () => questionSignature(c.tableId!, { viewId: c.viewId, filters: c.filters, conn: c.connectionId }) }], block.config.refreshSec, liveScope) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, ready, block.config.refreshSec])
  const fresh = data?.key === key
  const heat = useMemo(() => (data ? buildHeat(c, data.rows, from, to, now) : undefined), [data, c, from, to, now])
  const [open, setOpen] = useState<HeatDay>()
  // with a finger: the first tap on a day says what pointing at it says, with a button to its records
  const touch = useTouch() && !editor, host = useRef<HTMLDivElement>(null), [tapKey, setTap] = useState<string>()

  if (!ready) return <div className="empty">Pick the table, its date and the number to show in the settings →</div>
  if (data?.err && fresh) return <div className="empty err">{data.err}</div>
  const weekends = cal?.showWeekends ?? true, days: number[] = []
  for (let t = from; t < to; t = addDays(t, 1)) if (weekends || (new Date(t).getDay() !== 0 && new Date(t).getDay() !== 6)) days.push(t)
  const cols = weekends ? 7 : 5, step = (n: number) => setMonth(new Date(m.getFullYear(), m.getMonth() + n, 1).getTime())
  const pk = data?.cols.find((x) => x.pk)?.title, one = open?.rows.length === 1 && pk ? open.rows[0][pk] : undefined
  const tapped = touch && tapKey && fresh ? heat?.days.get(tapKey) : undefined, colon = tapped?.say.indexOf(': ') ?? 0
  const scale = c.scale === 'blueOrange' ? 'bo' : 'rg', h = heightOf(block).value
  return (
    <div className="cal heat" ref={host} onClick={(e) => { if (!editor) e.stopPropagation(); if (touch) setTap(undefined) }}>
      <div className="cal-bar">
        <div className="cal-nav">
          <button type="button" onClick={() => step(-1)} aria-label="Previous month">‹</button>
          <button type="button" onClick={() => setMonth(new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime())}>Today</button>
          <button type="button" onClick={() => step(1)} aria-label="Next month">›</button>
        </div>
        <b className="cal-title">{m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        {!fresh && <span className="dr-note" role="status"><Loading inline>Loading…</Loading></span>}
      </div>
      {heat?.error ? <div className="ss-warn" role="status">⚠ {heat.error}</div> : (
        <>
          {cal?.legend !== false && (
            <ul className="heat-legend" aria-label="What the colours mean">
              {heatLegend(c, heat?.sign).map((l) => <li key={l.step} title={touch ? undefined : l.detail || undefined}><i className={`${scale}${heatShade(c, l.step)}`} aria-hidden="true">{c.compare === 'fixed' ? '' : HEAT_MARK[l.step]}</i>{l.label}{touch && l.detail && <small>{l.detail}</small>}</li>)}
              <li><i className="off" aria-hidden="true" />Today, not finished</li>
            </ul>
          )}
          <div className={'cal-grid heat-grid' + (fresh ? '' : ' wait')} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ...(h ? { ['--cal-day-h' as string]: `${h}px` } : {}) }}>
            {days.slice(0, cols).map((t) => <div key={'w' + t} className="cal-wd">{new Date(t).toLocaleDateString(undefined, { weekday: 'short' })}</div>)}
            {days.map((t) => {
              const k = ymd(t), d = heat?.days.get(k), other = t < month || t >= endOfMonth, can = !!d?.rows.length && !editor
              const cls = 'heat-day' + (other ? ' other' : '') + (d?.state === 'today' ? ' today' : '') + (d?.step ? ` ${scale}${heatShade(c, d.step)}` : d?.state === 'today' && d.value != null ? ' off' : '')
              const inside = <><span className="heat-n">{new Date(t).getDate()}{d?.step && c.compare !== 'fixed' ? <em aria-hidden="true">{HEAT_MARK[d.step]}</em> : null}</span>{d?.text && <b>{d.text}</b>}{d?.sub && <small>{d.sub}</small>}{d?.state === 'today' && d.value != null && <small>so far</small>}</>
              if (touch && d) return <button type="button" key={k} data-day={k} className={cls + (tapKey === k ? ' on' : '')} aria-label={d.say} aria-expanded={tapKey === k} onClick={(e) => { e.stopPropagation(); setTap(tapKey === k ? undefined : k) }}>{inside}</button>
              return can ? <button type="button" key={k} className={cls} title={d!.say} aria-label={d!.say} onClick={() => setOpen(d)}>{inside}</button> : <div key={k} className={cls} title={d?.say}>{inside}</div>
            })}
          </div>
          <div className="dr-note">{heatNote(c)}{data?.cut ? ' There are too many rows to read them all, so the oldest days may be missing.' : ''}</div>
        </>
      )}
      {tapped && (
        <TapCard key={tapped.key} host={host} label={tapped.say} onClose={() => setTap(undefined)} at={() => host.current?.querySelector(`[data-day="${tapped.key}"]`)?.getBoundingClientRect()}
          recordsLabel={tapped.rows.length === 1 && pk ? 'Show record' : 'Show records'} onRecords={tapped.rows.length ? () => { setTap(undefined); setOpen(tapped) } : undefined}>
          <b className="tapcard-h">{tapped.say.slice(0, colon)}</b>
          <p>{tapped.say.charAt(colon + 2).toUpperCase() + tapped.say.slice(colon + 3)}</p>
          {tapped.sub && <p className="mute">{tapped.sub}</p>}
        </TapCard>
      )}
      {open && (one !== undefined
        ? <ConnContext.Provider value={c.connectionId}><StackedRecord tableId={c.tableId!} recordKey={one} viewId={c.recordViewId} onClose={() => setOpen(undefined)} /></ConnContext.Provider>
        : <DrillPanel drill={{ connectionId: c.connectionId, tableId: c.tableId, viewId: c.viewId, dateField: c.dateField, filters: c.filters, recordViewId: c.recordViewId }} at={{ title: block.title || 'Rows', start: parseYMD(open.key)!, end: addDays(parseYMD(open.key)!, 1) }} onClose={() => setOpen(undefined)} />)}
    </div>
  )
}
