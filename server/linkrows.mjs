// The records one record is linked to (NocoDB's /links/{field}/records/{key}), for data read straight from Postgres: pop-ups and
// related lists ask for these. Checked against a real NocoDB (2026.12) for every kind of link. How a link leads from one table to
// the other is links.mjs's; filters, fields and pages are those of an ordinary list (pgdb.mjs `records`).
import { route } from './links.mjs'

const left = (message, more) => Object.assign(new Error(message), { status: 400 }, more)
const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'

/** A record's key as a bound value for its column, or an error when it is not surely one (NocoDB then says what is wrong with it). */
export function keyFor(col, key) {
  const as = { smallint: 'bigint', integer: 'bigint', bigint: 'bigint', uuid: 'uuid', text: 'text', 'character varying': 'text' }[col.type]
  const fits = as === 'bigint' ? /^\d{1,18}$/ : as === 'uuid' ? /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i : /^[^\0]+$/
  if (!as || !fits.test(key)) throw left('That record key is left to NocoDB.')
  return as
}

/** What is asked of a linked list, or an error when NocoDB has a way of its own with it (it ignores an order, for one). */
export function readAsked(qs, one) {
  const keys = [...qs.keys()], odd = keys.find((k, i) => !['fields', 'where', 'limit', 'offset'].includes(k) || keys.indexOf(k) !== i || (one && k === 'where'))
  if (odd) throw left(`“${odd}” for linked records is left to NocoDB.`)
  for (const [k, ok] of [['limit', /^[1-9]\d{0,5}$/], ['offset', /^\d{1,9}$/]]) if (qs.has(k) && !ok.test(qs.get(k))) throw left(`This “${k}” is left to NocoDB.`)
  return { fields: qs.get('fields')?.trim() || undefined, where: qs.get('where')?.trim() || undefined, limit: qs.get('limit') ?? undefined, offset: qs.get('offset') ?? undefined }
}

/**
 * The answer NocoDB gives for the records linked to `key` through the link field `colId`. `known` is the record's own table in the
 * list of names, `own` its columns; `tableOf(id)` gives another table, `query(sql, values)` reads rows, and `records(id, qs, within)` a list.
 */
export async function linkedRecords({ known, own, tableOf, query, records }, colId, key, qs) {
  const link = known.columns.find((c) => c.id === colId)
  if (!link) throw left('That link field is not in the list NocoDB gave.', { stale: true })
  if (!['Links', 'LinkToAnotherRecord'].includes(link.uidt)) throw left(`“${link.title}” does not link to other records.`)
  const way = link.system || link.special || link.colOptions?.fk_target_view_id ? undefined : await route(link, own, tableOf)
  const mine = own.filter((c) => c.pk), theirs = way?.there.cols.filter((c) => c.pk), name = way?.there.known.columns.find((c) => c.pv)
  if (!way || mine.length !== 1 || theirs.length !== 1 || !name || (!way.one && !way.alone)) throw left(`The records linked through “${link.title}” are left to NocoDB.`)
  const { fields, where, limit, offset } = readAsked(qs, way.one), as = keyFor(mine[0], key), pk = qi(theirs[0].name)
  if (where && link.colOptions.fk_mm_model_id && way.there.cols.some((c) => c.uidt === 'ForeignKey' && where.includes(`(${c.title},`))) throw left(`A filter on the key behind a link is left to NocoDB for “${link.title}”.`)
  const from = `FROM ${qi(known.at.schema)}.${qi(known.at.name)} t`, is = (value) => `WHERE t.${qi(mine[0].name)} = ${value}::${as}`

  const [there] = await query(`SELECT n.* ${from} CROSS JOIN LATERAL (SELECT count(*)::int AS rows, count(DISTINCT r.${pk})::int AS records FROM ${way.from}) n ${is('$1')}${own.bin ? ` AND t.${own.bin}` : ''}`, [key])
  if (!there) throw Object.assign(left('That record no longer exists.'), { status: 404 })
  // (which of several NocoDB would show, or how often one that is linked twice, is not certain)
  if (there.rows !== there.records || (way.one && there.rows > 1)) throw left(`“${link.title}” links to a record more than once, which is left to NocoDB.`)

  const ask = new URLSearchParams({ fields: fields ?? [...new Set([theirs[0].id, name.column ? name.id : name.title])].join(',') })
  for (const [k, v] of Object.entries(way.one ? { limit: '1' } : { where, limit, offset })) if (v !== undefined) ask.set(k, v)
  const within = (push) => {
    const linked = `${from} CROSS JOIN LATERAL (SELECT r.${pk} AS k, ${way.one ? '1' : `row_number() OVER (ORDER BY ${way.alone})`} AS n FROM ${way.from}) x ${is(push(key))}`
    return { where: `${pk} IN (SELECT x.k ${linked})`, order: way.one ? undefined : `((SELECT jsonb_object_agg(x.k, x.n) ${linked}) ->> ${pk}::text)::bigint` }
  }
  if (!way.one) return records(way.there.known.id, ask, within)
  const row = there.rows ? (await records(way.there.known.id, ask, within)).list[0] ?? {} : {}
  // (older one-to-one links answer inside a “list”, the other single ones with the record itself; nothing linked is an empty record)
  return link.colOptions.type === 'oo' && !link.colOptions.fk_mm_model_id ? { list: row } : row
}
