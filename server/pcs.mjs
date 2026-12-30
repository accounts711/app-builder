// Who uses each PC (or tablet). A browser gets a long-lived signed cookie with a random id; this file keeps, per id, who signed in
// there and when. It decides three things: whose PIN may open a locked screen, the names along the bottom of that screen, and
// whether a PC is shared (then locked pages ask for a password). Kept in <DATA_DIR>/pcs.json: usernames and times, nothing else.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const DAY = 86400000
/** Someone who has not used a PC for this long is forgotten there. */
export const REMEMBER_DAYS = 31
const MAX_PCS = 5000, MAX_PEOPLE = 60

export function createPcs({ dataDir, now = Date.now }) {
  const file = join(dataDir, 'pcs.json')
  let pcs = {}
  try { const d = JSON.parse(readFileSync(file, 'utf8')); if (d?.pcs && typeof d.pcs === 'object') pcs = d.pcs } catch { /* none yet */ }
  pcs = Object.assign(Object.create(null), pcs)
  const save = () => {
    try { mkdirSync(dataDir, { recursive: true }); const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify({ version: 1, pcs }), { mode: 0o600 }); renameSync(tmp, file) } catch { /* still known in memory */ }
  }
  const recent = (e) => now() - Number(e?.at) < REMEMBER_DAYS * DAY
  const entries = (id) => Object.entries((id && pcs[id]?.people) || {}).filter(([, e]) => recent(e))

  return {
    /** A new PC's id (nothing is kept until somebody signs in on it). */
    newId: () => randomBytes(18).toString('base64url'),
    known: (id) => !!(id && pcs[id]),
    /**
     * This person is using this PC. `pv`: their password version, so a reset (or "sign out everywhere") takes them off the list
     * until they sign in again. `proved`: they showed something only they have (password, passkey, a Google account of their own).
     * `use: false`: only notes them if they are not known here yet (a locked screen being looked at is not use).
     */
    note(id, name, { pv, proved = false, use = true } = {}) {
      if (!id || !name) return
      const pc = pcs[id] ?? { people: {} }, was = Object.hasOwn(pc.people, name) && recent(pc.people[name]) ? pc.people[name] : undefined
      if (was && !use) {
        if (pv && was.pv !== pv) { was.pv = pv; delete was.proved; save() }   // they changed their password or PIN here
        return
      }
      const same = was && was.pv === pv
      const e = { at: now(), ...(pv ? { pv } : {}), ...(proved || (same && was.proved) ? { proved: true } : {}) }
      if (same && !was.out && !!was.proved === !!e.proved && e.at - was.at < DAY / 4) return   // nothing worth writing down
      pc.people = Object.fromEntries([...Object.entries(pc.people).filter(([n, x]) => n !== name && recent(x)), [name, e]].slice(-MAX_PEOPLE))
      pcs[id] = pc
      const ids = Object.keys(pcs)
      if (ids.length > MAX_PCS) for (const k of ids.sort((a, b) => last(a) - last(b)).slice(0, ids.length - MAX_PCS)) delete pcs[k]
      save()
    },
    /** Signed out here (still one of its people: who may come back with only a PIN after that is decided in index.mjs). */
    out(id, name) { const e = id && Object.hasOwn(pcs[id]?.people ?? {}, name) ? pcs[id].people[name] : undefined; if (e && !e.out) { e.out = true; save() } },
    /** Everyone who used this PC lately: [{ name, pv, out? }], last seen first. */
    here: (id) => entries(id).sort((a, b) => b[1].at - a[1].at).map(([name, e]) => ({ name, pv: e.pv, ...(e.out ? { out: true } : {}) })),
    /** Is this PC one person's own? Only when nobody else used it lately, and they have proved here that it is them. */
    ownOf(id, name) { const all = entries(id); return all.length === 1 && all[0][0] === name && !!all[0][1].proved },
    sweep() {
      let gone = false
      for (const id of Object.keys(pcs)) if (!entries(id).length) { delete pcs[id]; gone = true }
      if (gone) save()
    },
    get size() { return Object.keys(pcs).length },
  }
  function last(id) { return Math.max(0, ...Object.values(pcs[id].people).map((e) => Number(e.at) || 0)) }
}
