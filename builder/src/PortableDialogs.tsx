import { useEffect, useMemo, useState } from 'react'
import { findConn, getConnections, isDb, saveApp } from './api'
import type { ConnInfo } from './api'
import { askChoice } from './dialogs'
import { listTables, listViews } from './nocodb'
import { applyMapping, brokenBy, collectRefs, describeLayout, exportFileName, makeExport, parseImport, planMapping, rewriteRefs, workingCopy } from './portable'
import type { ExportedApp, ExportRefs, Mapping, TargetCatalog } from './portable'
import type { AppLayout, AppRow, TableMeta } from './types'

// ---------------------------------------- export ----------------------------------------
/** The layout's references with the names the server knows them by, so another server can match them up again. */
export async function nameRefs(layout: AppLayout): Promise<ExportRefs> {
  const refs = collectRefs(layout)
  const conns = await getConnections().catch(() => [] as ConnInfo[])
  const tables = new Map<string, TableMeta[]>()
  const tablesOf = async (c?: string) => { const k = c ?? ''; if (!tables.has(k)) tables.set(k, await listTables(c).catch(() => [])); return tables.get(k)! }
  const connections = refs.connections.map((c) => { const f = findConn(conns, c.id); return { ...c, name: f?.name, type: f?.type } })
  const tableRefs = await Promise.all(refs.tables.map(async (t) => ({ ...t, title: (await tablesOf(t.connectionId)).find((x) => x.id === t.id)?.title })))
  const views = await Promise.all(refs.views.map(async (v) => ({
    ...v, title: v.tableId ? (await listViews(v.tableId, v.connectionId).catch(() => [])).find((x) => x.id === v.id)?.title : undefined,
  })))
  return { connections, tables: tableRefs, views }
}

/** An old connection id that a connection here is used for (Settings > Connections) leaves as that connection's own id. */
async function withOwnIds(layout: AppLayout): Promise<AppLayout> {
  const conns = await getConnections().catch(() => [] as ConnInfo[])
  return conns.some((c) => c.was?.length) ? rewriteRefs(layout, { connection: (id) => findConn(conns, id)?.id ?? id }) : layout
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Saves one app, or all of them, as a file that can be imported into this or another server. Contains no passwords or tokens. */
export async function exportApps(apps: AppRow[], single = apps.length === 1): Promise<number> {
  let which: 'draft' | 'published' = 'draft'
  if (single && apps[0].draft && apps[0].published !== false) {
    const c = await askChoice({
      title: 'Export which version?', message: `“${apps[0].layout.name}” has unpublished changes.`,
      choices: [{ label: 'Latest work (draft)', value: 'draft', primary: true }, { label: 'Published version', value: 'published' }, { label: 'Cancel', value: 'cancel' }],
    })
    if (!c || c === 'cancel') return 0
    which = c
  }
  const items: ExportedApp[] = []
  for (const a of apps) {
    const layout = await withOwnIds(workingCopy(a, which))
    items.push({ name: layout.name, published: a.published !== false, layout, refs: await nameRefs(layout) })
  }
  const file = makeExport(items)
  download(single ? exportFileName(items[0].name) : exportFileName('all-apps'), JSON.stringify(file, null, 2))
  return items.length
}

// ---------------------------------------- import ----------------------------------------
type Parsed = Extract<ReturnType<typeof parseImport>, { ok: true }>
const MAX_BYTES = 25 * 1024 * 1024
const keyT = (c: string | undefined, t: string) => `${c ?? ''}|${t}`

export async function buildCatalog(): Promise<TargetCatalog> {
  const conns = await getConnections()
  const cat: TargetCatalog = {
    connections: conns.map((c) => ({ id: c.id, name: c.name, kind: isDb(c.type) ? 'database' : 'n8n', type: c.type, isDefault: c.isDefault, was: c.was })),
    tables: {}, views: {},
  }
  await Promise.all([
    listTables().then((t) => { cat.tables[''] = t }).catch(() => { cat.tables[''] = [] }),
    ...conns.filter((c) => isDb(c.type)).map((c) => listTables(c.id).then((t) => { cat.tables[c.id] = t }).catch(() => { cat.tables[c.id] = [] })),
  ])
  return cat
}

export async function addViews(cat: TargetCatalog, refs: ExportRefs, plan: Mapping): Promise<void> {
  await Promise.all(refs.views.map(async (v) => {
    const nc = v.connectionId === undefined ? '' : plan.connections[v.connectionId]
    const nt = v.tableId === undefined ? null : plan.tables[keyT(v.connectionId, v.tableId)]
    if (nc === null || nc === undefined || !nt) return
    const k = `${nc}|${nt}`
    if (!cat.views[k]) cat.views[k] = await listViews(nt, nc || undefined).then((l) => l.map((x) => ({ id: x.id, title: x.title }))).catch(() => [])
  }))
}

const mergeRefs = (parsed: Parsed, picked: number[]): ExportRefs => {
  const out: ExportRefs = { connections: [], tables: [], views: [] }
  const seen = new Set<string>()
  const add = <T,>(list: T[], key: string, v: T) => { if (!seen.has(key)) { seen.add(key); list.push(v) } }
  for (const i of picked) {
    for (const c of parsed.apps[i].refs.connections) add(out.connections, `c|${c.id}`, c)
    for (const t of parsed.apps[i].refs.tables) add(out.tables, `t|${keyT(t.connectionId, t.id)}`, t)
    for (const v of parsed.apps[i].refs.views) add(out.views, `v|${keyT(v.connectionId, v.tableId ?? '')}|${v.id}`, v)
  }
  return out
}

export function ImportDialog({ existing, onClose, onDone }: { existing: string[]; onClose: () => void; onDone: (made: { rowId?: number; name: string }[]) => void }) {
  const [parsed, setParsed] = useState<Parsed>()
  const [err, setErr] = useState('')
  const [fileName, setFileName] = useState('')
  const [pick, setPick] = useState<Record<number, boolean>>({})
  const [names, setNames] = useState<Record<number, string>>({})
  const [cat, setCat] = useState<TargetCatalog>()
  const [fixed, setFixed] = useState<Record<string, string | null>>({})
  const [mapping, setMapping] = useState<Mapping>()
  const [ready, setReady] = useState(false)   // false while the matching for the latest choices is still being worked out: importing would use the old one
  const [busy, setBusy] = useState(false)
  const picked = useMemo(() => (parsed ? parsed.apps.map((_, i) => i).filter((i) => pick[i]) : []), [parsed, pick])
  const refs = useMemo(() => (parsed ? mergeRefs(parsed, picked) : undefined), [parsed, picked])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])

  const choose = async (file?: File) => {
    setErr(''); setParsed(undefined); setMapping(undefined)
    if (!file) return
    setFileName(file.name)
    if (file.size > MAX_BYTES) { setErr('That file is over 25 MB, which is far more than an exported app.'); return }
    const r = parseImport(await file.text())
    if (!r.ok) { setErr(r.error); return }
    setParsed(r)
    setPick(Object.fromEntries(r.apps.map((_, i) => [i, true])))
    setNames(Object.fromEntries(r.apps.map((a, i) => [i, existing.includes(a.name) ? `${a.name} (imported)` : a.name])))
    setFixed({})
  }

  // Work out where each connection, table and view should go on this server. Names are matched, and you can change any choice.
  useEffect(() => {
    setReady(false)
    if (!refs) { setMapping(undefined); return }
    let cancelled = false
    ;(async () => {
      const c = cat ?? await buildCatalog()
      const first = planMapping(refs, c, { connections: fixed })
      await addViews(c, refs, first)
      if (cancelled) return
      setCat({ ...c })
      setMapping(planMapping(refs, c, { connections: fixed }))
      setReady(true)
    })().catch((e) => { if (!cancelled) setErr(String((e as Error).message ?? e)) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, fixed])

  const connName = (id?: string) => (id === undefined ? 'default database' : refs?.connections.find((c) => c.id === id)?.name ?? id)
  const targetsFor = (kind: 'database' | 'n8n') => cat?.connections.filter((c) => c.kind === kind) ?? []
  const tableOptions = (oldConn: string | undefined) => {
    const nc = oldConn === undefined ? '' : mapping?.connections[oldConn]
    return nc === null || nc === undefined ? [] : cat?.tables[nc] ?? []
  }
  const lostConn = (id?: string) => id !== undefined && !!mapping && (mapping.connections[id] ?? null) === null
  // the tables of a connection that is not chosen yet can't be: it is asked for first
  const shownTables = refs?.tables.filter((t) => !lostConn(t.connectionId)) ?? []
  const unresolved = mapping && refs ? refs.connections.filter((c) => lostConn(c.id)).length + shownTables.filter((t) => (mapping.tables[keyT(t.connectionId, t.id)] ?? null) === null).length : 0
  const guessed = Object.keys(mapping?.chosen ?? {}).length
  const broken = useMemo(() => {
    const sum = { elements: 0, pages: 0, connections: {} as Record<string, number> }
    if (parsed && mapping) for (const i of picked) {
      const b = brokenBy(parsed.apps[i].layout, mapping)
      sum.elements += b.elements; sum.pages += b.pages
      for (const [c, n] of Object.entries(b.connections)) sum.connections[c] = (sum.connections[c] ?? 0) + n
    }
    return sum
  }, [parsed, picked, mapping])
  const droppedViews = mapping ? Object.values(mapping.views).filter((x) => x === null).length : 0

  const run = async () => {
    if (!parsed || !mapping) return
    setBusy(true); setErr('')
    try {
      const made: { rowId?: number; name: string }[] = []
      for (const i of picked) {
        const { layout } = applyMapping(parsed.apps[i].layout, mapping)
        const name = (names[i] ?? '').trim() || parsed.apps[i].name
        // Always a new, unpublished app: importing never overwrites an app or puts anything live.
        const row = await saveApp({ layout: { ...layout, name } }, 'draft')
        made.push({ rowId: row.rowId, name })
      }
      onDone(made)
    } catch (e) { setErr(String((e as Error).message ?? e)); setBusy(false) }
  }

  return (
    <div className="dialog-bg" onClick={onClose}>
      <div className="dialog wide" role="dialog" aria-modal="true" aria-label="Import apps" onClick={(e) => e.stopPropagation()}>
        <h3>Import apps</h3>
        <p>Choose a file made with “Export”. Each app is added as a new, unpublished app, and nothing already here is changed.</p>
        <input type="file" accept=".json,application/json" aria-label="Exported app file" onChange={(e) => void choose(e.target.files?.[0])} />
        {err && <div className="banner bad">{err}</div>}
        {parsed && (
          <>
            {parsed.notes.map((n) => <small key={n} className="hint">{n}</small>)}
            <div className="imp-list">
              {parsed.apps.map((a, i) => {
                const d = describeLayout(a.layout)
                return (
                  <div key={i} className="imp-app">
                    <label className="check"><input type="checkbox" checked={!!pick[i]} onChange={(e) => setPick({ ...pick, [i]: e.target.checked })} /><b>{a.name}</b></label>
                    <small>{d.pages} page{d.pages === 1 ? '' : 's'} · {d.elements} element{d.elements === 1 ? '' : 's'}{d.portalPages ? ` · ${d.portalPages} portal page${d.portalPages === 1 ? '' : 's'}` : ''}{a.published ? '' : ' · was not published'}</small>
                    {pick[i] && <input value={names[i] ?? ''} aria-label={`Name for ${a.name}`} onChange={(e) => setNames({ ...names, [i]: e.target.value })} />}
                    {a.newer && <small className="ss-err">Made by a newer builder: everything is kept, but some parts may not show here.</small>}
                    {a.notes.length > 0 && <small className="hint">Tidied up on the way in: {a.notes.join(' ')}</small>}
                  </div>
                )
              })}
            </div>

            {refs && (refs.connections.length > 0 || refs.tables.length > 0) && (
              <details className="sect" open={unresolved > 0 || guessed > 0 || Object.keys(fixed).length > 0}>
                <summary>Connections and tables{unresolved ? ` · ${unresolved} to choose` : guessed ? ' · chosen for you, please check' : ' · matched'}</summary>
                {!mapping ? <small className="hint">Matching…</small> : (
                  <div className="stack">
                    <small className="hint">Tables and connections can have other ids and names on each server, so they are matched by both. Anything left as “keep as is” will show an error in the app until you pick one in the builder.</small>
                    {refs.connections.map((c) => (
                      <label key={c.id} className={lostConn(c.id) ? 'imp-miss' : undefined}>{c.kind === 'n8n' ? 'n8n' : 'Database'}: {c.name ?? c.id}
                        <select value={mapping.connections[c.id] === null ? '__keep' : mapping.connections[c.id] === '' ? '__default' : mapping.connections[c.id] ?? '__keep'}
                          onChange={(e) => setFixed({ ...fixed, [c.id]: e.target.value === '__keep' ? null : e.target.value === '__default' ? '' : e.target.value })}>
                          {c.kind === 'database' && <option value="__default">This server’s default database</option>}
                          {targetsFor(c.kind).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          <option value="__keep">{mapping.connections[c.id] === null ? '— not found here: choose one —' : 'Keep as is (don’t map)'}</option>
                        </select>
                        {mapping.chosen?.[c.id] && <small className="hint">Chosen for you: {mapping.chosen[c.id]}. Change it if that is wrong.</small>}
                        {lostConn(c.id) && <small className="ss-err">{targetsFor(c.kind).length === 0 ? `There is no ${c.kind === 'n8n' ? 'n8n' : 'database'} connection here yet: add one in Settings first.` : 'Choose the connection to use here.'}{broken.connections[c.id] ? ` ${broken.connections[c.id]} element${broken.connections[c.id] === 1 ? ' needs' : 's need'} it.` : ''}</small>}
                      </label>
                    ))}
                    {shownTables.map((t) => {
                      const k = keyT(t.connectionId, t.id)
                      return (
                        <label key={k} className={mapping.tables[k] === null ? 'imp-miss' : undefined}>Table: {t.title ?? t.id} <small className="hint">in {connName(t.connectionId)}</small>
                          <select value={mapping.tables[k] ?? ''} onChange={(e) => setMapping({ ...mapping, tables: { ...mapping.tables, [k]: e.target.value || null } })}>
                            <option value="">{mapping.tables[k] === null ? '— not matched: keep as is —' : 'Keep as is'}</option>
                            {tableOptions(t.connectionId).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                          </select>
                        </label>
                      )
                    })}
                    {droppedViews > 0 && <small className="ss-err">{droppedViews} saved view{droppedViews === 1 ? '' : 's'} could not be matched, so those elements will show every row until you pick a view.</small>}
                  </div>
                )}
              </details>
            )}
          </>
        )}
        {ready && broken.elements > 0 && <div className="banner bad inline" role="alert"><b>{broken.elements} element{broken.elements === 1 ? '' : 's'} on {broken.pages} page{broken.pages === 1 ? '' : 's'} will not work, or only partly.</b> They use a connection or table that was not found here. Choose the ones marked in red above before you import.</div>}
        <div className="dialog-btns">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !parsed || !ready || picked.length === 0} onClick={run}>{busy ? 'Importing…' : `Import ${broken.elements ? 'anyway: ' : ''}${picked.length || ''} app${picked.length === 1 ? '' : 's'}`}</button>
        </div>
        {fileName && !parsed && !err && <small className="hint">Reading {fileName}…</small>}
      </div>
    </div>
  )
}
