// A related list on a page: parent rows (today's sessions), each opening to the rows linked to it (who is coming). The parents
// are read like any other list's rows (LiveBlock); the linked rows are read here, for every parent, so counts and the page's
// search know them before anything is opened.
import { Loading, Skeleton, Spinner } from './Loading'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ConnContext } from './attachments'
import { cellText, showText } from './data'
import { peopleFields, wordsOf } from './card-core'
import { clockText } from './heading-core'
import { sayTotals } from './list-totals'
import type { ListSays } from './list-totals'
import { startLive } from './live'
import { needleOf, pageHit } from './lookup-core'
import { getColumns, getLinked, getSignature } from './nocodb'
import { LiveScopeCtx, PageSearchCtx, PrintCtx } from './page-ctx'
import { cleanPaths, finishRows, loadRelated } from './related-core'
import type { RelatedRow } from './related-core'
import { patched, RelatedEditCtx, RelatedTable, StackedRecord } from './RelatedRecords'
import type { RelatedState } from './RelatedRecords'
import { actionState, opensItself, PAGE_LIST, parentsOf, tooEarly, totalsText } from './relatedlist-core'
import type { Parent } from './relatedlist-core'
import { useTouch } from './touch'
import type { Block, ColumnMeta, NcRecord, RecordItem } from './types'
import './css/lists.css'

type Lists = Record<string, RelatedState>   // by the parent's key
const EMPTY: RelatedState = { rows: [], total: 0, problems: [], truncated: false, loading: true }

export function RelatedListBlock({ block, rows, columns, loading, editor, allowed }: { block: Block; rows: NcRecord[]; columns: ColumnMeta[]; loading: boolean; editor?: boolean; allowed: boolean }) {
  const c = block.config, r = c.related, tableId = block.tableId, conn = useContext(ConnContext)
  const text = useContext(PageSearchCtx).trim(), search = c.pageSearch === false ? '' : text, printing = useContext(PrintCtx), touch = useTouch()
  const pk = columns.find((x) => x.pk)?.title
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(t) }, [])
  const parents = useMemo(() => parentsOf(rows, columns, c, now), [rows, columns, c, now])

  // ---------- the linked rows ----------
  const [lists, setLists] = useState<Lists>({})
  const setup = JSON.stringify(r ?? {}), can = !!r && cleanPaths(r).length > 0 && !!tableId && !!pk
  const keys = pk ? rows.map((x) => x[pk]).filter((k) => k != null) : [], keysKey = JSON.stringify(keys.map(String).sort())
  const run = useRef(0)
  const load = useCallback(async () => {
    if (!can) return
    const mine = ++run.current, todo = [...keys]
    // (one parent at a time in three lines: each asks for its linked rows step by step)
    await Promise.all([0, 1, 2].map(async () => {
      for (let k = todo.shift(); k !== undefined; k = todo.shift()) {
        const id = String(k)
        let got: RelatedState
        try { got = { ...await loadRelated(tableId!, k, { ...r!, limit: 1000 }, { columns: (t) => getColumns(t, conn), linked: (t, col, key, fields) => getLinked(t, col, key, { fields, conn, limit: 1000 }) }), loading: false } }
        catch (e) { got = { ...EMPTY, err: String((e as Error).message ?? e), loading: false } }
        if (run.current !== mine) return
        setLists((l) => ({ ...l, [id]: got }))
      }
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup, keysKey, tableId, conn, can])
  useEffect(() => { void load(); return () => { run.current++ } }, [load])
  // read again when a table on the way changes; what is open and typed stays
  const tables = r ? [...new Set(cleanPaths(r).flatMap((p) => p.map((h) => h.tableId)).filter((t): t is string => !!t))] : []
  const again = useRef(0)
  const liveScope = useContext(LiveScopeCtx)   // (nothing is read while the page is kept in the background)
  useEffect(() => {
    const soon = () => { window.clearTimeout(again.current); again.current = window.setTimeout(() => void load(), 400) }   // several tables often change together
    const stop = startLive(tables.map((t) => ({ id: `${block.id}~${t}`, tableId: t, conn, reload: soon, signature: () => getSignature(t, { conn }) })), c.refreshSec, liveScope)
    return () => { window.clearTimeout(again.current); stop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables.join('|'), conn, c.refreshSec, load])

  /** One parent's list: those of all the rows it stands for, each linked row once. */
  const listOf = (p: Parent): RelatedState => {
    const all = p.keys.map((k) => lists[String(k)] ?? EMPTY)
    if (all.length === 1) return all[0]
    const seen = new Set<string>(), found = all.flatMap((l) => l.rows).filter((x) => { const id = `${x.tableId}|${String(x.key)}`; return !seen.has(id) && !!seen.add(id) })
    return {
      ...finishRows(found, { sort: r?.sort, limit: 1000 }), truncated: all.some((l) => l.truncated), loading: all.some((l) => l.loading), err: all.find((l) => l.err)?.err, problems: [...new Set(all.flatMap((l) => l.problems))],
      ...(all.some((l) => l.counted !== undefined) ? { counted: all.reduce((n, l) => n + (l.counted ?? l.total), 0) } : {}),
    }
  }
  const parentKeyOf = (p: Parent) => (x: RelatedRow) => p.keys.find((k) => lists[String(k)]?.rows.some((y) => y.tableId === x.tableId && y.key === x.key)) ?? p.keys[0]
  const onRow = (p: Parent) => (x: RelatedRow, n: NcRecord) => setLists((l) => ({ ...l, ...Object.fromEntries(p.keys.map(String).filter((k) => l[k]).map((k) => [k, { ...l[k], rows: patched(l[k].rows, x, n) }])) }))

  // ---------- open and closed ----------
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set()), once = useRef(new Set<string>())
  const self = opensItself(parents, c.open), selfKey = self.join('\n')
  useEffect(() => {
    // each opens by itself once: whoever closes it finds it closed, and it stays open when the next one's turn comes
    const fresh = self.filter((id) => !once.current.has(id))
    if (!fresh.length) return
    fresh.forEach((id) => once.current.add(id))
    setOpen((o) => new Set([...o, ...fresh]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfKey])
  const [folded, setFolded] = useState<{ search: string; ids: ReadonlySet<string> }>({ search: '', ids: new Set() })   // closed by hand while a search has them open
  const [record, setRecord] = useState<unknown>()

  // ---------- what the list says about itself ----------
  const numbersOf = (p: Parent) => {
    const list = listOf(p), count = list.counted ?? list.total, done = r?.action ? actionState(r.action, list.rows.map((x) => x.row)).done : 0
    return { count, done, missing: Math.max(0, count - list.total), lost: !!list.err || list.problems.length > 0, loading: list.loading }
  }
  const says: ListSays | undefined = (() => {
    if (!can || (loading && !rows.length)) return undefined
    const each = parents.map(numbersOf), sum = (k: 'count' | 'done' | 'missing') => each.reduce((n, x) => n + x[k], 0)
    if (each.some((x) => x.lost)) return 'bad'
    if (each.some((x) => x.loading)) return undefined
    const starts = parents.flatMap((p) => (p.start !== undefined && p.start > now ? [p.start] : [])), next = starts.length ? new Date(Math.min(...starts)) : undefined
    return { count: sum('count'), lists: parents.length, done: sum('done'), left: sum('count') - sum('done'), missing: sum('missing'), ...(next && next.toDateString() === new Date(now).toDateString() ? { next: clockText(next.getHours() * 60 + next.getMinutes()) } : {}) }
  })()
  useEffect(() => { sayTotals(block.id, says) })
  useEffect(() => () => sayTotals(block.id, undefined), [block.id])

  if (!r || !cleanPaths(r).length) return <div className="empty">Choose the link fields to follow under “Rows under each one” in the settings →</div>
  if (!r.fields?.length && !r.people?.title) return <div className="empty">Choose the columns to show under “Rows under each one” in the settings →</div>
  if (loading && !rows.length) return <Skeleton kind="list" />
  if (!rows.length) return <div className="empty">{c.emptyState?.trim() || 'Nothing here.'}</div>

  const split = !!c.headLead?.trim()
  const look = [...new Set([...(r.fields ?? []), ...peopleFields(r.people), ...(r.searchFields ?? []), ...(r.groupBy ? [r.groupBy] : [])])]
  const cards = parents.flatMap((p) => {
    const list = listOf(p), line = (c.lineFields ?? []).map((f) => ({ f, t: showText(p.rows.map((x) => x[f]).find((v) => cellText(v).trim()) ?? '', columns.find((x) => x.title === f)) })).filter((x) => x.t)
    if (!needleOf(search)) return [{ p, list, line, hit: false }]
    if (pageHit([p.title, ...line.map((x) => x.t)], search)) return [{ p, list, line, hit: false }]
    const rs = list.rows.filter((x) => pageHit(look.map((f) => `${cellText(x.row[f])}\n${showText(x.row[f], x.cols.find((k) => k.title === f))}`), search))
    // one person found brings the rest of their booking along
    const groupOf = (x: RelatedRow) => (r.groupBy ? cellText(x.row[r.groupBy]).trim().toLowerCase() : ''), found = new Set(rs), groups = new Set(rs.map(groupOf))
    const show = list.rows.filter((x) => found.has(x) || (!!groupOf(x) && groups.has(groupOf(x))))
    return rs.length ? [{ p, list: { ...list, rows: show, total: rs.length }, line, hit: true }] : []
  })
  const reading = parents.some((p) => listOf(p).loading), item: RecordItem = { id: PAGE_LIST, kind: 'related', related: { ...r, title: undefined, showCount: undefined } } as RecordItem
  const isOpen = (id: string, hit: boolean) => printing || (hit ? !(folded.search === search && folded.ids.has(id)) : open.has(id))
  const flip = (id: string, hit: boolean) => {
    const set = (s: ReadonlySet<string>) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }
    if (hit) setFolded((f) => ({ search, ids: set(f.search === search ? f.ids : new Set()) })); else setOpen(set)
  }
  return (
    <RelatedEditCtx.Provider value={{ blockId: block.id, allowed: allowed && !editor }}>
      <div className="rl">
        {search && !cards.length && <div className="empty" role="status">{reading ? <Loading inline>Looking…</Loading> : 'Nothing here matches the search.'}</div>}
        {cards.map(({ p, list, line, hit }) => {
          const on = isOpen(p.id, hit), bad = !!list.err || list.problems.length > 0
          const known = !list.loading && !bad, count = hit ? list.total : list.counted ?? list.total, n = list.loading ? <Spinner /> : bad ? '?' : count.toLocaleString()
          const room = c.placesField && !hit ? Number(p.rows.map((x) => x[c.placesField!]).find((v) => Number(v) > 0) ?? 0) : 0
          const own = numbersOf(p), said = known && !hit && r.action && own.count > 0 ? (r.action.progress?.trim() || '{done} of {count} done').replace(/\{done\}/g, own.done.toLocaleString()).replace(/\{count\}/g, own.count.toLocaleString()).replace(/\{left\}/g, (own.count - own.done).toLocaleString()) : ''
          return (
            <section key={p.id} className={'rl-item' + (split ? ' split' : '') + (p.over ? ' over' : p.now ? ' now' : '') + (on ? ' on' : '')}>
              <div className="rl-head">
                {split ? <button type="button" className="rl-toggle rl-three" aria-expanded={on} onClick={(e) => { e.stopPropagation(); flip(p.id, hit) }}>
                  <span className="rl-lead"><b>{wordsOf(c.headLead, '', p.rows, columns, '–')}</b><small>{[wordsOf(c.headSub, '', p.rows, columns), p.over && 'finished'].filter(Boolean).join(' · ')}</small>{p.now && <span className="rl-now">On now</span>}</span>
                  <span className="rl-mid"><b>{p.title}</b>{line.length > 0 && <small>{line.map((x) => x.t).join(' · ')}</small>}</span>
                  <span className="rl-num"><span><b>{n}</b>{c.countLabel ? ` ${c.countLabel}` : ''}{room > 0 ? ` of ${room.toLocaleString()}` : ''}{hit ? ' found' : ''}</span>
                    {said && <small className={own.done >= own.count ? 'all' : undefined}>{said}</small>}
                    {room > 0 && known && <span className={'rl-bar' + (count > room ? ' over' : '')} aria-hidden="true"><i style={{ width: `${Math.min(100, (count / room) * 100)}%` }} /></span>}</span>
                </button>
                : <button type="button" className="rl-toggle" aria-expanded={on} onClick={(e) => { e.stopPropagation(); flip(p.id, hit) }}>
                  <span className="group-chev" aria-hidden="true">▾</span><b>{p.title}</b>
                  <span className="rl-count">{n}{room > 0 ? ` of ${room.toLocaleString()}` : ''}{c.countLabel ? ` ${c.countLabel}` : ''}{hit ? ' found' : ''}</span>
                  {room > 0 && known && <span className={'rl-bar' + (count > room ? ' over' : '')} aria-hidden="true"><i style={{ width: `${Math.min(100, (count / room) * 100)}%` }} /></span>}
                  {said && <span className={'rl-done' + (own.done >= own.count ? ' all' : '')}>{said}</span>}
                  {p.now && <span className="rl-now">On now</span>}
                  {p.over && <span className="rl-over">Finished</span>}
                </button>}
                {p.keys.length === 1 && !editor && <button type="button" className="row-open rl-open" title="Open this record" aria-label={`Open ${p.title}`} onClick={(e) => { e.stopPropagation(); setRecord(p.keys[0]) }}>{touch ? '›' : '⤢'}</button>}
              </div>
              {!split && line.length > 0 && <p className="rl-line">{line.map((x) => <span key={x.f}><small>{x.f}</small> {x.t}</span>)}</p>}
              {on && known && !hit && own.missing > 0 && c.gapNote?.trim() && <p className="rl-gap">⚠ {totalsText(c.gapNote, { count: own.count, lists: 1, done: own.done, left: own.count - own.done, missing: own.missing })}</p>}
              {on && <RelatedTable bare it={item} state={list} which={p.id} parentKeyOf={parentKeyOf(p)} onRow={onRow(p)} block={block} preview={editor} spread={printing || hit}
                early={!!r.action?.notBefore && p.rows.some((x) => tooEarly(x[r.action!.notBefore!], now))} />}
            </section>
          )
        })}
      </div>
      {record !== undefined && tableId && <StackedRecord tableId={tableId} recordKey={record} viewId={c.recordViewId} onClose={() => setRecord(undefined)} />}
    </RelatedEditCtx.Provider>
  )
}
