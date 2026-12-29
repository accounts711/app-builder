import { Loading } from './Loading'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { getRecordHistory } from './api'
import { ago, hueOf, initials, lines, mergeEntries, sampleHistory, toItems } from './history-core'
import type { HistoryEntry, NocoState } from './history-core'
import type { Block } from './types'

const REFRESH_MS = 5000 // the same record's history is looked up at most this often

/** What the panel needs to find one record's history. */
export interface HistoryCtx { appId: number | null; block: Block; source?: { id: string; tableId?: string }; recordKey: unknown; version: string; from?: 'panel' | 'layout' }

/**
 * The edit history of one record, shown like a chat on the side of the record: one message per save, oldest at the top,
 * newest at the bottom, with the old value struck through and the new one next to it.
 * `version` changes whenever the record's data does (a save here, or someone else's change arriving), which reloads it.
 */
export function RecordHistory({ ctx, onClose, inline, sample }: {
  ctx: HistoryCtx; onClose?: () => void
  inline?: boolean   // placed in a record layout: fills its box, no close button
  sample?: boolean   // made-up messages (layout designer, previews): nothing is loaded
}) {
  const { appId, block, source, recordKey, version, from } = ctx
  const [entries, setEntries] = useState<HistoryEntry[]>()
  const [since, setSince] = useState<string>()
  const [noco, setNoco] = useState<NocoState>()
  const [older, setOlder] = useState(false)          // there are changes older than what is shown
  const [windowStart, setWindowStart] = useState<string | undefined>(undefined)
  const [busyOlder, setBusyOlder] = useState(false)
  const [err, setErr] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const keep = useRef<{ height: number; top: number } | undefined>(undefined)   // set while older changes are being added at the top: keeps what you were reading in place
  const paged = useRef(false)                               // older changes have been asked for on this record
  const loaded = useRef({ key: '', at: 0 })                 // which record was last loaded, and when
  const live = !sample && appId != null && recordKey !== undefined && recordKey !== null
  const recordId = `${appId}|${block.id}|${source?.id ?? ''}|${String(recordKey)}|${from ?? ''}`

  useEffect(() => {
    if (sample) { setEntries(sampleHistory()); setErr(''); return }
    if (!live) { setEntries(undefined); return }
    let stale = false
    const fresh = loaded.current.key !== recordId
    if (fresh) { setEntries(undefined); setOlder(false); setWindowStart(undefined); paged.current = false }
    // The same record changing again is not looked up more than once every few seconds (the history is not a live feed).
    const wait = fresh ? 0 : Math.max(0, REFRESH_MS - (Date.now() - loaded.current.at))
    const t = setTimeout(() => {
      getRecordHistory(appId!, block, recordKey, source, from)
        .then((r) => {
          if (stale) return
          loaded.current = { key: recordId, at: Date.now() }
          // Keep any older changes already opened; the newest month is replaced by what the server says now.
          setEntries((prev) => (fresh || !prev ? r.entries : mergeEntries(prev, r.entries)))
          if (!paged.current) setOlder(!!r.older)
          setWindowStart(r.windowStart); setSince(r.since); setNoco(r.nocodb); setErr('')
        })
        .catch((e) => { if (!stale) setErr((e as Error).message || 'Could not load the history.') })
    }, wait)
    return () => { stale = true; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sample, live, recordId, version])

  const loadOlder = async () => {
    if (!live || busyOlder || !entries) return
    const before = entries[0]?.at ?? windowStart
    if (!before) return
    setBusyOlder(true)
    try {
      const r = await getRecordHistory(appId!, block, recordKey, source, from, before)
      const el = box.current
      if (el) keep.current = { height: el.scrollHeight, top: el.scrollTop }
      paged.current = true
      setEntries((prev) => mergeEntries(prev ?? [], r.entries))
      setOlder(!!r.older)
    } catch (e) { setErr((e as Error).message || 'Could not load older changes.') }
    setBusyOlder(false)
  }

  const items = useMemo(() => toItems(entries ?? []), [entries])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (keep.current) { el.scrollTop = keep.current.top + (el.scrollHeight - keep.current.height); keep.current = undefined } // older changes arrived above: stay where you were
    else el.scrollTop = el.scrollHeight
  }, [items])

  return (
    <aside className={'rv-hist' + (inline ? ' inline' : '')} aria-label="Edit history">
      <div className="rv-hbody">
        <header><b>History</b>{entries && entries.length > 0 && <small className="mute">{entries.length} change{entries.length === 1 ? '' : 's'}</small>}
          {onClose && <button type="button" className="rv-hclose" onClick={onClose} aria-label="Close history">✕</button>}</header>
        <div className="rv-hlist" ref={box} role="log" aria-live="polite">
          {!live && !sample && <p className="rv-hnote">{appId == null ? 'The edit history shows in the finished app and in Preview.' : 'The edit history shows when a saved record is open.'}</p>}
          {err && <p className="rv-hnote bad">{err}</p>}
          {(live || sample) && !err && !entries && <p className="rv-hnote"><Loading>Loading…</Loading></p>}
          {(live || sample) && entries && entries.length === 0 && <p className="rv-hnote">{older ? 'No changes in the last 30 days.' : 'No changes recorded for this record yet.'}</p>}
          {live && entries && older && (
            <button type="button" className="rv-holder" onClick={loadOlder} disabled={busyOlder}>{busyOlder ? 'Loading…' : 'Show older changes'}</button>
          )}
          {items.map(({ entry: e, head, day }, i) => {
            const name = e.who ?? 'Someone'
            return (
              <div key={e.at + i}>
                {day && <div className="rv-hday"><span>{day}</span></div>}
                <div className={'rv-hmsg' + (head ? '' : ' cont')}>
                  {head ? <span className="rv-hav" style={{ '--h': hueOf(name) } as CSSProperties} aria-hidden="true">{initials(name)}</span> : <span className="rv-hav gap" aria-hidden="true" />}
                  <div className="rv-hcol">
                    {head && <div className="rv-hwho"><b>{name}</b>{e.source === 'nocodb' && <span className="rv-hvia" title="Changed in NocoDB itself, not through this app">via NocoDB</span>}<time dateTime={e.at} title={new Date(e.at).toLocaleString()}>{ago(e.at)}</time></div>}
                    <div className="rv-hbub">
                      {e.action === 'create' && <div className="rv-hnew">Created this record</div>}
                      {e.action === 'note' && <div className="rv-hnew">{e.note ?? 'Changed this record'}</div>}
                      {lines(e).map((l) => (
                        <div key={l.field} className="rv-hline">
                          <span className="rv-hfield">{l.field}</span>
                          <span className="rv-hvals">
                            {l.from !== null || e.action !== 'create' ? (l.from === null ? <em className="rv-hold">empty</em> : <s className="rv-hold">{l.from}</s>) : null}
                            {e.action !== 'create' && <span className="rv-harrow" aria-hidden="true">→</span>}
                            {l.to === null ? <em className="rv-hto">empty</em> : <span className="rv-hto">{l.to}</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        {sample && <footer className="rv-hfoot">Example messages. Real changes show here in the finished app.</footer>}
        {live && (
          <footer className="rv-hfoot">
            {noco?.state === 'ok'
              ? <>Changes made through this app{since ? ` (since ${new Date(since).toLocaleDateString()})` : ''}, plus what NocoDB has recorded.{older ? ' Showing the last 30 days first.' : ''}</>
              : <>Changes made through this app{since ? `, since ${new Date(since).toLocaleDateString()}` : ''}. Edits made directly in the database are not included.{older ? ' Showing the last 30 days first.' : ''}</>}
            {(noco?.state === 'error' || noco?.state === 'unsupported') && <span className="rv-hwarn"> NocoDB’s own history is not shown: {noco.message}</span>}
          </footer>
        )}
      </div>
    </aside>
  )
}
