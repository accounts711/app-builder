import { useCallback, useEffect, useState } from 'react'
import { getActivity } from './api'
import { auditQuery, describe, GROUPS, roleWord } from './audit-core'
import type { AuditEntry } from './audit-core'

const PAGE = 50
const when = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? iso : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) }

/** Settings → Activity log: who signed in, what was changed, what was refused. Admins only (the server checks). */
export function ActivityLog() {
  const [group, setGroup] = useState('')
  const [who, setWho] = useState('')
  const [q, setQ] = useState('')
  const [applied, setApplied] = useState({ group: '', who: '', q: '' }) // typing does not search until Enter or the button
  const [rows, setRows] = useState<AuditEntry[]>()
  const [next, setNext] = useState<string>()
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (more?: string) => {
    setBusy(true); setErr('')
    try {
      const r = await getActivity(auditQuery({ ...applied, limit: PAGE, before: more }))
      setRows((old) => (more && old ? [...old, ...r.entries] : r.entries)); setNext(r.next)
    } catch (e) { setErr((e as Error).message || 'Could not load the log.') }
    finally { setBusy(false) }
  }, [applied])
  useEffect(() => { load() }, [load])

  const apply = () => setApplied({ group, who, q })
  return (
    <section className="setsec">
      <h2>Activity log</h2>
      <p className="hint">A record of who signed in or unlocked a screen, what was changed or added, admin changes (people, security, connections, apps) and anything that was refused. Passwords, PINs and tokens are never written to it. It is kept on the server in <code>audit.log</code>; the oldest entries are dropped once the files reach their size limit, so download it if you need to keep a copy.</p>
      <form className="al-filters" onSubmit={(e) => { e.preventDefault(); apply() }}>
        <select aria-label="What to show" value={group} onChange={(e) => { setGroup(e.target.value); setApplied({ group: e.target.value, who, q }) }}>
          {GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
        <input aria-label="Person" placeholder="Person (e.g. sue)" value={who} onChange={(e) => setWho(e.target.value)} />
        <input aria-label="Search" placeholder="Search the log" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit">Search</button>
        <button type="button" onClick={() => load()} disabled={busy}>Refresh</button>
        <a className="btnlink" href={'/api/audit' + auditQuery({ ...applied, format: 'csv' })} download>Download CSV</a>
      </form>
      {err && <div className="probe bad">✗ {err}</div>}
      {rows && rows.length === 0 && !err && <p className="hint">Nothing recorded{applied.group || applied.who || applied.q ? ' for this search' : ' yet'}.</p>}
      {rows && rows.length > 0 && (
        <div className="al-wrap">
          <table className="al">
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {rows.map((e) => {
                const d = describe(e)
                return (
                  <tr key={e.at} className={d.tone === 'warn' ? 'warn' : undefined}>
                    <td className="al-when">{when(e.at)}</td>
                    <td className="al-who">{e.who ?? <span className="mute">—</span>}{e.role && e.kind !== 'login' && e.kind !== 'logout' && e.role !== 'editor' && <small className="mute"> {roleWord(e.role)}</small>}</td>
                    <td><div>{d.what}</div>{d.detail && <small className="mute">{d.detail}</small>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {next && <div className="row"><button onClick={() => load(next)} disabled={busy}>{busy ? 'Loading…' : 'Show older'}</button></div>}
    </section>
  )
}
