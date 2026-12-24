// The big controls filters and forms use with a finger: tiles, a row of two or three choices, minus / plus, quick dates. Only drawn
// on touch (useTouch); the words and rules are in touch-forms-core.ts.
import { useState } from 'react'
import type { InputHTMLAttributes } from 'react'
import { ChoiceSheet, Sheet } from './Sheet'
import { quickDates, stepNumber } from './touch-forms-core'
import './css/touch-forms.css'

const FEW = 12
/** Choices as tiles to tap on and off. A long list starts with a few and the ones that are on, with a search box above. */
export function Tiles({ options, picked, onTap, colors, disabled, labelledBy, describedBy, id, invalid }: {
  options: string[]; picked: string[]; onTap: (o: string) => void; colors?: Record<string, string>; disabled?: boolean
  id?: string; labelledBy?: string; describedBy?: string; invalid?: boolean
}) {
  const [q, setQ] = useState(''), [all, setAll] = useState(false)
  const long = options.length > FEW, needle = q.trim().toLowerCase()
  const found = needle ? options.filter((o) => o.toLowerCase().includes(needle)) : options
  const few = long && !all && !needle, cut = few ? found.filter((o, i) => i < FEW || picked.includes(o)) : found.slice(0, 200)
  return (
    <div className="ptile-wrap" id={id} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy} data-invalid={invalid || undefined}>
      {long && <input type="search" value={q} placeholder="Search the choices" aria-label="Search the choices" onChange={(e) => setQ(e.target.value)} />}
      <div className="ptile-grid">
        {cut.map((o) => {
          const on = picked.includes(o)
          return <button key={o} type="button" className={'ptile' + (on ? ' on' : '')} aria-pressed={on} disabled={disabled} onClick={() => onTap(o)}>{on ? <b aria-hidden="true">✓</b> : colors?.[o] && <i style={{ background: colors[o] }} />}<span>{o}</span></button>
        })}
      </div>
      {!found.length && <small className="ptile-none">{needle ? 'No choice matches.' : 'No choices yet.'}</small>}
      {few && found.length > cut.length && <button type="button" className="ptile-more" onClick={() => setAll(true)}>Show all {found.length}</button>}
      {!few && found.length > cut.length && <small className="ptile-none">Showing {cut.length} of {found.length}: search to find the rest.</small>}
    </div>
  )
}

/** Two or three choices side by side, one of them on: Any / Yes / No. */
export function Segment({ options, value, onPick, label }: { options: { value: string; label: string }[]; value: string; onPick: (v: string) => void; label: string }) {
  return (
    <div className="seg-row" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => { if (o.value !== value) onPick(o.value) }}>{o.label}</button>)}
    </div>
  )
}

/** A number with a big minus and plus beside it. The box in the middle still takes typing. */
export function Stepper({ value, onChange, name, whole, ...box }: { value: string; onChange: (v: string) => void; name: string; whole?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'name'>) {
  return (
    <div className="stepper">
      <button type="button" disabled={box.disabled} aria-label={`${name}: one less`} onClick={() => onChange(stepNumber(value, -1))}>−</button>
      <input {...box} type="number" step={whole ? '1' : 'any'} inputMode={whole ? 'numeric' : 'decimal'} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" disabled={box.disabled} aria-label={`${name}: one more`} onClick={() => onChange(stepNumber(value, 1))}>+</button>
    </div>
  )
}

/** Today / Tomorrow / In 1 week / In 2 weeks, under a date box. */
export function QuickDates({ value, time, disabled, onChange }: { value: string; time: boolean; disabled?: boolean; onChange: (v: string) => void }) {
  return (
    <div className="quick-box"><div className="quick" role="group" aria-label="Quick dates">
      {quickDates(value, time).map((d) => <button key={d.label} type="button" className={d.on ? 'on' : ''} aria-pressed={d.on} disabled={disabled} onClick={() => onChange(d.value)}>{d.label}</button>)}
    </div></div>
  )
}

/** One choice out of many: a box that opens big choices (with a search box when the list is long). */
export function PickBox({ id, title, options, colors, value, placeholder, required, disabled, invalid, describedBy, onChange }: {
  id?: string; title: string; options: string[]; colors?: Record<string, string>; value: string; placeholder?: string; required?: boolean
  disabled?: boolean; invalid?: boolean; describedBy?: string; onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false), pick = (v: string) => { close(); onChange(v) }
  const none = !required && value ? <button type="button" onClick={() => pick('')}>Leave empty</button> : undefined
  return (
    <>
      <button id={id} type="button" className={'pickbox' + (value ? '' : ' empty')} aria-haspopup="dialog" aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={disabled} onClick={() => setOpen(true)}>
        {value && colors?.[value] && <i style={{ background: colors[value] }} />}<span>{value || placeholder || 'Choose…'}</span><b aria-hidden="true">▾</b>
      </button>
      {open && (options.length > 16
        ? <Sheet title={title} className="flt-sheet tall" onClose={close} footer={none}><Tiles options={options} picked={value ? [value] : []} colors={colors} onTap={(o) => (o === value ? close() : pick(o))} /></Sheet>
        : <ChoiceSheet title={title} options={options.map((o) => ({ value: o, label: o, color: colors?.[o] }))} value={value} onPick={pick} onClose={close} footer={none} />)}
    </>
  )
}
