// The value controls of a date filter, like Airtable's: "today", "one week ago", "number of days from now" (with a number box),
// "exact date" (with a date picker), and for "is within" the past / next week, month, year, a number of days, or a calendar
// week / month / year. Shared by the fixed filters (FilterEditor) and the filters people can change (FilterBar).
import { useState } from 'react'
import { DATE_MODES, WITHIN_PRESETS, dateMode, dateValue } from './filter-core'
import { FIRST_DAYS, FIRST_PERIODS, periodLabel, spanOf, spanValue } from './touch-forms-core'
import { Stepper } from './TouchInputs'
import { RangeButton, RangeCalendar } from './RangeCalendar'

/** "is / is before / is after …": which day to compare with. */
export function DateValueInput({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const { mode, days, date } = dateMode(value)
  return (
    <span className="datein">
      <select value={mode} aria-label="Which day" onChange={(e) => {
        const m = e.target.value
        onChange(dateValue(m, m === 'days_ago' || m === 'days_from_now' ? (days || '7') : undefined, m === 'exact' ? date : undefined))
      }}>
        {DATE_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      {(mode === 'days_ago' || mode === 'days_from_now') && (
        <input type="number" min={0} step={1} inputMode="numeric" className="days" value={days ?? ''} aria-label="Number of days" placeholder="days"
          onChange={(e) => onChange(dateValue(mode, e.target.value))} />
      )}
      {mode === 'exact' && <input type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : ''} aria-label="Date" onChange={(e) => onChange(e.target.value)} />}
    </span>
  )
}

/**
 * "is within": a period. The past / next number of days get a number box (stored as past_14 / next_14).
 * `spans`: also two days of one's own, picked on a calendar (filters people change only: fixed filters keep to the periods).
 */
export function WithinInput({ value, onChange, hide, spans }: { value?: string; onChange: (v: string) => void; hide?: string[]; spans?: boolean }) {
  const [asked, setAsked] = useState(false)   // "pick dates" was chosen just now: its calendar opens by itself (never when a page loads)
  const v = value ?? ''
  const n = v.match(/^(past|next)_(\d*)$/)   // an empty number while someone retypes it: past_ (no filter until a number is in)
  const presets = hide?.length ? WITHIN_PRESETS.filter((p) => !hide.includes(p.id)) : WITHIN_PRESETS
  const listed = presets.some((p) => p.id === v)
  const span = spans ? spanOf(v) : undefined   // two days of one's own ("from..to"), chosen on a calendar
  // past_7 is "the past week" in the list; other numbers show as "the past number of days…" with the number beside it
  const sel = listed ? v : n ? `${n[1]}_N` : span ? 'span' : v
  return (
    <span className="datein">
      <select value={sel} aria-label="Period" onChange={(e) => {
        const id = e.target.value
        setAsked(id === 'span')
        onChange(id === 'past_N' || id === 'next_N' ? `${id.slice(0, 4)}_${n?.[2] || '14'}` : id === 'span' ? spanValue('', '') : id)
      }}>
        <option value="">choose…</option>
        {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        {spans && <option value="span">pick dates on a calendar…</option>}
        {v && !listed && !n && !span && <option value={v}>{v}</option>}
      </select>
      {span && <RangeButton from={span.from} to={span.to} startOpen={asked} onChange={(f, t) => onChange(spanValue(f, t))} />}
      {n && !listed && (
        <input type="number" min={1} step={1} inputMode="numeric" className="days" value={n[2]} aria-label="Number of days"
          onChange={(e) => onChange(`${n[1]}_${e.target.value.replace(/\D/g, '')}`)} />
      )}
    </span>
  )
}

// ---------- the same values with a finger: tiles (the filter panel, on touch only) ----------
function DayCount({ value, words, onChange }: { value: string; words: string; onChange: (v: string) => void }) {
  return <div className="count-row"><Stepper value={value} name="Number of days" whole placeholder="0" aria-label="Number of days" onChange={(v) => onChange(v.replace(/\D/g, ''))} /><span>{words}</span></div>
}
const tile = (id: string, label: string, on: boolean, tap: () => void) =>
  <button key={id} type="button" className={'ptile' + (on ? ' on' : '')} aria-pressed={on} onClick={tap}>{on && <b aria-hidden="true">✓</b>}<span>{label}</span></button>

/** "is within" with a finger: the periods as tiles (tapped again: none), a number of days, or two dates of one's own. */
export function PeriodTiles({ value, onChange, hide = [] }: { value: string; onChange: (v: string) => void; hide?: string[] }) {
  const [more, setMore] = useState(false)
  const span = spanOf(value), n = value.match(/^(past|next)_(\d*)$/)
  const list = WITHIN_PRESETS.map((p) => p.id).filter((id) => !hide.includes(id) && !id.endsWith('_N'))
  const all = more || (!!value && !span && !FIRST_PERIODS.includes(value))
  const shown = all ? [...FIRST_PERIODS, ...list.filter((id) => !FIRST_PERIODS.includes(id))] : FIRST_PERIODS
  const days = (dir: string) => tile(dir, periodLabel(`${dir}_N`), n?.[1] === dir, () => onChange(n?.[1] === dir ? '' : `${dir}_${n?.[2] || '14'}`))
  return (
    <div className="ptile-wrap">
      <div className="ptile-grid">
        {shown.map((id) => tile(id, periodLabel(id), id === value, () => onChange(id === value ? '' : id)))}
        {all && <>{days('past')}{days('next')}</>}
        {tile('span', 'Pick dates', !!span, () => onChange(span ? '' : spanValue('', '')))}
      </div>
      {n && <DayCount value={n[2]} words={n[1] === 'past' ? 'days back' : 'days ahead'} onChange={(d) => onChange(`${n[1]}_${d}`)} />}
      {span && <RangeCalendar from={span.from} to={span.to} onChange={(f, t) => onChange(spanValue(f, t))} />}
      {!all && <button type="button" className="ptile-more" onClick={() => setMore(true)}>More periods</button>}
    </div>
  )
}

/** "is / before / after …" with a finger: the usual days as tiles, a number of days, or a date. */
export function DayTiles({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [more, setMore] = useState(false)
  const { mode, days, date } = dateMode(value), exact = mode === 'exact'
  const all = more || (!exact && !FIRST_DAYS.includes(mode))
  const set = (id: string, d?: true) => onChange(id === mode ? '' : dateValue(id, d ? days || '7' : undefined))
  const modes = DATE_MODES.filter((m) => !m.exact && (all || FIRST_DAYS.includes(m.id))).sort((a, b) => (FIRST_DAYS.includes(a.id) ? 0 : 1) - (FIRST_DAYS.includes(b.id) ? 0 : 1))
  return (
    <div className="ptile-wrap">
      <div className="ptile-grid">{modes.map((m) => tile(m.id, m.days ? `… days ${m.id === 'days_ago' ? 'ago' : 'from now'}` : m.label.charAt(0).toUpperCase() + m.label.slice(1), m.id === mode, () => set(m.id, m.days)))}</div>
      {(mode === 'days_ago' || mode === 'days_from_now') && <DayCount value={days ?? ''} words={mode === 'days_ago' ? 'days ago' : 'days from now'} onChange={(d) => onChange(dateValue(mode, d))} />}
      <label className="one-date">Or a date<input type="date" value={exact && /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : ''} onChange={(e) => onChange(e.target.value)} /></label>
      {!all && <button type="button" className="ptile-more" onClick={() => setMore(true)}>More days</button>}
    </div>
  )
}
