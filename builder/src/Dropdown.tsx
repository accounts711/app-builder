import { useContext, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { Choices } from './Choices'
import type { Choice } from './dropdown-core'
import { Floating } from './Floating'
import { ChoiceSheet } from './Sheet'
import { InAppCtx, useTouch } from './touch'
import './css/dropdown.css'

interface Look {
  label: string                          // what is being chosen: read out, and the title of the card on touch
  options: Choice[]; placeholder?: string; className?: string; style?: CSSProperties; title?: string; id?: string; disabled?: boolean
  required?: boolean; invalid?: boolean; describedBy?: string
  data?: Record<string, string>          // data-… attributes
}
interface One extends Look {
  value: string; onPick: (v: string) => void
  /** Lies over a value being changed: open from the start; `onClose` when nothing was chosen, and the choice it already has is handed back too. */
  cell?: boolean; onClose?: () => void
}

/**
 * A dropdown people can type in. In the finished app (and Preview) it opens a list with a search box and roomy choices; typing on the
 * closed box searches straight away. Everywhere else (the builder's canvas and its settings, which share some of these controls) it
 * is the browser's own <select>.
 */
export function Dropdown(p: One) {
  if (useContext(InAppCtx)) return <AppDropdown {...p} picked={[p.value]} />
  return (
    <select id={p.id} className={p.className} style={p.style} title={p.title} value={p.value} disabled={p.disabled} aria-label={p.id ? undefined : p.label}
      aria-required={p.required || undefined} aria-invalid={p.invalid || undefined} aria-describedby={p.describedBy} {...p.data} onChange={(e) => p.onPick(e.target.value)}>
      {p.options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
  )
}

/** The same for several choices at once, ticked one by one (finished app only). */
export function MultiDropdown({ values, onValues, ...p }: Look & { values: string[]; onValues: (v: string[]) => void }) {
  return <AppDropdown {...p} multi picked={values} onPick={(v) => onValues(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])} onClear={() => onValues([])} />
}

function AppDropdown({ label, options, picked, multi, placeholder, className = '', style, title, id, disabled, required, invalid, describedBy, data, onPick, cell, onClose, onClear }:
  Look & { picked: string[]; multi?: boolean; onPick: (v: string) => void; cell?: boolean; onClose?: () => void; onClear?: () => void }) {
  const touch = useTouch(), btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<{ typed: string } | undefined>(() => (cell ? { typed: '' } : undefined))
  const [born] = useState(() => (cell ? Date.now() : 0)), opened = useRef(born)
  // the second half of a double-click (an old habit) must not shut the list again, nor pick what has just opened under it
  const second = (e: MouseEvent) => e.detail > 1 && Date.now() - opened.current < 700
  const show = (typed = '') => { opened.current = Date.now(); setOpen({ typed }) }
  const close = (back: boolean) => { setOpen(undefined); if (back) btn.current?.focus({ preventScroll: true }); onClose?.() }
  const pick = (v: string) => {
    if (multi) { onPick(v); return }
    setOpen(undefined); btn.current?.focus({ preventScroll: true })
    if (cell || v !== picked[0]) onPick(v)
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key.startsWith('Arrow')) e.stopPropagation()   // (not "the next record" behind it)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show() }
    else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); show(e.key) }
  }
  const one = multi ? undefined : options.find((o) => o.value === picked[0])
  const words = multi ? (picked.length > 2 ? `${picked.length} selected` : picked.join(', ')) : one?.label ?? picked[0]
  const list = { label, options, picked, multi, onPick: pick }
  return (
    <>
      <button ref={btn} id={id} type="button" className={'dd ' + className + (!words || (one && !one.value) ? ' unset' : '')} style={style} title={title} disabled={disabled} aria-haspopup="listbox" aria-expanded={!!open}
        aria-label={`${label}: ${words || 'nothing chosen'}${required ? ' (needed)' : ''}`} aria-invalid={invalid || undefined} aria-describedby={describedBy} {...data}
        onClick={(e) => { e.stopPropagation(); if (second(e)) return; if (open) close(true); else show() }} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={keys}>
        {one?.color && <i style={{ background: one.color }} />}<span>{words || placeholder || 'Choose…'}</span>
      </button>
      {open && (touch
        ? <ChoiceSheet title={label} options={options} value={picked[0]} values={multi ? picked : undefined} typed={open.typed} onPick={pick} onClose={() => close(false)}
            footer={multi ? <>{picked.length > 0 && <button type="button" onClick={onClear}>Clear</button>}<button type="button" className="primary" onClick={() => close(false)}>Done</button></> : undefined} />
        : <Floating anchor={btn} width={260} className="dd-pop" label={label} onClose={close}>
            <div className="dd-in" onClickCapture={(e) => { if (second(e)) { e.preventDefault(); e.stopPropagation() } }}><Choices {...list} typed={open.typed} /></div>
            {multi && <div className="dd-foot"><button type="button" disabled={!picked.length} onClick={onClear}>Clear</button><button type="button" className="primary" onClick={() => close(true)}>Done</button></div>}
          </Floating>)}
    </>
  )
}
