import { useEffect, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'

/** Keeps ?demo on every in-app URL so demo mode survives navigation. */
export const href = (to: string) => to + location.search

export function go(to: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', href(to))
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
