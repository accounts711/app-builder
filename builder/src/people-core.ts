// People, PINs, passkeys and the studio network: the small rules and words the screens share. Pure (no React, no relative
// imports) so it can be tested on its own with node --test.

/** The roles a named person can have. A named Admin works exactly like the shared admin password. */
export type PersonRole = 'admin' | 'supervisor' | 'floor'
export const PERSON_ROLES: PersonRole[] = ['admin', 'supervisor', 'floor']
export const PERSON_ROLE_LABELS: Record<PersonRole, string> = { admin: 'Admin', supervisor: 'Supervisor', floor: 'Floor staff' }
export const PERSON_ROLE_PLURALS: Record<PersonRole, string> = { admin: 'Admins', supervisor: 'Supervisors', floor: 'Floor staff' }
export const PERSON_ROLE_HINTS: Record<PersonRole, string> = {
  admin: 'Builds apps and changes settings, including people and security. The same as the admin password, with their own name.',
  supervisor: 'Runs the floor. Can do whatever you allow supervisors to do in each app.',
  floor: 'Uses the apps you give them, usually on the studio tablets.',
}

// ---------- PINs and passwords ----------
/** Why a PIN can't be used ('' when it is fine). Same rules as the server: 4 numbers, not all one number, not a straight run. */
export function pinProblem(pin: string): string {
  if (!/^\d{4}$/.test(pin)) return 'A PIN is 4 numbers.'
  if (/^(\d)\1+$/.test(pin)) return 'Pick a PIN that is not the same number over and over.'
  const d = [...pin].map(Number)
  const run = (step: number) => d.every((x, i) => i === 0 || x === d[i - 1] + step)
  if (run(1) || run(-1)) return 'Pick a PIN that is not a straight run like 1234 or 9876.'
  return ''
}

/** Why a new password can't be used ('' when it is fine). Admins need a longer one. */
export function passwordProblem(pw: string, role: PersonRole): string {
  const min = role === 'admin' ? 8 : 6
  return pw.length < min ? `A password needs at least ${min} characters${role === 'admin' ? ' for an admin' : ''}.` : ''
}
export const passwordRule = (role: PersonRole) => `At least ${role === 'admin' ? 8 : 6} characters.`

/** Adds a digit typed on the lock keypad (new PINs have 4 numbers; ones chosen before that rule can have up to 8). */
export const keypadAdd = (pin: string, digit: string, max = 8) => (/^\d$/.test(digit) && pin.length < max ? pin + digit : pin)

/**
 * A password that is easy to read out or type on a tablet: three groups of four, no look-alike letters (no 0/o, 1/l/i).
 * `random(n)` gives n random bytes (crypto.getRandomValues in the browser).
 */
const PW_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
export function makePassword(random: (n: number) => Uint8Array): string {
  const out: string[] = []
  const limit = 256 - (256 % PW_CHARS.length) // throw away bytes that would make some letters more likely than others
  while (out.length < 12) for (const b of random(16)) if (b < limit && out.length < 12) out.push(PW_CHARS[b % PW_CHARS.length])
  return [out.slice(0, 4), out.slice(4, 8), out.slice(8)].map((g) => g.join('')).join('-')
}

/** A PIN nobody would guess first: 4 random numbers that follow the rules. */
export function makePin(random: (n: number) => Uint8Array): string {
  for (;;) {
    const out = [...random(16)].filter((b) => b < 250).slice(0, 4).map((b) => b % 10).join('')
    if (!pinProblem(out)) return out
  }
}
/** Why a Google account's address can't be used ('' when it is fine). */
export const emailProblem = (v: string) => (/^[^\s@<>"(),;:\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v.trim()) ? '' : 'Type the full address of their Google account, like name@example.com.')

// ---------- names, times, devices ----------
/** The letter shown in a person's round avatar. */
export function initialOf(name?: string): string {
  const first = [...(name ?? '').trim()][0]
  return first ? first.toUpperCase() : '?'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago", then the date ("12 Mar", or "12 Mar 2025" in another year). */
export function relativeTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, (now - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const days = Math.floor(h / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  const d = new Date(t), y = new Date(now).getFullYear()
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === y ? '' : ' ' + d.getFullYear()}`
}

/** A first guess at a name for a new passkey: the kind of device it is being added on ("iPhone", "Mac", "Windows PC"…). */
export function deviceName(userAgent: string, maxTouchPoints = 0): string {
  const ua = userAgent || ''
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'iPad' // iPads say "Macintosh" but have a touch screen
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet'
  if (/CrOS/.test(ua)) return 'Chromebook'
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows PC'
  if (/Linux/.test(ua)) return 'Linux computer'
  return 'This device'
}

// ---------- lock times ----------
export const LOCK_CHOICES = [0, 1, 2, 5, 10, 15, 30, 60, 120, 240] as const
/** "Never", "1 minute", "15 minutes", "1 hour", "4 hours". */
export function lockLabel(min: number): string {
  if (!min) return 'Never'
  if (min >= 60 && min % 60 === 0) { const h = min / 60; return `${h} hour${h === 1 ? '' : 's'}` }
  return `${min} minute${min === 1 ? '' : 's'}`
}
/** How often to tell the server the screen is in use: once a minute, or more often for very short lock times. */
export const activityEvery = (lockMinutes: number) => Math.max(10000, Math.min(60000, (lockMinutes * 60000) / 2))

// ---------- the people list ----------
export interface PersonLike { username: string; displayName?: string; email?: string; role: PersonRole; disabled?: boolean }
/** People matching the search box and the chosen role chip ('' = everyone). */
export function filterPeople<T extends PersonLike>(list: T[], q: string, role: PersonRole | ''): T[] {
  const needle = q.trim().toLowerCase()
  return list.filter((u) => (!role || u.role === role) && (!needle || u.username.toLowerCase().includes(needle) || (u.displayName ?? '').toLowerCase().includes(needle) || (u.email ?? '').includes(needle)))
}
export function roleCounts(list: PersonLike[]): Record<PersonRole | '', number> {
  const c: Record<PersonRole | '', number> = { '': list.length, admin: 0, supervisor: 0, floor: 0 }
  for (const u of list) if (u.role in c) c[u.role]++
  return c
}
/** Admins first, then supervisors, then floor staff; by name within each. */
export function sortPeople<T extends PersonLike>(list: T[]): T[] {
  const name = (u: T) => (u.displayName || u.username).toLowerCase()
  return [...list].sort((a, b) => PERSON_ROLES.indexOf(a.role) - PERSON_ROLES.indexOf(b.role) || name(a).localeCompare(name(b)))
}

// ---------- base64url (passkeys send their binary parts like this) ----------
export function toB64url(bytes: ArrayBuffer | ArrayBufferView): string {
  const u = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let s = ''
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}

// ---------- the studio network ----------
// The server decides for real; these let the Security screen say at once whether an address is written correctly and whether
// "you are on the studio network" would still be true with the changes not saved yet.
interface Parsed { v: 4 | 6; n: bigint }
function parseV4(s: string): bigint | null {
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return null
  let n = 0n
  for (const p of m.slice(1)) { const x = Number(p); if (x > 255) return null; n = (n << 8n) | BigInt(x) }
  return n
}
function parseV6(s: string): bigint | null {
  s = s.replace(/%.*$/, '') // a zone like %eth0
  let tail: number[] = []
  const v4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/) // the last two groups written as IPv4 (::ffff:1.2.3.4)
  if (v4) {
    const n = parseV4(v4[2])
    if (n === null) return null
    tail = [Number(n >> 16n), Number(n & 0xffffn)]
    s = v4[1].endsWith('::') ? v4[1] : v4[1].slice(0, -1)
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const part = (h: string) => (h === '' ? [] : h.split(':'))
  const head = part(halves[0]), back = halves.length === 2 ? part(halves[1]) : []
  const want = 8 - tail.length
  if (halves.length === 1 ? head.length !== want : head.length + back.length > want - 1) return null // :: stands for one group or more
  const groups = halves.length === 1 ? head : [...head, ...Array(want - head.length - back.length).fill('0'), ...back]
  let n = 0n
  for (const g of groups) { if (!/^[0-9a-f]{1,4}$/i.test(g)) return null; n = (n << 16n) | BigInt(parseInt(g, 16)) }
  for (const t of tail) n = (n << 16n) | BigInt(t)
  return n
}
/** An address as a number. IPv4 written inside IPv6 (::ffff:1.2.3.4) counts as the IPv4 address, as the server does. */
export function parseIp(s: string): Parsed | null {
  s = s.trim()
  const v4 = parseV4(s)
  if (v4 !== null) return { v: 4, n: v4 }
  if (!s.includes(':')) return null
  const v6 = parseV6(s)
  if (v6 === null) return null
  if (v6 >> 32n === 0xffffn) return { v: 4, n: v6 & 0xffffffffn }
  return { v: 6, n: v6 }
}
/** One address, or a range written as address/length ("203.0.113.0/24"). */
export function parseNetwork(s: string): (Parsed & { len: number }) | null {
  const [a, l, extra] = s.trim().split('/')
  if (extra !== undefined) return null
  const ip = parseIp(a)
  if (!ip) return null
  const bits = ip.v === 4 ? 32 : 128
  if (l === undefined) return { ...ip, len: bits }
  if (!/^\d{1,3}$/.test(l) || Number(l) > bits) return null
  return { ...ip, len: Number(l) }
}
/** Why an address can't be used ('' when it is fine). */
export function addressProblem(s: string): string {
  if (!s.trim()) return 'Type an address.'
  return parseNetwork(s) ? '' : 'Not an address. Use something like 203.0.113.7, a range like 203.0.113.0/24, or an IPv6 address.'
}
/** Is this address inside any of the listed addresses or ranges? */
export function onNetworks(ip: string | undefined, addresses: string[]): boolean {
  const me = ip ? parseIp(ip) : null
  if (!me) return false
  return addresses.some((a) => {
    const net = parseNetwork(a)
    if (!net || net.v !== me.v) return false
    const shift = BigInt((net.v === 4 ? 32 : 128) - net.len)
    return me.n >> shift === net.n >> shift
  })
}
