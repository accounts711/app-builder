// The value controls of a date filter, like Airtable's: "today", "one week ago", "number of days from now" (with a number box),
// "exact date" (with a date picker), and for "is within" the past / next week, month, year, a number of days, or a calendar
// week / month / year. Shared by the fixed filters (FilterEditor) and the filters people can change (FilterBar).
import { DATE_MODES, WITHIN_PRESETS, dateMode, dateValue } from './filter-core'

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

/** "is within": a period. The past / next number of days get a number box (stored as past_14 / next_14). */
export function WithinInput({ value, onChange, hide }: { value?: string; onChange: (v: string) => void; hide?: string[] }) {
  const v = value ?? ''
  const n = v.match(/^(past|next)_(\d*)$/)   // an empty number while someone retypes it: past_ (no filter until a number is in)
  const presets = hide?.length ? WITHIN_PRESETS.filter((p) => !hide.includes(p.id)) : WITHIN_PRESETS
  const listed = presets.some((p) => p.id === v)
  // past_7 is "the past week" in the list; other numbers show as "the past number of days…" with the number beside it
  const sel = listed ? v : n ? `${n[1]}_N` : v
  return (
    <span className="datein">
      <select value={sel} aria-label="Period" onChange={(e) => {
        const id = e.target.value
        onChange(id === 'past_N' || id === 'next_N' ? `${id.slice(0, 4)}_${n?.[2] || '14'}` : id)
      }}>
        <option value="">choose…</option>
        {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        {v && !listed && !n && <option value={v}>{v}</option>}
      </select>
      {n && !listed && (
        <input type="number" min={1} step={1} inputMode="numeric" className="days" value={n[2]} aria-label="Number of days"
          onChange={(e) => onChange(`${n[1]}_${e.target.value.replace(/\D/g, '')}`)} />
      )}
    </span>
  )
}
