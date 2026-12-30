import { Loading } from './Loading'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { addMyPasskey, getMe, myPasskeyOptions, setMyGooglePin, setMyLockPassword, PERSON_ROLE_LABELS, removeMyPasskey, renameMyPasskey, ROLE_LABELS, setMyPassword, setMyPin, updateMe } from './api'
import type { Session, UserInfo } from './api'
import { Popover } from './chrome'
import { DEMO } from './demo'
import { askConfirm, askText } from './dialogs'
import { lockScreen } from './LockGuard'
import { deviceName, initialOf, lockLabel, passwordProblem, passwordRule, pinProblem, relativeTime } from './people-core'
import { Link } from './router'
import { createPasskey, passkeyErrorText, passkeysSupported } from './webauthn'
import './css/security.css'

const nameOf = (s: Session) => s.displayName || s.user || (s.role ? ROLE_LABELS[s.role] : '')

/** The round button in the top bar: who is signed in, with "My account", "Lock screen" and "Sign out". */
export function AccountMenu({ session, onSignOut, onSwitch }: { session: Session; onSignOut: () => void; onSwitch?: () => void }) {
  const [open, setOpen] = useState(false)
  const name = nameOf(session)
  const canLock = !DEMO && !session.open
  return (
    <div className="rel">
      <button type="button" className="acct-btn" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} title="Your account">
        <span className="pp-avatar sm" aria-hidden="true">{initialOf(name)}</span>
        <span className="acct-name">{name}</span>
        <span className="acct-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right acct-pop">
          <div className="acct-head">
            <span className="pp-avatar" aria-hidden="true">{initialOf(name)}</span>
            <span><b>{name}</b><small>{session.user && session.user !== name ? `${session.user} · ` : ''}{session.google?.superAdmin ? 'Super admin' : session.role ? ROLE_LABELS[session.role] : ''}{session.google?.email ? <><br />{session.google.email}</> : null}</small></span>
          </div>
          <Link to="/account" className="pop-item acct-item"><span className="glyph" aria-hidden="true">👤</span><span>My account</span></Link>
          {canLock && <button type="button" className="pop-item acct-item" onClick={() => { setOpen(false); lockScreen() }}><span className="glyph" aria-hidden="true">🔒</span><span>Lock screen</span></button>}
          {onSwitch && <button type="button" className="pop-item acct-item" onClick={() => { setOpen(false); onSwitch() }}><span className="glyph" aria-hidden="true">👥</span><span>Switch person</span></button>}
          <button type="button" className="pop-item acct-item" onClick={() => { setOpen(false); onSignOut() }}><span className="glyph" aria-hidden="true">↪</span><span>Sign out</span></button>
        </Popover>
      )}
    </div>
  )
}

function Card({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return <section className="setsec"><h2>{title}</h2>{hint && <p className="hint">{hint}</p>}{children}</section>
}
const Note = ({ ok, text }: { ok: boolean; text: string }) => text ? <div className={'probe ' + (ok ? 'ok' : 'bad')} role={ok ? 'status' : 'alert'}>{ok ? '✓ ' : '✗ '}{text}</div> : null

/** "My account" (/account): a person's own name, PIN, password and passkeys. */
export function Account({ session, onChanged, onSignOut }: { session: Session; onChanged: () => void; onSignOut?: () => void }) {
  const person = session.account?.kind === 'user'
  const [me, setMe] = useState<UserInfo>()
  const [err, setErr] = useState('')
  const load = () => { getMe().then(setMe).catch((e) => setErr((e as Error).message)) }
  useEffect(() => { if (person && !DEMO) load() }, [person])
  const changed = (u?: UserInfo) => { if (u && typeof u === 'object' && 'username' in u) setMe(u); else load(); onChanged() }

  return (
    <div className="home settings acct">
      <header className="topbar">
        <Link to="/" className="backlink">← Apps</Link>
        <strong>My account</strong>
        <span className="spacer" />
        {onSignOut && <button onClick={onSignOut}>Sign out</button>}
      </header>
      <div className="setbody">
        <h1>My account</h1>
        {DEMO ? (
          <div className="banner">Demo mode: nobody signs in here, so there is no account to change. Open the app without <code>?demo</code> to use your own.</div>
        ) : !person ? (
          <Card title={session.role === 'viewer' ? 'Signed in with the viewer password' : 'Signed in with the shared admin password'}>
            <p>The shared {session.role === 'viewer' ? 'viewer' : 'admin'} password has no account of its own, so it can’t have a PIN or passkeys.</p>
            {session.role === 'editor' && <p className="hint">Add yourself under <Link to="/settings#people">Settings → People</Link> as an Admin, then sign in with your own name to use a PIN and passkeys. The shared admin password keeps working as a way back in.</p>}
            {!session.open && <div className="row"><button onClick={lockScreen}>🔒 Lock screen</button></div>}
          </Card>
        ) : err && !me ? (
          <div className="banner bad">{err}</div>
        ) : !me ? (
          <Loading>Loading…</Loading>
        ) : (
          <>
            <Profile me={me} onSaved={changed} />
            {session.google?.on ? <><GooglePin me={me} session={session} onSaved={changed} /><LockPassword me={me} onSaved={changed} /></> : <>
              <ScreenLock me={me} session={session} onSaved={changed} />
              <Passkeys me={me} session={session} onSaved={changed} />
              <Password me={me} />
            </>}
          </>
        )}
      </div>
    </div>
  )
}

function Profile({ me, onSaved }: { me: UserInfo; onSaved: (u?: UserInfo) => void }) {
  const [name, setName] = useState(me.displayName ?? '')
  const [note, setNote] = useState({ ok: true, text: '' })
  const [busy, setBusy] = useState(false)
  const dirty = name.trim() !== (me.displayName ?? '')
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { const u = await updateMe({ displayName: name.trim() }); setNote({ ok: true, text: 'Name saved.' }); onSaved(u) } catch (x) { setNote({ ok: false, text: (x as Error).message }) }
    setBusy(false)
  }
  return (
    <section className="setsec acct-profile">
      <div className="acct-id">
        <span className="pp-avatar lg" aria-hidden="true">{initialOf(me.displayName || me.username)}</span>
        <div>
          <div className="acct-big">{me.displayName || me.username}</div>
          <div className="hint">Signs in {me.email ? 'with' : 'as'} <b>{me.email || me.username}</b> <span className="tag">{PERSON_ROLE_LABELS[me.role]}</span></div>
          {me.lastLogin && <small className="hint" title={me.lastLoginIp ? `From ${me.lastLoginIp}` : undefined}>Last signed in {relativeTime(me.lastLogin)}</small>}
        </div>
      </div>
      {me.canChangeName === false ? <p className="hint">Name or Google account wrong? Ask the super admin to change it.</p> : <form className="connform plain" onSubmit={save}>
        <label>Your name, as others see it
          <span className="inline-save">
            <input value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setNote({ ok: true, text: '' }) }} placeholder={me.username} autoComplete="name" />
            <button className="primary" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save'}</button>
          </span>
          <small>Shown on the lock screen, in the activity log and in People. Your username stays the same.</small>
        </label>
        <Note {...note} />
      </form>}
    </section>
  )
}

/** With Google sign-in: the PIN, and the lock it opens. Only someone who shares their Google account with nobody (or the super admin) may change it. */
function GooglePin({ me, session, onSaved }: { me: UserInfo; session: Session; onSaved: (u?: UserInfo) => void }) {
  const [open, setOpen] = useState(false)
  const [v, setV] = useState({ cur: '', pin: '', again: '' })
  const [note, setNote] = useState({ ok: true, text: '' })
  const [busy, setBusy] = useState(false)
  const minutes = session.lock?.minutes ?? 0
  const box = (k: keyof typeof v, label: string) => <label>{label}<input className="pin-input" type="password" inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '').slice(0, 4) })} autoComplete="off" /></label>
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = pinProblem(v.pin) || (v.pin !== v.again ? 'The two new PINs are not the same.' : '')
    if (p) { setNote({ ok: false, text: p }); return }
    setBusy(true)
    try { const u = await setMyGooglePin(v.cur, v.pin); setOpen(false); setV({ cur: '', pin: '', again: '' }); setNote({ ok: true, text: 'PIN changed. Anywhere else you were signed in has been signed out.' }); onSaved(u) }
    catch (x) { setNote({ ok: false, text: (x as Error).message }) }
    setBusy(false)
  }
  return (
    <Card title="Your PIN" hint={minutes > 0 ? <>It signs you in after Google, and opens the screen when it locks after <b>{lockLabel(minutes)}</b> without use.</> : 'It signs you in after Google, and opens the screen after you lock it.'}>
      <div className="acct-line">
        <span className="grow">{me.canChangePin ? <>4 numbers{me.pinSetAt ? <span className="hint"> · set {relativeTime(me.pinSetAt)}</span> : null}</> : 'Other people use this Google account too, so the super admin sets everyone’s PIN. Ask them if you need a new one.'}</span>
        {me.canChangePin && !open && <button type="button" onClick={() => { setOpen(true); setNote({ ok: true, text: '' }) }}>Change PIN</button>}
        <button type="button" onClick={lockScreen}>🔒 Lock now</button>
      </div>
      {open && (
        <form className="connform" onSubmit={save}>
          <h3>Change your PIN</h3>
          {box('cur', 'Your PIN now')}
          <div className="row2">{box('pin', 'New PIN')}{box('again', 'New PIN again')}</div>
          <div className="row">
            <button className="primary" disabled={busy || v.cur.length < 4 || v.pin.length < 4 || v.again.length < 4}>{busy ? 'Saving…' : 'Save PIN'}</button>
            <button type="button" onClick={() => { setOpen(false); setNote({ ok: true, text: '' }) }} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      <Note {...note} />
    </Card>
  )
}

/** With Google sign-in: a password of their own, which locked pages ask for on a PC several people use (someone may have seen the PIN). */
function LockPassword({ me, onSaved }: { me: UserInfo; onSaved: (u?: UserInfo) => void }) {
  const [open, setOpen] = useState(false), [v, setV] = useState({ cur: '', next: '', again: '' })
  const [note, setNote] = useState({ ok: true, text: '' }), [busy, setBusy] = useState(false)
  const has = !!me.hasLockPassword
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = passwordProblem(v.next, me.role) || (v.next !== v.again ? 'The two new passwords are not the same.' : '')
    if (p) { setNote({ ok: false, text: p }); return }
    setBusy(true)
    try { const u = await setMyLockPassword(v.cur, v.next); setOpen(false); setV({ cur: '', next: '', again: '' }); setNote({ ok: true, text: 'Password saved. Locked pages ask for it on a PC other people use too.' }); window.dispatchEvent(new Event('app-session-changed')); onSaved(u) }
    catch (x) { setNote({ ok: false, text: (x as Error).message }) }
    setBusy(false)
  }
  const box = (k: keyof typeof v, label: string, auto: string) => <label>{label}<input type="password" inputMode={k === 'cur' && !has ? 'numeric' : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} autoComplete={auto} /></label>
  return (
    <Card title="Password for locked pages" hint="On a PC that other people use too, pages and lists with a 🔒 ask for this password instead of your PIN. You still sign in with Google and your PIN.">
      <div className="acct-line">
        <span className={'acct-dot ' + (has ? 'ok' : 'warn')} aria-hidden="true" />
        <span className="grow">{has ? 'You have a password. Forgot it? Ask the super admin to remove it, then choose a new one.' : 'No password yet. Until you choose one, your PIN opens locked pages everywhere.'}</span>
        {!open && <button type="button" onClick={() => { setOpen(true); setNote({ ok: true, text: '' }) }}>{has ? 'Change password' : 'Choose a password'}</button>}
      </div>
      {open && (
        <form className="connform" onSubmit={save}>
          <h3>{has ? 'Change your password' : 'Choose a password'}</h3>
          {box('cur', has ? 'Your password now' : 'Your PIN', has ? 'current-password' : 'off')}
          <div className="row2">{box('next', 'New password', 'new-password')}{box('again', 'New password again', 'new-password')}</div>
          <small className="hint">{passwordRule(me.role)}</small>
          <div className="row">
            <button className="primary" disabled={busy || !v.cur || !v.next || !v.again}>{busy ? 'Saving…' : 'Save password'}</button>
            <button type="button" onClick={() => { setOpen(false); setNote({ ok: true, text: '' }) }} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      <Note {...note} />
    </Card>
  )
}

function ScreenLock({ me, session, onSaved }: { me: UserInfo; session: Session; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [note, setNote] = useState({ ok: true, text: '' })
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) first.current?.focus() }, [open])
  const minutes = session.lock?.minutes ?? 0
  const floor = me.role === 'floor' // a PIN is for floor staff only; everyone else unlocks with their password or a passkey
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = pinProblem(pin)
    if (p) { setNote({ ok: false, text: p }); return }
    if (pin !== again) { setNote({ ok: false, text: 'The two PINs are not the same.' }); return }
    setBusy(true)
    try { await setMyPin(cur, pin); setOpen(false); setCur(''); setPin(''); setAgain(''); setNote({ ok: true, text: me.hasPin ? 'PIN changed.' : 'PIN saved. Use it to unlock the screen.' }); onSaved() }
    catch (x) { setNote({ ok: false, text: (x as Error).message }) }
    setBusy(false)
  }
  return (
    <Card title={floor ? 'Screen lock and PIN' : 'Screen lock'} hint={minutes > 0
      ? <>Your screen locks after <b>{lockLabel(minutes)}</b> without use. Nothing is lost: unlock it with {floor ? 'your PIN' : 'your password or a passkey'} and carry on where you were.{floor ? ' At the studio you can also sign in with your name and PIN.' : ''}</>
      : 'Your screen doesn’t lock by itself, but you can lock it whenever you step away.'}>
      {!floor ? (
        <div className="acct-line"><span className="grow">Supervisors and admins don’t use a PIN: unlock with your password, or a passkey for one touch.</span><button type="button" onClick={lockScreen}>🔒 Lock now</button></div>
      ) : <>
      <div className="acct-line">
        <span className={'acct-dot ' + (me.hasPin ? 'ok' : 'warn')} aria-hidden="true" />
        <span className="grow">{me.hasPin ? <>You have a PIN{me.pinSetAt ? <span className="hint"> · set {relativeTime(me.pinSetAt)}</span> : null}</> : 'No PIN yet. Until you choose one, you need your password to unlock.'}</span>
        {!open && <button type="button" onClick={() => { setOpen(true); setNote({ ok: true, text: '' }) }}>{me.hasPin ? 'Change PIN' : 'Choose a PIN'}</button>}
        <button type="button" onClick={lockScreen}>🔒 Lock now</button>
      </div>
      {open && (
        <form className="connform" onSubmit={save}>
          <h3>{me.hasPin ? 'Change your PIN' : 'Choose a PIN'}</h3>
          <label>Your password<input ref={first} type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /><small>To make sure it’s really you.</small></label>
          <div className="row2">
            <label>New PIN<input className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="off" /></label>
            <label>The same PIN again<input className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))} autoComplete="off" /></label>
          </div>
          <small className="hint">4 numbers. Not all the same number and not a straight run like 1234.</small>
          <div className="row">
            <button className="primary" disabled={busy || !cur || pin.length < 4 || !again}>{busy ? 'Saving…' : 'Save PIN'}</button>
            <button type="button" onClick={() => { setOpen(false); setNote({ ok: true, text: '' }) }} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      </>}
      <Note {...note} />
    </Card>
  )
}

function Passkeys({ me, session, onSaved }: { me: UserInfo; session: Session; onSaved: (u?: UserInfo) => void }) {
  const [note, setNote] = useState({ ok: true, text: '' })
  const [busy, setBusy] = useState(false)
  const list = me.passkeys ?? []
  const allowed = session.passkeysEnabled !== false
  const works = passkeysSupported()
  // adding one: a name to tell them apart, and the current password (so nobody else at an unlocked screen can add theirs)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [cur, setCur] = useState('')
  const nameBox = useRef<HTMLInputElement>(null)
  useEffect(() => { if (adding) nameBox.current?.focus() }, [adding])
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setNote({ ok: true, text: '' })
    try {
      const o = await myPasskeyOptions(cur)
      const credential = await createPasskey(o.publicKey)
      const u = await addMyPasskey(o.challengeId, name.trim().slice(0, 40) || deviceName(navigator.userAgent, navigator.maxTouchPoints), credential)
      setAdding(false); setCur('')
      setNote({ ok: true, text: 'Passkey added. Next time, choose “Sign in with a passkey”.' }); onSaved(u)
    } catch (x) { const t = passkeyErrorText(x); if (t) setNote({ ok: false, text: t }) }
    setBusy(false)
  }
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setNote({ ok: true, text: '' })
    try { await fn(); setNote({ ok: true, text: ok }); onSaved() } catch (e) { setNote({ ok: false, text: (e as Error).message }) }
  }
  return (
    <Card title="Passkeys" hint="Sign in and unlock with your face, fingerprint or your device’s own screen lock, instead of typing a password. A passkey stays on your device (or your phone’s password manager) and can’t be guessed or copied.">
      {!allowed && <div className="banner inline">An admin has turned passkeys off for now. The ones below can’t be used until they are turned back on.</div>}
      {allowed && !works && <div className="banner inline">This browser can’t use passkeys here. They need an up-to-date browser and the app’s secure (https) address.</div>}
      {list.length === 0 ? <p className="hint">You have no passkeys yet.</p> : (
        <ul className="pk-list">
          {list.map((k) => (
            <li key={k.id} className="pk-row">
              <span className="pk-icon" aria-hidden="true">🔑</span>
              <span className="grow"><b>{k.name || 'Passkey'}</b><small className="hint">Added {relativeTime(k.createdAt) || 'some time ago'}{' · '}{k.lastUsedAt ? `last used ${relativeTime(k.lastUsedAt)}` : 'not used yet'}</small></span>
              <span className="row">
                <button type="button" onClick={async () => {
                  const n = await askText('New name for this passkey', k.name, { title: 'Rename passkey', ok: 'Rename' })
                  if (n) act(() => renameMyPasskey(k.id, n.slice(0, 40)), 'Passkey renamed.')
                }}>Rename</button>
                <button type="button" onClick={async () => {
                  if (await askConfirm(`Remove the passkey “${k.name || 'Passkey'}”? You won’t be able to sign in with it any more. (It may still be listed on the device itself: you can delete it there.)`, { title: 'Remove passkey', ok: 'Remove', danger: true }))
                    act(() => removeMyPasskey(k.id), 'Passkey removed.')
                }}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {allowed && works && !adding && <div className="row"><button className="primary" onClick={() => { setAdding(true); setName(deviceName(navigator.userAgent, navigator.maxTouchPoints)); setNote({ ok: true, text: '' }) }}>+ Add a passkey on this device</button></div>}
      {allowed && works && adding && (
        <form className="connform" onSubmit={add}>
          <h3>Add a passkey</h3>
          <label>Name<input ref={nameBox} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. My iPhone" /><small>So you can tell your passkeys apart later.</small></label>
          <label>Your password<input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /><small>To make sure it’s really you.</small></label>
          <div className="row">
            <button className="primary" disabled={busy || !cur}>{busy ? 'Waiting for your device…' : 'Continue'}</button>
            <button type="button" onClick={() => { setAdding(false); setCur(''); setNote({ ok: true, text: '' }) }} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      <Note {...note} />
    </Card>
  )
}

function Password({ me }: { me: UserInfo }) {
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [note, setNote] = useState({ ok: true, text: '' })
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) first.current?.focus() }, [open])
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = passwordProblem(next, me.role)
    if (p) { setNote({ ok: false, text: p }); return }
    if (next !== again) { setNote({ ok: false, text: 'The two new passwords are not the same.' }); return }
    setBusy(true)
    try { await setMyPassword(cur, next); setOpen(false); setCur(''); setNext(''); setAgain(''); setNote({ ok: true, text: 'Password changed. You are still signed in here; anywhere else you were signed in has been signed out.' }) }
    catch (x) { setNote({ ok: false, text: (x as Error).message }) }
    setBusy(false)
  }
  return (
    <Card title="Password" hint="Used to sign in on a new device, and to unlock if you forget your PIN.">
      {!open && <div className="row"><button type="button" onClick={() => { setOpen(true); setNote({ ok: true, text: '' }) }}>Change password</button></div>}
      {open && (
        <form className="connform" onSubmit={save}>
          <h3>Change your password</h3>
          <label>Current password<input ref={first} type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></label>
          <div className="row2">
            <label>New password<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></label>
            <label>New password again<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></label>
          </div>
          <small className="hint">{passwordRule(me.role)} Changing it signs you out everywhere else.</small>
          <div className="row">
            <button className="primary" disabled={busy || !cur || !next || !again}>{busy ? 'Saving…' : 'Change password'}</button>
            <button type="button" onClick={() => { setOpen(false); setNote({ ok: true, text: '' }) }} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
      <Note {...note} />
    </Card>
  )
}
