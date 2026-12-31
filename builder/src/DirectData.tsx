import { useEffect, useState } from 'react'
import { checkDirect, getDirect, setDirect } from './api'
import type { ConnFull, DirectReport, DirectState } from './api'
import { askConfirm } from './dialogs'

const some = (list: string[], n = 6) => list.slice(0, n).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '')
const count = (n: number | null) => (n === null ? 'no answer' : n.toLocaleString())

function Report({ r }: { r: DirectReport }) {
  return (
    <>
      <div className={'probe ' + (r.ok ? 'ok' : 'bad')}>
        {r.ok ? '✓ Everything your apps use was found. ' : '! Some things need a look first. '}
        {r.tables.matched} table{r.tables.matched === 1 ? '' : 's'} matched.
      </div>
      {r.tables.missing.length > 0 && <p className="hint">Not found in Postgres: {some(r.tables.missing)}.</p>}
      {r.counts.length > 0 && (
        <p className="hint"><b>The two do not hold the same records,</b> so this may be an older copy: {some(r.counts.map((c) => `${c.table} (NocoDB ${count(c.nocodb)}, Postgres ${count(c.postgres)})`))}.</p>
      )}
      {r.problems.length > 0 && (
        <details><summary>{r.problems.length} thing{r.problems.length === 1 ? '' : 's'} in your apps {r.problems.length === 1 ? 'is' : 'are'} still read through NocoDB: the same as now, just not faster</summary>
          <ul className="hint">{r.problems.slice(0, 100).map((p, i) => <li key={i}><b>{[p.app, p.page, p.block].filter(Boolean).join(' › ')}:</b> {p.text}</li>)}</ul>
        </details>
      )}
    </>
  )
}

/** Settings, under a NocoDB connection: read its data straight from the Postgres database NocoDB keeps it in. Apps need no change. */
export function DirectData({ conn, postgres, onChanged }: { conn: ConnFull; postgres: ConnFull[]; onChanged: () => void }) {
  const [state, setState] = useState<DirectState>()
  const [report, setReport] = useState<DirectReport | null>(null)
  const [pg, setPg] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(!!conn.direct)
  const take = (s: DirectState) => { setState(s); setReport(s.report); setPg((was) => [s.pg, was].find((id) => postgres.some((c) => c.id === id)) ?? postgres[0]?.id ?? '') }
  useEffect(() => { if (open) getDirect(conn.id).then(take, (e) => setErr(String(e.message ?? e))) }, [open, conn.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (what: string, fn: () => Promise<void>) => { setErr(''); setBusy(what); try { await fn() } catch (e) { setErr((e as Error).message) } setBusy('') }
  const check = () => act('check', async () => setReport(await checkDirect(conn.id, pg)))
  const turn = (on: boolean) => act('turn', async () => {
    if (on) {
      const fresh = await checkDirect(conn.id, pg); setReport(fresh)
      const warn = fresh.counts.length ? ` The two do not hold the same records in ${fresh.counts.length} table${fresh.counts.length === 1 ? '' : 's'}, so this may be an older copy.` : ''
      if (!(await askConfirm(`Read “${conn.name}” straight from Postgres?${warn} It must be the database NocoDB itself uses: with a copy, people would see old records, while what they save still goes to the real NocoDB. You can switch back at any time.`, { title: 'Read straight from Postgres', ok: 'Switch on' }))) return
    }
    take(await setDirect(conn.id, pg, on)); onChanged()
  })
  if (!open) return <button onClick={() => setOpen(true)}>Read straight from Postgres…</button>
  return (
    <div className="directdata">
      <div className="connname">Read straight from Postgres {state?.on && <span className="tag">On</span>}</div>
      <p className="hint">Faster: your apps read the database NocoDB keeps its data in. What people save still goes through NocoDB, so its webhooks and history carry on, and a read-only Postgres user is enough.</p>
      {state?.on && state.inUse === false && <div className="probe bad">✗ Switched on, but your apps are using NocoDB at the moment: the Postgres connection or NocoDB’s names could not be read.</div>}
      {err && <div className="probe bad">✗ {err}</div>}
      {!postgres.length ? <p className="hint">Add a Postgres connection first.</p> : (
        <div className="row">
          <select value={pg} disabled={!!state?.on || !!busy} aria-label="Postgres connection" onChange={(e) => { setPg(e.target.value); setReport(null) }}>
            {postgres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button disabled={!!busy || !pg} onClick={check}>{busy === 'check' ? 'Checking…' : 'Check names'}</button>
          {state && <button className={state.on ? '' : 'primary'} disabled={!!busy || !pg} onClick={() => turn(!state.on)}>{busy === 'turn' ? 'Working…' : state.on ? 'Switch off' : 'Switch on'}</button>}
        </div>
      )}
      {report && <Report r={report} />}
    </div>
  )
}
