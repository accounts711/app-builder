import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { keypadAdd } from './people-core'

/**
 * Four dots and a keypad; the PIN is sent by itself after the fourth number. `onPin` answers with what went wrong, or '' when it was
 * right. Works with a real keyboard too. `check`: somebody's PIN may be longer (an older one), so after four numbers it
 * waits a moment for more before it sends them; ✓ or Enter sends at once.
 */
export const MORE_MS = 2000   // long enough to think of the next number: a longer PIN cut off here would cost a try
export function PinPad({ onPin, label = 'PIN keypad', check, children }: { onPin: (pin: string) => Promise<string>; label?: string; check?: boolean; children?: ReactNode }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const alive = useRef(true), msg = useRef<HTMLDivElement>(null)
  useEffect(() => { if (err) msg.current?.scrollIntoView({ block: 'nearest' }) }, [err, shake])   // on a phone the message is below the keys
  useEffect(() => { alive.current = true; box.current?.focus({ preventScroll: true }); return () => { alive.current = false } }, [])
  const add = (d: string) => {
    if (busy) return
    const next = keypadAdd(pin, d, check ? 8 : 4)
    setPin(next); setErr('')
    if (!check && next.length === 4 && next !== pin) void send(next)
  }
  const send = async (next = pin) => {
    if (busy || next.length < 4) return
    setBusy(true)
    const wrong = await onPin(next).catch((e) => (e as Error).message || 'Cannot reach the app server.')
    if (!alive.current) return
    setBusy(false); setPin('')
    if (wrong) { setErr(wrong); setShake((n) => n + 1); box.current?.focus() }
  }
  // the server does not know yet that every PIN here is 4 numbers: no more within a moment means that was all of it
  const later = useRef(send); later.current = send
  useEffect(() => { if (!check || busy || pin.length < 4) return; const t = setTimeout(() => void later.current(), MORE_MS); return () => clearTimeout(t) }, [pin, check, busy])
  const back = () => { if (!busy) setPin((p) => p.slice(0, -1)) }
  // typed numbers count wherever the focus is (caught on the way down: the lock screen lets no key press out), but not while someone types in a box
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (box.current?.closest('[inert]')) return   // under the lock screen: the numbers are meant for the pad on top
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented || (e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return
    if (/^\d$/.test(e.key)) { e.preventDefault(); add(e.key) }
    else if (e.key === 'Backspace') { e.preventDefault(); back() }
    else if (e.key === 'Escape') { e.preventDefault(); setPin('') }
    // (also when a number key has the focus: else the browser would press that number again)
    else if (check && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement && !e.target.classList.contains('lk-key'))) { e.preventDefault(); void send() }
  }
  useEffect(() => { const on = (e: KeyboardEvent) => keys.current(e); document.addEventListener('keydown', on, true); return () => document.removeEventListener('keydown', on, true) }, [])
  return (
    <div className="pinpad" ref={box} tabIndex={-1}>
      <div key={shake} className={'lk-dots' + (shake ? ' shake' : '')} role="status" aria-live="polite" aria-label={busy ? 'Checking' : pin.length ? (check ? `${pin.length} numbers entered` : `${pin.length} of 4 numbers entered`) : 'No numbers entered'}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
      </div>
      <div className="lk-pad" role="group" aria-label={label}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" className="lk-key" disabled={busy} onClick={() => add(d)}>{d}</button>)}
        {check ? <button type="button" className="lk-key lk-fn" disabled={busy || !pin} onClick={back} aria-label="Delete the last number">⌫</button> : <span aria-hidden="true" />}
        <button type="button" className="lk-key" disabled={busy} onClick={() => add('0')}>0</button>
        {check ? <button type="button" className="lk-key lk-go" disabled={busy || pin.length < 4} onClick={() => void send()} aria-label="Enter">{busy ? '…' : '✓'}</button>
          : <button type="button" className="lk-key lk-fn" disabled={busy || !pin} onClick={back} aria-label="Delete the last number">⌫</button>}
      </div>
      <div className="lk-msg" role="alert" ref={msg}>{err}</div>
      {children}
    </div>
  )
}
