import { useEffect, useState } from 'react'
import { findConn, listConnections, saveConnection, scanPortal } from './api'
import type { ConnFull } from './api'
import type { PortalConfig } from './types'

const DEFAULT_HOSTS = ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com']

const CHECK_SNIPPET = `// n8n Code node, right after the Webhook. Needs NODE_FUNCTION_ALLOW_BUILTIN=crypto on your n8n.
const crypto = require('crypto')
const h = $input.first().json.headers
const expected = crypto.createHmac('sha256', 'THE-SECRET-FROM-THE-CREDENTIALS')
  .update(h['x-app-user'] + '\\n' + h['x-app-role'] + '\\n' + h['x-app-time']).digest('hex')
if (expected !== h['x-app-signature'] || Math.abs(Date.now() - Number(h['x-app-time'])) > 5 * 60 * 1000) throw new Error('Not from the app')
return [{ json: { user: h['x-app-user'], role: h['x-app-role'] } }]`

/** Settings for one portal page: where its HTML comes from, the n8n credentials it uses, and which workflows it may call. */
export function PortalInspector({ portal, pageName, dirty, blocked, onChange, onReload, onForget }: {
  portal: PortalConfig; pageName: string; dirty: boolean
  blocked: string[]                       // workflows the page tried to call but isn't allowed to
  onChange: (p: PortalConfig) => void
  onReload: () => void
  onForget: (path: string) => void
}) {
  const [conns, setConns] = useState<ConnFull[]>([])
  const [adding, setAdding] = useState(false)
  const [nc, setNc] = useState({ name: '', url: '', headerName: 'X-Portal-Key', secret: '' })
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [scan, setScan] = useState<{ title: string; bytes: number; paths: string[] }>()
  const [newCall, setNewCall] = useState('')
  const refresh = () => listConnections().then((l) => setConns(l.filter((c) => c.type === 'n8n'))).catch(() => setConns([]))
  useEffect(() => { void refresh() }, [])

  const source = portal.source ?? 'n8n'
  const conn = findConn(conns, portal.connectionId)
  const calls = portal.calls ?? []
  const set = (p: Partial<PortalConfig>) => onChange({ ...portal, ...p })
  const addCalls = (list: string[]) => set({ calls: [...new Set([...calls, ...list.map((x) => x.trim().replace(/^\/+/, '').replace(/^webhook(-test)?\//, '')).filter(Boolean)])] })

  const createCreds = async () => {
    setMsg(''); setBusy(true)
    try {
      const id = await saveConnection(undefined, { type: 'n8n', name: nc.name.trim() || `${pageName} (n8n)`, url: nc.url.trim(), headerName: nc.headerName.trim(), secret: nc.secret })
      await refresh()
      if (id) set({ connectionId: id })
      setAdding(false); setNc({ name: '', url: '', headerName: 'X-Portal-Key', secret: '' })
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  const check = async () => {
    setMsg(''); setScan(undefined); setBusy(true)
    try { setScan(await scanPortal({ source, connectionId: portal.connectionId, path: portal.path, html: portal.html })) }
    catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="inspector portal-insp">
      <h3>Portal page</h3>
      <small className="hint">Your own HTML page inside the app. It runs in a sandbox: it cannot see the app or your login. Its calls to n8n go through the app, which adds the credentials below and only lets through the workflows you list.</small>

      {blocked.length > 0 && (
        <div className="ss-warn" role="status">
          <b>Blocked just now:</b> the page tried to call
          {blocked.map((b) => (
            <div key={b} className="frow"><code className="grow">{b}</code>
              <button type="button" onClick={() => { addCalls([b]); onForget(b) }}>Allow</button>
              <button type="button" onClick={() => onForget(b)} aria-label={`Ignore ${b}`}>✕</button>
            </div>
          ))}
          <small>Save a draft and reload after allowing.</small>
        </div>
      )}

      <details className="sect" open>
        <summary>1 · Where the page comes from</summary>
        <div className="stack">
          <div className="seg ss-seg">
            <button type="button" className={source === 'n8n' ? 'on' : ''} onClick={() => set({ source: 'n8n' })}>From n8n</button>
            <button type="button" className={source === 'html' ? 'on' : ''} onClick={() => set({ source: 'html' })}>Paste HTML</button>
          </div>
          {source === 'n8n' ? (
            <>
              <label>n8n credentials for this page
                <select value={adding ? '__new' : conn?.id ?? portal.connectionId ?? ''} onChange={(e) => { if (e.target.value === '__new') setAdding(true); else { setAdding(false); set({ connectionId: e.target.value || undefined }) } }}>
                  <option value="">— choose —</option>
                  {conns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.url ? ` · ${c.url.replace(/^https?:\/\//, '')}` : ''}</option>)}
                  <option value="__new">+ New credentials…</option>
                </select>
              </label>
              {conn && !adding && <small className="hint">Sends <code>{conn.headerName || '(no header)'}</code>{conn.hasSecret ? ' with the saved secret' : ' (no secret saved)'} to <code>{conn.url}</code>. Change it under Settings → Connections.</small>}
              {adding && (
                <div className="fcard">
                  <label>Name<input value={nc.name} placeholder={`${pageName} (n8n)`} onChange={(e) => setNc({ ...nc, name: e.target.value })} /></label>
                  <label>n8n address<input value={nc.url} placeholder="https://n8n.yourcompany.com" spellCheck={false} onChange={(e) => setNc({ ...nc, url: e.target.value })} /></label>
                  <label>Header name<input value={nc.headerName} spellCheck={false} onChange={(e) => setNc({ ...nc, headerName: e.target.value })} /></label>
                  <label>Header value (secret)<input type="password" value={nc.secret} autoComplete="new-password" onChange={(e) => setNc({ ...nc, secret: e.target.value })} /></label>
                  <small className="hint">In n8n, put a <b>Header Auth</b> credential on each Webhook node with this same header name and value. Then only this app can call them. The secret is stored encrypted and is never shown again.</small>
                  <div className="frow">
                    <button type="button" className="primary" disabled={busy || !nc.url.trim()} onClick={createCreds}>Save credentials</button>
                    <button type="button" onClick={() => setAdding(false)}>Cancel</button>
                  </div>
                </div>
              )}
              <label>Page address (webhook path)
                <input value={portal.path ?? ''} placeholder="portal-for-managers" spellCheck={false} onChange={(e) => set({ path: e.target.value.trim().replace(/^\/+/, '').replace(/^webhook\//, '') || undefined })} />
                <small>The app reads <code>{conn?.url ?? 'https://your-n8n'}/webhook/{portal.path || '…'}</code> each time the page opens.</small>
              </label>
            </>
          ) : (
            <label>HTML<textarea className="code" rows={8} spellCheck={false} value={portal.html ?? ''} placeholder="<!doctype html>…" onChange={(e) => set({ html: e.target.value })} /></label>
          )}
          <button type="button" disabled={busy || (source === 'n8n' ? !portal.connectionId || !portal.path : !portal.html)} onClick={check}>Check the page and find its workflows</button>
          {msg && <small className="ss-err">⚠ {msg}</small>}
          {scan && (
            <div className="stack">
              <small className="ss-ok">✓ Page loaded{scan.title ? `: “${scan.title}”` : ''} ({Math.max(1, Math.round(scan.bytes / 1024))} KB)</small>
              {scan.paths.length === 0 ? <small className="hint">No workflow addresses found in it.</small> : (
                <>
                  <small>It seems to call:</small>
                  <ul className="portal-paths">{scan.paths.map((p) => <li key={p}><code>{p}</code>{calls.includes(p) ? <small className="ss-ok"> allowed</small> : <button type="button" onClick={() => addCalls([p])}>Allow</button>}</li>)}</ul>
                  <button type="button" onClick={() => addCalls(scan.paths)}>Allow all of these</button>
                </>
              )}
            </div>
          )}
        </div>
      </details>

      <details className="sect" open>
        <summary>2 · Workflows this page may call{calls.length ? ` (${calls.length})` : ''}</summary>
        <div className="stack">
          {calls.length === 0 && <small className="ss-err">Nothing is allowed yet, so every call the page makes is refused.</small>}
          <ul className="portal-paths">
            {calls.map((c) => <li key={c}><code>{c}</code><button type="button" aria-label={`Remove ${c}`} onClick={() => set({ calls: calls.filter((x) => x !== c) })}>✕</button></li>)}
          </ul>
          <div className="frow">
            <input value={newCall} placeholder="sling-employees  or  sling-*" spellCheck={false} onChange={(e) => setNewCall(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && newCall.trim()) { addCalls([newCall]); setNewCall('') } }} />
            <button type="button" disabled={!newCall.trim()} onClick={() => { addCalls([newCall]); setNewCall('') }}>Add</button>
          </div>
          <small className="hint">Use <code>name-*</code> to allow every workflow starting with that name.</small>
          <label className="check"><input type="checkbox" checked={portal.allowTest ?? false} onChange={(e) => set({ allowTest: e.target.checked })} />Also allow test addresses (<code>/webhook-test/</code>)</label>
        </div>
      </details>

      <details className="sect">
        <summary>3 · Who is asking{portal.sendUser === false ? ' · off' : ''}</summary>
        <div className="stack">
          <label className="check"><input type="checkbox" checked={portal.sendUser !== false} onChange={(e) => set({ sendUser: e.target.checked })} />Tell n8n who is using the page</label>
          <small className="hint">Adds <code>x-app-user</code>, <code>x-app-role</code> and <code>x-app-time</code> to every call, plus <code>x-app-signature</code>: a signature made with the secret above, so a workflow can check the call really came from the app and who started it.</small>
          <details className="ss-help"><summary>How a workflow checks it</summary><pre className="portal-code">{CHECK_SNIPPET}</pre></details>
        </div>
      </details>

      <details className="sect">
        <summary>4 · Outside scripts</summary>
        <div className="stack">
          <label>Hosts the page may load scripts from (one per line)
            <textarea className="code" rows={3} spellCheck={false} value={(portal.scripts ?? []).join('\n')} placeholder={DEFAULT_HOSTS.join('\n')}
              onChange={(e) => set({ scripts: e.target.value.trim() ? e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) : undefined })} />
            <small>Empty = {DEFAULT_HOSTS.map((h) => h.replace('https://', '')).join(', ')}. Addresses must start with https://.</small>
          </label>
          <small className="hint">The page cannot make its own network requests (only calls to n8n through the app), has no cookies or storage between visits, and ordinary form submits are switched off.</small>
        </div>
      </details>

      <div className="frow">
        <button type="button" onClick={onReload}>Reload the page</button>
      </div>
      <small className="hint">{dirty ? 'The preview shows your last saved draft. Press Save draft to see these changes.' : 'The preview shows your saved draft.'}</small>
    </div>
  )
}
