import { Loading } from './Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSession, logout, primeSaved, switchPerson } from './api'
import type { Session } from './api'
import { Account } from './Account'
import { Builder } from './Builder'
import { DEMO } from './demo'
import { Home } from './Home'
import { LockGuard } from './LockGuard'
import { GoogleSignIn } from './GoogleSignIn'
import { ChoosePin, Login, pinLater } from './Login'
import { DialogHost } from './dialogs'
import { DuplicateHost } from './Duplicate'
import { go, usePath } from './router'
import { Settings } from './Settings'
import { Viewer } from './Viewer'

/** Set while the page loads again for the next person: the app that was open. */
export const SWITCHED = 'app-builder-switched'

export default function App() {
  return <><DialogHost /><DuplicateHost /><Routes /></>
}

function Routes() {
  const path = usePath()
  const [session, setSession] = useState<Session>()
  const [err, setErr] = useState('')
  const [laterFor, setLaterFor] = useState(0) // bumped when someone presses "Later" (read from sessionStorage, per person)
  const typed = useRef<string>(undefined) // the password just used to sign in, so "Choose your PIN" need not ask again (memory only)

  const refresh = useCallback(() => {
    getSession().then(async (s) => { await primeSaved(s); setSession(s); setErr('') })
      .catch(() => setErr('Cannot reach the app server. Start it with `npm run dev` in app-builder, or add ?demo to the address to try demo mode.'))
  }, [])
  useEffect(refresh, [refresh])
  // A shared screen with the app open in several tabs: when another person signs in in one, the others start afresh too, so nobody
  // sees or saves what the last person had open there.
  const [afresh, setAfresh] = useState(false) // someone else has taken over: what was open is taken away first (with its "unsaved changes" question), then the page loads again
  useEffect(() => {
    if (!afresh) return
    // the same app, on its first page, as the person now signed in; one they may not open leads to their own list (see Viewer)
    const app = /^\/app\/\d+/.exec(location.pathname)?.[0]
    if (app) try { sessionStorage.setItem(SWITCHED, app) } catch { /* storage blocked: it says "App not found" then */ }
    location.assign(app ?? '/')
  }, [afresh])
  const me = useRef<string>(undefined)
  me.current = session?.role ? session.user : undefined
  const tabs = useRef<BroadcastChannel>(undefined)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const c = tabs.current = new BroadcastChannel('app-person')
    c.onmessage = (e) => { if (me.current && typeof e.data === 'string' && e.data !== me.current) setAfresh(true) }
    return () => { tabs.current = undefined; c.close() }
  }, [])
  const signedInAs = session?.role ? session.user : undefined
  useEffect(() => { if (signedInAs) tabs.current?.postMessage(signedInAs) }, [signedInAs])
  // Forget the typed password as soon as no PIN prompt needs it.
  useEffect(() => { if (session && !(session.role === 'floor' && session.account?.kind === 'user' && !session.account.hasPin && !pinLater(session.user))) typed.current = undefined }, [session, laterFor])
  useEffect(() => {
    // Some request was answered "not signed in". Ask the server whether that is so: a database or workflow whose own token has run
    // out answers the same, and then nobody is signed out (doing it anyway would load the page, fail, and sign out again, for ever).
    const gone = () => setSession((s) => (s ? { ...s, role: null } : s))
    const out = () => { getSession().then((now) => { if (!now.role) { void primeSaved(now); setSession(now) } }).catch(gone) }
    // Left the studio network while signed in: show why on the sign-in card (only for a session that was open).
    const blocked = () => setSession((s) => (s?.role ? { ...s, role: null, blocked: 'network', pinSignIn: false } : s))
    addEventListener('app-signed-out', out)
    addEventListener('app-blocked', blocked)
    // Settings > Security saved: read the session again (this screen's lock time may have changed)
    const changed = () => refresh()
    addEventListener('app-session-changed', changed)
    return () => { removeEventListener('app-signed-out', out); removeEventListener('app-blocked', blocked); removeEventListener('app-session-changed', changed) }
  }, [])

  if (err) return <div className="center-page"><div className="banner bad">{err}</div></div>
  if (!session || afresh) return <div className="center-page"><Loading big>Loading…</Loading></div>
  if (!session.role && session.google?.on) return <GoogleSignIn key={session.google.email ?? ''} session={session} onDone={refresh} />
  if (!session.role) return <Login session={session} onDone={(pw) => { typed.current = pw; refresh() }} />

  const role = session.role
  const signOut = () => logout().finally(() => { typed.current = undefined; go('/', true); refresh() })
  // the same Google account, another person: only the PIN is asked for again
  const swap = session.google?.on ? () => { switchPerson().finally(() => { go('/', true); refresh() }) } : undefined
  // floor staff only: supervisors and admins unlock with their password or a passkey
  const askPin = !DEMO && !session.google?.on && !session.open && session.role === 'floor' && session.account?.kind === 'user' && !session.account.hasPin && !pinLater(session.user)

  const page = (() => {
    if (askPin) return <ChoosePin session={session} password={typed.current} onDone={() => { typed.current = undefined; setLaterFor((n) => n + 1); refresh() }} />
    if (path === '/settings') {
      if (role !== 'editor') return <div className="center-page"><div className="banner bad">Only editors can change settings. <a href="/">Back</a></div></div>
      return <Settings session={session} />
    }
    if (path === '/account') return <Account session={session} onChanged={refresh} onSignOut={session.open ? undefined : signOut} />
    const edit = path.match(/^\/edit\/(new|\d+)$/)
    if (edit) {
      if (role !== 'editor') return <div className="center-page"><div className="banner bad">Only editors can edit apps. <a href="/">Back</a></div></div>
      return <Builder appId={edit[1] === 'new' ? 'new' : Number(edit[1])} />
    }
    const view = path.match(/^\/app\/(\d+)(?:\/([^/]+))?$/)
    if (view) return <Viewer key={view[1]} appId={Number(view[1])} pageId={view[2]} role={role} user={session.user} displayName={session.displayName} session={session} onSignOut={session.open ? undefined : signOut} />
    return <Home role={role} session={session} onSignOut={signOut} onSwitch={swap} />
  })()

  // Signed-in sessions lock after a while without use (not in demo mode, and not when the server needs no sign-in at all).
  if (DEMO || session.open) return page
  return <LockGuard session={session} onTaken={() => setAfresh(true)} onSignedOut={() => { typed.current = undefined; go('/', true); refresh() }}>{page}</LockGuard>
}
