import { useEffect, useRef, useState } from 'react'
import type { DuplicatePlan } from './api'
import { dayDate, dayText, MAX_COPIES, monthDays, ready, toggleDay } from './duplicate-core'
import type { Copy } from './duplicate-core'
import { oneTap } from './one-tap'
import './css/touch-kanban.css'

/** What the window needs to know about the record being copied, and how to make the copies. */
export interface DuplicateRequest {
  name: string                 // the original's name: every copy starts with it
  nameLabel: string
  dateLabel: string
  day?: string                 // the original's day, marked on the calendar
  time?: string                // its time of day, which every copy keeps
  moves: string[]              // other dates that move along
  plan: DuplicatePlan          // the money fields to warn about and, for extra days, the table they go into
  create: (copies: Copy[], choices: Choices) => Promise<void>   // throws with a message if nothing was created
}
/** What the person decided in the window, besides the days: money fields to copy anyway, and how the new table is filled. */
export interface Choices { keepMoney?: string[]; connect?: Record<string, string> }

let push: ((r: DuplicateRequest) => void) | null = null
/** Opens the "duplicate this record" window. It lives outside the tables, so a live update behind it cannot close it. */
export const askDuplicate = (r: DuplicateRequest) => push?.(r)

export function DuplicateHost() {
  const [req, setReq] = useState<DuplicateRequest>()
  useEffect(() => {
    push = (r) => { oneTap(); setReq(r) }
    const over = () => setReq(undefined)   // a sensitive page was closed
    window.addEventListener('app-visit-ended', over)
    return () => { push = null; window.removeEventListener('app-visit-ended', over) }
  }, [])
  return req ? <DuplicateWindow req={req} onClose={() => { oneTap(); setReq(undefined) }} /> : null
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const long = (day: string) => dayDate(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const short = (day: string) => dayDate(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

function DuplicateWindow({ req, onClose }: { req: DuplicateRequest; onClose: () => void }) {
  const today = dayText(new Date())
  const [month, setMonth] = useState(() => { const d = dayDate(req.day && req.day > today ? req.day : today); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [copies, setCopies] = useState<Copy[]>([])
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)   // a double tap is quicker than `disabled`: the copies must not be made twice
  const [error, setError] = useState('')
  const days = req.plan.days, money = req.plan.money
  const [keep, setKeep] = useState<string[]>([])   // money fields start out unticked: copying one is a deliberate choice
  const [connect, setConnect] = useState<Record<string, string>>(() => Object.fromEntries((days?.targets ?? []).map((t) => [t.field, t.from])))
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  })
  const chosen = new Set(copies.map((c) => c.date))
  const full = copies.length >= MAX_COPIES
  const turn = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
  const create = async () => {
    if (!ready(copies) || lock.current) return
    lock.current = true
    setBusy(true); setError('')
    const choices: Choices = days ? (days.locked ? {} : { connect }) : keep.length ? { keepMoney: keep } : {}
    try { await req.create(copies.map((c) => ({ ...c, name: c.name.trim() })), choices); onClose() }
    catch (e) { setError(String((e as Error).message ?? e)); setBusy(false); lock.current = false }
  }
  const one = days ? 'day' : 'copy', many = days ? 'days' : 'copies'
  return (
    // a click beside the window closes it only while nothing has been picked, so choices are not lost by accident
    <div className="dialog-bg dup-bg" onClick={(e) => { e.stopPropagation(); if (!copies.length && !busy) onClose() }}>
      <div ref={box} tabIndex={-1} className="dialog dup" role="dialog" aria-modal="true" aria-label={days ? 'Add days' : 'Duplicate record'} onClick={(e) => e.stopPropagation()}>
        <h3>{days ? 'Add days to' : 'Duplicate'} “{req.name || 'this record'}”</h3>
        {days ? (
          <>
            <div className="dup-warn" role="note">
              <b>⚠ Keep money on the main record only.</b>
              <span>Sales totals and other financial information stay on this record, so your reports count them once. Don’t type them into the new days.</span>
              {money.length > 0 && <span>Never copied: {money.join(', ')}.</span>}
            </div>
            <p>Click each extra day. Each one is added to “{days.table}” and linked back to this record.</p>
          </>
        ) : (
          <>
            <div className="dup-warn" role="note">
              <b>⚠ Don’t copy financial information, such as sales totals.</b>
              <span>The original already holds it. A copy of it would be counted a second time in your reports.</span>
              {money.length > 0 ? (
                <fieldset className="dup-money"><legend>Left empty on the copies. Tick one only if every copy really has its own:</legend>
                  {money.map((f) => (
                    <label key={f} className="check"><input type="checkbox" disabled={busy} checked={keep.includes(f)} onChange={(e) => setKeep((k) => (e.target.checked ? [...k, f] : k.filter((x) => x !== f)))} />{f}</label>
                  ))}
                </fieldset>
              ) : <span>No money fields are marked for this button, so every field is copied. Check that none of them would add to your totals.</span>}
              {keep.length > 0 && <strong role="alert">{keep.join(', ')} will be copied onto every copy, and your reports will count {keep.length === 1 ? 'it' : 'them'} again.</strong>}
            </div>
            <p>Click each day that needs a copy. Apart from {req.nameLabel}, {req.dateLabel}{req.moves.length ? `, ${req.moves.join(', ')} (which move along)` : ''}{money.length ? ' and the money fields above' : ''}, each copy is the same as the original.</p>
          </>
        )}
        <div className="dup-cal">
          <div className="dup-nav">
            <button type="button" aria-label="Previous month" onClick={() => turn(-1)}>‹</button>
            <b aria-live="polite">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
            <button type="button" aria-label="Next month" onClick={() => turn(1)}>›</button>
          </div>
          <div className="dup-grid">
            {WEEKDAYS.map((d) => <span key={d} className="dup-wd" aria-hidden="true">{d}</span>)}
            {monthDays(month.getFullYear(), month.getMonth()).map((day, i) => day ? (
              <button type="button" key={day} aria-pressed={chosen.has(day)} aria-label={long(day) + (day === req.day ? ' (the original record)' : '')}
                className={'dup-day' + (chosen.has(day) ? ' on' : '') + (day === req.day ? ' orig' : '') + (day === today ? ' today' : '')}
                disabled={busy || (full && !chosen.has(day)) || (!!days && day === req.day)} onClick={() => setCopies((c) => toggleDay(c, day, req.name))}>{Number(day.slice(8))}</button>
            ) : <span key={`b${i}`} />)}
          </div>
          <small>{req.day ? `The ringed day is the original (${short(req.day)})${days ? ', which is already on this record' : ''}.` : `The original has no ${req.dateLabel} yet.`}{req.time ? (days ? ` Days keep its time, ${req.time}, if the new table’s date column holds times.` : ` Copies keep its time, ${req.time}.`) : ''}</small>
        </div>
        {copies.length > 0 && (
          <div className="dup-list">
            {copies.map((c) => (
              <div className="dup-row" key={c.date}>
                <span>{short(c.date)}</span>
                <input value={c.name} disabled={busy} aria-label={`Name for the ${one} on ${long(c.date)}`} className={c.name.trim() ? '' : 'missing'}
                  onChange={(e) => setCopies((list) => list.map((x) => (x.date === c.date ? { ...x, name: e.target.value } : x)))} />
                <button type="button" disabled={busy} aria-label={`Remove the ${one} on ${long(c.date)}`} onClick={() => setCopies((list) => list.filter((x) => x.date !== c.date))}>✕</button>
              </div>
            ))}
          </div>
        )}
        {days && (
          <fieldset className="dup-links"><legend>How the fields connect</legend>
            <div className="dup-link fixed"><span>{days.link}</span><i>← this record’s number</i></div>
            <div className="dup-link fixed"><span>{days.name}</span><i>← the name typed above</i></div>
            <div className="dup-link fixed"><span>{days.date}</span><i>← the day picked above</i></div>
            {days.targets.map((t) => days.locked ? (
              <div className="dup-link fixed" key={t.field}><span>{t.field}</span><i>{t.from ? `← ${t.from}` : 'left empty'}</i></div>
            ) : (
              <label className="dup-link" key={t.field}><span>{t.field}</span>
                <select value={connect[t.field] ?? ''} disabled={busy} onChange={(e) => setConnect((c) => ({ ...c, [t.field]: e.target.value }))}>
                  <option value="">Leave empty</option>
                  {t.options.map((o) => <option key={o} value={o}>Copy {o}</option>)}
                </select>
              </label>
            ))}
            <small>{days.locked ? 'The admin set these.' : 'A copied value is stored on each new day. Money fields are never offered.'}</small>
          </fieldset>
        )}
        {full && <small>That is the most that can be made at once ({MAX_COPIES}).</small>}
        {copies.length > 0 && !ready(copies) && <small>Every {one} needs a name.</small>}
        {error && <div className="dup-error" role="alert">{error}</div>}
        <div className="dialog-btns">
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !ready(copies)} onClick={() => void create()}>
            {busy ? 'Creating…' : copies.length ? `${days ? 'Add' : 'Create'} ${copies.length} ${copies.length === 1 ? one : many}` : 'Pick a day'}
          </button>
        </div>
      </div>
    </div>
  )
}
