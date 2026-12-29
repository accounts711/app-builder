// The list of a dropdown in the finished app: a box to type in, and under it the choices, each with an edge of its own. Shown beside
// the dropdown with a mouse (Dropdown.tsx) and in a card at the bottom with a finger (ChoiceSheet in Sheet.tsx).
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { findChoices, hitOf, MOST } from './dropdown-core'
import type { Choice } from './dropdown-core'
import { useTouch } from './touch'
import './css/dropdown.css'

export function Choices({ label, options, picked, multi, typed = '', onPick }: {
  label: string; options: Choice[]; picked: string[]; multi?: boolean
  typed?: string                         // what was typed on the closed dropdown: the search starts with it
  onPick: (v: string) => void
}) {
  const id = useId(), touch = useTouch()
  const [q, setQ] = useState(typed)
  const found = findChoices(options, q), shown = found.slice(0, MOST)
  const [hi, setHi] = useState(() => (typed || multi ? 0 : Math.max(0, options.slice(0, MOST).findIndex((o) => picked.includes(o.value)))))
  const at = Math.min(hi, shown.length - 1), list = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null)
  const byKey = useRef(true)   // (the mouse resting on a row must not make the list jump)
  // with a finger the keyboard comes only when the box is tapped: it would hide half the list
  useEffect(() => { if (!touch) { const b = box.current; b?.focus({ preventScroll: true }); b?.setSelectionRange(b.value.length, b.value.length) } }, [touch])
  useLayoutEffect(() => {
    const l = list.current, row = l?.children[at] as HTMLElement | undefined
    if (!byKey.current || !l || !row) return
    if (touch) { if (!q) row.scrollIntoView({ block: 'nearest' }); return }
    if (row.offsetTop < l.scrollTop + 6) l.scrollTop = row.offsetTop - 6
    else if (row.offsetTop + row.offsetHeight > l.scrollTop + l.clientHeight - 6) l.scrollTop = row.offsetTop + row.offsetHeight - l.clientHeight + 6
  }, [at, touch, q])
  const pick = (o?: Choice) => { if (o && !o.disabled) onPick(o.value) }
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && shown.length) { e.preventDefault(); e.stopPropagation(); byKey.current = true; setHi((at + step + shown.length) % shown.length) }
    else if (e.key === 'Enter' && e.target === box.current) { e.preventDefault(); e.stopPropagation(); if (touch) box.current?.blur(); else pick(shown[at]) }
  }
  return (
    <div className="dd-choices" onKeyDown={keys}>
      <div className="dd-head">
        <input ref={box} type="text" className="dd-find" role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-label={`Search: ${label}`} aria-activedescendant={shown.length ? `${id}-${at}` : undefined}
          placeholder="Type to search" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="search" value={q}
          onChange={(e) => { byKey.current = true; setQ(e.target.value); setHi(0); if (list.current) list.current.scrollTop = 0 }} />
      </div>
      <div ref={list} id={id} className="dd-list" role="listbox" aria-label={label} aria-multiselectable={multi || undefined}>
        {shown.map((o, i) => {
          const on = picked.includes(o.value), hit = hitOf(o.label, q)
          return (
            <button key={o.value} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={on} disabled={o.disabled}
              className={'dd-opt' + (on ? ' on' : '') + (i === at && (!touch || q) ? ' hi' : '') + (o.value ? '' : ' none')}
              onMouseMove={() => { if (i !== at) { byKey.current = false; setHi(i) } }} onMouseDown={(e) => e.preventDefault() /* the cursor stays in the box */} onClick={() => pick(o)}>
              {o.color && <i style={{ background: o.color }} />}
              <span>{hit ? <>{o.label.slice(0, hit[0])}<mark>{o.label.slice(...hit)}</mark>{o.label.slice(hit[1])}</> : o.label}</span>
              {on && <b aria-hidden="true">✓</b>}
            </button>
          )
        })}
      </div>
      <p className="dd-note" role="status">{!shown.length ? (q.trim() ? `Nothing matches “${q.trim()}”.` : 'Nothing to choose from.') : found.length > MOST ? `The first ${MOST} of ${found.length.toLocaleString()}: type to find the rest.` : ''}</p>
    </div>
  )
}
