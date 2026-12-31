// The pictures and files of one field: which exactly to take off, and whether two lists hold the same ones. Phones call every
// photo image.jpg, so a name never says which picture is meant: NocoDB's own id does, or else where the file is kept.
const fail = (status, message) => Object.assign(new Error(message), { status })
const CHANGED = 'Not saved: somebody else has changed these pictures meanwhile. Look at them again, then take off the right one.'

export const parseAttachments = (v) => { if (Array.isArray(v)) return v; if (typeof v === 'string' && v.trim().startsWith('[')) { try { return JSON.parse(v) } catch { return [] } } return [] }

/** A picture as NocoDB keeps it, without the links it adds when it is read (they run out). */
export const bareFile = (f) => (f && typeof f === 'object' ? Object.fromEntries(Object.entries(f).filter(([k]) => !['signedPath', 'signedUrl', 'thumbnails'].includes(k))) : f)

/** What a page asks to take off: { id, path, url, at } for each picture (`at`: its place in the list), or text from a page loaded before that. */
export function readRemove(list) {
  if (!Array.isArray(list)) return []
  if (list.length > 500) throw fail(400, 'That is too many pictures at once.')
  return list.map((r) => {
    if (typeof r === 'string' && r) return r
    if (!r || typeof r !== 'object' || ![r.id, r.path, r.url].some((x) => typeof x === 'string' && x)) throw fail(400, 'Which picture? Reload the page and try again.')
    return { id: r.id, path: r.path, url: r.url, at: r.at }
  })
}

const same = (a, r) => (r.id && a.id ? a.id === r.id : (!!r.path && a.path === r.path) || (!!r.url && a.url === r.url))
/** The list without exactly the pictures named, one entry for each. Anything not certain is refused, and then nothing is taken off. */
export function takeOff(existing, remove) {
  const list = parseAttachments(existing).filter(Boolean), left = new Set(list.keys())
  for (const r of remove) {
    let hits = [...list.keys()].filter((i) => (typeof r === 'string' ? list[i].path === r || list[i].url === r : same(list[i], r)))
    if (typeof r === 'string' && !hits.length) {
      hits = [...list.keys()].filter((i) => list[i].title === r)
      if (hits.length > 1) throw fail(409, `Not saved: ${hits.length} pictures here are called “${r}”, so it is not clear which one to take off. Reload the page and try again.`)
    }
    hits = hits.filter((i) => left.has(i))
    if (!hits.length) throw fail(409, CHANGED)
    left.delete(hits.includes(r.at) ? r.at : hits[0]) // (the same picture twice: the one that was pressed)
  }
  return [...left].map((i) => list[i])
}

/** Do two values of a picture field hold the same files, in the same order? (Links and ids may differ: NocoDB gives new ones.) */
export const sameFiles = (a, b) => { const said = (v) => JSON.stringify(parseAttachments(v).filter(Boolean).map((f) => [f.path ?? f.url, f.title])); return said(a) === said(b) }
