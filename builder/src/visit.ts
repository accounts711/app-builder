// A visit to a sensitive page: opened with the person's PIN, over as soon as they leave the page. The token lives in this file's
// memory only (never in the address bar or storage), so a reload, another tab or coming back later asks again.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { UnlockBody } from './api'
import type { AppLayout } from './types'

let token: string | undefined
/** Sent with every request while a sensitive page is open (see watchFetch in api.ts, live.ts and PortalFrame.tsx). */
export const visitToken = () => token
/** The server says this visit is over: stop sending it, even when the page that opened it is long gone. */
export const dropVisit = (t: string) => { if (token === t) token = undefined }

export type OpenResult = { ok: true; visit: string; layout?: AppLayout } | { ok: false; error: string; attemptsLeft?: number; signedOut?: boolean; code?: string }
const post = (path: string, body: unknown, keepalive = false) => fetch('/api/sensitive/' + path, { method: 'POST', keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
async function openVisit(appId: number, pageId: string, secret: UnlockBody): Promise<OpenResult> {
  const r = await post('open', { appId, pageId, ...secret })
  const j = await r.json().catch(() => ({})) as { visit?: string; layout?: AppLayout; error?: string; attemptsLeft?: number; signedOut?: boolean; code?: string }
  if (r.ok && j.visit) return { ok: true, visit: j.visit, layout: j.layout }
  return { ok: false, error: j.error || `Could not check that (${r.status}).`, attemptsLeft: j.attemptsLeft, code: j.code, signedOut: j.signedOut || (r.status === 401 && j.attemptsLeft === undefined) }
}

const KEEP_MS = 30000, OVER_MS = 2 * 60 * 1000   // the server forgets a visit it has not heard of for two minutes (visits.mjs)
interface Visit { token: string; pageId: string; layout?: AppLayout }

/** The visit to page `pageId`. It ends by itself when that page is left, when the screen slept, or was left alone until it timed out. */
export function useVisit(appId: number, pageId: string | undefined): { visit?: Visit; open: (secret: UnlockBody) => Promise<OpenResult> } {
  const [visit, setVisit] = useState<Visit>()
  const held = useRef<Visit>(undefined)
  const turn = useRef(0)   // goes up each time the page is left (or the screen left alone), so a PIN answered too late opens nothing

  const end = useCallback((tell = true) => {
    const v = held.current
    if (!v) return
    held.current = undefined
    if (token === v.token) token = undefined
    if (tell) post('leave', { visit: v.token }, true).catch(() => { /* it runs out by itself */ })
    setVisit(undefined)
    window.dispatchEvent(new Event('app-visit-ended'))   // questions and messages lie outside the page: they close too
  }, [])
  useEffect(() => {
    const leave = () => { turn.current++; end() }
    window.addEventListener('pagehide', leave); window.addEventListener('app-idle', leave)
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('app-idle', leave); leave() }
  }, [pageId, appId, end])

  useEffect(() => {
    if (!visit) return
    let heard = Date.now()
    const keep = async () => {
      if (Date.now() - heard > OVER_MS) { end(); return }   // the tablet slept: do not show the page while asking
      const r = await post('keep', {}).catch(() => undefined)
      if (r?.ok) heard = Date.now()
    }
    const timer = setInterval(keep, KEEP_MS)
    const back = () => { if (!document.hidden) void keep() }
    const over = (e: Event) => { if ((e as CustomEvent).detail === visit.token) end(false) }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('pageshow', back); window.addEventListener('app-visit-over', over)
    return () => {
      clearInterval(timer); document.removeEventListener('visibilitychange', back)
      window.removeEventListener('pageshow', back); window.removeEventListener('app-visit-over', over)
    }
  }, [visit, end])

  const open = useCallback(async (secret: UnlockBody): Promise<OpenResult> => {
    if (!pageId) return { ok: false, error: 'Open the page again.' }
    const mine = turn.current
    const r = await openVisit(appId, pageId, secret)
    if (r.ok) {
      if (turn.current !== mine) { post('leave', { visit: r.visit }, true).catch(() => {}); return r } // they went elsewhere meanwhile, or the screen locked
      const v = { token: r.visit, pageId, layout: r.layout }
      token = r.visit; held.current = v
      setVisit(v)
    }
    return r
  }, [appId, pageId])
  return { visit: visit?.pageId === pageId ? visit : undefined, open }
}
