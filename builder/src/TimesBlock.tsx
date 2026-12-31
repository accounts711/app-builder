// Available times: a month calendar of a weekly pattern, where staff take single times or whole days out of it. Changes wait until
// Save. The server (server/index.mjs saveTimes) decides which rows that writes, and then calls the workflow that rebuilds the
// website's own copy of the times.
import { Skeleton } from './Loading'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { allows } from './access-core'
import { rebuildTimes, saveTimes, websiteOf } from './api'
import { useToday } from './daterange-ctx'
import { EditCtx } from './editing'
import { startLive } from './live'
import { notify } from './n8n'
import { getAllRecords, getColumns, getSignature } from './nocodb'
import { LiveScopeCtx, PrintCtx } from './page-ctx'
import { blockedOf, byTime, dayState, patternOf, sameTimes, timeKey, unreadRows, weekdayOf } from './times-core'
import type { DayState, TimesDay } from './times-core'
import type { Block, TimesConfig } from './types'
import './css/times.css'

const WORDS: Record<DayState, string> = { open: 'Open', part: 'Part', blocked: 'Blocked', closed: 'Closed' }
const LONG: Record<DayState, string> = { open: 'open', part: 'partly open', blocked: 'blocked', closed: 'closed, no times on this weekday' }
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const local = (day: string) => new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))
const plus = (day: string, n: number) => { const d = local(day); d.setDate(d.getDate() + n); return iso(d) }
const say = (day: string, long = false) => local(day).toLocaleDateString('en-IE', { weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short' })
const ready = (c?: TimesConfig) => !!(c?.weekly?.tableId && c.weekly.dayField && c.weekly.timeField && c.blocked?.tableId && c.blocked.dateField && c.blocked.timeField)

interface Read { pattern: string[][]; days: Map<string, TimesDay>; unread: number; lost: { key: unknown; date: string }[]; pk: string }
interface Pending { times: string[]; reason: string; seen: string[] }
type Changes = ReadonlyMap<string, Pending>

export function TimesBlock({ block, editor }: { block: Block; editor?: boolean }) {
  const cfg = block.config.times, w = cfg?.weekly ?? {}, b = cfg?.blocked ?? {}, ahead = cfg?.daysAhead ?? 30
  const app = useContext(EditCtx), printing = useContext(PrintCtx), today = iso(new Date(useToday(true)))
  const may = !editor && app.appId != null && (app.role === 'editor' || allows(cfg?.roles ?? [], app.role, app.user))
  const [data, setData] = useState<Read>(), [err, setErr] = useState('')
  const [month, setMonth] = useState(today.slice(0, 7)), [several, setSeveral] = useState(false), [sel, setSel] = useState<ReadonlySet<string>>(() => new Set())
  const [changes, setChanges] = useState<Changes>(() => new Map()), [busy, setBusy] = useState(false), [stale, setStale] = useState('')

  const setup = JSON.stringify([w, b]), can = ready(cfg), run = useRef(0)
  const load = useCallback(async (): Promise<Read | undefined> => {
    if (!can) return undefined
    const mine = ++run.current
    try {
      const cols = await getColumns(b.tableId!, b.connectionId), pk = cols.find((c) => c.pk)?.title
      if (!pk) throw new Error('The table of blocked times needs a primary key.')
      const [week, off] = await Promise.all([
        getAllRecords(w.tableId!, { conn: w.connectionId, filters: w.filters, fields: [w.dayField!, w.timeField!], cap: 5000 }),
        getAllRecords(b.tableId!, { conn: b.connectionId, fields: [pk, b.dateField!, b.timeField!, ...(b.reasonField ? [b.reasonField] : [])], cap: 20000 }),
      ])
      if (off.truncated || week.truncated) throw new Error('There are too many rows to read them all.')
      const got = { pattern: patternOf(week.rows, w.dayField!, w.timeField!), ...blockedOf(off.rows, b, pk), lost: unreadRows(off.rows, b, pk), pk }
      if (run.current === mine) { setData(got); setErr('') }
      return got
    } catch (e) { if (run.current === mine) setErr(String((e as Error).message ?? e)); return undefined }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup, can])
  useEffect(() => { setData(undefined); void load(); return () => { run.current++ } }, [load])
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => {
    if (!can) return
    return startLive([{ t: w.tableId!, c: w.connectionId }, { t: b.tableId!, c: b.connectionId }].map((x) => ({ id: `${block.id}~${x.t}`, tableId: x.t, conn: x.c, reload: () => void load(), signature: () => getSignature(x.t, x.c) })), block.config.refreshSec, liveScope)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can, setup, load, block.config.refreshSec])
  // closing the tab with changes that were not saved asks first
  const dirty = changes.size > 0
  useEffect(() => {
    if (!dirty) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', ask)
    return () => removeEventListener('beforeunload', ask)
  }, [dirty])

  const patternFor = (day: string) => data?.pattern[weekdayOf(day)] ?? []
  const now = (day: string): { times: string[]; reason: string } => changes.get(day) ?? data?.days.get(day) ?? { times: [], reason: '' }
  const last = plus(today, ahead)

  const days = useMemo(() => {
    const first = local(month + '-01'), lead = (first.getDay() + 6) % 7, count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
    return [...Array<undefined>(lead).fill(undefined), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
  }, [month])
  const move = (n: number) => { const d = local(month + '-01'); d.setMonth(d.getMonth() + n); setMonth(iso(d).slice(0, 7)) }

  if (!can) return <div className="empty">{editor ? 'Choose the table of weekly times and the table of blocked times in the settings →' : 'This is not set up yet.'}</div>
  if (!data) return err ? <div className="empty err" role="alert">The times could not be read. {err} <button type="button" onClick={() => void load()}>Try again</button></div> : <Skeleton kind="list" say="Loading the times…" />

  /** Changes some days at once. A day put back to how it was is no change. */
  const edit = (list: string[], f: (day: string, was: { times: string[]; reason: string }) => { times: string[]; reason: string }) => {
    setStale('')
    setChanges((all) => {
      const next = new Map(all)
      for (const day of list) {
        const saved = data.days.get(day), was = next.get(day) ?? saved ?? { times: [], reason: '' }, to = f(day, was)
        const times = [...to.times].sort(byTime), reason = times.length ? to.reason : '', seen = next.get(day)?.seen ?? saved?.times ?? []
        if (sameTimes(times, saved?.times ?? []) && sameTimes(seen, saved?.times ?? []) && reason.trim() === (saved?.reason ?? '')) next.delete(day); else next.set(day, { times, reason, seen })
      }
      return next
    })
  }
  const chosen = [...sel].sort(), useful = chosen.filter((d) => patternFor(d).length || now(d).times.length)
  const all = [...new Map(useful.flatMap((d) => [...patternFor(d), ...now(d).times]).map((t) => [timeKey(t), t])).values()].sort(byTime)
  const has = (day: string, t: string) => now(day).times.some((x) => timeKey(x) === timeKey(t))
  const flip = (t: string) => {
    const on = useful.filter((d) => has(d, t) || patternFor(d).some((x) => timeKey(x) === timeKey(t))), open = on.every((d) => has(d, t))
    edit(on, (d, was) => ({ ...was, times: open ? was.times.filter((x) => timeKey(x) !== timeKey(t)) : has(d, t) ? was.times : [...was.times, patternFor(d).find((x) => timeKey(x) === timeKey(t)) ?? t] }))
  }
  const whole = (block: boolean) => edit(useful, (d, was) => (block ? { ...was, times: [...new Map([...patternFor(d), ...was.times].map((t) => [timeKey(t), t])).values()] } : { times: [], reason: '' }))
  const withTimes = useful.filter((d) => now(d).times.length), reasons = [...new Set(withTimes.map((d) => now(d).reason))]
  const pick = (day: string, many: boolean) => setSel((s) => { if (!many) return s.size === 1 && s.has(day) ? new Set() : new Set([day]); const n = new Set(s); if (n.has(day)) n.delete(day); else n.add(day); return n })

  /** Says how the website's workflow went, for days that are saved already: "Try again" only calls that workflow. */
  const website = async (dates: string[], ask: () => Promise<{ website?: { ok: boolean; message?: string } }>) => {
    const about = `times-${block.id}`, site = await ask().then((r) => r.website, (e: Error) => ({ ok: false, message: e.message }))
    if (site?.ok) notify('The website’s times are updated.', 'ok', undefined, about)
    else notify(`Saved, but the website’s times were not updated: ${(site?.message ?? 'it is not known how that went').replace(/\.$/, '')}.`, 'error', { label: 'Try again', run: () => website(dates, () => rebuildTimes(app.appId!, block, dates)) }, about)
  }
  const save = async () => {
    setBusy(true); setStale('')
    try {
      const r = await saveTimes(app.appId!, block, [...changes].map(([day, c]) => ({ day, times: c.times, reason: c.reason.trim(), seen: c.seen })))
      const dates = [...changes.keys()]
      await load(); setChanges(new Map()); setSel(new Set())
      notify(r.website ? 'Saved. The website is being told now.' : 'Saved.')
      if (r.website) void website(dates, () => websiteOf(app.appId!, block, r.website!.ticket))   // (nobody waits for it)
    } catch (e) {
      const fresh = await load(), moved = fresh ? [...changes].filter(([d, c]) => !sameTimes(c.seen, fresh.days.get(d)?.times ?? [])).map(([d]) => d) : []
      if ((e as { code?: string }).code === 'moved' && moved.length) {
        setChanges((x) => new Map([...x].filter(([d]) => !moved.includes(d))))
        setStale(`Nothing was saved yet: someone else has changed ${moved.map((d) => say(d)).join(', ')} since. ${moved.length > 1 ? 'Those days show' : 'That day shows'} how it is now, without your change. Check, then save again.`)
      } else {
        // days that did get written are no longer changes
        if (fresh) setChanges((x) => new Map([...x].filter(([d, c]) => !(sameTimes(c.times, fresh.days.get(d)?.times ?? []) && c.reason.trim() === (fresh.days.get(d)?.reason ?? ''))).map(([d, c]) => [d, { ...c, seen: fresh.days.get(d)?.times ?? [] }])))
        setStale(String((e as Error).message ?? e))
      }
    } finally { setBusy(false) }
  }

  const list = [...new Set([...data.days.keys(), ...changes.keys()])].filter((d) => d >= today && now(d).times.length).sort()
  const title = local(month + '-01').toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })
  return (
    <div className="times" onClick={(e) => e.stopPropagation()}>
      {err && <p className="ss-err" role="alert">The times could not be read again, so this may be out of date. {err}</p>}
      {editor && data.unread > 0 && <div className="ss-warn" role="status">{data.unread} {data.unread > 1 ? 'rows of the table of blocked times have' : 'row of the table of blocked times has'} times but no day the app can read in “{b.dateField}”, so {data.unread > 1 ? 'they block' : 'it blocks'} nothing here. To find {data.unread > 1 ? 'them' : 'it'}, look for {data.pk} {data.lost.slice(0, 10).map((x) => `${String(x.key)} (${x.date ? `“${x.date.slice(0, 30)}”` : 'empty'})`).join(', ')}{data.lost.length > 10 ? ` and ${data.lost.length - 10} more` : ''} in that table, and fill in the date or empty the times. Only you see this, here in the builder.</div>}
      <div className="times-cols">
        <div className="times-cal">
          <div className="times-bar">
            <button type="button" aria-label="Month before" disabled={month <= today.slice(0, 7)} onClick={() => move(-1)}>‹</button>
            <b aria-live="polite">{title}</b>
            <button type="button" aria-label="Month after" onClick={() => move(1)}>›</button>
            {month !== today.slice(0, 7) && <button type="button" onClick={() => setMonth(today.slice(0, 7))}>Today</button>}
            {may && <label className="check"><input type="checkbox" checked={several} onChange={(e) => { setSeveral(e.target.checked); if (!e.target.checked) setSel((s) => new Set([...s].slice(-1))) }} />Pick several days</label>}
          </div>
          <div className="times-grid">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d} className="times-wd" aria-hidden="true">{d}</span>)}
            {days.map((d, i) => {
              if (!d) return <span key={'x' + i} />
              const st = dayState(patternFor(d), now(d).times), past = d < today, later = !past && d > last
              return (
                <button key={d} type="button" disabled={past} aria-pressed={sel.has(d)} className={`times-day ${st}${sel.has(d) ? ' on' : ''}${d === today ? ' today' : ''}${later ? ' later' : ''}`}
                  aria-label={`${say(d, true)}, ${past ? 'over' : LONG[st]}${later ? ', customers can’t book it yet' : ''}${changes.has(d) ? ', not saved' : ''}`}
                  onClick={(e) => pick(d, several || (may && (e.metaKey || e.ctrlKey)))}>
                  <b>{+d.slice(8)}{changes.has(d) && <i className="times-dot" />}</b><span>{past ? '' : WORDS[st]}</span>
                </button>
              )
            })}
          </div>
          <p className="hint">Customers can book up to {say(last)}.{days.some((d) => d && d > last) ? ' Later days have a dashed edge: you can block them already, but customers can’t pick them yet.' : ''}</p>
        </div>
        {!printing && <div className="times-side" aria-live="polite">
          {!chosen.length ? <p className="hint">{may ? 'Pick a day to block or open its times.' : 'Pick a day to see its times.'}</p> : <>
            <h4>{chosen.length === 1 ? say(chosen[0], true) : `${chosen.length} days`}</h4>
            {chosen.length > 1 && <p className="hint">{chosen.map((d) => say(d)).join(' · ')}</p>}
            {chosen.some((d) => d > last) && <p className="hint">Customers can’t pick {chosen.length === 1 ? 'this day' : 'all of these days'} yet: they can book up to {say(last)}.</p>}
            {!all.length ? <p className="hint">Closed: there are no times on this weekday.</p> : <>
              {may && <div className="frow"><button type="button" disabled={busy || useful.every((d) => ['blocked', 'closed'].includes(dayState(patternFor(d), now(d).times)))} onClick={() => whole(true)}>Block the whole day{useful.length > 1 ? 's' : ''}</button><button type="button" disabled={busy || !withTimes.length} onClick={() => whole(false)}>Open the whole day{useful.length > 1 ? 's' : ''}</button></div>}
              <div className="times-slots">
                {all.map((t) => {
                  const on = useful.filter((d) => has(d, t) || patternFor(d).some((x) => timeKey(x) === timeKey(t))), n = on.filter((d) => has(d, t)).length, st = n === 0 ? 'open' : n === on.length ? 'blocked' : 'part'
                  return <button key={timeKey(t)} type="button" className={'times-slot ' + st} disabled={!may || busy} aria-pressed={st === 'part' ? 'mixed' : st === 'blocked'} aria-label={`${t}, ${st === 'part' ? `blocked on ${n} of ${on.length} days` : st}`} onClick={() => flip(t)}><b>{t}</b><span>{st === 'part' ? `${n} of ${on.length}` : WORDS[st]}</span></button>
                })}
              </div>
              {b.reasonField && (may ? <label>Reason (only staff see this)
                <input value={reasons.length === 1 ? reasons[0] : ''} maxLength={500} disabled={busy || !withTimes.length} placeholder={reasons.length > 1 ? 'Different reasons. Typing replaces them all.' : withTimes.length ? 'e.g. Kiln repair' : 'Block a time first'} onChange={(e) => edit(withTimes, (_, was) => ({ ...was, reason: e.target.value }))} />
              </label> : reasons.some(Boolean) && <p>Reason: {reasons.filter(Boolean).join(' · ')}</p>)}
            </>}
          </>}
        </div>}
      </div>
      {stale && <p className="ss-err" role="alert">{stale}</p>}
      {may && dirty && <div className="times-save" role="status">
        <span>{changes.size} {changes.size > 1 ? 'days' : 'day'} changed, not saved yet</span>
        <button type="button" disabled={busy} onClick={() => { setChanges(new Map()); setStale('') }}>Undo</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>}
      <h4>Blocked from today on</h4>
      {!list.length ? <p className="hint">Nothing is blocked.</p> : <ul className="times-list">
        {list.map((d) => {
          const x = now(d), st = dayState(patternFor(d), x.times)
          return <li key={d}><button type="button" onClick={() => { setMonth(d.slice(0, 7)); setSel(several ? (s) => new Set([...s, d]) : new Set([d])) }}>
            <b>{say(d)}</b><span>{st === 'blocked' ? 'Whole day' : x.times.join(', ')}{st === 'closed' ? ' (closed that day anyway)' : ''}</span>{x.reason && <small>{x.reason}</small>}{changes.has(d) && <em>not saved</em>}
          </button></li>
        })}
      </ul>}
    </div>
  )
}
