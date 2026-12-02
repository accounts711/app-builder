import { useEffect, useState } from 'react'
import { loadApps, ROLE_LABELS } from './api'
import type { Role } from './api'
import { AppFrame } from './AppFrame'
import { Link } from './router'
import type { AppRow } from './types'

/** The deployed app: coloured nav, live data, no editing chrome. */
export function Viewer({ appId, pageId, role, user, onSignOut }: { appId: number; pageId?: string; role: Role; user?: string; onSignOut?: () => void }) {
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

  if (err) return <div className="center-page"><div className="banner bad">{err} <Link to="/">All apps</Link></div></div>
  if (!app) return <div className="center-page"><p className="hint">Loading…</p></div>

  return (
    <AppFrame
      layout={showDraft && app.draft ? app.draft : app.layout} draft={showDraft && !!app.draft} pageId={pageId} appId={appId} role={role} user={user} idleOut pageTo={(id) => `/app/${appId}/${id}`}
      footer={(
        <>
          <Link to="/" className="back">← All apps</Link>
          {role === 'editor' && app.draft && (
            <button className="linkbtn draftswitch" onClick={() => setShowDraft(!showDraft)}>{showDraft ? 'Showing your draft. Show published' : 'Show unpublished draft'}</button>
          )}
          {role === 'editor' && app.published === false && <small className="hint">Not published yet. Only admins see this.</small>}
          {onSignOut && <div className="whoami"><span>{user ? `${user} · ${ROLE_LABELS[role]}` : ROLE_LABELS[role]}</span><button className="linkbtn" onClick={onSignOut}>Sign out</button></div>}
        </>
      )}
      actions={role === 'editor' ? <Link to={`/edit/${appId}`} className="btn">Edit</Link> : undefined}
    />
  )
}
