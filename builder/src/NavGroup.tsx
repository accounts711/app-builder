import { useCallback, useEffect, useState } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'

/** Which side bar headings are folded, remembered on this device (per app). */
export function useFolded(appKey: string, activeGroup: string | undefined): [(name: string) => boolean, (name: string) => void] {
  const key = 'nav-folded:' + appKey
  const [folded, setFolded] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(key) ?? '[]') } catch { return [] } })
  const save = useCallback((next: string[]) => { setFolded(next); try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* private window: it just will not be remembered */ } }, [key])
  // Going to a page opens its heading, so you never land on a page you cannot see in the list.
  useEffect(() => { if (activeGroup && folded.includes(activeGroup.toLowerCase())) save(folded.filter((x) => x !== activeGroup.toLowerCase())) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeGroup])
  return [
    (name) => folded.includes(name.toLowerCase()),
    (name) => { const k = name.toLowerCase(); save(folded.includes(k) ? folded.filter((x) => x !== k) : [...folded, k]) },
  ]
}

/** A heading in the side bar that folds its pages away. `tools` (builder only) are the move / rename buttons. */
export function NavGroup({ name, folded, onToggle, children, tools, count, headDrop, dropping }: {
  name: string; folded: boolean; onToggle: () => void; children: ReactNode; tools?: ReactNode; count: number
  headDrop?: HTMLAttributes<HTMLDivElement>; dropping?: boolean  // the designer's side bar: a page dropped on the heading joins the section
}) {
  return (
    <div className={'navgroup' + (folded ? ' folded' : '')}>
      <div className={'navgroup-head' + (dropping ? ' drop-in' : '')} {...headDrop}>
        <button type="button" className="navgroup-toggle" aria-expanded={!folded} onClick={(e) => { e.stopPropagation(); onToggle() }}>
          <span className="navgroup-chev" aria-hidden="true">▾</span>
          <span className="navgroup-name">{name}</span>
          {folded && <small className="navgroup-count">{count}</small>}
        </button>
        {tools}
      </div>
      <div className="navgroup-items">{children}</div>
    </div>
  )
}
