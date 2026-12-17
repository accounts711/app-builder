import { useCallback, useEffect, useRef, useState } from 'react'
import { getSession, logout } from './api'
import type { Session } from './api'
import { Account } from './Account'
import { Builder } from './Builder'
import { DEMO } from './demo'
import { Home } from './Home'
import { LockGuard } from './LockGuard'
import { ChoosePin, Login, pinLater } from './Login'
import { DialogHost } from './dialogs'
import { DuplicateHost } from './Duplicate'
import { go, usePath } from './router'
import { Settings } from './Settings'
import { Viewer } from './Viewer'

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
    getSession().then((s) => { setSession(s); setErr('') })
      .catch(() => setErr('Cannot reach the app server. Start it with `npm run dev` in app-builder, or add ?demo to the address to try demo mode.'))
  }, [])
  useEffect(refresh, [refresh])
  // Forget the typed password as soon as no PIN prompt needs it.
  useEffect(() => { if (session && !(session.role === 'floor' && session.account?.kind === 'user' && !session.account.hasPin && !pinLater(session.user))) typed.current = undefined }, [session, laterFor])
  useEffect(() => {
    const out = () => setSession((s) => (s ? { ...s, role: null } : s))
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
  if (!session) return <div className="center-page"><p className="hint">Loading…</p></div>
  if (!session.role) return <Login session={session} onDone={(pw) => { typed.current = pw; refresh() }} />

  const role = session.role
  const signOut = () => logout().finally(() => { typed.current = undefined; go('/', true); refresh() })
  // floor staff only: supervisors and admins unlock with their password or a passkey
  const askPin = !DEMO && !session.open && session.role === 'floor' && session.account?.kind === 'user' && !session.account.hasPin && !pinLater(session.user)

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
    if (view) return <Viewer key={view[1]} appId={Number(view[1])} pageId={view[2]} role={role} user={session.user} displayName={session.displayName} onSignOut={session.open ? undefined : signOut} />
    return <Home role={role} session={session} onSignOut={signOut} />
  })()

  // Signed-in sessions lock after a while without use (not in demo mode, and not when the server needs no sign-in at all).
  if (DEMO || session.open) return page
  return <LockGuard session={session} onSignedOut={() => { typed.current = undefined; go('/', true); refresh() }}>{page}</LockGuard>
}
