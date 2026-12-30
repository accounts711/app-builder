import { PopupViewsCtx } from './RelatedRecords'
import { ChartsCtx, FieldMapCtx } from './timechart-ctx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Toasts } from './Actions'
import { loadApps, saveApp } from './api'
import { AppFrame, DEFAULT_COLOR, DEFAULT_ICON, useAppTheme } from './AppFrame'
import { askChoice, askConfirm, askText } from './dialogs'
import { AccessMenu, AppAccessMenu, ElementMenu, IdentityPicker, TemplateMenu } from './chrome'
import { uid } from './data'
import { DateRangeCtx, usePageDates } from './daterange-ctx'
import { DateRangeBar } from './DateRangeBar'
import { PageToolsMenu } from './ListInspector'
import { DateRangeMenu } from './DateScopeInspector'
import { newBlock } from './elements'
import { AddPartDialog, DuplicateDialog, PageMenu, sharePart } from './PagePart'
import { putPart } from './part-core'
import { LAYOUT_VERSION } from './portable'
import { Inspector } from './Inspector'
import { PortalFrame } from './PortalFrame'
import { PortalInspector } from './PortalInspector'
import { sendsRowsOf } from './grid-fields'
import { LiveBlock } from './LiveBlock'
import { ColumnOf } from './ColumnOf'
import { columnsOf, dropBlock, moveBlock, removeBlock } from './page-layout-core'
import { cleanGroup, groupKey, groupNames, moveGroup, movePage, navItems, placePage, renameGroup } from './nav-core'
import { notify } from './n8n'
import { SensitiveField, SensitiveMenu } from './Sensitive'
import { pageSensitive, sectionRenamed, sectionSensitive, setSectionSensitive } from './sensitive-core'
import { NavGroup, useFolded } from './NavGroup'
import { getColumns, listTables, listViews } from './nocodb'
import { go, Link } from './router'
import type { ActionButton, AppRow, Block, BlockType, ColumnMeta, NcRecord, Page, PopupView, PortalConfig, SaveMode, TableMeta, ViewMeta } from './types'

const newApp = (): AppRow => ({
  layout: { version: LAYOUT_VERSION, name: 'Untitled app', color: DEFAULT_COLOR, icon: DEFAULT_ICON, pages: [{ id: uid(), name: 'Home', blocks: [] }] },
})

export function Builder({ appId }: { appId: number | 'new' }) {
  const [tables, setTables] = useState<TableMeta[]>([])
  const [app, setApp] = useState<AppRow>(newApp())
  const [pageId, setPageId] = useState(app.layout.pages[0].id)
  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const [selId, setSelId] = useState<string>()
  const [selCols, setSelCols] = useState<ColumnMeta[]>([])
  const [selViews, setSelViews] = useState<ViewMeta[]>([])
  const [dragId, setDragId] = useState<string>()
  const [partDialog, setPartDialog] = useState<'duplicate' | 'add'>()
  // a page being dragged in the side bar, and where it would land (a page it goes in front of, a section's heading, or the top level)
  const [navDrag, setNavDrag] = useState<string>()
  const [navOver, setNavOver] = useState<string>()
  const [status, setStatus] = useState('Loading…')
  // "Unsaved changes" means the layout differs from what was last loaded or saved, so an edit that changes nothing (a box
  // re-saving the same value when it loses focus, ↑ on the first element) does not count.
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(app.layout))
  const layoutJson = useMemo(() => JSON.stringify(app.layout), [app.layout])
  const dirty = layoutJson !== savedJson
  const [loaded, setLoaded] = useState(false)
  const [upgrade, setUpgrade] = useState<AppRow['upgrade']>()   // what was repaired or is newer than this builder, for the banner
  const [reloadKey, setReloadKey] = useState(0)          // bumps to reload a portal page's frame
  const [blocked, setBlocked] = useState<string[]>([])  // workflows a portal page tried to call but may not
  /** What the server holds: is the app live, and is there a saved draft that isn't live yet? */
  const [meta, setMeta] = useState({ published: false, hasDraft: false })
  const rowsRef = useRef<Record<string, NcRecord[] | null>>({})
  const onRows = useCallback((id: string, r: NcRecord[] | null) => { rowsRef.current[id] = r }, [])
  const getRows = useCallback((id: string) => (id in rowsRef.current ? rowsRef.current[id] : []), [])

  useEffect(() => {
    // A missing database connection must not block the builder: portal pages only need n8n.
    Promise.all([listTables().catch(() => [] as TableMeta[]), loadApps()])
      .then(([t, a]) => {
        setTables(t)
        if (appId !== 'new') {
          const f = a.find((x) => x.rowId === appId)
          if (!f) { setStatus('⚠ App not found'); return }
          // Work on the draft if there is one, otherwise on the published version.
          const working = f.draft ?? f.layout
          setApp({ rowId: f.rowId, layout: working }); setPageId(working.pages[0]?.id)
          setSavedJson(JSON.stringify(working))
          setMeta({ published: f.published !== false, hasDraft: !!f.draft })
          setUpgrade(f.upgrade)
        }
        setLoaded(true)
        setStatus('')
      })
      .catch((e) => setStatus('⚠ ' + String(e.message ?? e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!dirty) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    addEventListener('beforeunload', f)
    return () => removeEventListener('beforeunload', f)
  }, [dirty])

  const page = app.layout.pages.find((p) => p.id === pageId) ?? app.layout.pages[0]
  const sel = page?.blocks.find((b) => b.id === selId)
  const popupViews = app.layout.popupViews ?? []
  const hasDates = !!page?.dateRange?.enabled
  const dates = usePageDates(page, false)   // tried out on the canvas in memory: the builder's own address is left alone
  const [isFolded, toggleFold] = useFolded('edit-' + String(app.rowId ?? 'new'), cleanGroup(page?.group))

  useEffect(() => {
    // Clear first and ignore late answers, so a panel never shows the previous element's columns while the new ones load.
    let live = true
    setSelCols([]); setSelViews([])
    if (sel?.tableId) {
      getColumns(sel.tableId, sel.connectionId).then((c) => live && setSelCols(c)).catch(() => {})
      listViews(sel.tableId, sel.connectionId).then((v) => live && setSelViews(v)).catch(() => {})
    }
    return () => { live = false }
  }, [sel?.tableId, sel?.connectionId])
  useEffect(() => setDragId(undefined), [pageId])

  const edit = (fn: (pages: Page[]) => Page[]) => {
    setApp((a) => ({ ...a, layout: { ...a.layout, pages: fn(a.layout.pages) } }))
  }
  const changeLayout = (fn: (l: AppRow['layout']) => AppRow['layout']) => setApp((a) => ({ ...a, layout: fn(a.layout) }))
  /** A page went to another section. If its old section was what asked for a PIN, say so: it no longer does. */
  const place = (id: string, to: { group?: string; before?: string }) => {
    const p = app.layout.pages.find((x) => x.id === id), pages = placePage(app.layout.pages, id, to), now = pages.find((x) => x.id === id)
    edit(() => pages)
    if (p && now && pageSensitive(app.layout, p) && !pageSensitive(app.layout, now)) notify(`“${p.name}” left the section “${cleanGroup(p.group)}”, so it does not ask for a PIN any more.`, 'error')
  }
  const editLayout = (p: Partial<AppRow['layout']>) => setApp((a) => ({ ...a, layout: { ...a.layout, ...p } }))
  const editBlocks = (fn: (b: Block[]) => Block[]) =>
    edit((ps) => ps.map((p) => (p.id === page.id ? { ...p, blocks: fn(p.blocks) } : p)))
  const setViews = (v: PopupView[]) => editLayout({ popupViews: v })
  /**
   * A shared popup layout carries copies of the buttons it places. When the element (or a record review / calendar table of it)
   * that owns a button changes or deletes it in its "Buttons" section, the copy follows, so every element that opens the layout
   * shows the same button. Reads the newest layout (a popup layout save may have just updated the same view).
   */
  const syncViewButtons = (before: Block | undefined, after: Block) => {
    if (!before) return
    type Owner = { id: string; recordViewId?: string; actions?: ActionButton[] }
    const owners = (b: Block): Owner[] => [
      { id: '', recordViewId: b.config.recordViewId, actions: b.config.actions },
      ...(b.config.review?.sources ?? []), ...(b.config.calendar?.sources ?? []),
    ]
    const was = new Map(owners(before).map((o) => [o.id, o]))
    const pairs = owners(after).filter((o) => o.recordViewId && was.has(o.id)).map((o) => ({ view: o.recordViewId!, before: was.get(o.id)!.actions ?? [], after: o.actions ?? [] }))
    if (!pairs.length) return
    setApp((a) => {
      let views = a.layout.popupViews ?? []
      for (const p of pairs) {
        const v = views.find((x) => x.id === p.view)
        if (!v?.actions?.length) continue
        const now = new Map(p.after.map((x) => [x.id, x]))
        const gone = new Set(p.before.map((x) => x.id).filter((id) => !now.has(id)))
        const actions = v.actions.filter((x) => !gone.has(x.id)).map((x) => now.get(x.id) ?? x)
        if (JSON.stringify(actions) !== JSON.stringify(v.actions)) views = views.map((x) => (x.id === v.id ? { ...x, actions } : x))
      }
      return views === (a.layout.popupViews ?? []) ? a : { ...a, layout: { ...a.layout, popupViews: views } }
    })
  }

  const add = (type: BlockType) => {
    const b = newBlock(type, tables[0]?.id, hasDates)
    editBlocks((bs) => [...bs, b]); setSelId(b.id)
  }
  const move = (id: string, d: -1 | 1) => editBlocks((bs) => moveBlock(bs, id, d))
  const addPage = (name: string, blocks: Block[], portal?: PortalConfig) => {
    const p: Page = { id: uid(), name, blocks, ...(portal ? { portal } : {}) }
    edit((ps) => [...ps, p]); setPageId(p.id); setSelId(undefined)
  }
  /** The ⇄ button on a page in the side bar: pick a section (or none, or a new one); the page goes to its end. */
  const moveToSection = async (p: Page) => {
    const mine = groupKey(p)
    const others = groupNames(app.layout.pages).filter((n) => n.toLowerCase() !== mine)
    const choices = [
      ...others.map((n, i) => ({ label: n, value: 's' + i })),
      ...(mine ? [{ label: 'No section', value: 'none' }] : []),
      { label: 'New section…', value: 'new' },
      { label: 'Cancel', value: 'cancel' },
    ]
    const pick = await askChoice({ title: `Move “${p.name}”`, message: mine ? `It is in “${cleanGroup(p.group)}” now. Move it to:` : 'Move it into a section:', choices })
    if (!pick || pick === 'cancel') return
    let to: string | undefined
    if (pick === 'new') { to = await askText('Name of the new section:', '', { title: 'New section', ok: 'Move' }); if (!to) return }
    else if (pick !== 'none') to = others[Number(pick.slice(1))]
    place(p.id, { group: to })
  }

  const deletePage = async (p: Page) => {
    if (app.layout.pages.length < 2) return
    if (p.blocks.length && !(await askConfirm(`Delete the page “${p.name}” and its ${p.blocks.length} element(s)?`, { title: 'Delete page', ok: 'Delete', danger: true }))) return
    const rest = app.layout.pages.filter((x) => x.id !== p.id)
    edit(() => rest)
    if (p.id === page.id) { setPageId(rest[0].id); setSelId(undefined) }
  }

  const saving = useRef(false)   // one save at a time: a second click on a new app would otherwise create a second app
  const save = async (how: SaveMode): Promise<boolean> => {
    if (saving.current) return false
    saving.current = true
    setStatus(how === 'publish' ? 'Publishing…' : 'Saving…')
    try {
      const saved = await saveApp(app, how)
      setMeta({ published: saved.published !== false, hasDraft: !!saved.draft })
      // Keep the working copy on screen; after discarding, go back to the published version.
      // (functional, so changes made while the save was on its way stay on screen, and show as unsaved)
      setApp((a) => (how === 'discard' ? { rowId: saved.rowId, layout: saved.layout } : { ...a, rowId: saved.rowId }))
      if (how === 'discard') setPageId(saved.layout.pages[0]?.id)
      setSavedJson(JSON.stringify(how === 'discard' ? saved.layout : app.layout))
      setReloadKey((k) => k + 1)
      setStatus(how === 'publish' ? 'Published' : how === 'discard' ? 'Draft discarded' : 'Draft saved')
      if (appId === 'new' && saved.rowId != null) go(`/edit/${saved.rowId}`, true)
      return true
    } catch (e) { setStatus('⚠ ' + String((e as Error).message)); return false }
    finally { saving.current = false }
  }
  const publish = async () => {
    const ok = await askConfirm(
      meta.published ? 'Everyone with access will see this version straight away.' : 'This makes the app available to the people you have given access to.',
      { title: 'Publish changes', ok: 'Publish' })
    if (ok) await save('publish')
  }
  const discardDraft = async () => {
    const ok = await askConfirm('Throw away your saved draft and go back to the published version? This cannot be undone.', { title: 'Discard draft', ok: 'Discard draft', danger: true })
    if (ok) await save('discard')
  }
  /** Asks what to do with unsaved changes before leaving this screen. */
  const leave = async (): Promise<boolean> => {
    if (!dirty) return true
    const c = await askChoice({
      title: 'Unsaved changes', message: 'You have changes that are not saved yet. Saving keeps them as a draft; nothing goes live until you publish.',
      choices: [{ label: 'Save draft and leave', value: 'save', primary: true }, { label: 'Leave without saving', value: 'discard', danger: true }, { label: 'Stay here', value: 'stay' }],
    })
    if (c === 'save') return save('draft')
    return c === 'discard'
  }
  const state = !meta.published ? 'unpublished' : dirty || meta.hasDraft ? 'changes' : 'live'
  const stateLabel = { unpublished: 'Not published', changes: 'Unpublished changes', live: 'Published' }[state]
  const color = app.layout.color || DEFAULT_COLOR
  const canvas = app.layout.pages.find((p) => p.id === page?.id)
  const charts = useMemo(() => ({ colours: app.layout.departmentColours, blocks: canvas?.blocks, pageId: canvas?.id }), [app.layout.departmentColours, canvas])
  const themed = useAppTheme(app.layout)   // the Edit canvas follows the app's theme too, so colours and fonts are seen while designing

  return (
    <PopupViewsCtx.Provider value={app.layout.popupViews ?? []}><FieldMapCtx.Provider value={app.layout.fieldMap}><ChartsCtx.Provider value={charts}><div className="designer-wrap">
      <header className="designbar">
        <Link to="/" className="backlink" onNavigate={leave}>← Apps</Link>
        <strong className="dname">{app.layout.name}</strong>
        <div className="seg">
          <button className={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')}>Edit</button>
          <button className={mode === 'preview' ? 'on' : ''} onClick={() => { setMode('preview'); setSelId(undefined) }}>Preview</button>
        </div>
        <span className={'status' + (status.startsWith('⚠') ? ' bad' : '')}>{status}{dirty ? (status ? ' · ' : '') + 'Unsaved changes' : ''}</span>
        {loaded && <span className={'pubchip ' + state} title={state === 'live' ? 'Everyone with access sees this version' : state === 'changes' ? 'People still see the last published version' : 'Only admins can see this app until you publish it'}>{stateLabel}</span>}
        {loaded && <AppAccessMenu access={app.layout.access} onChange={(access) => editLayout({ access })} />}
        {app.rowId != null && (
          <Link to={`/app/${app.rowId}`} className="btn" onNavigate={leave}>Open app ↗</Link>
        )}
        {meta.hasDraft && <button onClick={discardDraft} disabled={!loaded}>Discard draft</button>}
        <button onClick={() => save('draft')} disabled={!loaded || !dirty}>Save draft</button>
        <button className="primary" onClick={publish} disabled={!loaded || (!dirty && meta.published && !meta.hasDraft)}>Publish</button>
      </header>

      {upgrade?.newer && (
        <div className="banner bad">
          This app was saved by a newer version of the builder (format {app.layout.version}; this one understands up to {LAYOUT_VERSION}).
          Everything is kept exactly as it is, and parts this version doesn’t know are shown as placeholders. It is safest to edit it in the newer version.
        </div>
      )}
      {!upgrade?.newer && upgrade && upgrade.notes.length > 0 && (
        <div className="banner">
          <details>
            <summary>This was an older design and has been tidied up ({upgrade.notes.length} thing{upgrade.notes.length === 1 ? '' : 's'}). The tidy-up is saved the next time you save.</summary>
            <ul>{upgrade.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        </div>
      )}
      {mode === 'preview' ? (
        <div className="designer preview">
          <AppFrame layout={app.layout} pageId={page.id} onPage={setPageId} appId={app.rowId} role="editor" draft />
        </div>
      ) : (
        <div className="designer">
          <nav className={'appnav editing ' + themed.className} style={{ ['--iface' as string]: color, ...themed.style }}>
            <div className="nav-head">
              <IdentityPicker color={color} icon={app.layout.icon || DEFAULT_ICON} image={app.layout.iconImage} plain={app.layout.iconPlain} idleMinutes={app.layout.idleMinutes} theme={app.layout.theme} onTheme={(theme) => editLayout({ theme })} onChange={(p) => editLayout(p)} />
              <input className="nameinput" value={app.layout.name} onChange={(e) => editLayout({ name: e.target.value })} aria-label="Interface name" />
            </div>
            <div className="nav-pages" onDragEnd={() => { setNavDrag(undefined); setNavOver(undefined) }}>
              {navItems(app.layout.pages).map((it, idx, all) => {
                // dropping a dragged page here: `over` marks the spot, `to` says where it goes
                const dropOn = (over: string, to: { group?: string; before?: string }) => ({
                  onDragOver: (e: React.DragEvent) => { if (!navDrag || to.before === navDrag) return; e.preventDefault(); e.stopPropagation(); if (navOver !== over) setNavOver(over) },
                  onDragLeave: () => setNavOver((o) => (o === over ? undefined : o)),
                  onDrop: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); const id = navDrag; setNavDrag(undefined); setNavOver(undefined); if (id) place(id, to) },
                })
                const row = (p: Page, i: number, list: Page[]) => (
                  <div key={p.id} className={'navitem' + (p.id === page.id ? ' on' : '') + (navOver === 'p:' + p.id ? ' drop-before' : '') + (navDrag === p.id ? ' dragging' : '')}
                    draggable
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.name); setNavDrag(p.id) }}
                    {...dropOn('p:' + p.id, { group: p.group, before: p.id })}
                    onClick={() => { setPageId(p.id); setSelId(undefined) }}>
                    <span className="navname">{p.name}</span>
                    {p.portal && <span className="navlock" title="Portal page: your own HTML">🌐</span>}
                    {p.roles && <span className="navlock" title="Restricted page">🔒</span>}
                    {pageSensitive(app.layout, p) && <span className="navlock" title="Sensitive: asks for a PIN every time">🔐</span>}
                    <span className="navmove">
                      <button title="Move to another section" aria-label={`Move ${p.name} to another section`} onClick={(e) => { e.stopPropagation(); void moveToSection(p) }}>⇄</button>
                      {list.length > 1 && <>
                        <button disabled={i === 0} title="Move up" aria-label={`Move ${p.name} up`} onClick={(e) => { e.stopPropagation(); edit((ps) => movePage(ps, p.id, -1)) }}>↑</button>
                        <button disabled={i === list.length - 1} title="Move down" aria-label={`Move ${p.name} down`} onClick={(e) => { e.stopPropagation(); edit((ps) => movePage(ps, p.id, 1)) }}>↓</button>
                      </>}
                    </span>
                    {app.layout.pages.length > 1 && (
                      <button className="navdel" title="Delete page" onClick={(e) => { e.stopPropagation(); deletePage(p) }}>✕</button>
                    )}
                  </div>
                )
                if (it.kind === 'page') {
                  const top = all.filter((x) => x.kind === 'page').map((x) => (x as { page: Page }).page)
                  return row(it.page, top.indexOf(it.page), top)
                }
                return (
                  <NavGroup key={'g:' + it.name.toLowerCase()} name={it.name} count={it.pages.length} folded={isFolded(it.name)} onToggle={() => toggleFold(it.name)}
                    dropping={navOver === 'g:' + it.name.toLowerCase()} headDrop={dropOn('g:' + it.name.toLowerCase(), { group: it.name })}
                    tools={(
                      <>
                      {sectionSensitive(app.layout, it.name) && <span className="navlock" title="Sensitive: every page in it asks for a PIN">🔐</span>}
                      <span className="navmove">
                        <button title={sectionSensitive(app.layout, it.name) ? 'Stop asking for a PIN on the pages in this section' : 'Ask for a PIN on every page in this section'} aria-pressed={sectionSensitive(app.layout, it.name)} aria-label={`Ask for a PIN on every page in ${it.name}`}
                          onClick={(e) => { e.stopPropagation(); changeLayout((l) => setSectionSensitive(l, it.name, !sectionSensitive(l, it.name))) }}>{sectionSensitive(app.layout, it.name) ? '🔓' : '🔐'}</button>
                        <button title="Rename this section" aria-label={`Rename section ${it.name}`} onClick={async (e) => {
                          e.stopPropagation()
                          const to = await askText('New name for this section (empty takes its pages out of it):', it.name, { title: 'Rename section', ok: 'Rename' })
                          if (to !== undefined) changeLayout((l) => { const kept = sectionRenamed(l, it.name, cleanGroup(to)); return { ...kept, pages: renameGroup(kept.pages, it.name, to) } })
                        }}>✎</button>
                        <button disabled={idx === 0} title="Move section up" aria-label={`Move section ${it.name} up`} onClick={(e) => { e.stopPropagation(); edit((ps) => moveGroup(ps, it.name, -1)) }}>↑</button>
                        <button disabled={idx === all.length - 1} title="Move section down" aria-label={`Move section ${it.name} down`} onClick={(e) => { e.stopPropagation(); edit((ps) => moveGroup(ps, it.name, 1)) }}>↓</button>
                      </span>
                      </>
                    )}>
                    {it.pages.map((p, i) => row(p, i, it.pages))}
                  </NavGroup>
                )
              })}
              {(() => {
                // while a page from a section is dragged: a spot to drop it out of its section (onto the top level)
                const from = navDrag ? app.layout.pages.find((x) => x.id === navDrag) : undefined
                if (!from || !groupKey(from)) return null
                const over = navOver === 'top'
                return (
                  <div className={'nav-drop-top' + (over ? ' over' : '')}
                    onDragOver={(e) => { e.preventDefault(); if (!over) setNavOver('top') }}
                    onDragLeave={() => setNavOver((o) => (o === 'top' ? undefined : o))}
                    onDrop={(e) => { e.preventDefault(); setNavDrag(undefined); setNavOver(undefined); place(from.id, {}) }}>
                    Drop here to take it out of “{cleanGroup(from.group)}”
                  </div>
                )
              })()}
              <TemplateMenu tables={tables} onPick={addPage} />
            </div>
            <div className="nav-foot">
              <h2>Saved popup views</h2>
              {popupViews.length === 0 && <small className="hint">None yet. In a block's “Record popup layout”, choose “Save as reusable view”.</small>}
              {popupViews.map((v) => <div key={v.id} className="viewchip">{v.name}</div>)}
            </div>
          </nav>

          <main className={'frame-main ' + themed.className} style={themed.style} onClick={() => setSelId(undefined)}>
            <header className="page-head">
              <input className="pagetitle" value={page.name} aria-label="Page name"
                onChange={(e) => edit((ps) => ps.map((x) => (x.id === page.id ? { ...x, name: e.target.value } : x)))} />
              <SectionField value={page.group} names={groupNames(app.layout.pages)} onCommit={(name) => place(page.id, { group: name })} />
              {!page.portal && <DateRangeMenu key={page.id} page={page} onBlocks={editBlocks}
                onChange={(d) => edit((ps) => ps.map((x) => { if (x.id !== page.id) return x; const { dateRange: _was, ...rest } = x; return d ? { ...rest, dateRange: d } : rest }))} />}
              {!page.portal && <PageToolsMenu key={'t' + page.id} page={page} onChange={(p) => edit((ps) => ps.map((x) => { if (x.id !== page.id) return x; const n = { ...x, ...p }; for (const k of ['search', 'print', 'oneRow'] as const) if (n[k] === undefined) delete n[k]; return n }))} />}
              <PageMenu layout={app.layout} page={page} onDuplicate={() => setPartDialog('duplicate')} onAdd={() => setPartDialog('add')} />
              <SensitiveMenu layout={app.layout} page={page} tables={tables} onSection={(yes) => changeLayout((l) => setSectionSensitive(l, page.group ?? '', yes))}
                onPage={(yes) => edit((ps) => ps.map((x) => { if (x.id !== page.id) return x; const { sensitive: _was, ...rest } = x; return yes ? { ...rest, sensitive: true } : rest }))} />
              <AccessMenu roles={page.roles} onChange={(roles) => edit((ps) => ps.map((x) => (x.id === page.id ? { ...x, roles } : x)))} />
            </header>
            {page.portal ? (
              <div className="portal-canvas">
                <PortalFrame appId={app.rowId} page={page} draft reloadKey={reloadKey} onBlocked={(p) => setBlocked((l) => (l.includes(p) ? l : [...l, p]))} />
              </div>
            ) : (
              <DateRangeCtx.Provider value={dates}>
              <DateRangeBar range={page.dateRange} />
              <div className="view-canvas editing" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setDragId(undefined) }}>
                {page.blocks.length === 0 && <div className="empty big">This page is empty.<br />Use “+ Add element” at the bottom left to start.</div>}
                {columnsOf(page.blocks).map((col) => <ColumnOf key={col[0].id} blocks={col}>{col.map((b) => (
                  <LiveBlock key={b.id} block={b} pageName={page.name} popupViews={popupViews} onRows={onRows} getRows={getRows} sent={sendsRowsOf(app.layout.pages.flatMap((p) => p.blocks ?? []), b.id)}
                    edit={{
                      selected: b.id === selId,
                      onSelect: () => setSelId(b.id),
                      onMove: (d) => move(b.id, d),
                      onDragStart: () => setDragId(b.id),
                      onDragEnd: () => setDragId(undefined),
                      dropTarget: !!dragId && dragId !== b.id,
                      // only an element dragged by its header on this page moves; other drops (a picture, text, a file) do nothing.
                      // On another element's left or right edge it goes beside it (sharing its row); on its top or bottom half, into a row
                      // of its own above or below that row (page-layout-core.ts).
                      onDropOn: (side) => {
                        const id = dragId
                        setDragId(undefined)
                        if (!id || id === b.id) return
                        editBlocks((bs) => dropBlock(bs, id, b.id, side))
                      },
                      onDelete: () => { editBlocks((bs) => removeBlock(bs, b.id)); setSelId(undefined) },
                    }} />
                ))}</ColumnOf>)}
              </div>
              <ElementMenu onPick={add} />
              </DateRangeCtx.Provider>
            )}
          </main>

          <aside className="props">
            {page.portal
              ? <PortalInspector portal={page.portal} pageName={page.name} dirty={dirty} blocked={blocked}
                  onChange={(portal) => edit((ps) => ps.map((x) => (x.id === page.id ? { ...x, portal } : x)))}
                  onReload={() => setReloadKey((k) => k + 1)} onForget={(p) => setBlocked((l) => l.filter((x) => x !== p))} />
              : sel
              ? <Inspector block={sel} sensitive={<SensitiveField layout={app.layout} page={page} block={sel} tables={tables} onChange={(nb) => editBlocks((bs) => bs.map((b) => (b.id === nb.id ? nb : b)))} />} pageHasRange={hasDates} pageHasSearch={!!page.search?.enabled} pageHasPrint={!!page.print?.enabled} onTake={(how) => void sharePart(app.layout, page.id, how, sel.id)} tables={tables} columns={selCols} views={selViews} siblings={page.blocks} pages={app.layout.pages.map((p) => ({ id: p.id, name: p.name, blocks: p.blocks }))}
                  popupViews={popupViews} onViewsChange={setViews}
                  fieldMap={app.layout.fieldMap} onFieldMapChange={(fieldMap) => editLayout({ fieldMap })} colours={app.layout.departmentColours} onColours={(departmentColours) => editLayout({ departmentColours })}
                  onChange={(nb) => { editBlocks((bs) => bs.map((b) => (b.id === nb.id ? nb : b))); syncViewButtons(sel, nb) }} />
              : (
                <div className="props-empty">
                  <h3>Properties</h3>
                  <p className="hint">Select an element on the page to change its table, fields, filters and look.</p>
                  <p className="hint">Drag an element by its handle (⋮⋮). Drop it on the left or right edge of another element to put the two side by side, or on its top or bottom half to put it above or below. Use <b>Preview</b> to see it as your team will.</p>
                </div>
              )}
          </aside>
        </div>
      )}
      {partDialog === 'duplicate' && <DuplicateDialog page={page} taken={app.layout.pages.map((p) => p.name)} onClose={() => setPartDialog(undefined)}
        onDone={(p) => { edit((ps) => ps.flatMap((x) => (x.id === page.id ? [x, p] : [x]))); setPageId(p.id); setSelId(undefined); setPartDialog(undefined) }} />}
      {partDialog === 'add' && <AddPartDialog pageName={page.name} portal={!!page.portal} onClose={() => setPartDialog(undefined)}
        onAdd={(part) => { const r = putPart(app.layout, part, page.id); editLayout(r.layout); setPageId(r.pageId); setSelId(r.blockId); setPartDialog(undefined) }} />}
      <Toasts />
    </div></ChartsCtx.Provider></FieldMapCtx.Provider></PopupViewsCtx.Provider>
  )
}

/** The page's side bar heading. Typed freely (spaces and all) and applied when you leave the box or press Enter; picking an existing heading joins it. */
function SectionField({ value, names, onCommit }: { value?: string; names: string[]; onCommit: (name: string) => void }) {
  const [text, setText] = useState(value ?? '')
  useEffect(() => { setText(value ?? '') }, [value])
  const id = 'sections-list'
  return (
    <label className="sectionfield" title="The heading this page sits under in the side bar. Pages with the same heading are shown together, and the heading folds them away.">
      <span>Section</span>
      <input list={id} value={text} placeholder="None" maxLength={40} aria-label="Side bar section"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if ((cleanGroup(text) ?? '') !== (cleanGroup(value) ?? '')) onCommit(text) }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      <datalist id={id}>{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  )
}
