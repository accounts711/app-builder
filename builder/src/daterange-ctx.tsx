// The date range of the page on screen, handed to its elements. AppFrame provides it in the real app and in Preview, and the
// builder at its Edit canvas. An element reads it here together with its own config.dateScope (scopeSel in daterange-core.ts).
import { createContext, useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { defaultSel, writeSearch } from './daterange-core'
import type { RangeSel } from './daterange-core'
import { addressSel } from './datescope-core'
import { ymd } from './timechart-core'
import type { Page } from './types'

export interface PageDates { sel: RangeSel; compare: 'none' | 'prev' | 'lastYear'; now: number; setSel: (s: RangeSel, step?: boolean) => void }
/** undefined = this page has no date range */
export const DateRangeCtx = createContext<PageDates | undefined>(undefined)

// ---------- "now", which only moves on when the day does ----------
// So "the last 7 days" is asked for again after midnight and not every minute. A sleeping tab or computer misses timers, so the
// day is also checked whenever the tab is looked at again.
let today = Date.now(), told = ymd(today)   // told = the day the listeners last heard about
/** Put right whenever it is read: on a page without dates nobody is watching the day, and the tab may have been open for weeks. */
const readToday = () => { if (ymd(Date.now()) !== ymd(today)) today = Date.now(); return today }
const dayListeners = new Set<() => void>()
const checkDay = () => { const d = ymd(readToday()); if (d !== told) { told = d; dayListeners.forEach((f) => f()) } }
let stopDay: (() => void) | undefined
function onDay(cb: () => void) {
  dayListeners.add(cb)
  if (!stopDay) {
    const timer = setInterval(checkDay, 30000)
    document.addEventListener('visibilitychange', checkDay); addEventListener('focus', checkDay); addEventListener('pageshow', checkDay)
    stopDay = () => { clearInterval(timer); document.removeEventListener('visibilitychange', checkDay); removeEventListener('focus', checkDay); removeEventListener('pageshow', checkDay) }
  }
  checkDay()
  return () => { dayListeners.delete(cb); if (!dayListeners.size) { stopDay?.(); stopDay = undefined } }
}
const never = () => () => {}
/** The time as of today. `on` false = nothing here needs dates, so nothing is watched. */
export const useToday = (on = true): number => useSyncExternalStore(on ? onDay : never, readToday)

// ---------- the range in the address ----------
const CHANGED = 'app-range-changed'
const onAddress = (cb: () => void) => {
  addEventListener('popstate', cb); addEventListener(CHANGED, cb)
  return () => { removeEventListener('popstate', cb); removeEventListener(CHANGED, cb) }
}

/**
 * The dates of a page, or undefined when it has no date range. `address` true (the real app): the choice lives in the page
 * address, so a link opens on it and it goes along to the app's other pages. False (the builder's canvas and Preview): it is kept
 * in memory, and the address is left alone.
 */
export function usePageDates(page: Page | undefined, address: boolean): PageDates | undefined {
  const d = page?.dateRange, on = !!d?.enabled && !page?.portal
  const search = useSyncExternalStore(address && on ? onAddress : never, () => (address && on ? location.search : ''))
  const now = useToday(on)
  // in memory: a choice is dropped when this page's opening range is changed in its settings, so the new one shows at once
  const opening = JSON.stringify([d?.default, d?.from, d?.to]), pageId = page?.id
  const [picked, setPicked] = useState<RangeSel>()
  const [at, setAt] = useState({ pageId, opening })
  if (at.pageId !== pageId || at.opening !== opening) { setAt({ pageId, opening }); if (at.pageId === pageId) setPicked(undefined) }
  // (each press of an arrow is a step of its own for the browser's Back button)
  const setSel = useCallback((s: RangeSel, step?: boolean) => {
    if (!address) { setPicked(s); return }
    history[step ? 'pushState' : 'replaceState'](history.state, '', location.pathname + writeSearch(location.search, s) + location.hash)
    dispatchEvent(new Event(CHANGED))
  }, [address])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sel = useMemo(() => (address ? addressSel(search) : picked) ?? defaultSel(d), [address, search, picked, opening])
  const compare = d?.compare ?? 'prev'
  return useMemo(() => (on ? { sel, compare, now, setSel } : undefined), [on, sel, compare, now, setSel])
}
