// How a NocoDB connection's reads were answered since the server started, when its data is read straight from Postgres: how many
// by Postgres, and how many NocoDB had to answer itself and why (shown to admins under the switch in Settings). Counts only.
import { DATE_SUBS, WHERE_OPS } from './where.mjs'

const KEPT = 300 // different reasons remembered per connection; any further ones are counted together
const WORDS = new Set([...WHERE_OPS, ...DATE_SUBS, 'fields', 'where', 'sort', 'limit', 'offset', 'viewId', 'page', 'blank', 'notblank', 'null', 'notnull', 'empty', 'notempty', 'checked', 'notchecked', 'isWithin'])
/**
 * Why Postgres did not answer, without anything out of a record: what stands in quotes is kept only when it is a name NocoDB
 * gave (a table, view or field) or a word of the filter language, as people type names and codes of others into a search.
 */
export function reasonOf(e, known) {
  if (!e?.status) return 'Something went wrong while reading from Postgres (see the server log).'
  const said = String(e.message ?? '').replace(/ with “[\s\S]*” on “/, ' on “').replace(/^“[\s\S]*” is not a number/, '“…” is not a number').replace(/^Database error: [\s\S]*/, 'Postgres did not accept the question.')
  return said.replace(/“([\s\S]*?)”/g, (all, x) => (WORDS.has(x) || known?.(x) ? all : '“…”')).replace(/"[\s\S]*"/g, '“…”').replace(/\s+/g, ' ').trim().slice(0, 200)
}

export function createReads() {
  const all = new Map() // connection id -> { postgres, nocodb, reasons: Map }
  const of = (id) => { let c = all.get(id); if (!c) all.set(id, c = { postgres: 0, nocodb: 0, reasons: new Map() }); return c }
  return {
    postgres(id) { of(id).postgres++ },
    nocodb(id, why) {
      const c = of(id), k = c.reasons.has(why) || c.reasons.size < KEPT ? why : 'Other reasons'
      c.nocodb++; c.reasons.set(k, (c.reasons.get(k) ?? 0) + 1)
    },
    /** The counts, with the most frequent reasons first. */
    report(id, top = 20) {
      const c = all.get(id)
      return { postgres: c?.postgres ?? 0, nocodb: c?.nocodb ?? 0, reasons: [...(c?.reasons ?? [])].map(([why, count]) => ({ why, count })).sort((a, b) => b.count - a.count).slice(0, top) }
    },
    forget(id) { all.delete(id) },
  }
}
