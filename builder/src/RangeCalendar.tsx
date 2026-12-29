// A calendar to choose a span of days: click the first day, then the last. Used by "is within → Pick dates" in filters.
import { useEffect, useRef, useState } from 'react'
import './css/dropdown.css'
import { Floating } from './Floating'
import { clickDay, dayRole, monthTitle, monthWeeks, openMonth, shiftMonth, spanLabel } from './range-calendar-core'
import type { Span } from './range-calendar-core'
import { ymd } from './timechart-core'
import { useTouch } from './touch'
import './css/range-calendar.css'

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

/** One month with arrows. `onChange` is called once both days are chosen; the first click alone is held here. */
export function RangeCalendar({ from, to, focus, onChange }: { from?: string; to?: string; focus?: boolean; onChange: (from: string, to: string) => void }) {
  const [picking, setPicking] = useState<Partial<Span>>({ from: from ?? '', to: to ?? '' })
  const today = ymd(Date.now()), tap = useTouch() ? 'Tap' : 'Click'
  const [month, setMonth] = useState(() => openMonth(from || to ? { from, to } : { from: today }))
  const [hover, setHover] = useState<string>()
  useEffect(() => { setPicking({ from: from ?? '', to: to ?? '' }) }, [from, to])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (focus) box.current?.focus({ preventScroll: true }) }, [focus])   // the keyboard goes on from here
  const waiting = !!picking.from && !picking.to
  const pick = (day: string) => {
    const s = clickDay(picking, day)
    setPicking(s)
    if (s.done) onChange(s.from, s.to)
  }
  return (
    <div ref={box} tabIndex={-1} className="rcal" role="group" aria-label="Choose the first day, then the last day" onMouseLeave={() => setHover(undefined)}>
      <div className="rcal-head">
        <button type="button" aria-label="Month before" onClick={() => setMonth((m) => shiftMonth(m, -1))}>‹</button>
        <strong aria-live="polite">{monthTitle(month[0], month[1])}</strong>
        <button type="button" aria-label="Month after" onClick={() => setMonth((m) => shiftMonth(m, 1))}>›</button>
      </div>
      <table className="rcal-grid">
        <thead><tr>{WEEKDAYS.map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
        <tbody>
          {monthWeeks(month[0], month[1]).map((w) => (
            <tr key={w[0].day}>
              {w.map(({ day, inMonth }) => {
                const role = dayRole(picking, day, waiting ? hover : undefined)
                return (
                  <td key={day} className={[role, inMonth ? '' : 'out', day === today ? 'today' : ''].filter(Boolean).join(' ')}>
                    <button type="button" aria-pressed={!!role && role !== 'between'} aria-label={new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                      onClick={() => pick(day)} onMouseEnter={() => setHover(day)} onFocus={() => setHover(day)}>{Number(day.slice(8, 10))}</button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rcal-hint" role="status">{waiting ? `Now ${tap.toLowerCase()} the last day.` : picking.from ? spanLabel(picking) : `${tap} the first day.`}</p>
    </div>
  )
}

/** A button showing the chosen days; it opens the calendar beside it, which closes once both days are chosen (or on Escape / a click outside). */
export function RangeButton({ from, to, onChange, startOpen }: { from?: string; to?: string; onChange: (from: string, to: string) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen), btn = useRef<HTMLButtonElement>(null)
  const close = (back: boolean) => { setOpen(false); if (back) btn.current?.focus({ preventScroll: true }) }
  return (
    <span className="rcal-wrap">
      <button type="button" ref={btn} className="rcal-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}><span aria-hidden="true">📅</span> {spanLabel({ from, to })}</button>
      {open && <Floating anchor={btn} className="rcal-pop" label="Choose dates" onClose={close}><RangeCalendar from={from} to={to} focus onChange={(f, t) => { onChange(f, t); close(true) }} /></Floating>}
    </span>
  )
}
