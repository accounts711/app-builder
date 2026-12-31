// A stand-in for the "pg" package (see fake-pg-hooks.mjs): one table, orders(id pk, item, qty, ordered date), and a log of
// every SQL statement, so tests can check the SQL that pgdb.mjs builds without a real Postgres.
export const log = []
export const hold = { until: undefined } // a promise: the page queries answer only after it
const cols = [['id', 'integer'], ['item', 'text'], ['qty', 'integer'], ['ordered', 'date']]
class Client {
  async query(q) {
    const sql = typeof q === 'string' ? q : q.text
    log.push(sql)
    if (/information_schema\.columns/.test(sql)) return { rows: cols.map(([column_name, data_type]) => ({ column_name, data_type, udt_name: data_type, is_nullable: 'YES' })) }
    if (/contype = 'p'/.test(sql)) return { rows: [{ column_name: 'id', relkind: 'r', whole: true, single: true }] }
    if (/ OFFSET \d/.test(sql)) { await hold.until; return { rows: [{ id: 1, item: 'Mug', qty: 2, ordered: '2026-11-01' }] } }
    if (/^SELECT count\(\*\)/.test(sql)) return { rows: [{ n: 7 }] }
    return { rows: [] }
  }
  release() {}
}
class Pool { on() {} async connect() { return new Client() } async end() {} }
export default { Pool, types: { getTypeParser: () => (v) => v } }
