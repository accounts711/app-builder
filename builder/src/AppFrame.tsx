import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Toasts } from './Actions'
import type { Role } from './api'
import { DateRangeCtx, usePageDates } from './daterange-ctx'
import { DateRangeBar } from './DateRangeBar'
import { EditCtx } from './editing'
import { PopupViewsCtx } from './RelatedRecords'
import { FieldMapCtx } from './timechart-ctx'
import { IdleGuard } from './IdleGuard'
import { sendsRowsOf } from './grid-fields'
import { LiveBlock } from './LiveBlock'
import { cleanGroup, navItems } from './nav-core'
import { NavCtx } from './navctx'
import { NavGroup, useFolded } from './NavGroup'
import { PortalFrame } from './PortalFrame'
import { go as routerGo, Link } from './router'
import { cssVarsFor, fontLinkFor, logoSrc, themeClass } from './theme'
import type { AppLayout, Filter, NcRecord } from './types'
import './css/theme.css'
import { shownBlocks } from './page-layout-core'

export const DEFAULT_COLOR = '#166ee1'
export const DEFAULT_ICON = '📋'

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

/** The finished app, as people use it: coloured left nav, page title, element canvas. Used by the app screen and by Preview. */
export function AppFrame({ layout, pageId, onPage, pageTo, actions, footer, appId, role, user, draft, idleOut }: {
  layout: AppLayout; pageId?: string; appId?: number; role?: Role; user?: string; draft?: boolean
  idleOut?: boolean                   // the finished app: a screen left alone times out (not in Preview)
  onPage?: (id: string) => void       // preview: switch page in memory
  pageTo?: (id: string) => string     // deployed: real URLs
  actions?: ReactNode; footer?: ReactNode
}) {
  const rowsRef = useRef<Record<string, NcRecord[] | null>>({})
  const onRows = useCallback((id: string, r: NcRecord[] | null) => { rowsRef.current[id] = r }, [])
  const getRows = useCallback((id: string) => (id in rowsRef.current ? rowsRef.current[id] : []), [])
  const page = layout.pages.find((p) => p.id === pageId) ?? layout.pages[0]
  const [isFolded, toggleFold] = useFolded(String(appId ?? 'preview'), cleanGroup(page?.group))
  const themed = useAppTheme(layout)
  // the page's date range: in the address in the real app, in memory in Preview (it must not touch the builder's address)
  const dates = usePageDates(page, !!pageTo && !onPage)
  const logo = logoSrc(layout.theme)

  // A block (a number tile) can open another page with a filter for it. The filter only counts on the page it was meant for,
  // and picking any page from the side bar drops it.
  const [incoming, setIncoming] = useState<{ pageId: string; filter?: Filter }>()
  const go = useCallback((id: string, filter?: Filter) => {
    if (!layout.pages.some((p) => p.id === id)) return
    setIncoming(filter ? { pageId: id, filter } : undefined)
    if (onPage) onPage(id)
    else if (pageTo) routerGo(pageTo(id))
  }, [layout.pages, onPage, pageTo])
  const nav = useMemo(() => ({ go, incoming: incoming && incoming.pageId === page?.id ? incoming.filter : undefined }), [go, incoming, page?.id])
  const clear = () => setIncoming(undefined)

  const item = (p: (typeof layout.pages)[number]) => {
    const cls = 'navitem' + (p.id === page?.id ? ' on' : '')
    return pageTo
      ? <Link key={p.id} to={pageTo(p.id)} className={cls} onNavigate={() => { clear(); return true }}>{p.name}</Link>
      : <button key={p.id} className={cls} onClick={() => { clear(); onPage?.(p.id) }}>{p.name}</button>
  }

  return (
    <EditCtx.Provider value={{ appId, role, user }}><PopupViewsCtx.Provider value={layout.popupViews ?? []}><FieldMapCtx.Provider value={layout.fieldMap}>
    <NavCtx.Provider value={nav}><DateRangeCtx.Provider value={dates}>
    <div className={'frame ' + themed.className} style={themed.style}>
      <nav className="appnav">
        <div className={'nav-head' + (logo ? ' haslogo' : '')}>
          {logo && <img className="nav-logo" src={logo} alt="" />}
          <span className="iface-icon">{layout.icon || DEFAULT_ICON}</span>
          <strong className="navname">{layout.name}</strong>
        </div>
        <div className="nav-pages">
          {navItems(layout.pages).map((it) => it.kind === 'page' ? item(it.page) : (
            <NavGroup key={'g:' + it.name.toLowerCase()} name={it.name} count={it.pages.length} folded={isFolded(it.name)} onToggle={() => toggleFold(it.name)}>
              {it.pages.map(item)}
            </NavGroup>
          ))}
        </div>
        {footer && <div className="nav-foot">{footer}</div>}
      </nav>
      <main className="frame-main">
        <header className="page-head"><h1>{page?.name}</h1><span className="spacer" />{actions}</header>
        <DateRangeBar range={page?.dateRange} />
        {page?.portal ? (
          <div className="portal-canvas"><PortalFrame appId={appId} page={page} draft={draft} /></div>
        ) : (
          <div className="view-canvas">
            {page?.blocks.length === 0 && <div className="empty big">This page is empty.</div>}
            {page && shownBlocks(page.blocks).map((b) => (
              <LiveBlock key={(page?.id ?? '') + ':' + b.id} block={b} pageName={page.name} popupViews={layout.popupViews ?? []} onRows={onRows} getRows={getRows} sent={sendsRowsOf(layout.pages.flatMap((p) => p.blocks ?? []), b.id)} />
            ))}
          </div>
        )}
      </main>
      <Toasts />
      {idleOut && <IdleGuard minutes={layout.idleMinutes} />}
    </div>
    </DateRangeCtx.Provider></NavCtx.Provider>
    </FieldMapCtx.Provider></PopupViewsCtx.Provider></EditCtx.Provider>
  )
}
