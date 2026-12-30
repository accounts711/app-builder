// Each person's own last copy of what their pages showed, kept on this device so their screens draw at once; what is new is read
// straight after (see `reqSaved` in nocodb.ts). It is kept scrambled (AES), under a key only the server can make: it hands the
// key out once that person is signed in and unlocked, and it is another one as soon as what they may see changes. So on a PC
// several people use nobody finds, or is shown, anybody else's. Nothing read during a visit to a locked page is ever kept.
import { visitToken } from './visit'

const DB = 'app-builder-saved', STORE = 'copies'
const MAX_TEXT = 3_000_000, MAX_COPIES = 800, MAX_AGE = 14 * 86400000, WAIT_MS = 250
interface Copy { id: string; tag: string; at: number; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }
interface Open { raw: string; key: CryptoKey; tag: string }

let open: Open | undefined
let served = new Set<string>()                 // handed out once already: from then on only the server's own answer counts
let waiting = new Map<string, string>()        // to be written, the newest per address
let timer: ReturnType<typeof setTimeout> | undefined

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('')
const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
let db: Promise<IDBDatabase> | undefined
const database = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE, { keyPath: 'id' }); s.createIndex('at', 'at'); s.createIndex('tag', 'tag') }
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
}))
const store = async (mode: IDBTransactionMode) => (await database()).transaction(STORE, mode).objectStore(STORE)
/** Never makes anyone wait: storage that is slow, full or switched off just means there is no copy. */
const soon = <T>(p: Promise<T | undefined>) => Promise.race([p.catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), WAIT_MS))])

/** The person now signed in and unlocked (`raw`: the server's key for them), or nobody. Resolves once their copies can be read. */
export async function openSaved(raw?: string): Promise<void> {
  if (raw === open?.raw) return
  open = undefined; served = new Set(); waiting = new Map(); clearTimeout(timer); timer = undefined
  if (!raw || typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return
  try {
    const [key, tag] = await Promise.all([crypto.subtle.importKey('raw', bytes(raw), 'AES-GCM', false, ['encrypt', 'decrypt']), hash('tag ' + raw)])
    open = { raw, key, tag }
    setTimeout(() => { void prune().catch(() => {}) }, 10000)
  } catch { /* no copies then */ }
}
/** Their last copy of this address, the first time it is asked for since they came to this screen; after that, and without one, undefined. */
export function takeSaved(url: string): Promise<string | undefined> {
  const o = open
  if (!o || served.has(url) || visitToken()) return Promise.resolve(undefined)
  served.add(url)
  return soon((async () => {
    const c = await done((await store('readonly')).get(await hash(o.raw + url)) as IDBRequest<Copy | undefined>)
    if (!c || Date.now() - c.at > MAX_AGE) return undefined
    const text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.iv }, o.key, c.data))
    return open === o ? text : undefined
  })())
}
/** Take this when a request STARTS and give it to putSaved: whose copy the answer may become. Nobody's during a visit to a locked page. */
export const savedSlot = (): object | undefined => (visitToken() ? undefined : open)
/** Keeps the server's answer, unless someone else is here by now. Written a moment later, so the page draws first. */
export function putSaved(url: string, text: string, slot: object | undefined) {
  if (!open || slot !== open || text.length > MAX_TEXT) return
  served.add(url)   // what is on screen now is newer than any copy
  waiting.set(url, text)
  timer ??= setTimeout(() => { timer = undefined; void flush().catch(() => {}) }, 600)
}
async function flush() {
  const o = open, list = [...waiting]
  waiting = new Map()
  if (!o) return
  for (const [url, text] of list) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const [id, data] = await Promise.all([hash(o.raw + url), crypto.subtle.encrypt({ name: 'AES-GCM', iv }, o.key, new TextEncoder().encode(text))])
    if (open !== o) return
    await done((await store('readwrite')).put({ id, tag: o.tag, at: Date.now(), iv, data } satisfies Copy))
  }
}
/** The server says this is not theirs (any more). */
export function dropSaved(url: string) {
  const o = open
  waiting.delete(url)
  if (o) void (async () => done((await store('readwrite')).delete(await hash(o.raw + url))))().catch(() => {})
}
/** Signing out: this person's copies leave the device. */
export async function wipeSaved(): Promise<void> {
  const o = open
  if (!o) return
  await openSaved()
  await soon((async () => { const s = await store('readwrite'), ids = await done(s.index('tag').getAllKeys(o.tag)); await Promise.all(ids.map((id) => done(s.delete(id)))) })())
}
/** Copies nobody has used for two weeks go, and the oldest ones past the limit. */
async function prune() {
  const s = await store('readwrite'), old = await done(s.index('at').getAllKeys(IDBKeyRange.upperBound(Date.now() - MAX_AGE)))
  for (const id of old) s.delete(id)
  const n = await done(s.count())
  if (n > MAX_COPIES) for (const id of await done(s.index('at').getAllKeys(undefined, n - MAX_COPIES))) s.delete(id)
}
