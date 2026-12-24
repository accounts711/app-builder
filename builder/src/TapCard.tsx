import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, RefObject, SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import './css/touch-calendar.css'

const stop = (e: SyntheticEvent) => e.stopPropagation()
/**
 * For fingers: what a mouse sees by pointing at a number, a day or a point, in a card beside what was tapped, with "Show records" when
 * there are rows behind it. A tap anywhere else closes it, and does what it would have done. Taps inside `host` are left to `host`:
 * one on another point moves the card there. `at` says where the tapped thing is now, so the card stays with it while the page scrolls.
 */
export function TapCard({ at, host, label, className = '', onRecords, recordsLabel = 'Show records', onStep, first, last, onClose, children }: {
  at: () => DOMRect | undefined; host: RefObject<HTMLElement | null>; label: string; className?: string; onClose: () => void; children: ReactNode
  onRecords?: () => void; recordsLabel?: string
  onStep?: (n: -1 | 1) => void; first?: boolean; last?: boolean      // charts: the point before and after
}) {
  const box = useRef<HTMLDivElement>(null), now = useRef({ at, onClose })
  now.current = { at, onClose }
  const [frame] = useState(() => document.querySelector('.frame') ?? document.body)
  const place = () => {
    const b = box.current, r = now.current.at()
    if (!b) return
    if (!r || r.bottom < 0 || r.top > innerHeight) { now.current.onClose(); return }
    // inside the page itself: not over the list of pages at the side or at the bottom
    const m = frame.querySelector('.frame-main')?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
    const hi = Math.max(0, m.top) + 8, lo = Math.min(innerHeight, m.bottom) - 8
    const w = b.offsetWidth, h = b.offsetHeight, up = r.top - h - 12, down = r.bottom + 12
    const top = up >= hi ? up : down + h <= lo ? down : r.top - hi > lo - r.bottom ? hi : lo - h
    b.style.left = `${Math.max(m.left + 8, Math.min(m.right - w - 8, r.left + r.width / 2 - w / 2))}px`
    b.style.top = `${Math.max(8, top)}px`
  }
  useLayoutEffect(place)
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    let raf = 0
    const move = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place) }
    // pointerup, not click: Safari sends no click for a tap on plain text. A scroll ends in pointercancel, so it doesn't close the card.
    const away = (e: PointerEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !host.current?.contains(t)) now.current.onClose() }
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') now.current.onClose() }
    window.addEventListener('scroll', move, true); window.addEventListener('resize', move)
    document.addEventListener('pointerup', away, true); document.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move)
      document.removeEventListener('pointerup', away, true); document.removeEventListener('keydown', key)
      if (was?.isConnected && document.activeElement === document.body) was.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const keys = (e: KeyboardEvent) => { if (e.key !== 'Escape') e.stopPropagation() }
  return createPortal(
    <div ref={box} className={'tapcard ' + className} role="dialog" aria-label={label} tabIndex={-1} onClick={stop} onPointerDown={stop} onKeyDown={keys} onFocus={stop} onBlur={stop}>
      <div className="tapcard-in">{children}</div>
      {(onRecords || onStep) && (
        <div className="tapcard-do">
          {onStep && <button type="button" onClick={() => onStep(-1)} disabled={first} aria-label="Previous point">‹</button>}
          {onRecords && <button type="button" className="tapcard-go" onClick={onRecords}>{recordsLabel}</button>}
          {onStep && <button type="button" onClick={() => onStep(1)} disabled={last} aria-label="Next point">›</button>}
        </div>
      )}
    </div>, frame)
}
