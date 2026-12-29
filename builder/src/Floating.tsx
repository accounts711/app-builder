import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, RefObject, SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useOver } from './touch'

const stop = (e: SyntheticEvent) => e.stopPropagation()
/**
 * Something that opens beside a button and floats over the page: a dropdown's list, a calendar. It is drawn at the top of .frame (the
 * app's own colours), so a list with a set height never cuts it off, over question windows and under the lock screen. It stays on the
 * screen, follows its button when the page scrolls, and closes with Escape (only itself, not what is behind it) or a click elsewhere.
 * What happens in it never reaches the row or card its button is in. `back` says the button should have the cursor again.
 */
export function Floating({ anchor, onClose, width, className = '', label, children }: {
  anchor: RefObject<HTMLElement | null>; onClose: (back: boolean) => void; className?: string; label: string; children: ReactNode
  width?: number                         // at least this wide, and at least as wide as the button (default: as wide as what is in it)
}) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose)
  const [host] = useState(() => document.querySelector('.frame') ?? document.body)
  useEffect(() => { close.current = onClose })
  useOver()
  useLayoutEffect(() => {
    const p = box.current
    if (!p) return
    let up: boolean | undefined
    const place = () => {
      const b = anchor.current
      if (!b) return
      const r = b.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, under = H - r.bottom - 12, over = r.top - 12
      if (width) p.style.width = `${Math.min(Math.max(r.width, width), W - 16)}px`
      // the side is chosen once: a list that gets shorter while someone types must not jump to the other side
      if (up === undefined) { p.style.maxHeight = `${Math.min(420, H - 16)}px`; up = p.offsetHeight > under && over > under }
      p.style.maxHeight = `${Math.max(180, Math.min(420, up ? over : under))}px`
      p.style.left = `${Math.max(8, Math.min(r.left, W - p.offsetWidth - 8))}px`
      p.style.top = up ? 'auto' : `${Math.max(8, Math.min(r.bottom + 4, H - p.offsetHeight - 8))}px`
      p.style.bottom = up ? `${Math.max(8, H - r.top + 4)}px` : 'auto'
    }
    const again = () => { up = undefined; place() }
    const away = (e: Event) => { const t = e.target as Node; if (!anchor.current?.contains(t) && !p.contains(t)) close.current(false) }
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close.current(true) } }
    place()
    document.addEventListener('pointerdown', away, true); window.addEventListener('keydown', esc, true)
    window.addEventListener('scroll', place, true); window.addEventListener('resize', again)
    return () => {
      document.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc, true)
      window.removeEventListener('scroll', place, true); window.removeEventListener('resize', again)
    }
  }, [anchor, width])
  const keys = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Tab' && width) close.current(true) }   // (a list: Tab goes on from its button, as in any dropdown)
  return createPortal(
    <div ref={box} className={'floating ' + className} role="dialog" aria-label={label} tabIndex={-1} onKeyDown={keys} onClick={stop} onDoubleClick={stop}
      onPointerDown={stop} onMouseDown={stop} onDragStart={stop} onFocus={stop} onBlur={stop}>{children}</div>, host)
}
