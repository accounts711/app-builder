import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getSession, leaveScreen, lockNow, logout, passkeyCount, passkeyOptions, primeSaved, reportActivity, unlock, whoseScreen } from './api'
import type { PcPerson, Session, UnlockBody } from './api'
import { USED_REAL } from './idle-core'
import { setLivePaused } from './live'
import { activityEvery, initialOf, keypadAdd, lockLabel } from './people-core'
import { LastTry, PcPeople } from './PcPeople'
import { PinPad } from './PinPad'
import { getPasskey, passkeyErrorText, passkeysSupported } from './webauthn'
import './css/security.css'

// Only real use counts (not the mouse drifting over the screen, nor the page scrolling itself when new data arrives), and only
// these tell the server the screen is in use: live updates and data requests never do, so a wall screen showing a board still locks.
const EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', USED_REAL] as const
/** The last use in ANY tab of this browser (they share one sign-in, so one tab in use keeps the others from locking it). */
const LAST_USE_KEY = 'app-builder-last-use'
const sharedLastUse = () => { try { return Number(localStorage.getItem(LAST_USE_KEY)) || 0 } catch { return 0 } }
const shareLastUse = (t: number) => { try { localStorage.setItem(LAST_USE_KEY, String(t)) } catch { /* storage blocked: this tab alone */ } }

/** Locks the screen now (the "Lock screen" item in the account menu). */
export const lockScreen = () => window.dispatchEvent(new Event('app-lock-now'))

/**
 * Locks the app after a while without use, and whenever the server says it is locked (a 423 from any request, or a session that
 * was already locked when the page opened, e.g. after the server restarted). The lock screen covers everything; the app stays
 * mounted underneath (so nothing half-typed is lost) but is hidden and can't be reached with the keyboard or a screen reader.
 */
export function LockGuard({ session, onSignedOut, onTaken, children }: { session: Session; onSignedOut: () => void; /** another person's PIN: they start afresh */ onTaken: () => void; children: ReactNode }) {
  const [locked, setLocked] = useState(!!session.lock?.locked)
  const [why, setWhy] = useState<'idle' | 'other'>('other')
  const [shown, setShown] = useState(!session.lock?.locked) // the app has been on screen at least once (else wait for the unlock to load it)
  const [minutes, setMinutes] = useState(session.lock?.minutes ?? 0)
  const lastUse = useRef(Date.now())
  const lastSent = useRef(0) // the first use after the page opens is reported at once

  useEffect(() => { setMinutes(session.lock?.minutes ?? 0) }, [session.lock?.minutes])

  const wasFocused = useRef<HTMLElement | null>(null) // put the cursor back where it was after unlocking
  const isLocked = useRef(locked)
  isLocked.current = locked
  // The page may have been open for hours: others signed in on this PC since, in another tab, or were given a PIN. So a screen that
  // locks asks who its people are now.
  const [now, setNow] = useState<Session>()
  const mine = useRef(session), taken = useRef(onTaken)
  mine.current = session; taken.current = onTaken
  const look = useCallback(() => {
    getSession().then((s) => {
      if (!isLocked.current) return
      if (!s.role) window.dispatchEvent(new Event('app-signed-out'))
      else if (whoseScreen(s) !== whoseScreen(mine.current)) taken.current()
      else setNow(s)
    }).catch(() => { /* offline: what the page knew is used */ })
  }, [])
  const lock = useCallback((reason: 'idle' | 'other', tellServer: boolean) => {
    if (isLocked.current) return
    isLocked.current = true
    void (tellServer ? lockNow().catch(() => { /* the server locks it by itself anyway */ }) : Promise.resolve()).then(look)
    wasFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setWhy(reason); setLocked(true)
    window.dispatchEvent(new Event('app-idle')) // a sensitive page is closed too: it asks for its PIN again after unlocking
  }, [look])
  useEffect(() => {   // back at a tab that sat locked
    if (!locked) return
    const vis = () => { if (!document.hidden) look() }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [locked, look])

  // Watch for use while unlocked: tell the server now and then (also when this role never locks, so a new lock time set in
  // Settings reaches open screens), and lock when nothing has happened in any tab for the whole time.
  useEffect(() => {
    if (locked) return
    lastUse.current = Date.now()
    const every = minutes > 0 ? activityEvery(minutes) : 60000
    let sending = false, later: ReturnType<typeof setTimeout> | undefined, shared = 0
    const send = () => {
      if (sending) return
      sending = true; lastSent.current = Date.now()
      reportActivity().then((r) => { if (typeof r.lockMinutes === 'number') setMinutes(r.lockMinutes) }).catch(() => { /* a 423 shows the lock screen by itself */ }).finally(() => { sending = false })
    }
    const used = () => {
      const now = Date.now()
      lastUse.current = now
      if (now - shared > 1000) { shared = now; shareLastUse(now) }
      const wait = every - (now - lastSent.current)
      if (wait <= 0) send()
      else if (!later) later = setTimeout(() => { later = undefined; send() }, wait) // the last use is reported too, not just the first
    }
    const check = () => {
      if (minutes <= 0) return
      if (Date.now() - Math.max(lastUse.current, sharedLastUse()) >= minutes * 60000) lock('idle', true)
    }
    for (const e of EVENTS) window.addEventListener(e, used, { capture: true, passive: true })
    const timer = setInterval(check, 5000)
    const vis = () => { if (!document.hidden) check() } // back to a tab that sat for an hour
    document.addEventListener('visibilitychange', vis)
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, used, { capture: true } as EventListenerOptions)
      clearInterval(timer); clearTimeout(later); document.removeEventListener('visibilitychange', vis)
    }
  }, [locked, minutes, lock])

  // The server said "locked" (any request), or someone pressed "Lock screen".
  useEffect(() => {
    const fromServer = () => lock('other', false)
    const now = () => lock('other', true)
    window.addEventListener('app-locked', fromServer)
    window.addEventListener('app-lock-now', now)
    return () => { window.removeEventListener('app-locked', fromServer); window.removeEventListener('app-lock-now', now) }
  }, [lock])

  // While locked: no live updates, and the app underneath is hidden from eyes, keyboards and screen readers.
  useEffect(() => {
    if (!locked) return
    setLivePaused(true)
    const root = document.getElementById('root')
    root?.setAttribute('inert', ''); root?.setAttribute('aria-hidden', 'true'); root?.classList.add('lk-hidden')
    const title = document.title
    document.title = 'Locked'
    // also when this goes away while locked (signed out from the lock screen): the next person gets live updates again
    return () => { root?.removeAttribute('inert'); root?.removeAttribute('aria-hidden'); root?.classList.remove('lk-hidden'); document.title = title; setLivePaused(false) }
  }, [locked])

  // two wrong PINs before this page was loaded: only the first lock starts with the warning
  const lateTry = useRef(session), lateDone = useRef(false)
  if (lateTry.current !== session) { lateTry.current = session; lateDone.current = false }
  const unlocked = () => {
    lateDone.current = true
    lastUse.current = lastSent.current = Date.now()
    shareLastUse(lastUse.current)
    setLocked(false); setShown(true); setNow(undefined)
    setLivePaused(false)                              // reconnects and reads everything again
    window.dispatchEvent(new Event('app-wake'))
    const f = wasFocused.current
    wasFocused.current = null
    if (f) setTimeout(() => { if (f.isConnected) f.focus() }, 0) // after #root is usable again
  }

  return (
    <>
      {shown && children}
      {locked && <LockScreen session={now ?? session} lastTry={!!session.lock?.lastTry && !lateDone.current} why={why} minutes={minutes} onUnlocked={unlocked} onSignedOut={onSignedOut} onTaken={onTaken} />}
    </>
  )
}

/** The lock screen itself, drawn outside #root so it stays usable while the app is made inert. */
function LockScreen({ session, lastTry, why, minutes, onUnlocked, onSignedOut, onTaken }: { session: Session; lastTry: boolean; why: 'idle' | 'other'; minutes: number; onUnlocked: () => void; onSignedOut: () => void; onTaken: () => void }) {
  const [host] = useState(() => { const d = document.createElement('div'); d.className = 'lk-host'; return d })
  const person = session.account?.kind === 'user'
  const hasPin = person && session.lock?.method === 'pin'
  // A PC several people use: anyone's PIN opens it, as them. Two wrong ones, and they say who they are before the last try.
  const pc = session.pc, many = !!pc && pc.people.some((p) => p.username !== session.user)
  const anyPin = !!pc && (hasPin || pc.pins)
  const [warn, setWarn] = useState(!!pc && lastTry), [last, setLast] = useState<PcPerson>()
  const [mode, setMode] = useState<'pin' | 'password'>(hasPin || (many && pc?.pins) ? 'pin' : 'password')   // (others can type a PIN also when a supervisor or admin locked it)
  const [pin, setPin] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [left, setLeft] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const msgBox = useRef<HTMLDivElement>(null)
  useEffect(() => { if (err) msgBox.current?.scrollIntoView({ block: 'nearest' }) }, [err, shake])
  const [ended, setEnded] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const pwBox = useRef<HTMLInputElement>(null)
  const name0 = session.displayName || session.user || (session.role === 'viewer' ? 'Viewer' : 'Admin'), name = last?.name || name0
  const shared = session.role === 'viewer' ? 'the viewer password' : 'the admin password'
  const google = !!session.google?.on // a PIN for everyone; somebody else's on the same Google account takes the screen over
  const canPasskey = !google && person && passkeyCount(session) > 0 && session.passkeysEnabled !== false && passkeysSupported()

  useEffect(() => {
    document.body.appendChild(host)
    // Keys typed here must not reach shortcuts of the hidden app underneath.
    const stop = (e: Event) => e.stopPropagation()
    host.addEventListener('keydown', stop); host.addEventListener('keyup', stop)
    return () => { host.removeEventListener('keydown', stop); host.removeEventListener('keyup', stop); host.remove() }
  }, [host])
  useEffect(() => { if (!warn) (!google && mode === 'password' ? pwBox.current : box.current)?.focus() }, [mode, warn])   // (also once the last-try warning is answered)

  const tryUnlock = async (body: UnlockBody) => {
    setBusy(true); setErr('')
    const r = await unlock(body).catch((e) => ({ ok: false as const, error: (e as Error).message || 'Cannot reach the app server.' }))
    setBusy(false)
    if (r.ok) { await primeSaved(session, r.saved); onUnlocked(); return }
    setPin(''); setPw('')
    if ('signedOut' in r && r.signedOut) { setEnded(r.error); return }
    setErr(r.error); setLeft('attemptsLeft' in r ? r.attemptsLeft : undefined); setShake((n) => n + 1)
  }
  const submitPin = () => { if (pin.length >= 4 && !busy) void tryUnlock({ pin }) }
  const withPasskey = async () => {
    setErr('')
    try {
      const o = await passkeyOptions()
      const credential = await getPasskey(o.publicKey)
      await tryUnlock({ challengeId: o.challengeId, credential })
    } catch (e) { const t = passkeyErrorText(e); if (t) setErr(t) }
  }
  // the people here were read again and somebody has a PIN after all: the keypad, unless a password is being typed or was asked for
  const chose = useRef(false), keypad = many && !!pc?.pins
  useEffect(() => { if (keypad && !chose.current && !pw) setMode('pin') }, [keypad])
  const signOut = () => { (many ? leaveScreen() : logout()).catch(() => {}).finally(onSignedOut) }   // (perhaps not the person who locked it)
  /** The PIN pad's answer: '' when it was right, else what to say. */
  const tryPin = async (p: string) => {
    setErr(''); setLeft(undefined)
    const r = await unlock(pc ? { pin: p, quick: true, ...(last ? { as: last.username } : {}) } : { pin: p })
    // another person now (also when a second tab was handed over already): start afresh, with nothing of the last one's on screen
    if (r.ok) { if (r.switched || (r.user && r.user !== session.user)) onTaken(); else { await primeSaved(session, r.saved); onUnlocked() } return '' }
    if (r.signedOut) { setEnded(r.error); return '' }
    if (pc) { if (r.lastTry) { setLast(undefined); setWarn(true) } return r.error }
    return r.error + (r.attemptsLeft ? ` ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before you are signed out.` : '')
  }

  // Typing on a real keyboard works too: numbers, Backspace, Enter.
  const keys = (e: ReactKeyboardEvent) => {
    if (google || pc || mode !== 'pin' || busy || e.target instanceof HTMLInputElement) return
    if (/^\d$/.test(e.key)) { e.preventDefault(); setPin((p) => keypadAdd(p, e.key)); setErr('') }
    else if (e.key === 'Backspace') { e.preventDefault(); setPin((p) => p.slice(0, -1)) }
    // Enter submits, also when a keypad key has the focus (else the browser would "click" that digit again)
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement && !e.target.classList.contains('lk-key'))) { e.preventDefault(); submitPin() }
    else if (e.key === 'Escape') { e.preventDefault(); setPin('') }
  }

  const tries = left !== undefined && left > 0 ? ` ${left} ${left === 1 ? 'try' : 'tries'} left before you are signed out.` : ''
  const screen = (
    <div className={'lk-screen' + (many && !ended ? ' lk-many' : '')} role="dialog" aria-modal="true" aria-labelledby="lk-title" aria-describedby="lk-sub">
      <div className="lk-card" inert={warn && !ended} ref={box} tabIndex={-1} onKeyDown={keys}>
        <div className="lk-avatar" aria-hidden="true">{initialOf(name)}</div>
        <h1 id="lk-title" className="lk-name">{name}</h1>
        {ended ? (
          <>
            <p id="lk-sub" className="lk-sub" role="alert">{ended}</p>
            <button type="button" className="primary lk-wide" onClick={onSignedOut} autoFocus>Sign in again</button>
          </>
        ) : (
          <>
            <p id="lk-sub" className="lk-sub">
              {last && mode === 'pin' ? <>Last try. Enter {name}’s PIN.</> : <>{why === 'idle' && minutes > 0 ? `Locked after ${lockLabel(minutes)} without use. ` : 'Screen locked. '}
              {many && mode === 'pin' ? (hasPin || google ? 'Enter your PIN. Anyone who uses this PC can type theirs.' : `Type your PIN to log in as yourself. ${name} uses the link below.`) : google ? `Enter your PIN to carry on. Someone else who uses ${session.google?.email ?? 'this Google account'} can type theirs to take over.` : mode === 'pin' ? 'Enter your PIN to carry on.' : person ? 'Enter your password to carry on.' : `Enter ${shared} to carry on.`}</>}
            </p>
            {google || (pc && mode === 'pin') ? (
              <PinPad key={last?.username ?? ''} check={!!pc && !pc.quick} onPin={tryPin} />
            ) : mode === 'pin' ? (
              <>
                <div key={shake} className={'lk-dots' + (shake ? ' shake' : '')} role="status" aria-live="polite" aria-label={pin.length ? `${pin.length} number${pin.length === 1 ? '' : 's'} entered` : 'No numbers entered'}>
                  {Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
                </div>
                <div className="lk-pad" role="group" aria-label="PIN keypad">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button key={d} type="button" className="lk-key" disabled={busy} onClick={() => { setPin((p) => keypadAdd(p, d)); setErr('') }}>{d}</button>
                  ))}
                  <button type="button" className="lk-key lk-fn" disabled={busy || !pin} onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete the last number">⌫</button>
                  <button type="button" className="lk-key" disabled={busy} onClick={() => { setPin((p) => keypadAdd(p, '0')); setErr('') }}>0</button>
                  <button type="button" className="lk-key lk-go" disabled={busy || pin.length < 4} onClick={submitPin} aria-label="Unlock">{busy ? '…' : '✓'}</button>
                </div>
              </>
            ) : (
              <form className="lk-pwform" onSubmit={(e) => { e.preventDefault(); if (pw && !busy) void tryUnlock({ password: pw }) }}>
                <label className="sr-only" htmlFor="lk-pw">{person ? 'Your password' : shared}</label>
                <input id="lk-pw" key={shake} ref={pwBox} className={shake ? 'shake' : ''} type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }}
                  placeholder={person ? 'Your password' : shared.replace('the a', 'A').replace('the v', 'V')} autoComplete="current-password" />
                <button className="primary lk-wide" disabled={busy || !pw}>{busy ? 'Checking…' : 'Unlock'}</button>
              </form>
            )}
            {!google && (!(pc && mode === 'pin') || err) && <div className="lk-msg" role="alert" ref={msgBox}>{err && <>{err}{tries}</>}</div>}
            <div className="lk-links">
              {canPasskey && <button type="button" className="lk-link" onClick={withPasskey} disabled={busy}>Use a passkey</button>}
              {last && <button type="button" className="lk-link" onClick={() => setWarn(true)}>Not {name}? Choose someone else</button>}
              {(hasPin || anyPin) && !google && !last && <button type="button" className="lk-link" onClick={() => { chose.current = true; setMode(mode === 'pin' ? 'password' : 'pin'); setErr(''); setPin(''); setPw('') }}>{mode === 'pin' ? (hasPin ? 'Use password instead' : person ? `${name}: use your password` : `${name}: use ${shared}`) : 'Use PIN instead'}</button>}
              <button type="button" className="lk-link" onClick={signOut}>{google ? 'Log out and use another Google account' : 'Not you? Sign out'}</button>
            </div>
          </>
        )}
      </div>
      {many && !ended && <PcPeople people={pc!.people} days={pc!.days} />}
      {warn && !ended && <LastTry people={pc!.people} shared={person ? undefined : name0} onPick={(p) => {
        const me = p.username ? p.username === session.user : true   // ('' = the shared password signed in here)
        if (p.pin === false && !me) { signOut(); return }             // no PIN to type: their password, on the normal sign-in page
        chose.current = true; setLast(p.username ? p : undefined); setWarn(false); setMode(me && !hasPin ? 'password' : 'pin')
      }} onLeave={signOut} />}
    </div>
  )
  return createPortal(screen, host)
}
