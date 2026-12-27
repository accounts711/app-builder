import { useEffect, useRef, useState } from 'react'
import { DEMO } from './demo'
import { usedEvent } from './idle-core'
import type { Page } from './types'
import { visitToken } from './visit'

/**
 * A portal page: the HTML runs in a sandboxed frame (no cookies, no way into the app). Its calls to n8n arrive here as
 * messages, go to the server with the person's login, and the answer is handed back. The server decides which
 * workflows the page may call and adds the n8n credentials, so none of that is in the page.
 */
export function PortalFrame({ appId, page, draft, reloadKey, onBlocked }: {
  appId?: number; page: Page; draft?: boolean; reloadKey?: number
  onBlocked?: (path: string) => void   // the page tried to call a workflow it isn't allowed to (the builder offers to allow it)
}) {
  const ref = useRef<HTMLIFrameElement>(null)
  const blocked = useRef(onBlocked)
  blocked.current = onBlocked

  useEffect(() => {
    const onMsg = async (e: MessageEvent) => {
      const win = ref.current?.contentWindow
      if (!win || e.source !== win) return
      const d = e.data as { __portal?: number; type?: string; id?: string; mode?: string; path?: string; search?: string; method?: string; headers?: Record<string, string>; body?: ArrayBuffer | string | null }
      const use = usedEvent(e.data)
      if (use) { window.dispatchEvent(new Event(use)); return }
      if (!d || d.__portal !== 1 || d.type !== 'fetch' || !d.id) return
      const reply = (m: Record<string, unknown>, transfer: Transferable[] = []) => win.postMessage({ __portal: 1, type: 'result', id: d.id, ...m }, '*', transfer)
      try {
        const headers: Record<string, string> = {}
        for (const k of ['content-type', 'accept']) if (d.headers?.[k]) headers[k] = d.headers[k]
        const r = await fetch(`/portal-api${draft ? '-draft' : ''}/${appId}/${page.id}/${d.mode}/${d.path}${d.search ?? ''}`, {
          method: d.method, headers, body: d.body ?? undefined, credentials: 'same-origin',
        })
        if (r.status === 401) window.dispatchEvent(new Event('app-signed-out'))
        const stop = r.headers.get('x-portal-blocked')
        if (stop) blocked.current?.(decodeURIComponent(stop))
        const body = await r.arrayBuffer()
        const hs: [string, string][] = []
        r.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'x-portal-blocked'].includes(k)) hs.push([k, v]) })
        reply({ status: r.status, statusText: r.statusText, headers: hs, body }, [body])
      } catch (err) { reply({ error: (err as Error).message || 'Failed to fetch' }) }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [appId, page.id, draft])

  // the frame can't send headers, so a sensitive page's visit goes in its address (it only works with this sign-in, while the visit lasts)
  const [visit] = useState(visitToken)
  const src = `/portal${draft ? '-draft' : ''}/${appId}/${page.id}${visit ? `?visit=${visit}` : ''}`
  if (DEMO) return <div className="empty big">Portal pages need the app server, so they are not available in the offline demo.</div>
  if (appId == null) return <div className="empty big">Save the app first (Save draft), then the page will appear here.</div>
  return (
    <iframe
      key={`${page.id}:${reloadKey ?? 0}`} ref={ref} className="portal-frame" title={page.name}
      src={src}
      // No `sandbox` attribute on purpose: the server sends a `Content-Security-Policy: sandbox ...` header with every portal
      // page, which isolates it the same way (no cookies, no access to the app) and also covers pages opened inside the page.
      // Putting the same rules on the iframe as well made some embedded browsers refuse to load it.
      referrerPolicy="no-referrer"
    />
  )
}
