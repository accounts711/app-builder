import { Dropdown } from './Dropdown'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { backLabel, barSpan, defaultSel, presetsOf, singleDay, stepLabel, stepRange, stepWords } from './daterange-core'
import type { RangeSel } from './daterange-core'
import { DateRangeCtx } from './daterange-ctx'
import { asCustom, customProblem, daysOf } from './datescope-core'
import { addDays, parseYMD, RANGE_LABELS, ymd } from './timechart-core'
import type { TcRange } from './timechart-core'
import type { PageDateRange } from './types'
import { Sheet } from './Sheet'
import { useTouch } from './touch'
import './css/daterange.css'
import './css/cards.css'
import './css/touch-forms.css'

/**
 * Two date boxes. A change is passed on once both dates make sense together; until then a line says what is missing and the range
 * in use stays. There is a short wait while typing (each key makes a new date), and none on leaving a box or pressing Enter.
 */
export function CustomDates({ from, to, onChange, wait = 500 }: { from?: string; to?: string; onChange: (from: string, to: string) => void; wait?: number }) {
  const id = useId()
  const [draft, setDraft] = useState({ from: from ?? '', to: to ?? '' })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => { clearTimeout(timer.current); setDraft({ from: from ?? '', to: to ?? '' }) }, [from, to])
  useEffect(() => () => clearTimeout(timer.current), [])
  const problem = customProblem(draft.from, draft.to)
  const apply = (d: typeof draft) => { clearTimeout(timer.current); if (!customProblem(d.from, d.to) && (d.from !== from || d.to !== to)) onChange(d.from, d.to) }
  const edit = (p: Partial<typeof draft>) => {
    const d = { ...draft, ...p }
    setDraft(d); clearTimeout(timer.current)
    timer.current = setTimeout(() => apply(d), wait)
  }
  const box = (k: 'from' | 'to', label: string) => (
    <label>{label}
      <input type="date" min="2000-01-01" value={draft[k]} aria-invalid={!!problem} aria-describedby={problem ? id : undefined}
        onChange={(e) => edit({ [k]: e.target.value })} onBlur={() => apply(draft)} onKeyDown={(e) => { if (e.key === 'Enter') apply(draft) }} />
    </label>
  )
  return (
    <span className="dr-custom">
      {box('from', 'From')}{box('to', 'To')}
      {problem && <span className="dr-problem" id={id} role="status">{problem} The dates shown have not changed.</span>}
    </span>
  )
}

/** Custom dates with a finger: two big date boxes on a card; nothing changes until the button is pressed. */
function DatesSheet({ from, to, onDone, onClose }: { from?: string; to?: string; onDone: (from: string, to: string) => void; onClose: () => void }) {
  const [d, setD] = useState({ from: from ?? '', to: to ?? '' })
  const problem = customProblem(d.from, d.to)
  return (
    <Sheet kind="choose" width={560} title="Choose dates" className="flt-sheet" onClose={onClose} footer={<button type="button" className="primary" disabled={!!problem} onClick={() => onDone(d.from, d.to)}>Show these dates</button>}>
      <div className="two-dates">
        <label>From<input type="date" min="2000-01-01" value={d.from} onChange={(e) => setD({ ...d, from: e.target.value })} /></label>
        <label>To<input type="date" min="2000-01-01" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} /></label>
      </div>
      {problem && <p className="dr-problem" role="status">{problem}</p>}
    </Sheet>
  )
}

/** One day at a time: its name in large words, arrows, a date box and a way back to today. Days still to come can be picked too. */
function DayBar({ range, sel, now, setSel }: { range: PageDateRange; sel: RangeSel; now: number | Date; setSel: (s: RangeSel, keep?: boolean) => void }) {
  const today = ymd(+new Date(now)), only = singleDay(sel, now), day = only ?? today, one = parseYMD(day)!
  // (a link can open the page on a longer range: the page has only one day at a time)
  useEffect(() => { if (!only) setSel({ range: 'today' }) }, [only, setSel])
  const go = (d: string) => { if (parseYMD(d) != null) setSel(d === today ? { range: 'today' } : { range: 'custom', from: d, to: d }, true) }
  const note = typeof range.note === 'string' ? range.note.trim() : ''
  return (
    <div className="dr-bar day" role="group" aria-label="The day shown on this page" onClick={(e) => e.stopPropagation()}>
      <h2 className="dr-day" aria-live="polite">{new Date(one).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })}{day !== today && <small>not today</small>}</h2>
      <span className="dr-days">
        <button type="button" aria-label="Day before" onClick={() => go(ymd(addDays(one, -1)))}>‹</button>
        <input type="date" aria-label="Day" value={day} onChange={(e) => go(e.target.value)} />
        <button type="button" onClick={() => go(today)}>Today</button>
        <button type="button" aria-label="Day after" onClick={() => go(ymd(addDays(one, 1)))}>›</button>
      </span>
      {note && <p className="dr-rules">{note}</p>}
    </div>
  )
}

/** The date range at the top of a page: the choices, two date boxes for custom dates, and the chosen days in words. */
export function DateRangeBar({ range }: { range?: PageDateRange }) {
  const dates = useContext(DateRangeCtx)
  const touch = useTouch(), [asking, setAsking] = useState(false)
  // on a phone the choices are one row to slide along: the one in use is brought into it
  const chips = useRef<HTMLDivElement>(null), inUse = dates?.sel.step ? dates.sel.from : dates?.sel.range
  useEffect(() => { const row = chips.current, on = row?.querySelector<HTMLElement>('.on'); if (row && on) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - on.offsetWidth) / 2 }, [inUse, touch])
  if (!dates) return null
  const { sel, now, setSel } = dates
  if (range?.look === 'day') return <DayBar range={range} sel={sel} now={now} setSel={setSel} />
  const offered = presetsOf(range)
  // the page's own opening range is always there to go back to, and a link can open on a range this page doesn't offer
  const extra = [...new Set([defaultSel(range).range, ...(sel.step ? [] : [sel.range])])].filter((r) => !offered.includes(r))
  const list = [...offered.filter((r) => r !== 'custom'), ...extra.filter((r) => r !== 'custom'), ...([...offered, ...extra].includes('custom') ? ['custom' as const] : [])]
  // dates the arrows picked have a name of their own among the choices, and are in the address so a link opens on them
  const cur = sel.step ? undefined : sel.range, stepped = sel.step ? stepLabel(sel, now) : ''
  const steps = range?.step !== false, by = range?.stepBy, words = stepWords(sel, now, by), back = stepRange(sel, -1, now, by), next = stepRange(sel, 1, now, by)
  const step = (to: ReturnType<typeof stepRange>) => { if (to) setSel(to, true) }
  const onKey = (e: KeyboardEvent) => {
    if (!steps || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || (e.target as Element).closest('input, select, [role=dialog]')) return
    e.preventDefault(); step(e.key === 'ArrowLeft' ? back : next)
  }
  // (an arrow that can't go further stays reachable: a disabled button would drop the keyboard's place)
  const arrow = (to: typeof back, dir: 'Previous' | 'Next') => <button type="button" className="dr-arrow" aria-label={`${dir} ${words}`} title={to ? `${dir} ${words}` : dir === 'Next' ? 'These are the latest dates' : 'No earlier dates'} aria-disabled={!to || undefined} onClick={() => step(to)}>{dir === 'Next' ? '›' : '‹'}</button>
  const span = steps
    ? <span className="dr-steps"><span className="dr-step">{arrow(back, 'Previous')}<span className="dr-span" aria-live="polite">{barSpan(sel, now)}</span>{arrow(next, 'Next')}</span>
        {sel.step && <button type="button" className="dr-back" onClick={(e) => { e.currentTarget.closest('.dr-bar')?.querySelector<HTMLElement>('.dr-arrow')?.focus(); setSel(defaultSel(range), true) }}>{backLabel(defaultSel(range))}</button>}</span>
    : <span className="dr-span" aria-live="polite">{daysOf(sel, now).label}</span>
  const pick = (r: TcRange) => { if (r !== cur) setSel(r === 'custom' ? asCustom(sel, now) : ({ range: r } satisfies RangeSel)) }
  const note = typeof range?.note === 'string' ? range.note.trim() : ''
  if (touch) {
    const own = sel.range === 'custom' ? sel : asCustom(sel, now)
    return (
      <div className="dr-bar" role="group" aria-label="Dates shown on this page" onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="dr-chips" ref={chips}>
          {stepped && <button type="button" aria-pressed className="on">{stepped}</button>}
          {list.map((r) => <button key={r} type="button" aria-pressed={r === cur} aria-haspopup={r === 'custom' ? 'dialog' : undefined} className={r === cur ? 'on' : ''} onClick={() => (r === 'custom' ? setAsking(true) : pick(r))}>{RANGE_LABELS[r]}</button>)}
        </div>
        {span}
        {note && <p className="dr-rules">{note}</p>}
        {asking && <DatesSheet from={own.from} to={own.to} onClose={() => setAsking(false)} onDone={(from, to) => { setAsking(false); setSel({ range: 'custom', from, to }) }} />}
      </div>
    )
  }
  return (
    <div className="dr-bar" role="group" aria-label="Dates shown on this page" onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
      <div className="dr-presets">
        {stepped && <button type="button" aria-pressed className="on">{stepped}</button>}
        {list.map((r) => <button key={r} type="button" aria-pressed={r === cur} className={r === cur ? 'on' : ''} onClick={() => pick(r)}>{RANGE_LABELS[r]}</button>)}
      </div>
      {/* the same choices as a list, on narrow screens (css/daterange.css shows one or the other) */}
      <label className="dr-select">Dates
        <Dropdown label="Dates" value={cur ?? ''} onPick={(r) => { if (r) pick(r as TcRange) }} options={[...(stepped ? [{ value: '', label: stepped }] : []), ...list.map((r) => ({ value: r, label: RANGE_LABELS[r] }))]} />
      </label>
      {cur === 'custom' && <CustomDates from={sel.from} to={sel.to} onChange={(from, to) => setSel({ range: 'custom', from, to })} />}
      {span}
      {note && <p className="dr-rules">{note}</p>}
    </div>
  )
}
