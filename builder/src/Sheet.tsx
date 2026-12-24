import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent, KeyboardEvent, ReactNode, SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { oneTap } from './one-tap'
import { useKeyboardRoom, useOver, useTouch } from './touch'
import './css/sheet.css'

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * A panel over the finished app, for fingers. kind 'panel': slides in from the right (from the bottom when the screen is upright).
 * kind 'choose': a card at the bottom, for a few big choices. `footer` stays in view at the bottom. Closes with ✕, Escape or a tap
 * beside it. Drawn inside .frame so it has the app's own colours; clicks in it never reach what it was opened from.
 */
export function Sheet({ title, sub, head, footer, kind = 'panel', width, className = '', onClose, children }: {
  title?: ReactNode; sub?: ReactNode; head?: ReactNode; footer?: ReactNode; kind?: 'panel' | 'choose'; width?: number; className?: string
  onClose: () => void; children: ReactNode
}) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const touch = useTouch()
  // the second half of a double tap must not press what has just opened, nor what lies under a sheet that has just closed
  useLayoutEffect(() => { oneTap(); return () => { oneTap() } }, [])
  useOver()
  useKeyboardRoom(touch)   // the keyboard on the screen lies over the page: the sheet stands on top of it
  const [host] = useState(() => (typeof document === 'undefined' ? null : document.querySelector('.frame') ?? document.body))
  const [was] = useState(() => (typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null))
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true })   // a box inside may have asked for it already
    return () => { if (was?.isConnected) was.focus({ preventScroll: true }) }
  }, [was])
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    if (e.key !== 'Tab' || !box.current) return
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null)
    if (!all.length) { e.preventDefault(); return }
    const at = document.activeElement
    if (e.shiftKey && (at === all[0] || at === box.current)) { e.preventDefault(); all[all.length - 1].focus() }
    else if (!e.shiftKey && at === all[all.length - 1]) { e.preventDefault(); all[0].focus() }
  }
  /** Once the keyboard is up, the box being typed in is moved into what is left of the sheet. */
  const reveal = (e: FocusEvent) => {
    const at = e.target as HTMLElement
    if (touch && at.matches('input:not([type=checkbox], [type=radio], [type=file]), textarea')) setTimeout(() => { if (document.activeElement === at) at.scrollIntoView({ block: 'nearest' }) }, 350)
  }
  if (!host) return null
  return createPortal(
    <div className={'sheet-bg ' + kind} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }} onDoubleClick={stop} onPointerDown={stop} onDragStart={stop}>
      <div ref={box} className={`sheet ${kind} ${className}`} role="dialog" aria-modal="true" aria-labelledby={title ? id : undefined} tabIndex={-1} onKeyDown={keys} onFocus={reveal}
        style={width ? { ['--sheet-w' as string]: `${width}px` } as CSSProperties : undefined}>
        <header className="sheet-head">
          <div className="sheet-title">{title && <h2 id={id}>{title}</h2>}{sub && <p>{sub}</p>}</div>
          {head}
          <button type="button" className="sheet-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>, host)
}

export interface BigChoice { value: string; label: string; /** a CSS colour for the dot in front */ color?: string; disabled?: boolean }
/** A few big choices to tap: a status, a lane. The one it has now is ticked; tapping it just closes the sheet. */
export function ChoiceSheet({ title, sub, options, value, onPick, onClose, footer }: {
  title: ReactNode; sub?: ReactNode; options: BigChoice[]; value?: string; onPick: (v: string) => void; onClose: () => void; footer?: ReactNode
}) {
  return (
    <Sheet kind="choose" title={title} sub={sub} onClose={onClose} footer={footer}>
      <div className={'big-choices' + (options.length > 8 ? ' many' : '')} role="listbox" aria-label={typeof title === 'string' ? title : 'Choices'}>
        {options.map((o) => (
          <button key={o.value} type="button" role="option" aria-selected={o.value === value} disabled={o.disabled} className={'big-choice' + (o.value === value ? ' on' : '')}
            onClick={() => (o.value === value ? onClose() : onPick(o.value))}>
            {o.color && <i style={{ background: o.color }} />}<span>{o.label}</span>{o.value === value && <b aria-hidden="true">✓</b>}
          </button>
        ))}
      </div>
    </Sheet>
  )
}
