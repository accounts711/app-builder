import { useEffect, useRef, useState } from 'react'
import { idleMinutesOf, isIdle, minutesText, USED_ANY, USED_REAL } from './idle-core'
import { setLivePaused } from './live'

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll', USED_REAL, USED_ANY] as const

/**
 * Watches for the screen being left alone. After `minutes` with no clicks, keys, touches, scrolling or mouse movement, the app
 * stops checking for updates (so it uses no live connection and asks the database nothing) and shows a "timed out" screen.
 * Clicking it, or pressing a key, brings everything back up to date. `minutes` 0 turns this off.
 */
export function IdleGuard({ minutes }: { minutes?: number }) {
  const min = idleMinutesOf(minutes)
  const last = useRef(Date.now())
  const [timedOut, setTimedOut] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (min <= 0) return
    last.current = Date.now()
    let out = false
    const touch = () => { if (!out) last.current = Date.now() } // while timed out only the overlay wakes it
    const check = () => {
      if (out || !isIdle(last.current, Date.now(), min)) return
      out = true; setTimedOut(true); setLivePaused(true)
      window.dispatchEvent(new Event('app-idle')) // a sensitive page closes again
    }
    for (const e of EVENTS) window.addEventListener(e, touch, { capture: true, passive: true })
    const timer = setInterval(check, Math.min(10000, Math.max(250, min * 6000))) // a few checks a minute is plenty
    const vis = () => { if (!document.hidden) check() } // coming back to a tab that sat for hours
    document.addEventListener('visibilitychange', vis)
    const wake = () => { out = false; last.current = Date.now() }
    window.addEventListener('app-wake', wake)
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, touch, { capture: true } as EventListenerOptions)
      clearInterval(timer); document.removeEventListener('visibilitychange', vis); window.removeEventListener('app-wake', wake)
      setLivePaused(false)
    }
  }, [min])

  useEffect(() => { if (timedOut) btn.current?.focus() }, [timedOut])
  if (!timedOut || min <= 0) return null

  const bringBack = () => {
    window.dispatchEvent(new Event('app-wake'))
    setTimedOut(false)
    setLivePaused(false) // reconnects and reads everything again
  }
  return (
    <div className="idle-screen" role="dialog" aria-modal="true" aria-labelledby="idle-title" onClick={bringBack}>
      <div className="idle-card">
        <div className="idle-icon" aria-hidden="true">⏸</div>
        <h2 id="idle-title">This page has timed out</h2>
        <p>Nothing was touched for {minutesText(min)}, so it stopped checking for updates. Click anywhere to bring it back up to date.</p>
        <button ref={btn} type="button" className="primary" onClick={(e) => { e.stopPropagation(); bringBack() }}>Bring it back</button>
      </div>
    </div>
  )
}
