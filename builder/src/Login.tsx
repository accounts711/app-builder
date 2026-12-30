import { MORE_MS } from './PinPad'
import { Loading } from './Loading'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { login, logout, passkeyLogin, passkeyOptions, pinLogin, pinPeople, setMyPin } from './api'
import type { Session } from './api'
import { initialOf, keypadAdd, pinProblem } from './people-core'
import { getPasskey, passkeyErrorText, passkeysSupported } from './webauthn'
import './css/security.css'

/**
 * The sign-in card. A passkey first (when this browser and the server allow it), then name and password, and a link for the shared
 * admin password. `onDone` gets the password that was typed (kept in memory only) so "Choose your PIN" need not ask for it again.
 */
export function Login({ session, onDone }: { session?: Session; onDone: (password?: string) => void }) {
  // On the studio network floor staff tap their name and type their PIN; everyone else (and anyone who prefers) uses a password.
  const [usePin, setUsePin] = useState(!!session?.pinSignIn && !session?.blocked)
  if (usePin && session?.pinSignIn && !session?.blocked) return <PinSignIn onDone={() => onDone()} onPassword={() => setUsePin(false)} />
  return <PasswordSignIn session={session} onDone={onDone} onPin={session?.pinSignIn ? () => setUsePin(true) : undefined} />
}

/** Floor staff at the studio: tap your name, type your PIN. The server only offers this (and the names) on the studio network. */
function PinSignIn({ onDone, onPassword }: { onDone: () => void; onPassword: () => void }) {
  const [people, setPeople] = useState<{ username: string; displayName?: string; quick?: boolean }[]>()
  const [who, setWho] = useState<{ username: string; displayName?: string; quick?: boolean }>()
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { pinPeople().then(setPeople, () => setPeople([])) }, [])
  useEffect(() => { if (who) card.current?.focus() }, [who])
  const name = (p: { username: string; displayName?: string }) => p.displayName || p.username
  const go = async (p = pin) => {
    if (!who || p.length < 4 || busy) return
    setBusy(true); setErr('')
    try { await pinLogin(who.username, p); onDone() }
    catch (x) { setErr((x as Error).message === 'Wrong PIN' ? 'That PIN is not right. Try again.' : (x as Error).message); setPin(''); setShake((n) => n + 1) }
    setBusy(false)
  }
  // (theirs may be an older, longer PIN: then a moment without more numbers means that was all of it)
  const later = useRef(go); later.current = go
  useEffect(() => { if (!who || who.quick || busy || pin.length < 4) return; const t = setTimeout(() => void later.current(), MORE_MS); return () => clearTimeout(t) }, [pin, who, busy])
  /** The fourth number signs in by itself. */
  const add = (d: string) => {
    if (busy) return
    const next = keypadAdd(pin, d)
    setPin(next); setErr('')
    if (who?.quick && next.length === 4 && next !== pin) void go(next)
  }
  const keys = (e: KeyboardEvent) => {
    if (!who) return
    if (/^\d$/.test(e.key)) { e.preventDefault(); add(e.key) }
    else if (e.key === 'Backspace') { e.preventDefault(); setPin((p) => p.slice(0, -1)) }
    else if (e.key === 'Enter') { e.preventDefault(); void go() }
    else if (e.key === 'Escape') { e.preventDefault(); setWho(undefined); setPin(''); setErr('') }
  }
  return (
    <div className="center-page signin-page">
      <div className="signin pin-signin" ref={card} tabIndex={-1} onKeyDown={keys}>
        <div className="signin-brand" aria-hidden="true"><span className="signin-mark">▦</span>App Builder</div>
        {!who ? (
          <>
            <h1>Who’s signing in?</h1>
            <p className="hint signin-lead">Tap your name, then type your PIN.</p>
            {!people ? <Loading>Loading…</Loading> : people.length === 0 ? (
              <p className="hint">Nobody has a PIN yet. Sign in with your password, then choose a PIN.</p>
            ) : (
              <div className="pin-people" role="list">
                {people.map((p) => (
                  <button key={p.username} type="button" role="listitem" className="pin-person" onClick={() => { setWho(p); setPin(''); setErr('') }}>
                    <span className="pin-avatar" aria-hidden="true">{initialOf(name(p))}</span>
                    <span className="pin-name">{name(p)}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="lk-avatar" aria-hidden="true">{initialOf(name(who))}</div>
            <h1 className="lk-name">{name(who)}</h1>
            <p className="lk-sub" id="pin-sub">Enter your PIN.</p>
            <div key={shake} className={'lk-dots' + (shake ? ' shake' : '')} role="status" aria-live="polite" aria-label={pin.length ? `${pin.length} number${pin.length === 1 ? '' : 's'} entered` : 'No numbers entered'}>
              {Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
            </div>
            <div className="lk-pad" role="group" aria-label="PIN keypad" aria-describedby="pin-sub">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button key={d} type="button" className="lk-key" disabled={busy} onClick={() => add(d)}>{d}</button>
              ))}
              <button type="button" className="lk-key lk-fn" disabled={busy || !pin} onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete the last number">⌫</button>
              <button type="button" className="lk-key" disabled={busy} onClick={() => add('0')}>0</button>
              <button type="button" className="lk-key lk-go" disabled={busy || pin.length < 4} onClick={() => void go()} aria-label="Sign in">{busy ? '…' : '✓'}</button>
            </div>
            <div className="signin-err" role="alert">{err}</div>
            <button type="button" className="linkbtn signin-switch" onClick={() => { setWho(undefined); setPin(''); setErr('') }}>← Not {name(who)}? Choose another name</button>
          </>
        )}
        <button type="button" className="linkbtn signin-switch" onClick={onPassword}>Sign in with a password or passkey instead</button>
      </div>
    </div>
  )
}

/** The usual sign-in: a passkey, or name and password, or the shared admin password. */
function PasswordSignIn({ session, onDone, onPin }: { session?: Session; onDone: (password?: string) => void; onPin?: () => void }) {
  const [admin, setAdmin] = useState(false)
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<'' | 'pw' | 'key'>('')
  const pwRef = useRef<HTMLInputElement>(null)
  const userRef = useRef<HTMLInputElement>(null)
  const canPasskey = !admin && session?.passkeysEnabled !== false && passkeysSupported()
  const blocked = session?.blocked === 'network'
  // Put the cursor in the right box whenever the mode changes.
  useEffect(() => { (admin ? pwRef : userRef).current?.focus() }, [admin])

  const withPasskey = async () => {
    setBusy('key'); setErr('')
    try {
      const o = await passkeyOptions()
      const credential = await getPasskey(o.publicKey)
      await passkeyLogin(o.challengeId, credential)
      onDone()
    } catch (e) { const t = passkeyErrorText(e); if (t) setErr(t) }
    setBusy('')
  }

  return (
    <div className="center-page signin-page">
      <div className="signin">
        <div className="signin-brand" aria-hidden="true"><span className="signin-mark">▦</span>App Builder</div>
        <h1>{admin ? 'Admin sign in' : 'Sign in'}</h1>
        {blocked && (
          <div className="signin-note" role="alert">
            <b>You’re not on the studio network.</b>
            {session?.user ? <> The account <b>{session.displayName || session.user}</b> can only be used in the studio.</> : ' This account can only be used in the studio.'}
            {' '}Connect to the studio Wi-Fi, or sign in with an account that may be used from anywhere.
            {session?.user && <button type="button" className="linkbtn" onClick={() => logout().catch(() => {}).finally(() => onDone())}>Forget this account on this device</button>}
          </div>
        )}
        {canPasskey && (
          <>
            <button type="button" className="signin-passkey" onClick={withPasskey} disabled={!!busy}>
              <span aria-hidden="true">🔑</span>{busy === 'key' ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
            </button>
            <div className="signin-or" role="separator"><span>or</span></div>
          </>
        )}
        <form className="signin-form" onSubmit={async (e) => {
          e.preventDefault(); setBusy('pw'); setErr('')
          try { await login(admin ? '' : user, pw); onDone(admin ? undefined : pw) } catch (x) { setErr((x as Error).message) }
          setBusy('')
        }}>
          {!admin && (
            <label className="signin-field">Username
              <input ref={userRef} value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="none" autoComplete="username" spellCheck={false} />
            </label>
          )}
          <label className="signin-field">{admin ? 'Admin password' : 'Password'}
            <span className="signin-pw">
              <input ref={pwRef} type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
              <button type="button" className="signin-show" onClick={() => setShow(!show)} aria-pressed={show} aria-label={show ? 'Hide password' : 'Show password'}>{show ? 'Hide' : 'Show'}</button>
            </span>
          </label>
          <button className="primary signin-go" disabled={!!busy || !pw || (!admin && !user.trim())}>{busy === 'pw' ? 'Checking…' : 'Sign in'}</button>
        </form>
        <div className="signin-err" role="alert">{err}</div>
        <button type="button" className="linkbtn signin-switch" onClick={() => { setAdmin(!admin); setErr(''); setPw('') }}>
          {admin ? '← Sign in with your own name' : 'Admin? Use the admin password'}
        </button>
        {onPin && <button type="button" className="linkbtn signin-switch" onClick={onPin}>Floor staff: sign in with your PIN</button>}
      </div>
    </div>
  )
}

/** Remembers "Later" on the PIN prompt until this browser tab (session) is closed. */
export const PIN_LATER_KEY = 'app-builder-pin-later'
/** "Later" belongs to one person: the next person on a shared tablet is still asked. */
export const pinLater = (user?: string) => { try { return !!user && sessionStorage.getItem(PIN_LATER_KEY) === user } catch { return false } }

/**
 * Shown once after signing in to a person who has no PIN yet. The PIN unlocks the screen when it locks after a while without use.
 * `password` is what they just signed in with (when they used one); otherwise they are asked for it.
 */
export function ChoosePin({ session, password, onDone }: { session: Session; password?: string; onDone: () => void }) {
  const [cur, setCur] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  const name = session.displayName || session.user || ''
  const later = () => { try { sessionStorage.setItem(PIN_LATER_KEY, session.user ?? '') } catch { /* storage blocked: it asks again next time */ } onDone() }

  return (
    <div className="center-page signin-page">
      <form className="signin" onSubmit={async (e) => {
        e.preventDefault()
        const p = pinProblem(pin)
        if (p) { setErr(p); return }
        if (pin !== again) { setErr('The two PINs are not the same.'); return }
        setBusy(true); setErr('')
        try { await setMyPin(password || cur, pin); onDone() } catch (x) { setErr((x as Error).message); setBusy(false) }
      }}>
        <div className="signin-avatar" aria-hidden="true">{initialOf(name)}</div>
        <h1>Choose your PIN</h1>
        <p className="hint signin-lead">
          {name ? `Welcome, ${name}. ` : ''}When this screen isn’t used for a while it locks, and your PIN opens it again, quicker than your password. Use 4 numbers that others can’t guess.
        </p>
        {!password && (
          <label className="signin-field">Your password
            <input ref={first} type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
            <small>To make sure it’s really you.</small>
          </label>
        )}
        <label className="signin-field">New PIN
          <input ref={password ? first : undefined} className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={pin}
            onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setErr('') }} autoComplete="off" />
        </label>
        <label className="signin-field">The same PIN again
          <input className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={again}
            onChange={(e) => { setAgain(e.target.value.replace(/\D/g, '')); setErr('') }} autoComplete="off" />
        </label>
        <div className="signin-err" role="alert">{err}</div>
        <button className="primary signin-go" disabled={busy || pin.length < 4 || !again || (!password && !cur)}>{busy ? 'Saving…' : 'Save my PIN'}</button>
        <button type="button" className="linkbtn signin-switch" onClick={later} disabled={busy}>Later</button>
      </form>
    </div>
  )
}
