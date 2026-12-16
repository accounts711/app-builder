import { useEffect, useState } from 'react'
import { copyApps, createUser, deleteConnection, deleteUser, getStorage, isDb, listConnections, listUsers, loadApps, makeDefaultConnection, ROLE_LABELS, saveConnection, setStorage, testConnection, testNocoHistory, updateUser } from './api'
import type { ConnBody, ConnFull, ConnType, ProbeResult, SslMode, StorageInfo, UserInfo } from './api'
import { allows, opensApp } from './access-core'
import { DEMO } from './demo'
import { ActivityLog } from './ActivityLog'
import { askConfirm } from './dialogs'
import { Link } from './router'
import type { Who } from './types'

type Draft = Required<Pick<ConnBody, 'type' | 'name' | 'url' | 'secret' | 'baseId' | 'headerName' | 'host' | 'database' | 'user' | 'schema'>> & { port: string; sslMode: SslMode; sslCa: string; friendlyNames: boolean; writable: boolean; pollSeconds: string; bases: { id: string; title: string }[] }
const NAMES: Record<ConnType, string> = { nocodb: 'My NocoDB', postgres: 'My Postgres', n8n: 'My n8n' }
const blank = (type: ConnType): Draft => ({ type, name: NAMES[type], url: '', secret: '', baseId: '', headerName: '', host: '', port: '5432', database: '', user: '', schema: 'public', sslMode: 'off', sslCa: '', friendlyNames: false, writable: false, pollSeconds: '5', bases: [] })

function Result({ r }: { r?: ProbeResult }) {
  if (!r) return null
  return <div className={'probe ' + (r.ok ? 'ok' : 'bad')}>{r.ok ? '✓ ' : '✗ '}{r.message}</div>
}

function ConnForm({ conn, initialType, onDone }: { conn?: ConnFull; initialType: ConnType; onDone: (saved: boolean) => void }) {
  const [d, setD] = useState<Draft>(conn
    ? { type: conn.type, name: conn.name, url: conn.url, secret: '', baseId: conn.baseId ?? '', bases: conn.bases ?? [], headerName: conn.headerName ?? '', host: conn.host ?? '', port: String(conn.port || 5432), database: conn.database ?? '', user: conn.user ?? '', schema: conn.schema || 'public', sslMode: conn.sslMode ?? (conn.ssl ? 'require' : 'off'), sslCa: conn.sslCa ?? '', friendlyNames: !!conn.friendlyNames, writable: !!conn.writable, pollSeconds: String(conn.pollSeconds ?? 5) }
    : blank(initialType))
  const [bases, setBases] = useState<{ id: string; title: string }[]>(conn?.bases ?? [])
  const [res, setRes] = useState<ProbeResult>()
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setRes(undefined) }
  const pg = d.type === 'postgres'
  const db = d.type === 'nocodb'
  const body = (): ConnBody => (pg ? { type: d.type, name: d.name, host: d.host, port: d.port, database: d.database, user: d.user, schema: d.schema, sslMode: d.sslMode, sslCa: d.sslCa, friendlyNames: d.friendlyNames, secret: d.secret, writable: d.writable, pollSeconds: d.pollSeconds } : { ...d, pollSeconds: d.type === 'n8n' ? undefined : d.pollSeconds })

  const test = async () => {
    setBusy('test'); setRes(undefined)
    try {
      const r = await testConnection({ ...body(), id: conn?.id })
      setRes(r)
      if (r.bases?.length) setBases(r.bases)
    } catch (e) { setRes({ ok: false, message: (e as Error).message }) }
    setBusy('')
  }
  const save = async () => {
    setBusy('save'); setErr('')
    try { await saveConnection(conn?.id, body()); onDone(true) } catch (e) { setErr((e as Error).message); setBusy('') }
  }
  const canTest = pg ? !!(d.host && d.database && d.user && (d.secret || conn?.hasSecret)) : !!d.url && (!db || !!(d.secret || conn?.hasSecret))

  return (
    <div className="connform">
      <h3>{conn ? `Edit “${conn.name}”` : 'Add a connection'}</h3>
      {!conn && (
        <label>Type
          <select value={d.type} onChange={(e) => { const t = e.target.value as ConnType; setD({ ...blank(t), url: d.url }); setBases([]); setRes(undefined) }}>
            <option value="nocodb">Database: NocoDB</option>
            <option value="postgres">Database: Postgres</option>
            <option value="n8n">Automation: n8n</option>
          </select>
        </label>
      )}
      <label>Name<input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Shown in the builder's pickers" /></label>

      {pg ? (
        <>
          <div className="row2">
            <label>Host<input value={d.host} onChange={(e) => set({ host: e.target.value })} placeholder="db.example.com" autoCapitalize="none" spellCheck={false} /></label>
            <label className="narrow">Port<input value={d.port} onChange={(e) => set({ port: e.target.value })} inputMode="numeric" /></label>
          </div>
          <label>Database name<input value={d.database} onChange={(e) => set({ database: e.target.value })} autoCapitalize="none" spellCheck={false} /></label>
          <div className="row2">
            <label>User<input value={d.user} onChange={(e) => set({ user: e.target.value })} autoCapitalize="none" autoComplete="off" spellCheck={false} /></label>
            <label>Password
              <input type="password" value={d.secret} onChange={(e) => set({ secret: e.target.value })} autoComplete="new-password" placeholder={conn?.hasSecret ? 'Saved. Leave blank to keep it' : ''} />
            </label>
          </div>
          <label>Schema<input value={d.schema} onChange={(e) => set({ schema: e.target.value })} autoCapitalize="none" spellCheck={false} />
            <small>Tables in this schema are offered to your interfaces (usually “public”). Views show up as tables too.</small>
          </label>
          <label>Secure connection
            <select value={d.sslMode} onChange={(e) => set({ sslMode: e.target.value as SslMode })}>
              <option value="off">Off (only on a private network or this machine)</option>
              <option value="require">Encrypted, certificate not checked</option>
              <option value="verify">Encrypted and verified (recommended for hosted databases)</option>
            </select>
            <small>“Verified” makes sure you are really talking to your database, not something in between. It needs the host name to match the database’s certificate.</small>
          </label>
          {d.sslMode === 'verify' && (
            <label>CA certificate (only if the provider’s certificate is not publicly trusted)
              <textarea rows={3} value={d.sslCa} onChange={(e) => set({ sslCa: e.target.value })} spellCheck={false} placeholder={'-----BEGIN CERTIFICATE-----\n…'} />
              <small>Many hosts (Supabase, Neon, RDS…) give you this file. Leave it empty when the certificate is from a public authority.</small>
            </label>
          )}
          <label className="check"><input type="checkbox" checked={d.friendlyNames} onChange={(e) => set({ friendlyNames: e.target.checked })} />
            <span>Show column names like NocoDB does (“item_name” as “Item Name”)
              <small>Turn this on when an app was built on NocoDB and should also work on this database (or the other way round): the same field names then work in both places, whatever the capitals or underscores. Changing it later changes the field names apps must use here.</small>
            </span>
          </label>
          <small className="hint">The database only needs to accept connections from <b>this app’s server</b> (not from visitors’ browsers). Use a <b>read-only</b> database user unless you turn editing on below.</small>
          <div className="row"><button type="button" onClick={test} disabled={!canTest || !!busy}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button></div>
          <Result r={res} />
        </>
      ) : (
        <>
          <label>Address
            <input value={d.url} onChange={(e) => set({ url: e.target.value })} placeholder={db ? 'https://nocodb.example.com' : 'https://n8n.example.com'} autoCapitalize="none" spellCheck={false} />
            <small>{db ? 'The web address you open NocoDB at.' : 'The address of your n8n itself, not a webhook URL.'}</small>
          </label>
          {db ? (
            <>
              <label>API token
                <input type="password" value={d.secret} onChange={(e) => set({ secret: e.target.value })} autoComplete="off"
                  placeholder={conn?.hasSecret ? 'Saved. Leave blank to keep it' : 'Paste your NocoDB API token'} />
                <small>Created in NocoDB under Account → Tokens. Stored encrypted on the server and never shown again.</small>
              </label>
              <div className="row"><button type="button" onClick={test} disabled={!canTest || !!busy}>{busy === 'test' ? 'Testing…' : 'Test and load bases'}</button></div>
              <Result r={res} />
              {bases.length > 0 ? (
                <fieldset className="basepick"><legend>Bases (projects) this connection covers</legend>
                  {bases.map((b) => {
                    const on = d.baseId === b.id || d.bases.some((x) => x.id === b.id)
                    return (
                      <label key={b.id} className="check">
                        <input type="checkbox" checked={on} onChange={(e) => {
                          const rest = d.bases.filter((x) => x.id !== b.id)
                          const next = e.target.checked ? [...rest, { id: b.id, title: b.title }] : rest
                          const main = e.target.checked && !d.baseId ? b.id : !e.target.checked && d.baseId === b.id ? next[0]?.id ?? '' : d.baseId
                          set({ bases: next, baseId: main })
                        }} />
                        {b.title} <small>({b.id})</small>{d.baseId === b.id && <small> · main</small>}
                      </label>
                    )
                  })}
                  <small className="hint">Tick every base whose tables your apps should see: one token, no more pasting it per base. Tables are grouped by base in the builder’s pickers. The first ticked base is the main one (where apps are stored when saving to the database).</small>
                </fieldset>
              ) : (
                <label>Base (project)
                  <input value={d.baseId} onChange={(e) => set({ baseId: e.target.value, bases: d.bases.filter((x) => x.id !== d.baseId) })} placeholder="e.g. p1abcd2efgh3ijk (or press “Test and load bases”)" />
                  {d.bases.length > 1 && <small>Also covers {d.bases.filter((x) => x.id !== d.baseId).map((x) => x.title).join(', ')}. Press “Test and load bases” to change which.</small>}
                </label>
              )}
            </>
          ) : (
            <>
              <label>Header name (optional)
                <input value={d.headerName} onChange={(e) => set({ headerName: e.target.value })} placeholder="Only if your Webhook nodes use Header Auth" />
              </label>
              {d.headerName && (
                <label>Header value
                  <input type="password" value={d.secret} onChange={(e) => set({ secret: e.target.value })} autoComplete="off" placeholder={conn?.hasSecret ? 'Saved. Leave blank to keep it' : 'Secret value'} />
                </label>
              )}
              <div className="row"><button type="button" onClick={test} disabled={!canTest || !!busy}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button></div>
              <Result r={res} />
            </>
          )}
        </>
      )}

      {(pg || db) && (
        <label>How often to check for changes (seconds)
          <input type="number" min={0} max={3600} step={1} value={d.pollSeconds} onChange={(e) => set({ pollSeconds: e.target.value })} inputMode="numeric" />
          <small>
            This is the <b>polling rate</b>. Once per interval the server asks the database whether each table that someone has open has changed, and every open screen is updated at once (so 100 people watching cost the same as one).
            Lower = nearer to real time but more questions to the database: 5 is a good start, 1–2 for very live boards, 30 or more for a big table or a slow database. 0 = don’t ask: changes made through this app still show instantly, changes made elsewhere only when the page is reloaded.
          </small>
        </label>
      )}

      {(pg || db) && (
        <label className="check writeswitch"><input type="checkbox" checked={d.writable} onChange={(e) => set({ writable: e.target.checked })} />
          <span><b>Allow editing data through this app</b>
            <small>Off = read only (the safe default). Even when on, people can only edit blocks you have turned editing on for (or press buttons / use forms you made), and only if their role is allowed. Every change is written to the activity log. {pg ? 'The database user needs write access.' : 'The token needs write access.'}</small>
          </span>
        </label>
      )}

      {err && <div className="probe bad">✗ {err}</div>}
      <div className="row">
        <button className="primary" onClick={save} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save connection'}</button>
        <button onClick={() => onDone(false)} disabled={!!busy}>Cancel</button>
      </div>
    </div>
  )
}

function Section({ title, hint, kind, list, onChanged, onEdit }: {
  title: string; hint: string; kind: 'database' | 'n8n'; list: ConnFull[]; onChanged: () => void; onEdit: (c: ConnFull) => void
}) {
  const mine = list.filter((c) => (kind === 'database' ? isDb(c.type) : c.type === 'n8n'))
  const [results, setResults] = useState<Record<string, ProbeResult | undefined>>({})
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); onChanged() } catch (e) { setErr((e as Error).message) } }
  const TYPE_LABEL: Record<ConnType, string> = { nocodb: 'NocoDB', postgres: 'Postgres', n8n: 'n8n' }

  return (
    <section className="setsec">
      <h2>{title}</h2>
      <p className="hint">{hint}</p>
      {err && <div className="probe bad">✗ {err}</div>}
      {mine.length === 0 && <p className="hint">None yet.</p>}
      {mine.map((c) => (
        <div key={c.id} className="conncard">
          <div className="conninfo">
            <div className="connname">
              {c.name}
              {kind === 'database' && <span className="tag mute">{TYPE_LABEL[c.type]}</span>}
              {c.isDefault && <span className="tag">Default</span>}
              {kind === 'database' && (c.writable ? <span className="tag warn">Editing allowed</span> : <span className="tag mute">Read only</span>)}
              {c.readonly && <span className="tag mute">From server settings</span>}
            </div>
            <small>{c.url}{c.type === 'nocodb' && c.baseId ? (c.bases && c.bases.length > 1 ? ` · ${c.bases.length} bases` : ` · base ${c.baseId}`) : ''}{c.type === 'postgres' ? ` · schema ${c.schema}` : ''}</small>
            <Result r={results[c.id]} />
          </div>
          <div className="row">
            <button disabled={busy === c.id} onClick={async () => {
              setBusy(c.id)
              try { setResults({ ...results, [c.id]: await testConnection({ id: c.id }) }) } catch (e) { setResults({ ...results, [c.id]: { ok: false, message: (e as Error).message } }) }
              setBusy('')
            }}>{busy === c.id ? 'Testing…' : 'Test'}</button>
            {c.type === 'nocodb' && (
              <button disabled={busy === c.id} title="Checks that this NocoDB lets the app read each record's own change history" onClick={async () => {
                setBusy(c.id)
                try { setResults({ ...results, [c.id]: await testNocoHistory(c.id) }) } catch (e) { setResults({ ...results, [c.id]: { ok: false, message: (e as Error).message } }) }
                setBusy('')
              }}>Test record history</button>
            )}
            {!c.readonly && <button onClick={() => onEdit(c)}>Edit</button>}
            {!c.isDefault && mine.length > 1 && <button onClick={() => act(() => makeDefaultConnection(c.id))}>Make default</button>}
            {!c.readonly && (
              <button onClick={async () => {
                if (await askConfirm(`Delete the connection “${c.name}”? Anything that uses it will stop loading until you pick another.`, { title: 'Delete connection', ok: 'Delete', danger: true })) act(() => deleteConnection(c.id))
              }}>Delete</button>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}

/** Where apps (their layouts) are saved: a file on the server, or the default database. */
function Storage({ list }: { list: ConnFull[] }) {
  const [info, setInfo] = useState<StorageInfo>()
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const load = () => { getStorage().then(setInfo).catch((e) => setErr(String(e.message ?? e))) }
  useEffect(load, [list])
  if (!info) return err ? <div className="probe bad">✗ {err}</div> : null
  const other = info.mode === 'file' ? 'database' : 'file'
  const dbName = info.database ? `${info.database.name} (${info.database.type === 'postgres' ? 'Postgres' : 'NocoDB'})` : 'no database yet'
  const change = async (mode: 'file' | 'database') => {
    setErr(''); setNote('')
    try { await setStorage(mode); load() } catch (e) { setErr((e as Error).message) }
  }
  const copy = async () => {
    const from = other, to = info.mode
    const n = info.counts[from] ?? 0
    if (!(await askConfirm(`Copy ${n} app${n === 1 ? '' : 's'} from ${from === 'file' ? 'the server file' : 'the database'} to ${to === 'file' ? 'the server file' : 'the database'}? Apps that already exist there will be duplicated.`, { title: 'Copy apps', ok: 'Copy' }))) return
    setErr('')
    try { const r = await copyApps(from, to); setNote(`Copied ${r.copied} app${r.copied === 1 ? '' : 's'}.`); load() } catch (e) { setErr((e as Error).message) }
  }

  return (
    <section className="setsec">
      <h2>Where apps are saved</h2>
      <p className="hint">The layouts you build (not your data). Saving them on the server means your apps keep working even if a database is down.</p>
      {err && <div className="probe bad">✗ {err}</div>}
      {note && <div className="probe ok">✓ {note}</div>}
      <label className="check radio"><input type="radio" name="store" checked={info.mode === 'file'} onChange={() => change('file')} />
        <span><b>On this server</b> (recommended)<small>A file in the data folder. Back it up with the rest of the data folder.</small></span></label>
      <label className="check radio"><input type="radio" name="store" checked={info.mode === 'database'} disabled={!info.database} onChange={() => change('database')} />
        <span><b>In the default database</b><small>{dbName}. Needs permission to create and write a small table there.</small></span></label>
      {(info.counts[other] ?? 0) > 0 && (
        <div className="row"><button onClick={copy}>Copy {info.counts[other]} app{info.counts[other] === 1 ? '' : 's'} from {other === 'file' ? 'the server file' : 'the database'}</button></div>
      )}
    </section>
  )
}

type AppChoice = { rowId: number; name: string; access?: Who[] }

function UserForm({ user, apps, onDone }: { user?: UserInfo; apps: AppChoice[]; onDone: (saved: boolean) => void }) {
  const [username, setUsername] = useState(user?.username ?? '')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [role, setRole] = useState<'supervisor' | 'floor'>(user?.role ?? 'floor')
  const [all, setAll] = useState(user ? user.apps === 'all' : false)
  const [picked, setPicked] = useState<number[]>(user && user.apps !== 'all' ? user.apps : [])
  const [disabled, setDisabled] = useState(!!user?.disabled)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true); setErr('')
    try {
      const access = all ? 'all' as const : picked
      if (user) await updateUser(user.username, { role, apps: access, disabled, ...(password ? { password } : {}) })
      else await createUser({ username, password, role, apps: access })
      onDone(true)
    } catch (e) { setErr((e as Error).message); setBusy(false) }
  }

  return (
    <div className="connform">
      <h3>{user ? `Edit ${user.username}` : 'Add a person'}</h3>
      <label>Username
        <input value={username} onChange={(e) => setUsername(e.target.value)} disabled={!!user} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="e.g. sam" />
      </label>
      <label>{user ? 'New password (leave blank to keep the current one)' : 'Password'}
        <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder="At least 4 characters" />
        <span className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show password</span>
      </label>
      <label>Role
        <select value={role} onChange={(e) => setRole(e.target.value as 'supervisor' | 'floor')}>
          <option value="supervisor">Supervisor</option>
          <option value="floor">Floor staff</option>
        </select>
        <small>Pages, apps, editing, forms and buttons can be limited to a role, or to named people, in the builder.</small>
      </label>
      <div className="stackl">
        <span className="lbl">Apps this person can open</span>
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />All apps (including ones you add later)</label>
        {apps.some((a) => a.access) && <small className="hint">Apps marked “own list” decide for themselves who can open them, whatever is ticked here.</small>}
        {!all && (
          <div className="checklist">
            {apps.length === 0 && <small className="hint">No apps yet.</small>}
            {apps.map((a) => a.access ? (
              // The app keeps its own list of who may open it (set in the builder): it decides, so there is nothing to tick here.
              <label key={a.rowId} className="check" title="This app has its own list of who can open it. Change it in the app's “Who can open” menu in the builder.">
                <input type="checkbox" checked={opensApp({ username: user?.username ?? username.trim().toLowerCase(), role, apps: [] }, a)} disabled readOnly />{a.name}
                <small className="mute"> own list{allows(a.access, role, user?.username ?? username.trim().toLowerCase()) ? ' · this person is on it' : ' · not on it'}</small>
              </label>
            ) : (
              <label key={a.rowId} className="check">
                <input type="checkbox" checked={picked.includes(a.rowId)} onChange={(e) => setPicked(e.target.checked ? [...picked, a.rowId] : picked.filter((x) => x !== a.rowId))} />{a.name}
              </label>
            ))}
          </div>
        )}
      </div>
      {user && <label className="check"><input type="checkbox" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />Disabled (cannot sign in)</label>}
      {err && <div className="probe bad">✗ {err}</div>}
      <div className="row">
        <button className="primary" onClick={save} disabled={busy || (!user && (!username.trim() || !password))}>{busy ? 'Saving…' : user ? 'Save changes' : 'Add person'}</button>
        <button onClick={() => onDone(false)} disabled={busy}>Cancel</button>
      </div>
    </div>
  )
}

function People() {
  const [users, setUsers] = useState<UserInfo[]>()
  const [apps, setApps] = useState<AppChoice[]>([])
  const [form, setForm] = useState<{ user?: UserInfo }>()
  const [err, setErr] = useState('')
  const load = () => { listUsers().then(setUsers).catch((e) => setErr(String(e.message ?? e))) }
  useEffect(() => {
    load()
    loadApps().then((a) => setApps(a.map((x) => ({ rowId: x.rowId!, name: x.layout.name, access: x.layout.access })))).catch(() => {})
  }, [])
  // The apps this person can really open: the ones given to them here, unless an app keeps its own list of who may open it.
  const appNames = (u: UserInfo) => {
    if (apps.length === 0) return u.apps === 'all' ? 'All apps' : u.apps.length === 0 ? 'No apps yet' : u.apps.map((id) => `#${id}`).join(', ')
    const open = apps.filter((a) => opensApp(u, a))
    return open.length === 0 ? 'No apps yet' : open.length === apps.length ? 'All apps' : open.map((a) => a.name).join(', ')
  }

  return (
    <section className="setsec">
      <h2>People (supervisors and floor staff)</h2>
      <p className="hint">Add the people who can sign in, choose their role and which apps they can open. You set their passwords here; they can't change them. In the builder you can also limit an app, a page, editing, a form or a button to a role or to named people.</p>
      {err && <div className="probe bad">✗ {err}</div>}
      {users && users.length === 0 && <p className="hint">Nobody yet.</p>}
      {users?.map((u) => (
        <div key={u.username} className="userrow">
          <div className="conninfo">
            <div className="connname">{u.username}<span className="tag">{ROLE_LABELS[u.role]}</span>{u.disabled && <span className="tag mute">Disabled</span>}</div>
            <small>{appNames(u)}{u.lastLogin ? ` · last sign-in ${new Date(u.lastLogin).toLocaleString()}` : ' · never signed in'}</small>
          </div>
          <div className="row">
            <button onClick={() => setForm({ user: u })}>Edit</button>
            <button onClick={async () => {
              if (!(await askConfirm(`Remove ${u.username}? They will be signed out and can no longer sign in.`, { title: 'Remove person', ok: 'Remove', danger: true }))) return
              try { await deleteUser(u.username); load() } catch (e) { setErr((e as Error).message) }
            }}>Remove</button>
          </div>
        </div>
      ))}
      {!form && <div className="row"><button className="primary" onClick={() => setForm({})}>+ Add person</button></div>}
      {form && <UserForm key={form.user?.username ?? 'new'} user={form.user} apps={apps} onDone={(saved) => { setForm(undefined); if (saved) load() }} />}
    </section>
  )
}

export function Settings() {
  const [list, setList] = useState<ConnFull[]>()
  const [err, setErr] = useState('')
  const [form, setForm] = useState<{ conn?: ConnFull; type: ConnType }>()
  const load = () => { listConnections().then(setList).catch((e) => setErr(String(e.message ?? e))) }
  useEffect(() => { if (!DEMO) load() }, [])

  return (
    <div className="home settings">
      <header className="topbar">
        <Link to="/" className="backlink">← Apps</Link>
        <strong>Settings</strong>
      </header>
      <div className="setbody">
        <h1>Settings</h1>
        <h2 className="sethead">Connections</h2>
        <p className="hint">Connect the apps your interfaces use. Details are saved on the server (tokens and passwords are encrypted and never shown again), so nothing secret reaches the browser.</p>
        {DEMO && <div className="banner">Demo mode: connections are not used here. Open the app without <code>?demo</code> to manage real ones.</div>}
        {err && <div className="banner bad">{err}</div>}
        {!DEMO && !list && !err && <p className="hint">Loading…</p>}
        {list && (
          <>
            <Section title="Databases" kind="database" list={list} onChanged={load} onEdit={(c) => setForm({ conn: c, type: c.type })}
              hint="NocoDB or Postgres. Your interfaces read their data from these, and can change it only where you allow editing for a connection. A block can use any of them; the default is used when a block doesn't say." />
            <Section title="Automation (n8n)" kind="n8n" list={list} onChanged={load} onEdit={(c) => setForm({ conn: c, type: c.type })}
              hint="Buttons send records to webhooks on these instances. A button can use the default or a specific instance." />
            {!form && (
              <div className="row">
                <button className="primary" onClick={() => setForm({ type: 'nocodb' })}>+ Add connection</button>
              </div>
            )}
            {form && <ConnForm key={form.conn?.id ?? 'new'} conn={form.conn} initialType={form.type} onDone={(saved) => { setForm(undefined); if (saved) load() }} />}
            <Storage list={list} />
            <People />
            <ActivityLog />
          </>
        )}
      </div>
    </div>
  )
}
