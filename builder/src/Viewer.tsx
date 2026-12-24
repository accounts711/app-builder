import { useEffect, useState } from 'react'
import { loadApps, ROLE_LABELS } from './api'
import type { Role, Session } from './api'
import { AppFrame } from './AppFrame'
import { DEMO } from './demo'
import { lockScreen } from './LockGuard'
import { Link } from './router'
import { SensitiveCard } from './Sensitive'
import type { Gate } from './Sensitive'
import { pageAsks } from './sensitive-core'
import type { AppRow } from './types'
import { useVisit } from './visit'

/** The deployed app: coloured nav, live data, no editing chrome. */
export function Viewer({ appId, pageId, role, user, displayName, session, onSignOut }: { appId: number; pageId?: string; role: Role; user?: string; displayName?: string; session: Session; onSignOut?: () => void }) {
  const [app, setApp] = useState<AppRow>()
  const [err, setErr] = useState('')
  const [showDraft, setShowDraft] = useState(false)

  useEffect(() => {
    loadApps().then((a) => {
      const f = a.find((x) => x.rowId === appId)
      if (f) setApp(f); else setErr('App not found.')
    }).catch((e) => setErr(String(e.message ?? e)))
  }, [appId])
  useEffect(() => { if (app) document.title = app.layout.name }, [app])

  // Sensitive pages: the server sends them empty until the person's PIN, then the app as they see it during that visit.
  const saved = app && (showDraft && app.draft ? app.draft : app.layout)
  const page = saved?.pages.find((p) => p.id === pageId) ?? saved?.pages[0]
  const { visit, open } = useVisit(appId, page?.id)
  const layout = visit?.layout ?? saved
  const gate: Gate | undefined = !DEMO && !session.open && page && saved && pageAsks(saved, page)
    ? { opened: !!visit, card: (done) => <SensitiveCard key={page.id} session={session} name={page.name} onOpen={open} onDone={done} /> } : undefined

  if (err) return <div className="center-page"><div className="banner bad">{err} <Link to="/">All apps</Link></div></div>
  if (!app || !layout) return <div className="center-page"><p className="hint">Loading…</p></div>

  return (
    <AppFrame
      layout={layout} gate={gate} draft={showDraft && !!app.draft} pageId={pageId} appId={appId} role={role} user={user} idleOut pageTo={(id) => `/app/${appId}/${id}`}
      footer={(
        <>
          <Link to="/" className="back">← All apps</Link>
          {role === 'editor' && app.draft && (
            <button className="linkbtn draftswitch" onClick={() => setShowDraft(!showDraft)}>{showDraft ? 'Showing your draft. Show published' : 'Show unpublished draft'}</button>
          )}
          {role === 'editor' && app.published === false && <small className="hint">Not published yet. Only admins see this.</small>}
          {onSignOut && (
            <div className="whoami">
              <span>{displayName || user ? `${displayName || user} · ${ROLE_LABELS[role]}` : ROLE_LABELS[role]}</span>
              <span className="whoami-links">
                <Link to="/account" className="linkbtn">My account</Link>
                <button className="linkbtn" onClick={lockScreen}>Lock screen</button>
                <button className="linkbtn" onClick={onSignOut}>Sign out</button>
              </span>
            </div>
          )}
        </>
      )}
      actions={role === 'editor' ? <Link to={`/edit/${appId}`} className="btn">Edit</Link> : undefined}
    />
  )
}
