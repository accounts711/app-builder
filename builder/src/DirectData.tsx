import { useEffect, useState } from 'react'
import { checkDirect, getDirect, setDirect } from './api'
import type { ConnFull, DirectReads, DirectReport, DirectState } from './api'
import { askConfirm } from './dialogs'
import { groupProblems } from './direct-core'

const some = (list: string[], n = 6) => list.slice(0, n).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '')
const count = (n: number | null) => (n === null ? 'no answer' : n.toLocaleString())

function Report({ r }: { r: DirectReport }) {
  return (
    <>
      <div className={'probe ' + (r.wrong ? 'bad' : 'ok')}>
        {r.wrong ? `✗ ${r.wrong} ` : r.ok ? '✓ Everything your apps use was found. ' : '✓ This can be used. '}
        {r.tables.matched} table{r.tables.matched === 1 ? '' : 's'} matched.
      </div>
      {r.tables.missing.length > 0 && <p className="hint">Not found in Postgres: {some(r.tables.missing)}.</p>}
      {r.counts.length > 0 && (
        <p className="hint"><b>The two do not hold the same number of records.</b> A few more or less is normal while people are working; a bigger difference can mean this is an older copy: {some(r.counts.map((c) => `${c.table} (NocoDB ${count(c.nocodb)}, Postgres ${count(c.postgres)})`))}.</p>
      )}
      {r.problems.length > 0 && (
        <details><summary>{r.problems.length} thing{r.problems.length === 1 ? '' : 's'} in your apps {r.problems.length === 1 ? 'is' : 'are'} still read through NocoDB: the same as now, just not faster</summary>
          <ul className="hint">{groupProblems(r.problems).map((g) => (
            <li key={g.text}><details><summary><b>{g.list.length}×</b> {g.text}</summary>
              <ul>{g.list.slice(0, 100).map((p, i) => <li key={i}>{[p.app, p.page, p.block].filter(Boolean).join(' › ')}{p.about && `: ${p.about}`}</li>)}{g.list.length > 100 && <li>and {g.list.length - 100} more</li>}</ul>
            </details></li>
          ))}</ul>
        </details>
      )}
    </>
  )
}

/** How the apps' reads were answered since the server started, and why NocoDB was still asked. */
function Reads({ r }: { r: DirectReads }) {
  const all = r.postgres + r.nocodb
  if (!all) return <p className="hint">Nothing has been read since the server started. Open an app, then come back here.</p>
  return (
    <>
      <p className="hint">{r.nocodb ? `Since the server started, Postgres answered ${count(r.postgres)} of ${count(all)} reads and NocoDB answered the other ${count(r.nocodb)}.` : `Since the server started, Postgres answered ${all === 1 ? 'the only read' : `all ${count(all)} reads`}.`}</p>
      {r.reasons.length > 0 && (
        <details><summary>Why NocoDB was asked</summary>
          <ul className="hint">{r.reasons.map((x) => <li key={x.why}><b>{count(x.count)} time{x.count === 1 ? '' : 's'}:</b> {x.why}</li>)}</ul>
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
    let checked: number | undefined
    if (on) {
      const fresh = await checkDirect(conn.id, pg); setReport(fresh); checked = fresh.checked
      if (fresh.wrong) return
      const warn = fresh.counts.length ? ` The two do not hold the same number of records in ${some(fresh.counts.map((c) => c.table), 3)}: more than a few can mean this is an older copy.` : ''
      if (!(await askConfirm(`Read “${conn.name}” straight from Postgres?${warn} It must be the database NocoDB itself uses: with a copy, people would see old records, while what they save still goes to the real NocoDB. You can switch back at any time.`, { title: 'Read straight from Postgres', ok: 'Switch on' }))) return
    }
    take(await setDirect(conn.id, pg, on, checked)); onChanged()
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
      {state?.on && state.reads && <Reads r={state.reads} />}
      {report && <Report r={report} />}
    </div>
  )
}
