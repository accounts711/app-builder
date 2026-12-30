import { useEffect, useRef, useState } from 'react'
import { AppIcon, IconFace, iconCls } from './AppIcon'
import { Link } from './router'
import type { AppLayout, AppRow } from './types'

/** Top left in the finished app: this app's icon and name. Pressing it lists the other apps, and leads to all of them. */
export function AppSwitcher({ layout, appId, apps, small }: { layout: AppLayout; appId?: number; apps: AppRow[]; /** only the icon (next to the page's name on a phone) */ small?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key) }
  }, [open])
  return (
    <div className={'appsw' + (small ? ' small' : '')} ref={box}>
      <button type="button" ref={btn} className="appsw-btn" aria-expanded={open} aria-label={`${layout.name}. Switch app`} title="Switch app" onClick={() => setOpen(!open)}>
        <span className={iconCls(layout)} aria-hidden="true"><IconFace layout={layout} /></span>
        {!small && <strong className="navname">{layout.name}</strong>}
        <span className="appsw-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <nav className="appsw-list" aria-label="Apps">
          {apps.map((a) => (
            <Link key={a.rowId} to={`/app/${a.rowId}`} className={'appsw-item' + (a.rowId === appId ? ' on' : '')} onNavigate={() => { setOpen(false); return a.rowId !== appId }}>
              <AppIcon layout={a.layout} big /><span>{a.layout.name}</span>{a.rowId === appId && <small>Open now</small>}
            </Link>
          ))}
          <Link to="/" className="appsw-item all"><span className="iface-icon big appsw-all" aria-hidden="true">▦</span><span>All apps</span></Link>
        </nav>
      )}
    </div>
  )
}
