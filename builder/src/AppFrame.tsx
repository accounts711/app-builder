import { useCallback, useRef } from 'react'
import type { ReactNode } from 'react'
import { Toasts } from './Actions'
import type { Role } from './api'
import { EditCtx } from './editing'
import { IdleGuard } from './IdleGuard'
import { LiveBlock } from './LiveBlock'
import { cleanGroup, navItems } from './nav-core'
import { NavGroup, useFolded } from './NavGroup'
import { PortalFrame } from './PortalFrame'
import { Link } from './router'
import type { AppLayout, NcRecord } from './types'

export const DEFAULT_COLOR = '#166ee1'
export const DEFAULT_ICON = '📋'

/** The finished app, as people use it: coloured left nav, page title, element canvas. Used by the app screen and by Preview. */
export function AppFrame({ layout, pageId, onPage, pageTo, actions, footer, appId, role, user, draft, idleOut }: {
  layout: AppLayout; pageId?: string; appId?: number; role?: Role; user?: string; draft?: boolean
  idleOut?: boolean                   // the finished app: a screen left alone times out (not in Preview)
  onPage?: (id: string) => void       // preview: switch page in memory
  pageTo?: (id: string) => string     // deployed: real URLs
  actions?: ReactNode; footer?: ReactNode
}) {
  const rowsRef = useRef<Record<string, NcRecord[]>>({})
  const onRows = useCallback((id: string, r: NcRecord[]) => { rowsRef.current[id] = r }, [])
  const getRows = useCallback((id: string) => rowsRef.current[id] ?? [], [])
  const page = layout.pages.find((p) => p.id === pageId) ?? layout.pages[0]
  const [isFolded, toggleFold] = useFolded(String(appId ?? 'preview'), cleanGroup(page?.group))
  const item = (p: (typeof layout.pages)[number]) => {
    const cls = 'navitem' + (p.id === page?.id ? ' on' : '')
    return pageTo
      ? <Link key={p.id} to={pageTo(p.id)} className={cls}>{p.name}</Link>
      : <button key={p.id} className={cls} onClick={() => onPage?.(p.id)}>{p.name}</button>
  }

  return (
    <EditCtx.Provider value={{ appId, role, user }}>
    <div className="frame" style={{ ['--iface' as string]: layout.color || DEFAULT_COLOR }}>
      <nav className="appnav">
        <div className="nav-head">
          <span className="iface-icon">{layout.icon || DEFAULT_ICON}</span>
          <strong>{layout.name}</strong>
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
        {page?.portal ? (
          <div className="portal-canvas"><PortalFrame appId={appId} page={page} draft={draft} /></div>
        ) : (
          <div className="view-canvas">
            {page?.blocks.length === 0 && <div className="empty big">This page is empty.</div>}
            {page?.blocks.map((b) => (
              <LiveBlock key={b.id} block={b} pageName={page.name} popupViews={layout.popupViews ?? []} onRows={onRows} getRows={getRows} />
            ))}
          </div>
        )}
      </main>
      <Toasts />
      {idleOut && <IdleGuard minutes={layout.idleMinutes} />}
    </div>
    </EditCtx.Provider>
  )
}
