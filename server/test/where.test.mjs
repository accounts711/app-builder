import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWhere, resolveDate, WhereError } from '../where.mjs'
import { buildWhere } from '../pgdb.mjs'

const cols = [
  { name: 'Id', uidt: 'Number', pk: true }, { name: 'Status', uidt: 'SingleLineText' }, { name: 'Total', uidt: 'Decimal' },
  { name: 'Item', uidt: 'SingleLineText' }, { name: 'Due', uidt: 'Date' }, { name: 'Paid', uidt: 'Checkbox' }, { name: 'Collect by', uidt: 'Date' },
]
const sql = (raw) => { const params = []; return { text: buildWhere(raw, cols, params), params } }

test('filter code: simple conditions joined with ~and (what the filter builder produces)', () => {
  const r = sql('(Status,eq,Ready)~and(Total,gt,20)')
  assert.equal(r.text, 'WHERE ("Status"::text = $1 AND "Total" > $2)')
  assert.deepEqual(r.params, ['Ready', 20])
})

test('filter code: a single condition, spaces in field names, commas inside values', () => {
  assert.equal(sql('(Collect by,eq,2025-01-31)').text, 'WHERE "Collect by"::date = $1::date')
  const r = sql('(Item,in,Mug,Bowl, Vase)')
  assert.deepEqual(r.params, [['Mug', 'Bowl', 'Vase']])
  assert.match(r.text, /ANY\(\$1::text\[\]\)/)
})

test('filter code: groups, ~or and ~not', () => {
  const r = sql('((Status,eq,Ready)~or(Status,eq,Firing))~and~not(Item,like,mug)')
  assert.equal(r.text, 'WHERE (("Status"::text = $1 OR "Status"::text = $2) AND NOT ("Item"::text ILIKE $3))')
  assert.deepEqual(r.params, ['Ready', 'Firing', '%mug%'])
})

test('filter code: mixing ~and with ~or without brackets is refused, not guessed', () => {
  assert.throws(() => parseWhere('(A,eq,1)~and(B,eq,2)~or(C,eq,3)'), /brackets/)
  assert.throws(() => sql('(Status,eq,a)~and(Total,gt,1)~or(Item,eq,b)'), (e) => e.status === 400)
})

test('filter code: blank, checkbox, between, dates', () => {
  assert.match(sql('(Item,is,blank)').text, /IS NULL OR/)
  assert.equal(sql('(Paid,is,true)').text, 'WHERE "Paid" IS TRUE')
  assert.equal(sql('(Total,btw,10,50)').text, 'WHERE "Total" BETWEEN $1 AND $2')
  const today = resolveDate('today', '')
  const r = sql('(Due,lt,today)')
  assert.equal(r.text, 'WHERE "Due"::date < $1::date'); assert.deepEqual(r.params, [today])
  assert.equal(resolveDate('exactDate', '2025-02-03'), '2025-02-03')
  assert.equal(resolveDate('daysAgo', '0'), today)
})

test('filter code: bad input gives clear 400s and never reaches SQL as text', () => {
  const bad = (raw, re) => assert.throws(() => sql(raw), (e) => e.status === 400 && re.test(e.message), raw)
  bad('(Nope,eq,1)', /Unknown field/)
  bad('(Status,wat,1)', /Unknown operator/)
  bad('(Total,gt,abc)', /not a number/)
  bad('(Status,eq,a', /closing/)
  bad('Status=Ready', /Expected "\("/)
  bad('(Status,anyof,a,b)', /not available on a Postgres/)
  bad('(Total,eq,1)); DROP TABLE x;--', /Unexpected text/)
  // a value that looks like SQL is only ever a bound parameter
  const r = sql(`(Status,eq,x' OR '1'='1)`)
  assert.equal(r.text, 'WHERE "Status"::text = $1'); assert.deepEqual(r.params, [`x' OR '1'='1`])
})

test('parseWhere reports its own error type', () => {
  assert.throws(() => parseWhere(''), WhereError)
})
