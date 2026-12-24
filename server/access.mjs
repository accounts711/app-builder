// Who a setting lets through. Pages, apps, edit rights, forms and buttons all keep their audience as a list of entries:
//   'supervisor'   every supervisor        'floor'   all floor staff        'user:sam'   one named person
// A person is let in if the list names their role OR names them. Admins are never decided here (they always get through).
export const PERSON = 'user:'
export const personEntry = (username) => PERSON + String(username ?? '').trim().toLowerCase()
const VALID = /^(supervisor|floor|user:[a-z0-9][a-z0-9._@-]{1,39})$/

/** Does this list let this signed-in person through? `who` is { role, user? }. A missing list lets nobody through. */
export function listAllows(list, who) {
  if (!Array.isArray(list) || !who) return false
  const name = who.user?.username
  return list.includes(who.role) || (!!name && list.includes(PERSON + name))
}

/** A page is open to everyone who can open the app unless it carries a list. */
export const pageAllows = (page, user) => !Array.isArray(page?.roles) || listAllows(page.roles, { role: user.role, user })

/**
 * May this person open the app? An app with its own list (`layout.access`) lets in exactly the people and roles on it, whatever
 * apps they were given in Settings -> People. Without a list, the apps given to the person decide, as before.
 */
export function appOpens(user, app) {
  const own = app?.layout?.access
  if (Array.isArray(own)) return listAllows(own, { role: user.role, user })
  return user.apps === 'all' || (user.apps ?? []).includes(app.rowId)
}

/** Keeps only well-formed entries, once each. Anything that is not a list gives undefined. */
export const cleanList = (list) => (Array.isArray(list) ? [...new Set(list.filter((x) => typeof x === 'string' && VALID.test(x)))] : undefined)

/** Tidies the lists a saved app carries on its own (the app's list and each page's list), so garbage never reaches the checks. */
export function tidyAccess(layout) {
  if (!layout || typeof layout !== 'object') return layout
  if ('access' in layout) { const a = cleanList(layout.access); if (a) layout.access = a; else delete layout.access }
  for (const p of Array.isArray(layout.pages) ? layout.pages : []) {
    if (p && typeof p === 'object') { delete p.locked; for (const b of Array.isArray(p.blocks) ? p.blocks : []) if (b && typeof b === 'object') delete b.locked } // only ever set while sending (visits.mjs)
    if (p && typeof p === 'object' && 'roles' in p) { const r = cleanList(p.roles); if (r) p.roles = r; else delete p.roles }
  }
  return layout
}

/**
 * What a non-admin is allowed to know of an app's rules: their own name stays on the lists they appear in (the screen needs it
 * to decide what to show), other people's names are removed, and the app's own list is dropped.
 */
export function scrubFor(layout, user) {
  const mine = PERSON + user.username
  const keep = (x) => !(typeof x === 'string' && x.startsWith(PERSON) && x !== mine)
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const o = {}
      for (const [k, x] of Object.entries(v)) o[k] = (k === 'roles' || k === 'editRoles') && Array.isArray(x) ? x.filter(keep) : walk(x)
      return o
    }
    return v
  }
  const { access, ...rest } = layout
  return walk(rest)
}

/** A removed person's name comes off every list in a layout (the app's own, pages, edit rights, forms, buttons). Returns the tidied copy and whether anything changed. */
const LIST_KEYS = new Set(['access', 'roles', 'editRoles'])
export function forget(layout, username) {
  const entry = personEntry(username)
  let changed = false
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const o = {}
      for (const [k, x] of Object.entries(v)) {
        if (LIST_KEYS.has(k) && Array.isArray(x) && x.includes(entry)) { changed = true; o[k] = x.filter((e) => e !== entry) } else o[k] = walk(x)
      }
      return o
    }
    return v
  }
  return { value: walk(layout), changed }
}
