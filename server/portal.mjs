// Portal pages: a whole page of your own HTML (usually served by an n8n webhook) shown inside the app.
// The HTML runs in a sandbox. Its calls to n8n are sent through the app's server, which adds the credentials saved for
// that page, tells n8n who is asking (signed), and only lets through the workflows the page is set up to call.
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHIM = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'portal-shim.js'), 'utf8')

export const DEFAULT_SCRIPT_HOSTS = ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com']

/** A webhook path such as "sling-employees" or "reports/run": no dots-dots, no odd characters. null when it is not acceptable. */
export function normPath(input) {
  let s = String(input ?? '').trim()
  try { s = decodeURIComponent(s) } catch { return null }
  s = s.replace(/^\/+/, '').replace(/\/+$/, '').replace(/^webhook\//, '')
  if (!s || s.length > 200) return null
  if (!/^[\w.~:@\/-]+$/.test(s)) return null
  if (s.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return null
  return s
}

/** May this page call this workflow? Exact paths, or a prefix ending in * ("sling-*"). Test URLs only when switched on. */
export function callAllowed(portal, mode, path) {
  if (mode !== 'webhook' && mode !== 'webhook-test') return false
  if (mode === 'webhook-test' && !portal?.allowTest) return false
  const p = normPath(path)
  if (!p) return false
  for (const raw of portal?.calls ?? []) {
    const rule = String(raw ?? '').trim().replace(/^\/+/, '').replace(/^webhook(?:-test)?\//, '')
    if (!rule) continue
    if (rule.endsWith('*') ? p.startsWith(rule.slice(0, -1)) : p === rule) return true
  }
  return false
}

/** Webhook paths (and the title) found in a page, to save typing them in by hand. */
export function scanHtml(html) {
  const text = String(html ?? '')
  const found = new Set()
  for (const m of text.matchAll(/\/webhook(?:-test)?\/([A-Za-z0-9_.~:\/-]+)/g)) {
    const p = normPath(m[1].replace(/[.:\/-]+$/, ''))
    if (p && !p.includes('...')) found.add(p)
  }
  // helpers like api("stripe-xero-orgs") or api('department-reporting-run')
  for (const m of text.matchAll(/\bapi\(\s*['"]([A-Za-z0-9_.~\/-]+)['"]/g)) { const p = normPath(m[1]); if (p) found.add(p) }
  const title = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 120)
  return { title: title || '', paths: [...found].sort() }
}

/** The headers a portal page is served with: a sandbox with no way to reach the app, and only the outside scripts you allow. */
export function portalCsp(portal, appOrigin = "'self'") {
  const hosts = (portal?.scripts ?? DEFAULT_SCRIPT_HOSTS).filter((h) => /^https:\/\/[\w.-]+(:\d+)?$/.test(String(h))).join(' ')
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${hosts}`.trim(),
    "style-src 'unsafe-inline' https:",
    "img-src data: blob: https:",
    "font-src data: https:",
    "media-src data: blob: https:",
    "connect-src data: blob:",
    "frame-src 'self' data: blob:",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${appOrigin}`,
    'sandbox allow-scripts allow-popups allow-downloads allow-forms allow-modals',
  ].join('; ')
}

const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

/** Puts the shim at the very start of the page's <head> (without disturbing the doctype). */
export function injectShim(html, config) {
  const tag = `<script>${SHIM.replace('__PORTAL_CONFIG__', () => jsonForScript(config))}</script>`
  const s = String(html ?? '')
  let m = /<head(\s[^>]*)?>/i.exec(s)
  if (m) return s.slice(0, m.index + m[0].length) + tag + s.slice(m.index + m[0].length)
  m = /<html(\s[^>]*)?>/i.exec(s)
  if (m) return s.slice(0, m.index + m[0].length) + '<head>' + tag + '</head>' + s.slice(m.index + m[0].length)
  m = /^\s*<!doctype[^>]*>/i.exec(s)
  if (m) return s.slice(0, m[0].length) + tag + s.slice(m[0].length)
  return tag + s
}

/** What n8n is told about the person: name, role, time, and a signature made with the page's secret so a Code node can check it. */
export function identityHeaders(secret, name, role, now = Date.now()) {
  const h = { 'x-app-user': String(name).slice(0, 100), 'x-app-role': String(role), 'x-app-time': String(now) }
  if (secret) h['x-app-signature'] = createHmac('sha256', secret).update(`${h['x-app-user']}\n${h['x-app-role']}\n${h['x-app-time']}`).digest('hex')
  return h
}

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** A plain page for "not found", "n8n did not answer" and similar, shown inside the portal frame. */
export function messagePage(title, detail) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;color:#1d2433;background:#f6f7f9}
@media(prefers-color-scheme:dark){body{background:#14171c;color:#e8ebf0}}main{max-width:520px;padding:24px}h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#6b7487}</style>
<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main>`
}
