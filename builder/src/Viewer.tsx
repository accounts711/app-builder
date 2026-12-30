import { Skeleton } from './Loading'
import { useEffect, useRef, useState } from 'react'
import { loadApps, peekApps, ROLE_LABELS } from './api'
import { whoKey } from './apps-memory-core'
import type { Role, Session } from './api'
import { AppFrame } from './AppFrame'
import { DEMO } from './demo'
import { lockScreen } from './LockGuard'
import { go, Link } from './router'
import { SensitiveCard } from './Sensitive'
import type { Gate } from './Sensitive'
import { pageAsks } from './sensitive-core'
import type { AppRow } from './types'
import { useVisit } from './visit'

/** The deployed app: coloured nav, live data, no editing chrome. */
export function Viewer({ appId, pageId, role, user, displayName, session, onSignOut }: { appId: number; pageId?: string; role: Role; user?: string; displayName?: string; session: Session; onSignOut?: () => void }) {
  // The app as it was loaded last (in memory, this person only) is drawn at once; it is always read again, and replaced if it changed.
  const who = whoKey(session)
  const [app, setApp] = useState<AppRow | undefined>(() => peekApps(who)?.find((x) => x.rowId === appId))
  const shown = useRef(false)
  shown.current = !!app
  const [err, setErr] = useState('')
  const [showDraft, setShowDraft] = useState(false)

  useEffect(() => {
    let on = true
    loadApps(who).then((a) => {
      if (!on) return
      const f = a.find((x) => x.rowId === appId)
      if (f) { setApp(f); setErr(''); try { sessionStorage.removeItem('app-builder-switched') } catch { /* storage blocked */ } } else {
        let was = ''
        try { was = sessionStorage.getItem('app-builder-switched') ?? ''; sessionStorage.removeItem('app-builder-switched') } catch { /* storage blocked */ }
        if (was === `/app/${appId}`) { go('/', true); return }   // the last person's app, not one of theirs
        setApp(undefined); setErr('App not found.')
      } // (taken away since: the remembered one goes too)
    }).catch((e) => { if (on && !shown.current) setErr(String(e.message ?? e)) }) // with the remembered app on screen its own elements say what is wrong
    return () => { on = false }
  }, [appId, who])
  useEffect(() => { if (app) document.title = app.layout.name }, [app])

  // Sensitive pages: the server sends them empty until the person's PIN, then the app as they see it during that visit.
  const saved = app && (showDraft && app.draft ? app.draft : app.layout)
  const page = saved?.pages.find((p) => p.id === pageId) ?? saved?.pages[0]
  const { visit, open } = useVisit(appId, page?.id)
  const layout = visit?.layout ?? saved
  const gate: Gate | undefined = !DEMO && !session.open && page && saved && pageAsks(saved, page)
    ? { opened: !!visit, password: !session.google?.on && session.lock?.method !== 'pin' || !!session.pc?.password, card: (done) => <SensitiveCard key={page.id} session={session} name={page.name} onOpen={open} onDone={done} /> } : undefined

  if (err) return <div className="center-page"><div className="banner bad">{err} <Link to="/">All apps</Link></div></div>
  if (!app || !layout) return <Skeleton kind="page" say="Opening the app…" />

  return (
    <AppFrame
      layout={layout} gate={gate} draft={showDraft && !!app.draft} pageId={pageId} appId={appId} role={role} user={user} idleOut pageTo={(id) => `/app/${appId}/${id}`}
      footer={(
        <>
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
      apps={(peekApps(who) ?? [app]).filter((a) => a.rowId === appId || role !== 'editor' || a.published !== false)}
      actions={role === 'editor' ? <Link to={`/edit/${appId}`} className="btn">Edit</Link> : undefined}
    />
  )
}
