import { useEffect, useState } from 'react'
import { isDb, oldConnections, setForOld } from './api'
import type { ConnFull, OldConnection } from './api'
import { askConfirm } from './dialogs'

const things = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`

/** Settings > Connections: saved apps that name a connection of another server, and which one here to use for it. */
export function OldConnections({ list, onChanged }: { list: ConnFull[]; onChanged: () => void }) {
  const [old, setOld] = useState<OldConnection[]>([])
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { oldConnections().then(setOld, () => setOld([])) }, [list])
  if (!old.length) return null
  const choose = async (o: OldConnection, to?: ConnFull) => {
    if (to && !(await askConfirm(`Use “${to.name}” wherever your apps ask for the connection “${o.id}”? People then see, and where you allow it change, the data in “${to.name}”. The apps themselves are not changed, and you can undo this here.`, { title: 'Use another connection', ok: 'Use it' }))) return
    setErr(''); setBusy(true)
    try { await setForOld(o.id, to?.id ?? ''); onChanged() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <section className="setsec">
      <h2>Connections from another server</h2>
      <p className="hint">Some saved apps name a connection that does not exist here, usually because they were copied from another server. Choose which connection to use for each.</p>
      {err && <div className="probe bad">✗ {err}</div>}
      {old.map((o) => {
        const fit = list.filter((c) => (o.kind === 'database' ? isDb(c.type) : !isDb(c.type))), now = list.find((c) => c.id === o.to)
        const likely = fit.filter((c) => c.type === (o.id === 'env-postgres' ? 'postgres' : 'nocodb')) // (apps mostly name NocoDB's tables, which an ordinary Postgres connection does not know)
        const to = fit.find((c) => c.id === pick[o.kind + o.id]) ?? likely.find((c) => c.isDefault) ?? likely[0] ?? fit.find((c) => c.isDefault) ?? fit[0]
        return (
          <div key={o.kind + o.id} className="conncard">
            <div className="conninfo">
              <div className="connname">{o.id} <span className="tag mute">{o.kind === 'database' ? 'Database' : 'n8n'}</span> {now ? <span className="tag">Uses {now.name}</span> : <span className="tag warn">Does not exist here</span>}</div>
              <small>{o.apps.length ? `Used by ${things(o.elements, 'element')} in ${things(o.apps.length, 'app')}: ${o.apps.slice(0, 4).join(', ')}${o.apps.length > 4 ? ` and ${o.apps.length - 4} more` : ''}` : 'No saved app uses it any more'}</small>
            </div>
            <div className="row">
              {now ? <button disabled={busy} onClick={() => choose(o)}>Stop using {now.name}</button> : !to ? <small>Add a connection first.</small> : (
                <>
                  {fit.length > 1 && <select value={to.id} disabled={busy} aria-label={`Connection to use for ${o.id}`} onChange={(e) => setPick({ ...pick, [o.kind + o.id]: e.target.value })}>{fit.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
                  <button className="primary" disabled={busy} onClick={() => choose(o, to)}>Use {to.name} for these</button>
                </>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}
