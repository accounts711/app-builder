// Web links in field values: a URL field, or a text, formula or lookup field that holds one or more web addresses. Pictures
// are shown as pictures and other links as short clickable links, instead of the long address. Pure (no React, no CSS), so the
// tests can run it directly.
//
// Only http and https count (never javascript:, data: or a bare path), and only https pictures are drawn as pictures: the app's
// security header only lets the page load https pictures, and an http picture on an https page would be blocked anyway.

/** How a column shows links: 'auto' (pictures when the address looks like one, otherwise a link), 'picture' (every https
 * link is a picture: for picture services whose addresses have no .jpg), 'text' (the address as typed, as before). */
export type LinkDisplay = 'auto' | 'picture' | 'text'

export const LINK_DISPLAY_LABELS: Record<LinkDisplay, string> = {
  auto: 'Pictures and links (automatic)',
  picture: 'Always as pictures',
  text: 'Plain text',
}

/** Field types that can hold web addresses. */
export const LINKABLE_TYPES = new Set(['URL', 'SingleLineText', 'LongText', 'Formula', 'Lookup', 'Rollup'])

/** A link found in a value. `image` is true when it should be drawn as a picture. */
export interface LinkItem { url: string; image: boolean; label: string }

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|heic|heif|jfif|tiff?)$/i
const IMAGE_FORMAT = /^(png|jpe?g|gif|webp|avif|svg)$/i
/** Picture services whose addresses often have no file ending. */
const IMAGE_HOSTS = [/^images\.unsplash\.com$/i, /^i\.imgur\.com$/i, /^(lh\d|drive)\.googleusercontent\.com$/i, /^i\.ibb\.co$/i, /^pbs\.twimg\.com$/i, /^res\.cloudinary\.com$/i, /^images\.pexels\.com$/i, /^cdn\.shopify\.com$/i, /^v5\.airtableusercontent\.com$/i, /^dl\.airtable\.com$/i]

/** The address when `s` is a single http(s) web address (nothing else around it), else undefined. */
export function httpUrl(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined
  const t = s.trim()
  if (!/^https?:\/\/[^\s<>"'`]+$/i.test(t) || t.length > 4096) return undefined
  try {
    const u = new URL(t)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return undefined
    if (u.username || u.password) return undefined // https://user:pass@… is a trick to hide the real site
    return u.href
  } catch { return undefined }
}

/** Does this address look like a picture? (file ending, a format= setting, or a known picture service.) */
export function looksLikeImage(url: string): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  let path = u.pathname
  try { path = decodeURIComponent(path) } catch { /* keep it encoded */ }
  if (IMAGE_EXT.test(path)) return true
  for (const k of ['format', 'fm', 'ext']) { const f = u.searchParams.get(k); if (f && IMAGE_FORMAT.test(f)) return true }
  return IMAGE_HOSTS.some((h) => h.test(u.hostname))
}

/** A short name for a link: the site and, when there is one, the last part of the address ("example.com › photo.jpg"). */
export function linkLabel(url: string): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  const host = u.hostname.replace(/^www\./i, '')
  const parts = u.pathname.split('/').filter(Boolean)
  let last = parts[parts.length - 1] ?? ''
  try { last = decodeURIComponent(last) } catch { /* keep it encoded */ }
  if (last.length > 40) last = last.slice(0, 18) + '…' + last.slice(-18)
  return last ? `${host} › ${last}` : host
}

/** The pieces of a value that could each be an address: strings split on spaces, new lines and ", " (a comma inside an
 * address, as picture services use, is kept). Lookups arrive as lists. */
function pieces(v: unknown): unknown[] {
  if (typeof v === 'string') {
    const t = v.trim()
    if (t.startsWith('[')) { try { const a = JSON.parse(t); if (Array.isArray(a)) return a.flatMap(pieces) } catch { /* plain text */ } }
    return t.split(/\s*[\r\n]+\s*|,\s+|\s+/).filter(Boolean)
  }
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined && x !== '').flatMap(pieces) // a linked record with no value
  return [v]
}

/**
 * The links in a value, or [] when it is anything else. Only when the WHOLE value is addresses: "see https://x" stays text,
 * so a sentence never loses its words. `display` is the column's choice ('text' means no links at all). At most 50.
 */
export function linksIn(v: unknown, display: LinkDisplay = 'auto'): LinkItem[] {
  if (display === 'text' || v === null || v === undefined || v === '') return []
  if (typeof v !== 'string' && !Array.isArray(v)) return []
  const ps = pieces(v)
  if (!ps.length || ps.length > 50) return []
  const out: LinkItem[] = []
  for (const p of ps) {
    const url = httpUrl(p)
    if (!url) return []
    const https = url.startsWith('https:')
    out.push({ url, image: https && (display === 'picture' || looksLikeImage(url)), label: linkLabel(url) })
  }
  return out
}

/** True when a value holds at least one link drawn as a picture (for "show pictures as" options and picture layouts). */
export const hasImageLinks = (v: unknown, display: LinkDisplay = 'auto') => linksIn(v, display).some((x) => x.image)

/** For a picture the person chose on purpose (a gallery cover, a side photo): every https link counts as a picture. */
export const imageLinksIn = (v: unknown): LinkItem[] => {
  const all = linksIn(v, 'picture').filter((x) => x.image)
  // addresses that look like pictures first: "page, picture" must still show the picture as the cover
  return [...all.filter((x) => looksLikeImage(x.url)), ...all.filter((x) => !looksLikeImage(x.url))]
}

/** A picture address typed into a designed page: https only (relative paths to this app are fine too). */
export function safeImageSrc(src: unknown): string | undefined {
  if (typeof src !== 'string') return undefined
  const t = src.trim()
  if (/^\/(?!\/)/.test(t)) return t
  const u = httpUrl(t)
  return u && u.startsWith('https:') ? u : undefined
}
