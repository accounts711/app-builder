import { useContext, useEffect, useId, useRef, useState } from 'react'
import { defaultSel, presetsOf } from './daterange-core'
import type { RangeSel } from './daterange-core'
import { DateRangeCtx } from './daterange-ctx'
import { asCustom, customProblem, daysOf } from './datescope-core'
import { RANGE_LABELS } from './timechart-core'
import type { TcRange } from './timechart-core'
import type { PageDateRange } from './types'
import './css/daterange.css'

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

/** The date range at the top of a page: the choices, two date boxes for custom dates, and the chosen days in words. */
export function DateRangeBar({ range }: { range?: PageDateRange }) {
  const dates = useContext(DateRangeCtx)
  if (!dates) return null
  const { sel, now, setSel } = dates
  const offered = presetsOf(range)
  // the page's own opening range is always there to go back to, and a link can open on a range this page doesn't offer
  const extra = [...new Set([defaultSel(range).range, sel.range])].filter((r) => !offered.includes(r))
  const list = [...offered.filter((r) => r !== 'custom'), ...extra.filter((r) => r !== 'custom'), ...([...offered, ...extra].includes('custom') ? ['custom' as const] : [])]
  const pick = (r: TcRange) => { if (r !== sel.range) setSel(r === 'custom' ? asCustom(sel, now) : ({ range: r } satisfies RangeSel)) }
  const note = typeof range?.note === 'string' ? range.note.trim() : ''
  return (
    <div className="dr-bar" role="group" aria-label="Dates shown on this page" onClick={(e) => e.stopPropagation()}>
      <div className="dr-presets">
        {list.map((r) => <button key={r} type="button" aria-pressed={r === sel.range} className={r === sel.range ? 'on' : ''} onClick={() => pick(r)}>{RANGE_LABELS[r]}</button>)}
      </div>
      {/* the same choices as a list, on narrow screens (css/daterange.css shows one or the other) */}
      <label className="dr-select">Dates
        <select value={sel.range} onChange={(e) => pick(e.target.value as TcRange)}>
          {list.map((r) => <option key={r} value={r}>{RANGE_LABELS[r]}</option>)}
        </select>
      </label>
      {sel.range === 'custom' && <CustomDates from={sel.from} to={sel.to} onChange={(from, to) => setSel({ range: 'custom', from, to })} />}
      <span className="dr-span" aria-live="polite">{daysOf(sel, now).label}</span>
      {note && <p className="dr-rules">{note}</p>}
    </div>
  )
}
