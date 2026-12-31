// The links pictures are shown through run out after a few hours, and a list read straight from Postgres can come without them when
// NocoDB is slow. This remembers which record each picture on screen came from, so new links can be asked for: once, for all the
// pictures that need them together, through the ordinary reading of records (so with the same rules about who may see what).
// Pure (no React, no relative imports) so it runs under node --test.

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x)

/** Which file it is, whatever links it has now. */
export const fileOf = (o: Obj): string => String(o.path || o.url || '')
/** Has it links that were signed for whoever asked? Without them NocoDB's plain address may be refused. */
export const isSigned = (o: Obj): boolean => !!(o.signedPath || o.signedUrl)

/** The files in a field's value ([] when it holds something else). */
export function filesIn(v: unknown): Obj[] {
  if (typeof v === 'string') { if (!/^\s*\[\s*\{/.test(v)) return []; try { v = JSON.parse(v) } catch { return [] } }
  return Array.isArray(v) && v.length && v.every((o) => isObj(o) && !!(o.path || o.signedPath || o.url || o.signedUrl)) ? v as Obj[] : []
}

/** What the server needs to take off exactly one picture: NocoDB's id for it, where it is kept, and its place in the list. */
export interface FileRef { id?: string; path?: string; url?: string; at: number }
/** Every file of a value with its `ref`, and a `key` of its own even when the same file is there twice. */
export function refsOf(list: unknown[]): { key: string; ref: FileRef }[] {
  const seen = new Map<string, number>()
  return list.map((x, at) => {
    const o = isObj(x) ? x : {}, s = (k: string) => (typeof o[k] === 'string' && o[k] ? { [k]: o[k] as string } : {})
    const name = String(o.id || fileOf(o)), n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return { key: `${name}#${n}`, ref: { ...s('id'), ...s('path'), ...s('url'), at } }
  })
}

/** Reads these fields of these records again, with links that work. */
export type AskLinks = (conn: string | undefined, table: string, pk: string, keys: string[], fields: string[]) => Promise<Obj[]>
interface Spot { table: string; pk: string; key: string; field: string }
interface Group { conn: string | undefined; table: string; pk: string; keys: Set<string>; fields: Set<string>; done: Promise<void> }

const GATHER_MS = 20, FAILED_MS = 150, MOST = 100, MOST_SPOTS = 20000
const GOOD_MS = 5 * 60000   // new links are given to other places showing the same picture for this long

export function createPictureLinks({ ask, now = Date.now, gather = GATHER_MS }: { ask?: AskLinks; now?: () => number; gather?: number } = {}) {
  const spots = new Map<string, Spot>()              // connection + file -> the record it was last seen in
  const fresh = new Map<string, { o: Obj; at: number }>()
  const plainOnly = new Set<string>()                // connections whose NocoDB gives no signed links at all (an older one)
  const coming = new Map<string, Promise<void>>()    // a field of a record that is being asked for now -> the question it is part of
  const groups = new Map<string, Group>(), busy = new Set<Promise<unknown>>(), notes = new Set<Promise<unknown>>()
  const id = (conn: string | undefined, file: string) => `${conn ?? ''}|${file}`
  const during = <T>(p: Promise<T>) => { busy.add(p); const end = () => { busy.delete(p) }; p.then(end, end); return p }

  const run = async (g: Group) => {
    const keys = [...g.keys], fields = [...g.fields]
    for (let i = 0; i < keys.length; i += MOST) {
      // (one part that fails leaves the others their links)
      const rows = await self.ask!(g.conn, g.table, g.pk, keys.slice(i, i + MOST), fields).catch(() => [] as Obj[])
      const got = rows.flatMap((r) => fields.flatMap((f) => filesIn(r[f]))).filter(fileOf)
      if (fresh.size > MOST_SPOTS) fresh.clear()
      for (const o of got) fresh.set(id(g.conn, fileOf(o)), { o, at: now() })
      if (got.some(isSigned)) plainOnly.delete(g.conn ?? ''); else if (got.length) plainOnly.add(g.conn ?? '')
    }
  }
  const self = {
    ask,
    /** Records that were just read: where their pictures are. */
    note(conn: string | undefined, table: string, pk: string, rows: Obj[]) {
      for (const r of rows) if (r[pk] !== undefined && r[pk] !== null) for (const field in r) for (const o of filesIn(r[field])) {
        const k = id(conn, fileOf(o))
        spots.delete(k); spots.set(k, { table, pk, key: String(r[pk]), field })   // (the last seen at the end: the oldest go first)
      }
      for (const k of spots.keys()) { if (spots.size <= MOST_SPOTS) break; spots.delete(k) }
    },
    /** Work that ends in a `note`: whoever wants links meanwhile waits for it. */
    noting(p: Promise<unknown>) { const q = during(p.catch(() => {})); notes.add(q); void q.then(() => notes.delete(q)) },
    /** The picture with links got a moment ago, if there are any. */
    known(conn: string | undefined, file: string): Obj | undefined {
      const hit = fresh.get(id(conn, file))
      return hit && now() - hit.at < GOOD_MS ? hit.o : undefined
    },
    /** Is there any use in asking? Not where NocoDB never signs its links. */
    signs: (conn: string | undefined) => !plainOnly.has(conn ?? ''),
    /** The picture with new links. `failed`: an address that has just been refused, so what is known already is no good if it holds that. undefined: there are none to be had. */
    async want(conn: string | undefined, file: string, failed?: string): Promise<Obj | undefined> {
      if (!self.ask) return undefined
      const k = id(conn, file), had = self.known(conn, file)
      const old = (o: Obj) => !!failed && [o, ...Object.values(isObj(o.thumbnails) ? o.thumbnails : {})].some((x) => isObj(x) && [x.signedPath, x.path, x.signedUrl, x.url].some((a) => typeof a === 'string' && !!a && failed.endsWith(a)))
      if (had && !old(had)) return had
      if (!spots.has(k)) await Promise.all([...notes])
      const at = spots.get(k)
      if (!at) return undefined
      const before = fresh.get(k), gk = JSON.stringify([conn, at.table, at.pk]), cell = JSON.stringify([gk, at.key, at.field])
      const mineToo = () => { const got = fresh.get(k); return got !== before ? got?.o : undefined }
      const asked = coming.get(cell)
      if (asked) { await asked; return mineToo() }
      let g = groups.get(gk)
      if (!g) {
        // (pictures whose links ran out fail one after the other: a little longer, so that they are asked for together)
        const mine: Group = { conn, table: at.table, pk: at.pk, keys: new Set(), fields: new Set(), done: Promise.resolve() }
        mine.done = during(new Promise<void>((go) => setTimeout(go, failed && gather ? FAILED_MS : gather)).then(() => { groups.delete(gk); return run(mine) }))
        groups.set(gk, g = mine)
      }
      g.keys.add(at.key); g.fields.add(at.field)
      const { done } = g, over = () => { coming.delete(cell) }
      coming.set(cell, done); done.then(over, over)
      await done
      return mineToo()
    },
    /** Once nothing is being asked for any more (before printing). */
    async settled() { while (busy.size) await Promise.all([...busy]) },
    get busy() { return busy.size > 0 },
  }
  return self
}

/** The pictures of this screen (nocodb.ts says how to ask). */
export const pictureLinks = createPictureLinks()
