// A stand-in for the "pg" package (see fake-pg-hooks.mjs): one table, orders(id pk, item, qty, ordered date), and a log of
// every SQL statement, so tests can check the SQL that pgdb.mjs builds without a real Postgres.
export const log = []
const cols = [['id', 'integer'], ['item', 'text'], ['qty', 'integer'], ['ordered', 'date']]
class Client {
  async query(sql) {
    log.push(sql)
    if (/information_schema\.columns/.test(sql)) return { rows: cols.map(([column_name, data_type]) => ({ column_name, data_type, udt_name: data_type, is_nullable: 'YES' })) }
    if (/PRIMARY KEY/.test(sql)) return { rows: [{ column_name: 'id' }] }
    if (/count\(\*\) OVER/.test(sql)) return { rows: [{ id: 1, item: 'Mug', qty: 2, ordered: '2026-11-01', __total: 1 }] }
    return { rows: [] }
  }
  release() {}
}
class Pool { on() {} async connect() { return new Client() } async end() {} }
export default { Pool, types: { getTypeParser: () => (v) => v } }
