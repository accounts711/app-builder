import { Skeleton } from './Loading'
import { whoKey } from './apps-memory-core'
import { useEffect, useState } from 'react'
import { deleteApp, loadApps, peekApps, saveApp } from './api'
import { AccountMenu } from './Account'
import { Popover } from './chrome'
import { askConfirm } from './dialogs'
import { exportApps, ImportDialog } from './PortableDialogs'
import { getColumns, listTables } from './nocodb'
import { buildShowcase } from './showcase'
import type { Role, Session } from './api'
import { go, Link } from './router'
import type { AppRow, TableMeta } from './types'

export function Home({ role, session, onSignOut, onSwitch }: { role: Role; session: Session; onSignOut: () => void; onSwitch?: () => void }) {
  const who = whoKey(session)
  const [apps, setApps] = useState<AppRow[] | undefined>(() => peekApps(who)) // the list as it was last, at once; read again below
  const [err, setErr] = useState('')
  const [tables, setTables] = useState<TableMeta[]>([])
  const [demoOpen, setDemoOpen] = useState(false)
  const [demoTable, setDemoTable] = useState('')
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => { loadApps(who).then(setApps).catch((e) => setErr(String(e.message ?? e))) }, [who])
  useEffect(() => { if (role === 'editor') listTables().then((t) => { setTables(t); setDemoTable(t[0]?.id ?? '') }).catch(() => {}) }, [role])

  const createDemo = async () => {
    const t = tables.find((x) => x.id === demoTable)
    if (!t) return
    setBusy(true)
    try {
      const saved = await saveApp({ layout: buildShowcase(t.id, t.title, await getColumns(t.id)) })
      go(`/app/${saved.rowId}`)
    } catch (e) { setErr(String((e as Error).message)); setBusy(false) }
  }
  const c = session.configured
  const missing = !c.nocodb ? 'no database connection' : !c.baseId ? 'a database connection without a base' : ''

  return (
    <div className="home">
      <header className="topbar">
        <strong>App Builder</strong>
        <span className="spacer" />
        {role === 'editor' && tables.length > 0 && (
          <div className="rel">
            <button onClick={() => setDemoOpen(!demoOpen)}>🧪 Demo app</button>
            {demoOpen && (
              <Popover onClose={() => setDemoOpen(false)} className="down right">
                <div className="pop-title">Feature demos</div>
                <small className="hint pad-s">Creates an app with one page per feature, using the table you choose. Safe to delete afterwards.</small>
                <label className="pop-field">Table
                  <select value={demoTable} onChange={(e) => setDemoTable(e.target.value)}>
                    {tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </label>
                <div className="pad-s"><button className="primary" disabled={busy} onClick={createDemo}>{busy ? 'Creating…' : 'Create demo app'}</button></div>
              </Popover>
            )}
          </div>
        )}
        {role === 'editor' && <button onClick={() => setImporting(true)} title="Add apps from an exported file">⬆ Import</button>}
        {role === 'editor' && !!apps?.length && (
          <button title="Save every app as one file (a backup you can import again, here or on another server)"
            onClick={async () => { try { const n = await exportApps(apps, false); if (n) setNote(`Exported ${n} app${n === 1 ? '' : 's'} to a file.`) } catch (e) { setErr(String((e as Error).message)) } }}>⬇ Export all</button>
        )}
        {role === 'editor' && <Link to="/settings" className="btn">⚙ Settings</Link>}
        {role === 'editor' && <Link to="/edit/new" className="btn primary">+ New app</Link>}
        {!session.open && <AccountMenu onSwitch={onSwitch} session={session} onSignOut={onSignOut} />}
      </header>
      {missing && (
        <div className="banner">
          This server has {missing} yet.{' '}
          {role === 'editor' ? <><Link to="/settings">Open Settings</Link> to add your NocoDB</> : 'Ask an editor to set it up'}. Or try <a href="/?demo">demo mode</a>.
        </div>
      )}
      {err && <div className="banner bad">{err}</div>}
      {note && <div className="banner">{note} <button className="linkbtn" onClick={() => setNote('')}>Dismiss</button></div>}
      {importing && (
        <ImportDialog existing={(apps ?? []).map((a) => a.layout.name)} onClose={() => setImporting(false)}
          onDone={(made) => { setImporting(false); setNote(`Imported ${made.map((m) => `“${m.name}”`).join(', ')} as unpublished app${made.length === 1 ? '' : 's'}. Open it in Edit, check it, then publish.`); loadApps(who).then(setApps).catch((e) => setErr(String(e.message ?? e))) }} />
      )}
      {!apps && !err && <Skeleton kind="apps" say="Loading your apps…" />}
      {apps?.length === 0 && <p className="hint pad">No apps yet.{role === 'editor' ? ' Create one with “New app”.' : ' You have no apps yet. Ask an admin to give you access.'}</p>}
      <div className="appgrid">
        {apps?.map((a) => (
          <div key={a.rowId} className="appcard">
            <span className="iface-icon big" style={{ background: a.layout.theme?.primary || a.layout.color || '#166ee1' }}>{a.layout.icon || '📋'}</span>
            <Link to={`/app/${a.rowId}`} className="appname">{a.layout.name}</Link>
            <small>
              {a.layout.pages.length} page{a.layout.pages.length === 1 ? '' : 's'}
              {role === 'editor' && a.published === false && <span className="tag mute">Not published</span>}
              {role === 'editor' && a.published !== false && a.draft && <span className="tag">Draft changes</span>}
            </small>
            <div className="row">
              <Link to={`/app/${a.rowId}`} className="btn">Open</Link>
              {role === 'editor' && <Link to={`/edit/${a.rowId}`} className="btn">Edit</Link>}
              {role === 'editor' && (
                <button title="Save this app as a file" onClick={async () => { try { const n = await exportApps([a]); if (n) setNote(`Exported “${a.layout.name}” to a file.`) } catch (e) { setErr(String((e as Error).message)) } }}>Export</button>
              )}
              {role === 'editor' && (
                <button onClick={async () => {
                  if (!(await askConfirm(`Delete “${a.layout.name}”? This permanently removes the app. Your NocoDB data is untouched.`, { title: 'Delete app', ok: 'Delete', danger: true }))) return
                  try { await deleteApp(a.rowId!); setApps((x) => x?.filter((y) => y.rowId !== a.rowId)) } catch (e) { setErr(String((e as Error).message)) }
                }}>Delete</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
