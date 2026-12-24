import { useEffect, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { writeSearch } from './daterange-core'
import type { RangeSel } from './daterange-core'
import { searchFor } from './datescope-core'

/** Keeps ?demo on every in-app URL so demo mode survives navigation, and the chosen dates (?range=…) between pages of one app. */
export const href = (to: string) => to + searchFor(location.search, location.pathname, to)

/** `dates` = the page opens on these instead of the ones chosen here. */
export function go(to: string, replace = false, dates?: RangeSel) {
  history[replace ? 'replaceState' : 'pushState'](null, '', dates ? to + writeSearch(searchFor(location.search, location.pathname, to), dates) : href(to))
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function usePath(): string {
  const [p, setP] = useState(location.pathname)
  useEffect(() => {
    const f = () => setP(location.pathname)
    addEventListener('popstate', f)
    return () => removeEventListener('popstate', f)
  }, [])
  return p
}

export function Link({ to, className, children, onNavigate }: { to: string; className?: string; children: ReactNode; onNavigate?: () => boolean | Promise<boolean> }) {
  return (
    <a className={className} href={href(to)} onClick={async (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      if (onNavigate && !(await onNavigate())) return
      go(to)
    }}>{children}</a>
  )
}
