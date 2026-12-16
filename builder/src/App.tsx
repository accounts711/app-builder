import { useCallback, useEffect, useState } from 'react'
import { getSession, logout } from './api'
import type { Session } from './api'
import { Builder } from './Builder'
import { Home } from './Home'
import { Login } from './Login'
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

  const refresh = useCallback(() => {
    getSession().then((s) => { setSession(s); setErr('') })
      .catch(() => setErr('Cannot reach the app server. Start it with `npm run dev` in app-builder, or add ?demo to the address to try demo mode.'))
  }, [])
  useEffect(refresh, [refresh])
  useEffect(() => {
    const out = () => setSession((s) => (s ? { ...s, role: null } : s))
    addEventListener('app-signed-out', out)
    return () => removeEventListener('app-signed-out', out)
  }, [])

  if (err) return <div className="center-page"><div className="banner bad">{err}</div></div>
  if (!session) return <div className="center-page"><p className="hint">Loading…</p></div>
  if (!session.role) return <Login onDone={refresh} />

  const role = session.role
  const signOut = () => logout().finally(() => { go('/', true); refresh() })

  if (path === '/settings') {
    if (role !== 'editor') return <div className="center-page"><div className="banner bad">Only editors can change settings. <a href="/">Back</a></div></div>
    return <Settings />
  }
  const edit = path.match(/^\/edit\/(new|\d+)$/)
  if (edit) {
    if (role !== 'editor') return <div className="center-page"><div className="banner bad">Only editors can edit apps. <a href="/">Back</a></div></div>
    return <Builder appId={edit[1] === 'new' ? 'new' : Number(edit[1])} />
  }
  const view = path.match(/^\/app\/(\d+)(?:\/([^/]+))?$/)
  if (view) return <Viewer key={view[1]} appId={Number(view[1])} pageId={view[2]} role={role} user={session.user} onSignOut={session.open ? undefined : signOut} />
  return <Home role={role} session={session} onSignOut={signOut} />
}
