// Using the finished app with a finger (a tablet or phone). Nothing here changes anything for a mouse, or for the builder.
//   <html class="touch">    the main pointer is a finger: css/touch.css and the touch-*.css files apply
//   <html class="upright">  ...and the screen is narrow or held upright: panels come from the bottom, the page tabs too
import { createContext, useContext, useSyncExternalStore, useEffect, useLayoutEffect } from 'react'

const media = (q: string) => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : undefined)
const coarse = media('(pointer: coarse)')
// Width first: on Android the keyboard makes an upright screen "landscape" while someone types.
const tall = media('(max-width: 900px), (orientation: portrait)')

const listen = (f: () => void) => { coarse?.addEventListener('change', f); tall?.addEventListener('change', f); return () => { coarse?.removeEventListener('change', f); tall?.removeEventListener('change', f) } }
/** Is the main pointer a finger? (Everywhere; screens of the finished app ask useTouch instead.) */
export const useCoarse = () => useSyncExternalStore(listen, () => !!coarse?.matches, () => false)
/** Narrow or held upright. */
export const useUpright = () => useSyncExternalStore(listen, () => !!tall?.matches, () => false)

/** True inside the finished app (and Preview) when it is used with a finger. Always false on the builder's own canvas and settings. */
export const TouchCtx = createContext(false)
export const useTouch = () => useContext(TouchCtx)
/** True inside the finished app (and Preview), however it is used. The builder's canvas and settings share controls with it but keep their own look. */
export const InAppCtx = createContext(false)

/** Counts what is open over a record (its editors, a linked record, a picture), for whoever shows that record. */
export const OverCtx = createContext<{ n: number } | undefined>(undefined)
export function useOver() {
  const over = useContext(OverCtx)
  useLayoutEffect(() => { if (!over) return; over.n++; return () => { over.n-- } }, [over])
}

/** Keeps the classes on <html> right, and lets :active work in Safari (it needs a touch listener somewhere). Called once, from main.tsx. */
export function watchTouch() {
  const set = () => { const c = document.documentElement.classList; c.toggle('touch', !!coarse?.matches); c.toggle('upright', !!coarse?.matches && !!tall?.matches) }
  set(); listen(set)
  document.addEventListener('touchstart', () => {}, { passive: true })
}

/** A very short buzz after something was saved. Android only: iPads and iPhones have no vibration for web pages. */
export function buzz() { if (coarse?.matches) try { navigator.vibrate?.(12) } catch { /* not allowed: no buzz */ } }

let rooms = 0
/**
 * Keeps --kb on <html>: how much of the bottom of the screen the on-screen keyboard covers right now (iPads and Android lay it
 * over the page). What is pinned to the bottom stands on top of it.
 */
export function useKeyboardRoom(on = true) {
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    const root = document.documentElement
    const set = () => { const gap = vv.scale > 1.05 ? 0 : Math.round(innerHeight - vv.height - vv.offsetTop); root.style.setProperty('--kb', `${gap > 60 ? gap : 0}px`); root.classList.toggle('kb', gap > 60) }
    rooms++; set()
    vv.addEventListener('resize', set); vv.addEventListener('scroll', set)
    return () => { vv.removeEventListener('resize', set); vv.removeEventListener('scroll', set); if (!--rooms) { root.style.removeProperty('--kb'); root.classList.remove('kb') } }
  }, [on])
}
