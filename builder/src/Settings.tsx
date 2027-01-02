import { Loading } from './Loading'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { copyApps, createUser, DEFAULT_SECURITY, deleteConnection, deleteUser, getSecurity, getStorage, isDb, listConnections, listUsers, loadApps, makeDefaultConnection, saveConnection, saveSecurity, setStorage, testConnection, testNocoHistory, updateUser } from './api'
import type { ConnBody, ConnFull, ConnType, ProbeResult, SecurityInfo, SecuritySettings, Session, SslMode, StorageInfo, StudioNetwork, UserBody, UserInfo } from './api'
import { allows, opensApp } from './access-core'
import { DEMO } from './demo'
import { DirectData } from './DirectData'
import { OldConnections } from './OldConnections'
import { ActivityLog } from './ActivityLog'
import { askConfirm } from './dialogs'
import { addressProblem, emailProblem, filterPeople, initialOf, LOCK_CHOICES, lockLabel, makePassword, makePin, onNetworks, passwordProblem, passwordRule, PERSON_ROLE_HINTS, PERSON_ROLE_LABELS, PERSON_ROLE_PLURALS, PERSON_ROLES, pinProblem, relativeTime, roleCounts, sortPeople } from './people-core'
import type { PersonRole } from './people-core'
import { Link } from './router'
import type { Who } from './types'
import './css/security.css'
import { VERSION } from './version'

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
              {c.direct && <span className="tag">Straight from Postgres</span>}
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
          {c.type === 'nocodb' && (c.direct || mine.some((x) => x.type === 'postgres')) && <DirectData conn={c} postgres={mine.filter((x) => x.type === 'postgres')} onChanged={onChanged} />}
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

// ======================= People =======================

/** The words for where a role may sign in, from the Security settings. */
const whereWords = (sec: SecuritySettings | undefined, role: PersonRole) =>
  !sec ? '' : sec.where[role] === 'studio' ? 'only on the studio network' : 'from anywhere'

/** One person's add / edit panel, sliding in from the side. Saving sends only what changed. */
function PersonDrawer({ user, apps, sec, me, google, superEmail, others = [], onClose, onChanged }: {
  user?: UserInfo; apps: AppChoice[]; sec?: SecuritySettings; me?: string
  /** People sign in with Google and a PIN; `others`: everyone else, to say who already uses the same Google account. */
  google?: boolean; superEmail?: string; others?: UserInfo[]
  onClose: (message?: string) => void; onChanged: () => void
}) {
  const isNew = !user
  const self = !!user && !!me && user.username === me // an admin editing their own account
  const [displayName, setDisplayName] = useState(user?.displayName ?? '')
  const [username, setUsername] = useState(user?.username ?? '')
  const [role, setRole] = useState<PersonRole>(user?.role ?? 'floor')
  const [email, setEmail] = useState(user?.email ?? '')
  const mail = email.trim().toLowerCase(), moved = mail !== (user?.email ?? '')
  const sharers = google && mail ? others.filter((o) => o.email === mail) : []
  const [pwOpen, setPwOpen] = useState(isNew && !google)
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [copied, setCopied] = useState(false)
  const [pinMode, setPinMode] = useState<'keep' | 'set' | 'clear'>(isNew ? 'set' : 'keep')
  const [pin, setPin] = useState('')
  const [showPin, setShowPin] = useState(false)
  const [all, setAll] = useState(user ? user.apps === 'all' : false)
  const [picked, setPicked] = useState<number[]>(user && user.apps !== 'all' ? user.apps : [])
  const [disabled, setDisabled] = useState(!!user?.disabled)
  const [anywhere, setAnywhere] = useState(!!user?.anywhere)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  // A modal panel: focus can't wander to the page behind it (a confirm box on top is fine), and Escape closes it from anywhere.
  const closeRef = useRef<() => void>(() => {})
  useEffect(() => {
    const inside = (t: EventTarget | null) => t instanceof Node && (panel.current?.contains(t) || !!(t as Element).closest?.('.dialog-bg, .lk-host'))
    const focusIn = (e: FocusEvent) => { if (!inside(e.target)) first.current?.focus() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.dialog-bg') && !inside(e.target)) closeRef.current() }
    document.addEventListener('focusin', focusIn)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('focusin', focusIn); document.removeEventListener('keydown', esc) }
  }, [])

  const name = displayName.trim() || username.trim() || 'this person'
  const appsNow = all ? 'all' as const : picked
  const body = (): UserBody => {
    if (google && isNew) return { displayName: displayName.trim(), email: mail, pin, role, apps: appsNow, anywhere }
    if (isNew) return { username: username.trim().toLowerCase(), displayName: displayName.trim() || undefined, password, role, apps: appsNow, anywhere, ...(pin && role === 'floor' ? { pin } : {}) }
    const b: UserBody = {}
    if (displayName.trim() !== (user.displayName ?? '')) b.displayName = displayName.trim()
    if (role !== user.role) b.role = role
    if (role !== 'admin' && JSON.stringify(appsNow) !== JSON.stringify(user.apps)) b.apps = appsNow
    if (disabled !== !!user.disabled) b.disabled = disabled
    if (anywhere !== !!user.anywhere) b.anywhere = anywhere
    if (pwOpen && password) b.password = password
    if (google && moved) b.email = mail
    if ((google || role === 'floor') && pin && (pinMode === 'set' || moved)) b.pin = pin
    if (!google && role === 'floor' && pinMode === 'clear') b.pin = null
    return b
  }
  const dirty = isNew ? !!(username || displayName || password || pin || email) : Object.keys(body()).length > 0

  const close = async () => {
    if (busy) return
    if (dirty && !(await askConfirm('Close without saving your changes?', { title: 'Unsaved changes', ok: 'Close without saving', danger: true }))) return
    onClose()
  }
  closeRef.current = () => void close()
  const save = async (e?: FormEvent) => {
    e?.preventDefault()
    setErr('')
    if (google) {
      if (isNew && !displayName.trim()) return setErr('Give them a name.')
      if ((isNew || moved) && emailProblem(mail)) return setErr(emailProblem(mail))
      if (isNew || moved || (pinMode === 'set' && pin)) { const p = pin ? pinProblem(pin) : 'Give them a PIN.'; if (p) return setErr(p) }
    } else if (isNew && !username.trim()) return setErr('Give them a username to sign in with.')
    if (!google && (isNew || (pwOpen && password)) && passwordProblem(password, role)) return setErr(passwordProblem(password, role))
    if (role === 'floor' && pinMode === 'set' && pin && pinProblem(pin)) return setErr(pinProblem(pin))
    const b = body()
    if (!isNew && Object.keys(b).length === 0) return onClose()
    setBusy(true)
    try {
      if (isNew) await createUser(b); else await updateUser(user.username, b)
      onClose(isNew ? `Added ${name}.${google ? ' Tell them their PIN in person.' : password ? ' Give them their password in person.' : ''}` : `Saved the changes to ${name}.`)
    } catch (x) { setErr((x as Error).message); setBusy(false) }
  }
  // Things done at once (not on Save): removing a passkey, signing out everywhere.
  const now = async (fn: () => Promise<unknown>, done: string) => {
    setErr(''); setOk('')
    try { await fn(); setOk(done); onChanged() } catch (x) { setErr((x as Error).message) }
  }
  const generate = () => {
    setPassword(makePassword((n) => crypto.getRandomValues(new Uint8Array(n))))
    setShowPw(true); setCopied(false)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(password); setCopied(true) } catch { setShowPw(true); setErr('Could not copy here. Select the password and copy it by hand.') }
  }
  // Keep Tab inside the panel while it is open; Escape closes it.
  const keys = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); void close(); return }
    if (e.key !== 'Tab' || !panel.current) return
    const f = [...panel.current.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')].filter((x) => !x.hasAttribute('disabled') && x.offsetParent !== null)
    if (!f.length) return
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus() }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
  }

  const roleWhere = whereWords(sec, role)
  const keys_ = user?.passkeys ?? []
  return (
    <div className="pp-drawer-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) void close() }}>
      <div className="pp-drawer" ref={panel} role="dialog" aria-modal="true" aria-labelledby="pp-drawer-title" onKeyDown={keys}>
        <header className="pp-drawer-head">
          <span className="pp-avatar" aria-hidden="true" data-role={role}>{initialOf(displayName || username)}</span>
          <div className="grow">
            <h2 id="pp-drawer-title">{isNew ? 'Add a person' : user.displayName || user.username}</h2>
            {!isNew && <small className="hint">{user.username} · {user.lastLogin ? `last signed in ${relativeTime(user.lastLogin)}` : 'never signed in'}</small>}
          </div>
          <button type="button" className="pp-x" onClick={() => void close()} aria-label="Close">✕</button>
        </header>

        <form className="pp-drawer-body" id="pp-form" onSubmit={save}>
          <fieldset className="pp-sec">
            <legend>Profile</legend>
            <label className="pp-field">Name
              <input ref={first} value={displayName} maxLength={60} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Sam Byrne" autoComplete="off" />
              <small>How they appear in People, the activity log and on the lock screen.</small>
            </label>
            {google ? null : isNew ? (
              <label className="pp-field">Username
                <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="e.g. sam" required />
                <small>What they type to sign in: letters, numbers, dots or dashes. It can’t be changed later.</small>
              </label>
            ) : (
              <p className="pp-fixed">Signs in as <b>{user.username}</b></p>
            )}
            <div className="pp-roles" role="radiogroup" aria-label="Role">
              {PERSON_ROLES.map((r) => {
                const off = self && r !== 'admin'
                return (
                  <label key={r} className={'pp-role' + (role === r ? ' on' : '') + (off ? ' off' : '')} title={off ? 'You can’t change your own role while you are signed in with this account.' : undefined}>
                    <input type="radio" name="pp-role" value={r} checked={role === r} disabled={off} onChange={() => setRole(r)} />
                    <span><b>{PERSON_ROLE_LABELS[r]}</b><small>{google && r === 'admin' ? 'Builds apps and changes connections. Only the super admin changes people and security.' : PERSON_ROLE_HINTS[r]}</small></span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="pp-sec">
            <legend>Sign-in</legend>
            {google && <>
              <label className="pp-field">Google account
                <input type="email" value={email} disabled={self} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="name@example.com" />
                <small>{self ? 'You can’t change your own Google account while you are signed in with it.' : sharers.length ? <>Also used by <b>{sharers.map((o) => o.displayName || o.username).join(', ')}</b>. That’s fine: their PINs tell them apart.</> : 'The address they sign in to Google with. Several people can use the same one.'}</small>
                {role === 'admin' && superEmail && mail === superEmail && <small className="pp-warn">An admin on this account is a super admin: they can change everyone’s names and PINs.</small>}
              </label>
              {isNew || moved || pinMode === 'set' || !user?.hasPin ? (
                <div className="pp-field">
                  <label htmlFor="pp-gpin">{isNew ? 'PIN' : 'New PIN'}</label>
                  <div className="pp-pwrow">
                    <input id="pp-gpin" className="pin-input" type={showPin ? 'text' : 'password'} inputMode="numeric" value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinMode('set') }} autoComplete="off" />
                    <button type="button" onClick={() => setShowPin(!showPin)} aria-pressed={showPin}>{showPin ? 'Hide' : 'Show'}</button>
                    <button type="button" onClick={() => { setPin(makePin((n) => crypto.getRandomValues(new Uint8Array(n)))); setPinMode('set'); setShowPin(true) }}>Make one up</button>
                  </div>
                  <small>4 numbers. Tell them in person: it can’t be seen again after saving.{!isNew && ' Saving signs them out everywhere.'}{!isNew && moved && ' A different Google account needs a new PIN.'}</small>
                  {!isNew && !moved && user?.hasPin && <button type="button" className="linkbtn pp-inline" onClick={() => { setPinMode('keep'); setPin('') }}>Keep the current PIN</button>}
                </div>
              ) : (
                <div className="pp-line"><span className="grow">PIN <span className="hint">· set {user.pinSetAt ? relativeTime(user.pinSetAt) : 'earlier'}</span></span><button type="button" onClick={() => setPinMode('set')}>Set a new PIN</button></div>
              )}
              {!isNew && user?.pinLocked && !moved && (
                <div className="pp-line"><span className="grow pp-warn">Too many wrong PINs on this Google account, so nobody can use a PIN on it for a while.</span><button type="button" onClick={() => void now(() => updateUser(user.username, { clearPinTries: true }), 'They can try their PIN again now.')}>Let them try again</button></div>
              )}
              {!isNew && user?.hasLockPassword && (
                <div className="pp-line"><span className="grow">Password for locked pages <span className="hint">· chosen by them</span></span><button type="button" onClick={async () => {
                  if (await askConfirm(`Remove ${user.displayName || user.username}’s password for locked pages? Their PIN opens those pages again until they choose a new one under My account.`, { title: 'Remove password', ok: 'Remove', danger: true })) void now(() => updateUser(user.username, { resetLockPassword: true }), 'Password removed.')
                }}>Remove</button></div>
              )}
              {!isNew && user?.email && !moved && (
                <div className="pp-line"><span className="grow"><small className="hint">Only if this address was given to someone new and Google sign-in says it “belongs to a different Google account”.</small></span><button type="button" onClick={async () => {
                  if (await askConfirm(`Accept a new Google account for ${user.email}? Do this only if you know why the account changed: the next one to sign in with that address is accepted from then on. Everyone who uses that address is signed out now and has to choose their Google account again.`, { title: 'Reset Google account', ok: 'Reset' })) void now(() => updateUser(user.username, { resetGoogle: true }), 'Reset. The next sign-in with that address is accepted.')
                }}>Reset Google account</button></div>
              )}
            </>}
            {google ? null : pwOpen ? (
              <div className="pp-field">
                <label htmlFor="pp-pw">{isNew ? 'Password' : 'New password'}</label>
                <div className="pp-pwrow">
                  <input id="pp-pw" type={showPw ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setCopied(false) }} autoComplete="new-password" spellCheck={false} />
                  <button type="button" onClick={() => setShowPw(!showPw)} aria-pressed={showPw}>{showPw ? 'Hide' : 'Show'}</button>
                  <button type="button" onClick={generate}>Generate</button>
                  {password && <button type="button" onClick={copy}>{copied ? 'Copied ✓' : 'Copy'}</button>}
                </div>
                <small>{passwordRule(role)} Give it to them in person; they can change it themselves in My account.{!isNew && ' Saving a new one signs them out everywhere.'}</small>
                {!isNew && <button type="button" className="linkbtn pp-inline" onClick={() => { setPwOpen(false); setPassword('') }}>Keep the current password</button>}
              </div>
            ) : (
              <div className="pp-line"><span className="grow">Password</span><button type="button" onClick={() => setPwOpen(true)}>Set a new password</button></div>
            )}

            {google ? null : role !== 'floor' ? (
              <div className="pp-line"><small className="grow">{user?.hasPin ? 'Their PIN will be removed when you save: only floor staff have a PIN. ' : ''}{PERSON_ROLE_LABELS[role]}s don’t have a PIN. They unlock with their password or a passkey.</small></div>
            ) : isNew || pinMode === 'set' ? (
              <div className="pp-field">
                <label htmlFor="pp-pin">{isNew ? 'PIN (optional)' : 'New PIN'}</label>
                <div className="pp-pwrow">
                  <input id="pp-pin" className="pin-input" type={showPin ? 'text' : 'password'} inputMode="numeric" pattern="[0-9]*" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
                  <button type="button" onClick={() => setShowPin(!showPin)} aria-pressed={showPin}>{showPin ? 'Hide' : 'Show'}</button>
                </div>
                <small>4 numbers. They sign in with their name and PIN at the studio, and unlock the screen with it. {isNew ? 'Leave it empty and they choose their own after signing in.' : ''}</small>
                {pin && pinProblem(pin) && pin.length >= 4 && <small className="pp-warn">{pinProblem(pin)}</small>}
                {!isNew && <button type="button" className="linkbtn pp-inline" onClick={() => { setPinMode('keep'); setPin('') }}>Keep the current PIN</button>}
              </div>
            ) : pinMode === 'clear' ? (
              <div className="pp-line"><span className="grow pp-warn">Their PIN will be removed when you save. They’ll unlock with their password until they choose a new one.</span><button type="button" onClick={() => setPinMode('keep')}>Undo</button></div>
            ) : (
              <div className="pp-line">
                <span className="grow">{user.hasPin ? <>PIN <span className="hint">· set {user.pinSetAt ? relativeTime(user.pinSetAt) : 'earlier'}</span>{user.pinLocked && <> <span className="tag warn">Locked</span><small className="pp-warn"> Too many wrong PINs in a row: PIN sign-in is off until they sign in with their password or you set a new PIN.</small></>}</> : <>PIN <span className="tag warn">Not set yet</span></>}</span>
                <button type="button" onClick={() => setPinMode('set')}>{user.hasPin ? 'Reset PIN' : 'Set a PIN'}</button>
                {user.hasPin && <button type="button" onClick={() => setPinMode('clear')}>Remove</button>}
              </div>
            )}

            {!isNew && !google && (
              <div className="pp-field">
                <span className="pp-lbl">Passkeys</span>
                {keys_.length === 0 ? <small>None yet. People add passkeys themselves, on their own device, from My account.</small> : (
                  <ul className="pk-list">
                    {keys_.map((k) => (
                      <li key={k.id} className="pk-row">
                        <span className="pk-icon" aria-hidden="true">🔑</span>
                        <span className="grow"><b>{k.name || 'Passkey'}</b><small className="hint">Added {relativeTime(k.createdAt) || 'earlier'} · {k.lastUsedAt ? `last used ${relativeTime(k.lastUsedAt)}` : 'not used yet'}</small></span>
                        <button type="button" onClick={async () => {
                          if (await askConfirm(`Remove ${name}’s passkey “${k.name || 'Passkey'}”? They won’t be able to sign in with it any more. Do this if the device is lost.`, { title: 'Remove passkey', ok: 'Remove', danger: true }))
                            void now(() => updateUser(user.username, { removePasskey: k.id }), `Removed the passkey “${k.name || 'Passkey'}”.`)
                        }}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {!isNew && (
              <div className="pp-line">
                <span className="grow"><small className="hint">Signs them out on every device, e.g. after a tablet or phone goes missing.</small></span>
                <button type="button" onClick={async () => {
                  if (await askConfirm(`Sign ${name} out on every device? They can sign in again straight away with ${google ? 'Google and their PIN' : 'their password or a passkey'}.`, { title: 'Sign out everywhere', ok: 'Sign out everywhere' }))
                    void now(() => updateUser(user.username, { signOutEverywhere: true }), `${name} has been signed out everywhere.`)
                }}>Sign out everywhere</button>
              </div>
            )}
          </fieldset>

          <fieldset className="pp-sec">
            <legend>Where they can sign in</legend>
            {sec && <p className="pp-note">{PERSON_ROLE_PLURALS[role]} can sign in <b>{roleWhere}</b>. <span className="hint">Change this for everyone in the Security tab.</span></p>}
            <label className="check pp-check">
              <input type="checkbox" checked={anywhere} onChange={(e) => setAnywhere(e.target.checked)} />
              <span><b>May sign in from anywhere</b>
                <small>{sec && sec.where[role] !== 'studio'
                  ? `Not needed at the moment, as ${PERSON_ROLE_PLURALS[role].toLowerCase()} can already sign in from anywhere. It counts if that changes.`
                  : 'An exception for this person only, for example a manager who checks in from home.'}</small>
              </span>
            </label>
          </fieldset>

          <fieldset className="pp-sec">
            <legend>Apps</legend>
            {role === 'admin' ? <p className="pp-note">Admins can open and edit every app.</p> : (
              <>
                <label className="check pp-check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /><span>All apps <small>Including ones you add later.</small></span></label>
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
              </>
            )}
          </fieldset>

          {!isNew && (
            <fieldset className="pp-sec pp-danger">
              <legend>Danger zone</legend>
              {self && <small className="hint">This is you. You can’t disable, remove or demote your own account while you are signed in with it.</small>}
              <label className="check pp-check">
                <input type="checkbox" checked={disabled} disabled={self} onChange={(e) => setDisabled(e.target.checked)} />
                <span><b>Disabled</b><small>They can’t sign in, and are signed out now. They stay in the list and the activity log, so you can turn them back on.</small></span>
              </label>
              <div className="pp-line">
                <span className="grow"><small className="hint">Removing deletes their account for good. The activity log keeps what they did.</small></span>
                <button type="button" className="danger" disabled={self || busy} onClick={async () => {
                  if (!(await askConfirm(`Remove ${name}? They are signed out and can no longer sign in. This can’t be undone (you can add them again).`, { title: 'Remove person', ok: 'Remove', danger: true }))) return
                  setBusy(true)
                  try { await deleteUser(user.username); onClose(`Removed ${name}.`) } catch (x) { setErr((x as Error).message); setBusy(false) }
                }}>Remove {name}</button>
              </div>
            </fieldset>
          )}
        </form>

        <footer className="pp-drawer-foot">
          <div className="pp-err" role="alert">{err ? <>✗ {err}</> : ok ? <span className="pp-ok">✓ {ok}</span> : null}</div>
          <button type="submit" form="pp-form" className="primary" disabled={busy || (isNew ? (google ? !displayName.trim() || !mail || pin.length < 4 : !username.trim() || !password) : !dirty)}>{busy ? 'Saving…' : isNew ? 'Add person' : 'Save changes'}</button>
          <button type="button" onClick={() => void close()} disabled={busy}>Cancel</button>
        </footer>
      </div>
    </div>
  )
}

function People({ me, google, superEmail, mayChange = true }: { me?: string; google?: boolean; superEmail?: string; mayChange?: boolean }) {
  const [users, setUsers] = useState<UserInfo[]>()
  const [apps, setApps] = useState<AppChoice[]>([])
  const [sec, setSec] = useState<SecuritySettings>()
  const [q, setQ] = useState('')
  const [roleF, setRoleF] = useState<PersonRole | ''>('')
  const [open, setOpen] = useState<{ username?: string }>()
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const opener = useRef<HTMLElement | null>(null)
  const load = () => { listUsers().then(setUsers).catch((e) => setErr(String(e.message ?? e))) }
  useEffect(() => {
    load()
    loadApps().then((a) => setApps(a.map((x) => ({ rowId: x.rowId!, name: x.layout.name, access: x.layout.access })))).catch(() => {})
    getSecurity().then((i) => setSec(withDefaults(i.settings))).catch(() => {})
  }, [])
  // The apps this person can really open: the ones given to them here, unless an app keeps its own list of who may open it.
  const appNames = (u: UserInfo) => {
    if (u.role === 'admin') return 'Every app'
    if (apps.length === 0) return u.apps === 'all' ? 'All apps' : u.apps.length === 0 ? 'No apps yet' : `${u.apps.length} app${u.apps.length === 1 ? '' : 's'}`
    const can = apps.filter((a) => opensApp(u, a))
    return can.length === 0 ? 'No apps yet' : can.length === apps.length ? 'All apps' : can.length <= 2 ? can.map((a) => a.name).join(', ') : `${can.length} apps`
  }
  const show = (username?: string) => { opener.current = document.activeElement as HTMLElement; setNote(''); setOpen({ username }) }
  const closed = (message?: string) => {
    setOpen(undefined)
    if (message) { setNote(message); load() }
    setTimeout(() => opener.current?.focus(), 0) // back to the button that opened it
  }
  const counts = roleCounts(users ?? [])
  const shown = sortPeople(filterPeople(users ?? [], q, roleF))
  const editing = open?.username ? users?.find((u) => u.username === open.username) : undefined
  const chips: { id: PersonRole | ''; label: string }[] = [{ id: '', label: 'Everyone' }, ...PERSON_ROLES.map((r) => ({ id: r, label: PERSON_ROLE_PLURALS[r] }))]

  return (
    <section className="setsec pp">
      <div className="pp-top">
        <div className="grow">
          <h2>People</h2>
          {google ? <p className="hint">Everyone who can sign in: with a Google account, then a PIN. Several people can share one Google account; the PIN says who it is, and that person’s role decides what they can do.{!mayChange && <> <b>Only the super admin can change people.</b></>}</p> : <p className="hint">Everyone who signs in with their own name. Each person gets a role and the apps they can open, and can add passkeys. Floor staff also get a PIN: at the studio they sign in with their name and PIN. In the builder you can also limit an app, a page, editing, a form or a button to a role or to named people.</p>}
        </div>
        {mayChange && <button className="primary pp-add" onClick={() => show()}>+ Add person</button>}
      </div>
      {err && <div className="probe bad" role="alert">✗ {err}</div>}
      {note && <div className="probe ok" role="status">✓ {note} <button className="linkbtn" onClick={() => setNote('')}>Dismiss</button></div>}
      {users && users.length > 0 && (
        <div className="pp-tools">
          <input type="search" className="pp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" aria-label="Find a person" />
          <div className="pp-chips" role="group" aria-label="Show">
            {chips.map((c) => (
              <button key={c.id || 'all'} type="button" className={'pp-chip' + (roleF === c.id ? ' on' : '')} aria-pressed={roleF === c.id} onClick={() => setRoleF(c.id)}>
                {c.label} <span className="pp-count">{counts[c.id]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!users && !err && <Loading>Loading…</Loading>}
      {users && users.length === 0 && (
        <div className="pp-empty">
          <div className="pp-empty-icon" aria-hidden="true">👥</div>
          <b>Nobody has been added yet</b>
          <p className="hint">Add the people who work in the studio, so each has their own sign-in (floor staff with a PIN) and passkeys, and the activity log shows who did what.</p>
          <button className="primary" onClick={() => show()}>+ Add the first person</button>
        </div>
      )}
      {users && users.length > 0 && shown.length === 0 && <p className="hint">No one matches{q.trim() ? ` “${q.trim()}”` : ''}.</p>}
      {shown.length > 0 && (
        <ul className="pp-list">
          {shown.map((u) => {
            const n = u.passkeys?.length ?? 0
            const signIn = u.lastLogin ? `Signed in ${relativeTime(u.lastLogin)}` : 'Never signed in'
            return (
              <li key={u.username}>
                <button type="button" className={'pp-row' + (u.disabled ? ' off' : '')} disabled={!mayChange} onClick={() => show(u.username)}>
                  <span className="pp-avatar" data-role={u.role} aria-hidden="true">{initialOf(u.displayName || u.username)}</span>
                  <span className="pp-who">
                    <b>{u.displayName || u.username}{u.username === me && <span className="hint"> (you)</span>}</b>
                    {google ? <small>{u.email || 'No Google account yet'}</small> : u.displayName && <small>{u.username}</small>}
                  </span>
                  <span className="pp-tags">
                    <span className={'tag role-' + u.role}>{u.superAdmin ? 'Super admin' : PERSON_ROLE_LABELS[u.role]}</span>
                    {google && !u.disabled && (!u.email || !u.hasPin) && <span className="tag warn" title="They can’t sign in until they have a Google account and a PIN here">Can’t sign in yet</span>}
                    {u.disabled && <span className="tag mute">Disabled</span>}
                    {!u.disabled && (google || u.role === 'floor') && u.pinLocked && <span className="tag warn" title={google ? 'Too many wrong PINs on this Google account. It opens again by itself, or the super admin can let them try again.' : 'Too many wrong PINs in a row. They can sign in with their password, or you can set a new PIN.'}>PIN locked</span>}
                    {!google && !u.disabled && u.role === 'floor' && u.hasPin === false && <span className="tag warn" title="They unlock with their password until they choose a PIN">No PIN</span>}
                    {!google && n > 0 && <span className="tag mute" title={u.passkeys!.map((k) => k.name).join(', ')}>🔑 {n} passkey{n === 1 ? '' : 's'}</span>}
                    {u.anywhere && sec?.where[u.role] === 'studio' && <span className="tag" title="May sign in from outside the studio">Anywhere</span>}
                  </span>
                  <span className="pp-meta">
                    <span>{appNames(u)}</span>
                    <span title={u.lastLogin ? `${new Date(u.lastLogin).toLocaleString()}${u.lastLoginIp ? ` from ${u.lastLoginIp}` : ''}` : undefined}>{signIn}</span>
                  </span>
                  {mayChange && <span className="pp-edit" aria-hidden="true">Edit ›</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {!google && <p className="hint pp-foot">The shared admin password is not listed here: it always works, from anywhere, as a way back in.</p>}
      {open && (open.username === undefined || editing) && (
        <PersonDrawer key={open.username ?? 'new'} user={editing} apps={apps} sec={sec} me={me} google={google} superEmail={superEmail} others={(users ?? []).filter((u) => u.username !== editing?.username)} onClose={closed} onChanged={load} />
      )}
    </section>
  )
}

// ======================= Security =======================

/** Fills anything an older server left out, so the screen always has every setting to show. */
function withDefaults(s?: Partial<SecuritySettings>): SecuritySettings {
  return {
    networks: Array.isArray(s?.networks) ? s.networks.map((n) => ({ id: n.id, label: n.label ?? '', address: n.address ?? '' })) : [],
    where: { ...DEFAULT_SECURITY.where, ...(s?.where ?? {}) },
    lockMinutes: { ...DEFAULT_SECURITY.lockMinutes, ...(s?.lockMinutes ?? {}) },
    passkeys: s?.passkeys ?? DEFAULT_SECURITY.passkeys,
  }
}
const newId = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

function Security({ session }: { session?: Session }) {
  const google = !!session?.google?.on, mayChange = !google || !!session?.google?.superAdmin
  const [info, setInfo] = useState<SecurityInfo>()
  const [d, setD] = useState<SecuritySettings>()
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => getSecurity().then((i) => { const s = withDefaults(i.settings); setInfo({ ...i, settings: s }); setD(s) }).catch((e) => setErr(String(e.message ?? e)))
  useEffect(() => { void load() }, [])
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 5000); return () => clearTimeout(t) }, [note]) // "Saved" fades after a moment

  if (!info || !d) return err ? <div className="probe bad" role="alert">✗ {err}</div> : <Loading>Loading…</Loading>
  const set = (p: Partial<SecuritySettings>) => { setD({ ...d, ...p }); setNote('') }
  const setNet = (id: string, p: Partial<StudioNetwork>) => set({ networks: d.networks.map((n) => (n.id === id ? { ...n, ...p } : n)) })
  const dirty = JSON.stringify(d) !== JSON.stringify(info.settings)
  const goodNets = d.networks.filter((n) => !addressProblem(n.address)).map((n) => n.address)
  const here = dirty ? onNetworks(info.yourAddress, goodNets) : info.onStudioNetwork
  const listed = onNetworks(info.yourAddress, goodNets)
  const meAdmin = session?.role === 'editor' && session.account?.kind === 'user'
  const save = async () => {
    setErr(''); setNote('')
    const bad = d.networks.find((n) => addressProblem(n.address))
    if (bad) { setErr(`${bad.label || bad.address || 'An address'}: ${addressProblem(bad.address)}`); return }
    if (!d.networks.length && PERSON_ROLES.some((r) => d.where[r] === 'studio')) { setErr('Add the studio network first, then choose who can only sign in there.'); return }
    setBusy(true)
    try { const saved = withDefaults(await saveSecurity(d)); setInfo({ ...info, settings: saved, onStudioNetwork: onNetworks(info.yourAddress, saved.networks.map((n) => n.address)) }); setD(saved); setNote('Security settings saved. They apply straight away.'); window.dispatchEvent(new Event('app-session-changed')) /* this screen's own lock time too */ }
    catch (x) { setErr((x as Error).message) }
    setBusy(false)
  }

  return (
    <fieldset className="sc-all" disabled={!mayChange}>
      {!mayChange && <div className="banner">Only the super admin can change these.</div>}
      {google && (
        <section className="setsec">
          <h2>Signing in</h2>
          <p className="hint">Everyone signs in with <b>Google</b> and then their own <b>4-number PIN</b>. Passwords and passkeys are switched off. After 5 wrong PINs a Google account has to wait 15 minutes, and after 20 in a day it has to wait until the next day.</p>
        </section>
      )}
      <section className="setsec">
        <h2>Studio network</h2>
        <p className="hint">The internet address the studio’s own Wi-Fi and tablets reach this app from. Once it is listed here, you can keep some people’s accounts to the studio{google ? '.' : ', and floor staff can sign in there by tapping their name and typing their PIN (that works only on this network).'}</p>
        <div className={'sc-here' + (here ? ' on' : '')}>
          <span className="sc-dot" aria-hidden="true" />
          <span className="grow">This device is on <code>{info.yourAddress || 'an unknown address'}</code>{' · '}<b>{here ? 'on the studio network' : 'not on the studio network'}</b></span>
          {info.yourAddress && !listed && d.networks.length < 50 && (
            <button type="button" onClick={() => set({ networks: [...d.networks, { id: newId(), label: d.networks.length ? 'Studio' : 'Studio Wi-Fi', address: info.yourAddress }] })}>Add this address</button>
          )}
        </div>
        {info.behindProxy && !info.trustProxy && (
          <div className="banner inline bad">
            <b>Addresses can’t be trusted yet.</b> This app sits behind a proxy that it hasn’t been told to trust, so everyone may seem to come from the same address. Until whoever runs the server turns on <code>TRUST_PROXY</code>, don’t rely on “Only on the studio network”.
          </div>
        )}
        {d.networks.length === 0 ? <p className="hint">No studio addresses yet. Open this page on a studio tablet or computer and press “Add this address”.</p> : (
          <ul className="sc-nets">
            {d.networks.map((n) => {
              const p = n.address.trim() ? addressProblem(n.address) : ''
              return (
                <li key={n.id} className="sc-net">
                  <input aria-label="Name for this address" value={n.label} maxLength={40} onChange={(e) => setNet(n.id, { label: e.target.value })} placeholder="e.g. Studio Wi-Fi" />
                  <input aria-label="Address" aria-invalid={!!p} className={p ? 'bad' : ''} value={n.address} onChange={(e) => setNet(n.id, { address: e.target.value.trim() })} placeholder="203.0.113.7 or 203.0.113.0/24" autoCapitalize="none" spellCheck={false} />
                  <button type="button" className="sc-x" aria-label={`Remove ${n.label || n.address || 'this address'}`} onClick={() => set({ networks: d.networks.filter((x) => x.id !== n.id) })}>✕</button>
                  {p && <small className="pp-warn sc-problem">{p}</small>}
                </li>
              )
            })}
          </ul>
        )}
        <div className="row">
          {d.networks.length < 50 && <button type="button" onClick={() => set({ networks: [...d.networks, { id: newId(), label: '', address: '' }] })}>+ Add an address</button>}
        </div>
        <small className="hint">A range like <code>203.0.113.0/24</code> covers 203.0.113.0 to 203.0.113.255. Your internet provider can tell you the studio’s address if it is fixed.</small>
      </section>

      <section className="setsec">
        <h2>Where people can sign in</h2>
        <p className="hint">Someone set to “Only in the studio” can’t sign in from anywhere else, and is stopped as soon as they leave the studio network. You can let one person sign in from anywhere in People.</p>
        <div className="sc-rows">
          {PERSON_ROLES.map((r) => (
            <div key={r} className="sc-row">
              <span className="sc-role" id={'sc-where-' + r}>{PERSON_ROLE_PLURALS[r]}</span>
              <div className="seg sc-seg" role="group" aria-labelledby={'sc-where-' + r}>
                <button type="button" className={d.where[r] === 'anywhere' ? 'on' : ''} aria-pressed={d.where[r] === 'anywhere'} onClick={() => set({ where: { ...d.where, [r]: 'anywhere' } })}>Anywhere</button>
                <button type="button" className={d.where[r] === 'studio' ? 'on' : ''} aria-pressed={d.where[r] === 'studio'} disabled={!goodNets.length}
                  title={goodNets.length ? undefined : 'Add the studio network above first'} onClick={() => set({ where: { ...d.where, [r]: 'studio' } })}>Only in the studio</button>
              </div>
            </div>
          ))}
        </div>
        <p className={'sc-live' + (here ? ' on' : '')} role="status">{here ? '✓ You are on the studio network now.' : `You are not on the studio network now (${info.yourAddress || 'unknown address'}).`}</p>
        {meAdmin && d.where.admin === 'studio' && !here && (
          <div className="banner inline">You are an admin signed in from outside the studio. Saving this will be refused unless your own account may sign in from anywhere (People → your name).</div>
        )}
        {!google && <p className="hint sc-break">🔑 The shared admin password always works, from anywhere, so there is always a way back in.</p>}
      </section>

      <section className="setsec">
        <h2>Lock after no use</h2>
        <p className="hint">When a screen isn’t used for this long it locks. {google ? 'People type their PIN' : 'Floor staff type their PIN, supervisors and admins their password or a passkey,'} and carry on where they were: nothing is lost. Shorter is safer on shared tablets.</p>
        <div className="sc-rows">
          {PERSON_ROLES.map((r) => (
            <label key={r} className="sc-row">
              <span className="sc-role">{PERSON_ROLE_PLURALS[r]}</span>
              <select value={d.lockMinutes[r]} onChange={(e) => set({ lockMinutes: { ...d.lockMinutes, [r]: Number(e.target.value) } })}>
                {(LOCK_CHOICES as readonly number[]).includes(d.lockMinutes[r]) ? null : <option value={d.lockMinutes[r]}>{lockLabel(d.lockMinutes[r])}</option>}
                {LOCK_CHOICES.map((m) => <option key={m} value={m}>{m ? `After ${lockLabel(m)}` : 'Never'}</option>)}
              </select>
            </label>
          ))}
        </div>
        {!google && <small className="hint">The shared admin password follows the Admins setting.</small>}
      </section>

      {!google && <section className="setsec">
        <h2>Passkeys</h2>
        <label className="check writeswitch">
          <input type="checkbox" checked={d.passkeys} onChange={(e) => set({ passkeys: e.target.checked })} />
          <span><b>Allow passkeys</b>
            <small>People can sign in and unlock with their face, fingerprint or their device’s screen lock instead of a password. Each person adds their own in My account. Turning this off stops passkeys working until you turn it back on; nothing is deleted.</small>
          </span>
        </label>
      </section>}

      <div className={'sc-savebar' + (dirty || err || note ? ' show' : '')} role="region" aria-label="Save security settings">
        <span className="grow" role="status">{err ? <span className="pp-warn">✗ {err}</span> : note ? <>✓ {note}</> : dirty ? 'You have changes that are not saved yet.' : ''}</span>
        {dirty && <button type="button" onClick={() => { setD(info.settings); setErr('') }} disabled={busy}>Undo changes</button>}
        {dirty && <button type="button" className="primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save security settings'}</button>}
      </div>
    </fieldset>
  )
}

// ======================= the page =======================

const TABS = [
  { id: 'connections', label: 'Connections' },
  { id: 'storage', label: 'Where apps are saved' },
  { id: 'people', label: 'People' },
  { id: 'security', label: 'Security' },
  { id: 'activity', label: 'Activity' },
] as const
type Tab = typeof TABS[number]['id']
const tabOf = (hash: string): Tab => TABS.find((t) => '#' + t.id === hash)?.id ?? 'connections'

export function Settings({ session }: { session?: Session }) {
  const [list, setList] = useState<ConnFull[]>()
  const [err, setErr] = useState('')
  const [form, setForm] = useState<{ conn?: ConnFull; type: ConnType }>()
  const [tab, setTabNow] = useState<Tab>(() => tabOf(location.hash))
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const load = () => { listConnections().then(setList).catch((e) => setErr(String(e.message ?? e))) }
  useEffect(() => { if (!DEMO) load() }, [])
  // The open tab lives in the address (#people), so a link or the back button can open it.
  useEffect(() => {
    const f = () => setTabNow(tabOf(location.hash))
    addEventListener('hashchange', f); addEventListener('popstate', f)
    return () => { removeEventListener('hashchange', f); removeEventListener('popstate', f) }
  }, [])
  useEffect(() => { tabRefs.current[tab]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [tab]) // phones: keep the open tab in view
  const setTab = (t: Tab, focus = false) => {
    history.replaceState(null, '', location.pathname + location.search + '#' + t)
    setTabNow(t)
    if (focus) tabRefs.current[t]?.focus()
  }
  const tabKeys = (e: ReactKeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab)
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -2
    if (to === -2) return
    e.preventDefault()
    setTab(TABS[(to + TABS.length) % TABS.length].id, true)
  }
  const demoNote = (what: string) => <div className="banner inline">Demo mode: {what} not used here. Open the app without <code>?demo</code> to manage real ones.</div>

  return (
    <div className="home settings">
      <header className="topbar">
        <Link to="/" className="backlink">← Apps</Link>
        <strong>Settings</strong>
      </header>
      <div className="setbody">
        <h1>Settings</h1>
        <p className="hint st-version">App builder version <b>{VERSION}</b></p>
        <div className="st-tabs" role="tablist" aria-label="Settings sections" onKeyDown={tabKeys}>
          {TABS.map((t) => (
            <button key={t.id} ref={(el) => { tabRefs.current[t.id] = el }} type="button" role="tab" id={'st-tab-' + t.id} aria-controls={'st-panel-' + t.id}
              aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} className={'st-tab' + (tab === t.id ? ' on' : '')} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <div className="st-panel" role="tabpanel" id={'st-panel-' + tab} aria-labelledby={'st-tab-' + tab}>
          {tab === 'connections' && (
            <>
              <p className="hint">Connect the apps your interfaces use. Details are saved on the server (tokens and passwords are encrypted and never shown again), so nothing secret reaches the browser.</p>
              {DEMO && <div className="banner">Demo mode: connections are not used here. Open the app without <code>?demo</code> to manage real ones.</div>}
              {err && <div className="banner bad">{err}</div>}
              {!DEMO && !list && !err && <Loading>Loading…</Loading>}
              {list && (
                <>
                  <OldConnections list={list} onChanged={load} />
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
                </>
              )}
            </>
          )}
          {tab === 'storage' && (DEMO ? demoNote('saved apps stay in this browser and the server is') : err ? <div className="banner bad">{err}</div> : list ? <Storage list={list} /> : <Loading>Loading…</Loading>)}
          {tab === 'people' && (DEMO ? demoNote('people are') : <People me={session?.account?.kind === 'user' ? session.user : undefined} google={!!session?.google?.on} superEmail={session?.google?.superAdmin ? session.google.email : undefined} mayChange={!session?.google?.on || !!session.google.superAdmin} />)}
          {tab === 'security' && (DEMO ? demoNote('sign-in and security settings are') : <Security session={session} />)}
          {tab === 'activity' && (DEMO ? demoNote('the activity log is') : <ActivityLog />)}
        </div>
      </div>
    </div>
  )
}
