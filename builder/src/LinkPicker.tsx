import { Loading } from './Loading'
import { useEffect, useRef, useState } from 'react'
import { linkOptions } from './api'
import type { Block } from './types'
import { Sheet } from './Sheet'
import { useKeyboardRoom, useTouch } from './touch'
import './css/forms.css'
import './css/touch-forms.css'
import { linkKey, linkTitle } from './form-core'

interface Option { key: string; title: string }

/** A list that opens near the edge of a short table is scrolled into view, or only its first line could be seen. */
const shownWhole = (el: HTMLElement | null) => { if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest' })) }

/**
 * Chooses the one record a link field points at: a search box, the matching records underneath (newest first, narrowed as you
 * type), and "none". `value` is the record's key (or the raw cell value from NocoDB); `onChange` gets the chosen key or null.
 * In a cell (`cell`) it opens straight away, Enter picks the highlighted record, Esc gives up. With a finger it is a box that opens
 * a panel with the same search and big rows.
 */
export function LinkPicker({ block, field, value, appId, sourceId, onChange, onCancel, cell, disabled, placeholder, id, invalid, label }: {
  block: Block; field: string; value: unknown; appId?: number; sourceId?: string
  onChange: (key: string | null, title: string) => void
  onCancel?: () => void                  // Esc or clicking away without choosing (cell editors)
  cell?: boolean; disabled?: boolean; placeholder?: string; id?: string; invalid?: boolean
  label?: string                         // the panel's title on touch (default: the field's name)
}) {
  const current = linkKey(value)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(!!cell)
  const [opts, setOpts] = useState<Option[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [hi, setHi] = useState(0)
  const [shownTitle, setShownTitle] = useState(linkTitle(value))
  const touch = useTouch()
  useKeyboardRoom(touch && open)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  // a form keeps only the key, so remember the name of the record chosen here to keep showing it
  const chosen = useRef<Option | null>(null)
  useEffect(() => { const k = linkKey(value); setShownTitle(chosen.current && chosen.current.key === k ? chosen.current.title : linkTitle(value)) }, [value])
  useEffect(() => { if (cell) input.current?.focus() }, [cell])

  // Ask the server a moment after typing stops, not on every key.
  useEffect(() => {
    if (!open) return
    let on = true
    setBusy(true); setErr('')
    const t = window.setTimeout(() => {
      linkOptions(appId, block, field, q, sourceId ? { id: sourceId } : undefined)
        .then((r) => { if (!on) return; setOpts(r.options); setMore(r.more); setHi(0) })
        .catch((e: Error) => { if (on) setErr(e.message || 'Could not load the records.') })
        .finally(() => { if (on) setBusy(false) })
    }, q ? 250 : 0)
    return () => { on = false; window.clearTimeout(t) }
  }, [open, q, appId, block, field, sourceId])

  const choose = (o: Option | null) => {
    if (done.current) return
    done.current = true
    setOpen(false); setQ('')
    chosen.current = o
    setShownTitle(o?.title ?? '')
    onChange(o ? o.key : null, o?.title ?? '')
    done.current = false
  }
  const giveUp = () => { setOpen(false); setQ(''); onCancel?.() }
  const rows: (Option | null)[] = [null, ...opts]   // null = "none"
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); giveUp() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (open && !busy) choose(rows[hi] ?? null); else setOpen(true) }
  }
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()

  if (touch) return (
    <div className={'lp big' + (cell ? ' celled' : '')} onClick={stop} onDoubleClick={stop}>
      <button id={id} type="button" className={'pickbox' + (current ? '' : ' empty')} aria-haspopup="dialog" aria-invalid={invalid || undefined} disabled={disabled} onClick={() => setOpen(true)}><span>{shownTitle || placeholder || 'Choose a record…'}</span><b aria-hidden="true">▾</b></button>
      {current && !disabled && !cell && <button type="button" className="lp-off" aria-label="Clear" onClick={() => choose(null)}>✕</button>}
      {open && (
        <Sheet title={label || field} className="flt-sheet tall" onClose={giveUp} footer={current ? <button type="button" onClick={() => choose(null)}>Choose none</button> : undefined}>
          <input type="search" className="lp-find" value={q} placeholder="Search" aria-label="Search the records" autoCorrect="off" enterKeyHint="search" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          <div className={'lp-rows' + (busy ? ' busy' : '')} role="listbox" aria-label={label || field} aria-busy={busy}>
            {opts.map((o) => <button key={o.key} type="button" role="option" aria-selected={o.key === current} className={'lp-row' + (o.key === current ? ' on' : '')} onClick={() => (o.key === current ? giveUp() : choose(o))}><span>{o.title || o.key}</span>{o.key === current && <b aria-hidden="true">✓</b>}</button>)}
          </div>
          <p className="lp-note" role="status">{busy ? (opts.length ? '' : <Loading inline>Looking…</Loading>) : err || (!opts.length ? (q ? 'Nothing matches.' : 'No records to choose from.') : more ? 'There are more: search to find the rest.' : '')}</p>
        </Sheet>
      )}
    </div>
  )

  return (
    <div className={'lp' + (cell ? ' celled' : '')} onClick={stop} onDoubleClick={stop}>
      <input ref={input} id={id} type="text" role="combobox" aria-expanded={open} aria-autocomplete="list" aria-invalid={invalid || undefined} disabled={disabled}
        value={open ? q : shownTitle} placeholder={open ? 'Type to search…' : placeholder || (current ? '' : 'Choose a record…')}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onKeyDown={key}
        onBlur={() => { if (cell) giveUp(); else { setOpen(false); setQ('') } }} />
      {!open && current && !disabled && <button type="button" className="lp-clear" aria-label="Clear" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(null)}>✕</button>}
      {open && (
        <ul className="lp-list" role="listbox" ref={shownWhole} onMouseDown={(e) => e.preventDefault() /* keep the box focused so the click lands before blur */}>
          <li role="option" aria-selected={current === null} className={'none' + (hi === 0 ? ' on' : '') + (current === null ? ' sel' : '')} onClick={() => choose(null)}>— none —</li>
          {opts.map((o, i) => (
            <li key={o.key} role="option" aria-selected={o.key === current} className={(hi === i + 1 ? 'on' : '') + (o.key === current ? ' sel' : '')} onMouseEnter={() => setHi(i + 1)} onClick={() => choose(o)}>{o.title || o.key}</li>
          ))}
          {busy && <li className="lp-msg"><Loading inline>Looking…</Loading></li>}
          {!busy && err && <li className="lp-msg">{err}</li>}
          {!busy && !err && opts.length === 0 && <li className="lp-msg">{q ? 'Nothing matches.' : 'No records to choose from.'}</li>}
          {!busy && more && <li className="lp-msg">More records match: type to narrow them down.</li>}
        </ul>
      )}
    </div>
  )
}
