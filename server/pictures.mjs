// The links to the small versions of pictures, for data read straight from Postgres. Only NocoDB can give them, and they work for a
// few hours. A list never waits long for them: what is known is put in at once, and the rest is asked for in the background, so the
// next read has it. Without them a picture still has its plain path (the full picture, through this server). A NocoDB that keeps its
// files private, and most outside storage, refuse those: a page then asks for the links itself (?pictures=fresh, see index.mjs).
const LATE_MS = 10 * 60000  // a link that works for less than this is not handed out any more
const SOON_MS = 30 * 60000  // ... and one that works for less than this is asked for again meanwhile
const REST_MS = 30000       // after NocoDB was slow or did not answer, lists do not wait at all for a while
const MOST = 500, LONGEST = 6000 // records in one question, and the length of its list of keys (it goes in an address)

/** Keys in as few questions as fit. */
export function batches(keys) {
  const out = []; let some = [], size = 0
  for (const k of keys) {
    if (some.length && (some.length >= MOST || size + k.length + 3 > LONGEST)) { out.push(some); some = []; size = 0 }
    some.push(k); size += k.length + 3 // (a comma is three characters in an address)
  }
  if (some.length) out.push(some)
  return out
}

/** When the links in a picture field run out (ms): the first of them. NocoDB's own links say so, and so do those of S3 and alike. */
export function linksEnd(value) {
  const ends = [], text = JSON.stringify(value) ?? ''
  for (const m of text.matchAll(/dltemp\/[^/"]+\/(\d{13})\//g)) ends.push(Number(m[1]))
  for (const [link] of text.matchAll(/https?:[^"\\]+\?[^"\\]+/g)) {
    const q = new URLSearchParams(link.slice(link.indexOf('?'))), get = (k) => q.get(k) ?? q.get(k.toLowerCase()) ?? ''
    const at = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(get('X-Amz-Date')), secs = Number(get('X-Amz-Expires'))
    if (at && secs) ends.push(Date.UTC(at[1], at[2] - 1, at[3], at[4], at[5], at[6]) + secs * 1000)
    else if (/^\d{10}$/.test(get('Expires'))) ends.push(Number(get('Expires')) * 1000)
  }
  return ends.length ? Math.min(...ends) : undefined
}

/** `ask(noco, path)` is a GET to NocoDB. Gives `sign(noco)`, which fills in the links of a list: (table, list, keys, titles) => Promise. */
export function createPictures({ ask, wait = 700, now = Date.now }) {
  const signed = new Map()  // connection + the field as stored -> { until, again, value }: handed out until, asked for again from
  const asking = new Map()  // the same -> the question it is part of
  const resting = new Map() // connection -> until when lists do not wait
  const samePictures = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => (x?.path ?? x?.url) === (b[i]?.path ?? b[i]?.url))

  return (noco) => async (table, list, keys, titles) => {
    const id = (v) => `${noco.id}|${JSON.stringify(v)}`, t = now(), pk = table.columns.filter((c) => c.pk), todo = new Map(), mine = [], waitFor = new Set()
    for (const [i, r] of list.entries()) for (const f of titles) if (Array.isArray(r[f]) && r[f].length) {
      const k = id(r[f]), hit = signed.get(k), good = hit && hit.until > t
      if (good) r[f] = hit.value
      else mine.push([r, f, k])
      if (good && hit.again > t) continue
      if (asking.has(k)) { if (!good) waitFor.add(asking.get(k)) }
      else if (pk.length === 1 && /^[\w-]{1,64}$/.test(String(keys[i]))) { const x = todo.get(String(keys[i])) ?? { needed: false, cells: [] }; x.needed ||= !good; x.cells.push([f, k, r[f]]); todo.set(String(keys[i]), x) }
    }
    const one = async (some) => {
      const q = new URLSearchParams({ limit: String(some.length), fields: [pk[0].title, ...titles].join(','), where: `(${pk[0].title},in,${some.join(',')})` })
      const got = await ask(noco, `/api/v2/tables/${encodeURIComponent(table.id)}/records?${q}`)
      for (const x of got?.list ?? []) for (const [f, k, was] of todo.get(String(x[pk[0].title]))?.cells ?? []) {
        if (!samePictures(was, x[f])) continue
        const ends = linksEnd(x[f])
        if (signed.size > 5000) signed.clear()
        // (other storage does not say how long its links work: those are kept for a few minutes only)
        signed.set(k, { ...(ends ? { until: ends - LATE_MS, again: ends - SOON_MS } : { until: t + 10 * 60000, again: t + 5 * 60000 }), value: x[f] })
      }
    }
    if (todo.size) {
      const parts = batches([...todo.keys()])
      // (two questions at a time, so a long list does not keep NocoDB from its other work)
      const work = (async () => { let i = 0; await Promise.all([0, 1].map(async () => { while (i < parts.length) await one(parts[i++]) })) })()
        .then(() => { resting.delete(noco.id) }, () => { resting.set(noco.id, now() + REST_MS) })
        .finally(() => { for (const x of todo.values()) for (const [, k] of x.cells) asking.delete(k) })
      for (const x of todo.values()) for (const [, k] of x.cells) asking.set(k, work)
      if ([...todo.values()].some((x) => x.needed)) waitFor.add(work)
    }
    if (!waitFor.size || (resting.get(noco.id) ?? 0) > t) return
    let timer
    const late = await Promise.race([Promise.all(waitFor).then(() => false), new Promise((r) => { timer = setTimeout(r, wait, true) })])
    clearTimeout(timer)
    if (late) resting.set(noco.id, now() + REST_MS)
    for (const [r, f, k] of mine) { const hit = signed.get(k); if (hit) r[f] = hit.value }
  }
}
