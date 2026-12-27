// Sensitive pages, sections and elements: people who may see them enter their PIN (or password) again on every visit.
//   page.sensitive            the whole page        layout.sensitiveSections   every page in these menu sections (by name)
//   block.sensitive           one element on a page
// One right PIN opens one "visit" to one page, with everything on it. The visit ends when they leave the page, sign out, or the
// screen has not been heard from for a while; it is kept in memory only, so a restart ends them all.
import { randomBytes } from 'node:crypto'

// ---------- which parts are sensitive (the builder has the same rules in builder/src/sensitive-core.ts) ----------
/** Menu sections are matched as the side bar shows them (nav-core.ts cleanGroup, groupKey): no stray spaces, 40 letters, capitals or not. */
export const sectionKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 40).trim().toLowerCase()
/** Anything but a clear "no" counts as sensitive, so a damaged setting never opens a page. */
const on = (v) => v !== undefined && v !== null && v !== false
export function pageSensitive(layout, page) {
  if (on(page?.sensitive)) return true
  const k = sectionKey(page?.group), list = layout?.sensitiveSections
  if (!k || !on(list)) return false
  return Array.isArray(list) ? list.some((s) => sectionKey(s) === k) : true
}
const blocksOf = (page) => (Array.isArray(page?.blocks) ? page.blocks : [])
export const pageAsks = (layout, page) => pageSensitive(layout, page) || blocksOf(page).some((b) => on(b?.sensitive))
export const appAsks = (layout) => (Array.isArray(layout?.pages) ? layout.pages : []).some((p) => pageAsks(layout, p))

/** Every saved popup layout named somewhere in `from`, and those the lists inside them open. */
export function viewsUsed(from, views) {
  const used = new Set()
  const look = (v) => {
    if (Array.isArray(v)) { v.forEach(look); return }
    if (!v || typeof v !== 'object') return
    for (const [k, x] of Object.entries(v)) {
      if (k === 'recordViewId' && typeof x === 'string' && !used.has(x)) { used.add(x); for (const w of views) if (w?.id === x) look(w) } else look(x)
    }
  }
  look(from)
  return used
}

/**
 * The app as someone sees it before their PIN: a sensitive page is only its name, a sensitive element only its title and size, and
 * popup layouts that only those use are gone. `openPage`: the page they are visiting, which they see whole.
 * Everything that decides what a person may read or change works from this, so what is not in it cannot be reached either.
 */
export function lockLayout(layout, openPage) {
  if (!layout || !Array.isArray(layout.pages)) return layout
  let locked = false
  const pages = layout.pages.map((p) => {
    if (!p || (openPage !== undefined && p.id === openPage)) return p
    if (pageSensitive(layout, p)) { locked = true; return { id: p.id, name: p.name, ...(p.group !== undefined ? { group: p.group } : {}), sensitive: true, locked: true, blocks: [] } }
    if (!blocksOf(p).some((b) => on(b?.sensitive))) return p
    locked = true
    return { ...p, blocks: p.blocks.map((b) => (on(b?.sensitive) ? { id: b.id, type: b.type, title: b.title, span: b.span, ...(b.newRow ? { newRow: b.newRow } : {}), ...(b.under ? { under: b.under } : {}), sensitive: true, locked: true, config: {} } : b)) }
  })
  if (!locked) return layout
  const out = { ...layout, pages }
  if (Array.isArray(layout.popupViews)) { const used = viewsUsed(pages, layout.popupViews); out.popupViews = layout.popupViews.filter((v) => v && used.has(v.id)) }
  return out
}

/** A workflow's address, written one way however it was typed: no host, no "webhook/" in front, no question part, small letters. */
export function hookKey(address) {
  let s = String(address ?? '').trim().replace(/^https?:\/\/[^/]*/i, '').replace(/[?#].*$/s, '')
  try { s = decodeURIComponent(s) } catch { /* as typed */ }
  return s.replace(/\/+/g, '/').replace(/^\/|\/$/g, '').replace(/^webhook(-test|-waiting)?\//i, '').toLowerCase()
}
/** Is this workflow used anywhere in the app as given: by a button, or as (or from) a portal page? */
export function namesHook(layout, key) {
  const look = (v) => (Array.isArray(v) ? v.some(look) : !!v && typeof v === 'object' && Object.entries(v).some(([k, x]) => (k === 'webhook' && typeof x === 'string' ? !!x.trim() && hookKey(x) === key : look(x))))
  const portal = (p) => !!p && ((!!String(p.path ?? '').trim() && hookKey(p.path) === key) || (Array.isArray(p.calls) ? p.calls : []).some((c) => { const r = hookKey(c); return r.endsWith('*') ? key.startsWith(r.slice(0, -1)) : !!r && r === key }))
  return look(layout?.popupViews) || (Array.isArray(layout?.pages) ? layout.pages : []).some((p) => portal(p?.portal) || look(p?.blocks))
}

// ---------- visits ----------
/** The screen says it is still on the page every half minute; after this long without a word the visit is over. */
export const VISIT_MS = 2 * 60 * 1000
const PER_SCREEN = 20

export function createVisits({ now = Date.now, ttl = VISIT_MS } = {}) {
  const map = new Map() // token -> { sid, appId, pageId, seen }
  const over = (v) => now() - v.seen > ttl
  return {
    open(sid, appId, pageId) {
      for (const [k, v] of map) if (over(v)) map.delete(k)
      const mine = [...map].filter(([, v]) => v.sid === sid)
      for (const [k] of mine.slice(0, Math.max(0, mine.length - PER_SCREEN + 1))) map.delete(k)
      const token = randomBytes(24).toString('base64url')
      map.set(token, { sid, appId, pageId, seen: now() })
      return token
    },
    /** The visit this token stands for, when it is this sign-in's and still going. `touch`: heard from the screen, so it lasts longer. */
    get(token, sid, { touch = true } = {}) {
      const v = typeof token === 'string' ? map.get(token) : undefined
      if (!v || v.sid !== sid) return undefined
      if (over(v)) { map.delete(token); return undefined }
      if (touch) v.seen = now()
      return { appId: v.appId, pageId: v.pageId }
    },
    close(token, sid) { if (map.get(token)?.sid === sid) map.delete(token) },
    closeAll(sid) { for (const [k, v] of map) if (v.sid === sid) map.delete(k) },
    get size() { return map.size },
  }
}
