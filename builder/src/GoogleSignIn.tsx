import { useEffect, useRef, useState } from 'react'
import { googlePin, googleSetup, googleStart, googleUnblock, logout } from './api'
import type { Session } from './api'
import { pinProblem } from './people-core'
import { PinPad } from './PinPad'

/** Why Google sent someone back without signing them in (?signin=… in the address). */
const WHY: Record<string, string> = {
  cancelled: 'You stopped before finishing. Try again when you’re ready.',
  expired: 'That took too long, or it was started in another tab. Try again.',
  unknown: 'That Google account isn’t set up for this app. Choose a different one, or ask the super admin to add you.',
  changed: 'That address now belongs to a different Google account than before. Ask the super admin to reset it under People.',
  unverified: 'Google hasn’t confirmed that email address yet. Confirm it with Google first, then try again.',
  unreachable: 'The app couldn’t reach Google. Check the internet connection and try again.',
  busy: 'Too many tries from here. Wait a few minutes and try again.',
  failed: 'Signing in with Google didn’t work. Try again; if it keeps happening, tell whoever looks after the app.',
}

/** Google's own mark, in its own colours (their rules: never recoloured, on white). */
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)

/** Signing in when the server uses Google: the Google account first, then the PIN that says which person it is. */
export function GoogleSignIn({ session, onDone }: { session: Session; onDone: () => void }) {
  const email = session.google?.email
  const [why] = useState(() => new URLSearchParams(location.search).get('signin') ?? '')
  // the reason is shown once: a reload or a bookmark must not bring it back
  useEffect(() => { if (why) { const u = new URL(location.href); u.searchParams.delete('signin'); history.replaceState(null, '', u.pathname + u.search + u.hash) } }, [why])
  const [waiting, setWaiting] = useState(false) // too many wrong PINs
  const [again, setAgain] = useState(0) // a fresh keypad once that has been lifted
  const other = () => { logout().catch(() => {}).finally(() => googleStart()) }
  const brand = <div className="signin-brand" aria-hidden="true"><span className="signin-mark">▦</span>App Builder</div>
  const blocked = session.blocked === 'network' && (
    <div className="signin-note" role="alert"><b>You’re not on the studio network.</b> That account can only be used in the studio. Connect to the studio Wi-Fi, or sign in as someone who may use the app from anywhere.</div>
  )

  if (email && session.google?.setup) return <Setup email={email} onDone={onDone} onOther={other} />
  if (email) return (
    <div className="center-page signin-page">
      <div className="signin pin-signin">
        {brand}
        <h1>Enter your PIN</h1>
        <p className="hint signin-lead">Signed in to Google as <b className="signin-email">{email}</b>. Your PIN tells the app who you are.</p>
        {blocked}
        <PinPad key={again} onPin={async (pin) => { try { await googlePin(pin); onDone(); return '' } catch (e) { const code = (e as { code?: string }).code; if (code === 'google') onDone(); setWaiting(code === 'pin-wait'); return (e as Error).message } }} />
        {waiting && session.google?.owner && <Unblock onDone={() => { setWaiting(false); setAgain((n) => n + 1) }} />}
        <button type="button" className="signin-other" onClick={other}>Log out and use another Google account</button>
      </div>
    </div>
  )
  return (
    <div className="center-page signin-page">
      <div className="signin">
        {brand}
        <h1>Sign in</h1>
        <p className="hint signin-lead">Choose your Google account, then type your PIN.</p>
        {blocked}
        {why && <div className="signin-note" role="alert">{WHY[why] ?? WHY.failed}</div>}
        <button type="button" className="signin-google" onClick={googleStart} autoFocus><GoogleMark />Continue with Google</button>
        <p className="hint signin-lead signin-small">The app only sees your email address. It can’t read your Gmail, calendar or files.</p>
      </div>
    </div>
  )
}

/** The super admin's own way past "too many wrong PINs", which someone else on the same Google account may have caused. */
function Unblock({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form className="signin-unblock" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('')
      try { await googleUnblock(pw); onDone() } catch (x) { setErr((x as Error).message); setBusy(false) }
    }}>
      <label className="signin-field">Super admin? Type the app’s admin password to try again now<input type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }} autoComplete="current-password" /></label>
      <div className="signin-err" role="alert">{err}</div>
      <button disabled={busy || !pw}>{busy ? 'Checking…' : 'Let me try again'}</button>
    </form>
  )
}

/** The very first sign-in with the super admin's Google account: make that person, once. */
function Setup({ email, onDone, onOther }: { email: string; onDone: () => void; onOther: () => void }) {
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4)
  return (
    <div className="center-page signin-page">
      <form className="signin" onSubmit={async (e) => {
        e.preventDefault()
        const p = pinProblem(pin) || (pin !== again ? 'The two PINs are not the same.' : '')
        if (p) { setErr(p); return }
        setBusy(true); setErr('')
        try { await googleSetup({ name: name.trim(), pin, password: pw }); onDone() } catch (x) { setErr((x as Error).message); setBusy(false) }
      }}>
        <h1>Set up the super admin</h1>
        <p className="hint signin-lead">You’re the first to sign in with <b className="signin-email">{email}</b>. The super admin adds people and changes their names, Google accounts and PINs.</p>
        <label className="signin-field">Your name<input ref={first} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        <label className="signin-field">Choose a PIN<input className="pin-input" type="password" inputMode="numeric" value={pin} onChange={(e) => { setPin(digits(e.target.value)); setErr('') }} autoComplete="off" /><small>4 numbers that others can’t guess.</small></label>
        <label className="signin-field">The same PIN again<input className="pin-input" type="password" inputMode="numeric" value={again} onChange={(e) => { setAgain(digits(e.target.value)); setErr('') }} autoComplete="off" /></label>
        <label className="signin-field">The app’s admin password<input type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr('') }} autoComplete="current-password" /><small>The one you used before, set on the server. It’s asked for this once, to prove it’s you.</small></label>
        <div className="signin-err" role="alert">{err}</div>
        <button className="primary signin-go" disabled={busy || !name.trim() || pin.length < 4 || !again || !pw}>{busy ? 'Saving…' : 'Finish setting up'}</button>
        <button type="button" className="linkbtn signin-switch" onClick={onOther}>Use another Google account</button>
      </form>
    </div>
  )
}
