import { flushSync } from 'react-dom'
import { PageSearchBox } from './ListTools'
import { LiveScopeCtx, PageSearchCtx, PrintCtx } from './page-ctx'
import { pictureLinks } from './picture-core'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ContextType, ReactNode } from 'react'
import { Toasts } from './Actions'
import { showsDraft } from './api'
import type { Role } from './api'
import { DateRangeCtx, usePageDates } from './daterange-ctx'
import { DateRangeBar } from './DateRangeBar'
import { EditCtx } from './editing'
import { PopupViewsCtx } from './RelatedRecords'
import { ChartsCtx, FieldMapCtx } from './timechart-ctx'
import { IdleGuard } from './IdleGuard'
import { sendsRowsOf } from './grid-fields'
import { LiveBlock } from './LiveBlock'
import { createLiveScope } from './live'
import { pageOpened } from './read-queue'
import { dropPage, keepPages, KEEP_PAGES } from './keep-pages-core'
import { cleanGroup, navItems } from './nav-core'
import type { RangeSel } from './daterange-core'
import { NavCtx } from './navctx'
import { NavGroup, useFolded } from './NavGroup'
import { PortalFrame } from './PortalFrame'
import { go as routerGo, Link } from './router'
import { cssVarsFor, fontLinkFor, logoSrc, themeClass } from './theme'
import type { AppLayout, AppRow, Filter, NcRecord, Page } from './types'
import { InAppCtx, TouchCtx, useCoarse, useUpright } from './touch'
import './css/theme.css'
import './css/print.css'
import { ColumnOf } from './ColumnOf'
import { columnsOf, shownBlocks } from './page-layout-core'
import './css/appswitch.css'
import { IconFace, iconCls } from './AppIcon'
import { AppSwitcher } from './AppSwitcher'
import { LockedBlock } from './Sensitive'
import type { Gate } from './Sensitive'
import { blockSensitive, pageAsks, pageSensitive } from './sensitive-core'
import { Sheet } from './Sheet'

export const DEFAULT_COLOR = '#166ee1'
export { DEFAULT_ICON } from './AppIcon'

/** Loads a theme's Google Fonts: one <link> per address in the page head, shared by every screen that asks for it. */
export function useFontLink(href?: string) {
  useEffect(() => {
    if (!href) return
    const have = [...document.head.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.getAttribute('href') === href)
    if (have) return
    const l = document.createElement('link')
    l.rel = 'stylesheet'; l.href = href
    document.head.appendChild(l)
  }, [href])
}

/**
 * What a themed container carries: class names (dark mode, phone layout) and the theme's CSS variables. The frame uses it, and so
 * can the builder's Edit canvas, which has no frame of its own, so theme changes show there at once.
 */
export function useAppTheme(layout: AppLayout): { className: string; style: Record<string, string> } {
  useFontLink(fontLinkFor(layout.theme))
  return useMemo(() => ({ className: themeClass(layout.theme), style: cssVarsFor(layout.theme, layout.color || DEFAULT_COLOR) }), [layout.theme, layout.color])
}

/**
 * Printing a page: every row and group is opened first, and closed again after. `print` also waits for the pictures; printing
 * with the browser's own menu or keys opens everything too, just before the paper is laid out.
 */
function usePrinting() {
  const [on, setOn] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => {
    const start = () => flushSync(() => setOn(true)), end = () => { setOn(false); setBusy(false) }
    addEventListener('beforeprint', start); addEventListener('afterprint', end)
    return () => { removeEventListener('beforeprint', start); removeEventListener('afterprint', end) }
  }, [])
  const print = async () => {
    setBusy(true); setOn(true)
    await new Promise((r) => window.setTimeout(r, 100))
    const loaded = async () => {   // (again when links to pictures had to be asked for meanwhile: those load after that)
      for (let more = true; more;) {
        await pictureLinks.settled(); await new Promise((r) => window.setTimeout(r, 30))
        const pics = [...document.querySelectorAll<HTMLImageElement>('.view-canvas:not([hidden]) img')]
        pics.forEach((i) => { i.loading = 'eager' })
        await Promise.all(pics.map((i) => i.decode().catch(() => {})))
        await new Promise((r) => window.setTimeout(r, 30))
        more = pictureLinks.busy
      }
    }
    await Promise.race([loaded(), new Promise((r) => window.setTimeout(r, 4000))])
    try { window.print() } finally { setBusy(false) }
  }
  return { on, busy, print: () => void print() }
}

/** Anything opened over a page: a record, questions, a picture, the rows behind a number. */
const OVER_PAGE = '.modal-bg, .dialog-bg, .drill, .sheet, .tapcard, .scan, .lightbox'

/** What a page had the last time it was on screen: a page kept in the background goes on seeing that, so it reads nothing new. */
function useHeld<T>(value: T, active: boolean): T {
  const held = useRef(value)
  if (active) held.current = value
  return held.current
}

/**
 * One page's elements (or its portal). The finished app keeps the pages someone has visited open in the background (hidden), so
 * going back to one shows it at once, as it was left, instead of reading everything again. While hidden it reads nothing: its
 * elements note what changed and read it the moment the page is shown again.
 */
function PageBody({ page, active, layout, appId, draft, nav, dates, search, print, closed, gate, onRows, getRows }: {
  page: Page; active: boolean; layout: AppLayout; appId?: number; draft?: boolean
  nav: ContextType<typeof NavCtx>; dates: ContextType<typeof DateRangeCtx>; search: string; print: boolean
  closed: boolean; gate?: Gate
  onRows: (id: string, r: NcRecord[] | null) => void; getRows: (id: string) => NcRecord[] | null
}) {
  const heldNav = useHeld(nav, active), heldDates = useHeld(dates, active), heldSearch = useHeld(search, active), heldPrint = useHeld(print, active)
  const charts = useMemo(() => ({ colours: layout.departmentColours, blocks: page.blocks, pageId: page.id }), [layout.departmentColours, page])
  const [scope] = useState(createLiveScope)
  useEffect(() => { scope.set(!active) }, [scope, active])
  if (page.portal) return <div className="portal-canvas" hidden={!active}><PortalFrame appId={appId} page={page} draft={draft} /></div>
  const locked = active && closed   // (only the page on screen can be waiting for a PIN: pages that ask for one are never kept)
  return (
    <NavCtx.Provider value={heldNav}><DateRangeCtx.Provider value={heldDates}><ChartsCtx.Provider value={charts}><LiveScopeCtx.Provider value={scope}>
    <PageSearchCtx.Provider value={page.search?.enabled ? heldSearch : ''}><PrintCtx.Provider value={heldPrint}>
    <div className="view-canvas" hidden={!active}>
      {page.blocks.length === 0 && <div className="empty big">This page is empty.</div>}
      {columnsOf(shownBlocks(page.blocks)).map((col) => <ColumnOf key={col[0].id} blocks={col}>{col.map((b) => (locked && blockSensitive(b) ? <LockedBlock key={b.id} block={b} gate={gate!} /> :
        <LiveBlock key={page.id + ':' + b.id} block={b} pageName={page.name} popupViews={layout.popupViews ?? []} onRows={onRows} getRows={getRows} sent={sendsRowsOf(layout.pages.flatMap((p) => p.blocks ?? []), b.id)} />
      ))}</ColumnOf>)}
    </div>
    </PrintCtx.Provider></PageSearchCtx.Provider>
    </LiveScopeCtx.Provider></ChartsCtx.Provider></DateRangeCtx.Provider></NavCtx.Provider>
  )
}

/** The finished app, as people use it: coloured left nav, page title, element canvas. Used by the app screen and by Preview. */
export function AppFrame({ layout, pageId, onPage, pageTo, actions, footer, appId, role, user, draft, idleOut, gate, apps }: {
  layout: AppLayout; pageId?: string; appId?: number; role?: Role; user?: string; draft?: boolean
  idleOut?: boolean                   // the finished app: a screen left alone times out (not in Preview)
  gate?: Gate                         // the finished app, on a page with something sensitive: has the PIN been entered, and what asks for it
  apps?: AppRow[]                     // the finished app: the apps to switch to, from the icon at the top left
  onPage?: (id: string) => void       // preview: switch page in memory
  pageTo?: (id: string) => string     // deployed: real URLs
  actions?: ReactNode; footer?: ReactNode
}) {
  const rowsRef = useRef<Record<string, NcRecord[] | null>>({})
  const onRows = useCallback((id: string, r: NcRecord[] | null) => { rowsRef.current[id] = r }, [])
  const page = layout.pages.find((p) => p.id === pageId) ?? layout.pages[0]
  useLayoutEffect(() => { showsDraft(!!draft); return () => showsDraft(undefined) }, [draft])   // (before anything on the page asks the server)
  useLayoutEffect(() => pageOpened(page?.id), [page?.id])   // (before its elements ask for anything)
  const closed = !!gate && !gate.opened
  const getRows = useCallback((id: string) => {
    if (closed && page?.blocks.some((b) => b.id === id && blockSensitive(b))) { delete rowsRef.current[id]; throw new Error('Nothing was sent: the list this button sends asks for your PIN or password first. Open it, then try again.') }
    return id in rowsRef.current ? rowsRef.current[id] : []
  }, [closed, page])
  const [isFolded, toggleFold] = useFolded(String(appId ?? 'preview'), cleanGroup(page?.group))
  const themed = useAppTheme(layout)
  // the page's date range: in the address in the real app, in memory in Preview (it must not touch the builder's address)
  const dates = usePageDates(page, !!pageTo && !onPage)
  const setSel = useRef(dates?.setSel)
  setSel.current = dates?.setSel
  // Preview: dates to open the next page on, once it is that page's turn
  const want = useRef<RangeSel>(undefined), [arrived, setArrived] = useState(0)
  useEffect(() => { if (want.current) { setSel.current?.(want.current); want.current = undefined } }, [page?.id, arrived])
  const charts = useMemo(() => ({ colours: layout.departmentColours, blocks: page?.blocks, pageId: page?.id }), [layout.departmentColours, page])
  const [search, setSearch] = useState('')
  useEffect(() => { setSearch('') }, [page?.id])
  const printing = usePrinting()
  const logo = logoSrc(layout.theme)
  const touch = useCoarse()
  const bar = useUpright() && touch           // the menu sits at the bottom of an upright tablet or phone
  const [allPages, setAllPages] = useState(false)
  useEffect(() => { setAllPages(false) }, [page?.id, bar])

  // Pages visited in the finished app stay open in the background (at most KEEP_PAGES), so switching back is instant. Not in
  // Preview, and never a page that asks for a PIN: that one is closed when it is left, as before.
  const keeping = !!pageTo && !onPage
  const keepable = useCallback((p: Page) => !pageAsks(layout, p), [layout])
  const [kept, setKept] = useState<{ ids: string[]; used: Record<string, number> }>({ ids: [], used: {} })
  useEffect(() => {
    if (!keeping || !page || !keepable(page)) return
    setKept((k) => keepPages(k, page.id, Date.now(), KEEP_PAGES))
  }, [keeping, page, keepable, user])
  // Another person at the same screen starts afresh: nothing the last one opened, typed or read stays behind.
  const person = useRef(user)
  useLayoutEffect(() => { if (person.current !== user) { person.current = user; setKept({ ids: [], used: {} }); scrolls.current = {} } }, [user])
  // Leaving a page with something open over it (the browser's Back button) closes that page, or it would stay over the next one.
  // Each page also has its own place to scroll to: where it was left, or the top.
  const main = useRef<HTMLElement>(null), scrolls = useRef<Record<string, number>>({}), left = useRef(page?.id)
  useLayoutEffect(() => {
    const was = left.current
    left.current = page?.id
    if (!keeping || !was || was === page?.id) return
    if (document.querySelector(OVER_PAGE)) { setKept((k) => dropPage(k, was)); delete scrolls.current[was] }
    if (main.current) main.current.scrollTop = (page && kept.ids.includes(page.id) && scrolls.current[page.id]) || 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id, keeping])
  // (in the order first opened: a portal page's frame that moved within the page would load again)
  const bodies = keeping ? kept.ids.map((id) => layout.pages.find((p) => p.id === id)).filter((p): p is Page => !!p && keepable(p)) : []
  if (page && !bodies.some((p) => p.id === page.id)) bodies.push(page)
  const waiting = closed && pageSensitive(layout, page)   // the page on screen shows the PIN card instead

  // A block (a number tile) can open another page with a filter for it. The filter only counts on the page it was meant for,
  // and picking any page from the side bar drops it.
  const [incoming, setIncoming] = useState<{ pageId: string; filter?: Filter; only?: string }>()
  const go = useCallback((id: string, filter?: Filter, to?: RangeSel, only?: string) => {
    if (!layout.pages.some((p) => p.id === id)) return
    setIncoming(filter ? { pageId: id, filter, only } : undefined)
    if (onPage) { want.current = to; setArrived((n) => n + 1); onPage(id) }
    else if (pageTo) routerGo(pageTo(id), false, to)
  }, [layout.pages, onPage, pageTo])
  const nav = useMemo(() => ({ go, has: (id: string) => layout.pages.some((p) => p.id === id), pageId: page?.id, incoming: incoming && incoming.pageId === page?.id ? incoming.filter : undefined, only: incoming?.only }), [go, incoming, page?.id, layout.pages])
  const clear = () => setIncoming(undefined)

  const item = (p: (typeof layout.pages)[number], cls = 'navitem' + (p.id === page?.id ? ' on' : '')) => {
    const name = pageAsks(layout, p) ? <><span className="nav-label">{p.name}</span><span className="nav-pin" title={`Asks for your ${gate?.password ? 'password' : 'PIN'}`} aria-label={`Asks for your ${gate?.password ? 'password' : 'PIN'}`}>🔒</span></> : cls.startsWith('bar-item') ? <span className="nav-label">{p.name}</span> : p.name
    const again = () => { clear(); setAllPages(false) }   // also when it is the page they are on
    return pageTo
      ? <Link key={p.id} to={pageTo(p.id)} className={cls} onNavigate={() => { again(); return true }}>{name}</Link>
      : <button key={p.id} className={cls} onClick={() => { again(); onPage?.(p.id) }}>{name}</button>
  }

  const head = (
    <div className={'nav-head' + (logo ? ' haslogo' : '')}>
      {logo && <img className="nav-logo" src={logo} alt="" />}
      {apps ? <AppSwitcher layout={layout} appId={appId} apps={apps} /> : <>
        <span className={iconCls(layout)}><IconFace layout={layout} /></span>
        <strong className="navname">{layout.name}</strong>
      </>}
    </div>
  )
  const pages = (
    <div className="nav-pages">
      {navItems(layout.pages).map((it) => it.kind === 'page' ? item(it.page) : (
        <NavGroup key={'g:' + it.name.toLowerCase()} name={it.name} count={it.pages.length} folded={isFolded(it.name)} onToggle={() => toggleFold(it.name)}>
          {it.pages.map((p) => item(p))}
        </NavGroup>
      ))}
    </div>
  )
  const first = navItems(layout.pages).flatMap((it) => (it.kind === 'page' ? [it.page] : it.pages)).slice(0, 4)

  return (
    <InAppCtx.Provider value><TouchCtx.Provider value={touch}><EditCtx.Provider value={{ appId, role, user }}><PopupViewsCtx.Provider value={layout.popupViews ?? []}><FieldMapCtx.Provider value={layout.fieldMap}>
    <NavCtx.Provider value={nav}><DateRangeCtx.Provider value={dates}><ChartsCtx.Provider value={charts}>
    <div className={'frame ' + themed.className + (bar ? ' has-bar' : '') + (page?.print?.breaks === 'lists' ? ' print-lists' : '')} style={themed.style}>
      {!bar && <nav className="appnav">{head}{pages}{footer && <div className="nav-foot">{footer}</div>}</nav>}
      <main className="frame-main" ref={main} onScroll={(e) => { if (page && e.target === e.currentTarget) scrolls.current[page.id] = e.currentTarget.scrollTop }}>
        <header className="page-head">{bar && apps && <AppSwitcher layout={layout} appId={appId} apps={apps} small />}<h1>{page?.name}</h1><span className="spacer" />{page?.print?.enabled && !page.portal && !waiting && <button type="button" className="print-btn" disabled={printing.busy} onClick={printing.print}>🖨 {page.print.label || 'Print'}</button>}{actions}</header>
        {waiting && <div className="sens-page">{gate!.card()}</div>}
        {!waiting && (
          <div className={'page-top' + (page?.oneRow ? ' one-row' : '')}>
          <DateRangeBar range={page?.dateRange} />
          {page?.search?.enabled && !page.portal && <PageSearchBox text={search} placeholder={page.search.placeholder} onText={setSearch} />}
          </div>
        )}
        {/* the page on screen, and the pages kept in the background (hidden), which stay put while the PIN card shows */}
        {bodies.map((p) => (waiting && p.id === page?.id ? null : (
          <PageBody key={(user ?? '') + ':' + p.id} page={p} active={p.id === page?.id} layout={layout} appId={appId} draft={draft} nav={nav} dates={dates} search={search} print={printing.on}
            closed={closed} gate={gate} onRows={onRows} getRows={getRows} />
        )))}
      </main>
      {bar && (
        <nav className="bottombar" aria-label="Pages">
          {first.map((p) => item(p, 'bar-item' + (p.id === page?.id ? ' on' : '')))}
          <button type="button" className={'bar-item' + (allPages || !first.some((p) => p.id === page?.id) ? ' on' : '')} aria-haspopup="dialog" onClick={() => setAllPages(true)}>{layout.pages.length > 4 ? 'All pages' : 'Menu'}</button>
        </nav>
      )}
      {allPages && bar && <Sheet className="allpages" title={layout.name} onClose={() => setAllPages(false)} footer={footer ? <div className="nav-foot">{footer}</div> : undefined}>{pages}</Sheet>}
      <Toasts />
      {idleOut && <IdleGuard minutes={layout.idleMinutes} />}
    </div>
    </ChartsCtx.Provider></DateRangeCtx.Provider></NavCtx.Provider>
    </FieldMapCtx.Provider></PopupViewsCtx.Provider></EditCtx.Provider></TouchCtx.Provider></InAppCtx.Provider>
  )
}
