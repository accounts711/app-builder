// How NocoDB's data is filtered and ordered when it is read straight from Postgres (ordinary.mjs, and the parts of where.mjs,
// views.mjs and pgdb.mjs that lead to it). What is expected here is what a real NocoDB (2026.12) did. No database needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare, compareFields, sortedBy } from '../ordinary.mjs'
import { parseWhere } from '../where.mjs'
import { viewWhere } from '../views.mjs'
import { buildWhere } from '../pgdb.mjs'

const col = (title, uidt, base = 'LongText', more = {}) => ({ id: 'c' + title, name: title.toLowerCase(), title, uidt, base, meta: {}, ...more })
const cols = [col('Text', 'SingleLineText'), col('Notes', 'LongText'), col('Num', 'Number', 'Number'), col('Stars', 'Rating', 'Number'), col('Ok', 'Checkbox', 'Checkbox'), col('Kind', 'SingleSelect'), col('Files', 'Attachment'), col('Js', 'JSON'), col('Who', 'User'),
  col('At', 'Time'), col('Day', 'Date', 'Date'), col('When', 'DateTime', 'DateTime', { time: 'timestamp' }), col('Dublin', 'DateTime', 'DateTime', { time: 'timestamp', meta: { zone: 'Europe/Dublin' } })]
const people = [{ id: 'us1', email: 'ada@example.com', display_name: null }, { id: 'us2', email: 'ben@example.com', display_name: null }]
Object.assign(cols, { mapped: true, people, virtual: [] })
const by = (title) => cols.find((c) => c.title === title)
/** The SQL with its values written in, to read easily. */
const sql = (title, op, value, more = {}) => {
  const params = [], out = compare(by(title), { op, value, people, zone: by(title).meta.zone, push: (v) => { params.push(v); return '$' + params.length }, ...more })
  return out?.replace(/\$(\d+)/g, (_, n) => JSON.stringify(params[n - 1]))
}
const left = (...a) => assert.throws(() => sql(...a), (e) => e.status === 400)
const where = (raw) => { const params = []; return buildWhere(raw, cols, params).replace(/\$(\d+)/g, (_, n) => JSON.stringify(params[n - 1])) }

test('what counts as empty differs for each kind of field', () => {
  assert.equal(sql('Text', 'is', 'blank'), `("text" IS NULL OR "text"::text = '')`)
  assert.equal(sql('Text', 'is', 'empty'), `"text"::text = ''`)
  assert.equal(sql('Num', 'is', 'empty'), '"num" IS NULL')
  assert.equal(sql('Stars', 'is', 'blank'), '("stars" IS NULL OR "stars" = 0)')
  assert.match(sql('Files', 'is', 'blank'), /'\[\]', 'null'/)
  assert.match(sql('Js', 'is', 'notblank'), /^NOT .*'\{\}'::jsonb/)
  assert.equal(sql('Ok', 'is', 'false'), '("ok" IS NULL OR "ok" = FALSE)')
})
test('words NocoDB does not know, and filters with nothing filled in, are left out', () => {
  for (const [t, op, v] of [['Text', 'is', 'huh'], ['Text', 'isnot', 'blank'], ['Num', 'is', ''], ['Js', 'is', 'null'], ['Day', 'is', 'null'], ['Day', 'eq', '']]) assert.equal(sql(t, op, v), undefined, `${t} ${op} ${v}`)
  assert.equal(where('(Text,is,huh)'), '')
  assert.equal(where('~not(Text,is,huh)'), '')
  assert.equal(where('(Text,is,huh)~or(Num,eq,1)'), 'WHERE ("num" = "1")')
})
test('what NocoDB refuses is not answered here either', () => {
  left('Num', 'eq', 'abc'); left('Num', 'anyof', '1'); left('Num', 'btw', '1'); left('Text', 'btw', 'a'); left('Text', 'is', 'true'); left('Ok', 'like', 'true'); left('Ok', 'eq', 'yes')
  left('Js', 'gt', '1'); left('At', 'is', 'null'); left('Day', 'eq', '2026-12-30'); left('Day', 'eq', 'abc', { sub: 'exactDate' }); left('Day', 'is', 'huh'); left('Text', 'eq', 'a', { sub: 'today' })
})
test('values', () => {
  assert.equal(sql('Text', 'in', 'a, b,'), '"text" IN ("a", " b", "")')
  assert.equal(sql('Num', 'eq', ''), '"num" IS NULL')
  assert.equal(sql('Stars', 'lt', '3'), '("stars" < "3" OR "stars" IS NULL)')
  assert.equal(sql('Stars', 'gt', '-1'), '"stars" > "-1"')
  assert.equal(sql('Text', 'like', '50%_\\'), '"text"::text ILIKE "%50\\\\%\\\\_\\\\\\\\%"')
  left('Notes', 'nlike', '50%')
  assert.match(sql('Kind', 'anyof', 'a, b'), /strpos.*",a,".*", a,".*OR.*", b,".*",  b,"/)
  assert.match(sql('Js', 'eq', '{"a":1}'), /"js"::jsonb = .*::jsonb/)
  assert.match(sql('Js', 'eq', 'x'), /"js"::text = "x"/)
  assert.equal(sql('At', 'eq', '09:30'), '"at" = "09:30:00"::time')
})
test('people are found by id and email, and nobody is guessed', () => {
  assert.equal(sql('Who', 'eq', 'ADA@example.com, ben@example.com'), '"who" = "us1,us2"')
  assert.match(sql('Who', 'anyof', 'ada@example.com'), /%,us1,%/)
  assert.match(sql('Who', 'like', 'ben'), /\["us2"\]/)
  assert.equal(sql('Who', 'in', 'ada@example.com'), '"who" IN ("ada@example.com")')
  assert.equal(sql('Who', 'in', 'ada@example.com', { view: true }), '"who" IN ("us1")')
  left('Who', 'eq', '@me'); left('Who', 'eq', 'gone@example.com'); left('Who', 'eq', 'us1', { people: [] })
  left('Who', 'like', 'Lovelace', { people: [{ ...people[0], display_name: 'Ada Lovelace' }] })
  const params = []
  assert.match(sortedBy(by('Who'), false, people, params), /ASC NULLS LAST$/); assert.deepEqual(params, [['us1', 'us2'], ['ada@example.com', 'ben@example.com']])
  assert.equal(sortedBy(by('Text'), false, people, params), '"text" ASC NULLS FIRST')
  assert.throws(() => sortedBy(by('Who'), false, [{ ...people[0], display_name: 'Ada' }], []), /left to NocoDB/)
})

const at = Date.UTC(2026, 11, 31, 14)
const span = (s) => [...s.matchAll(/"([\d-]+(?:T[\d:.]+Z)?)"/g)].map((m) => m[1].replace(':00.000Z', ''))
test('days: the end of a month, 24 hours from midnight, and clock changes', () => {
  assert.deepEqual(span(sql('Day', 'eq', '', { sub: 'oneMonthAgo', today: at })), ['2026-11-30'])
  assert.deepEqual(span(sql('Day', 'isWithin', '', { sub: 'nextMonth', today: Date.UTC(2027, 0, 31) })), ['2027-01-31', '2027-02-28'])
  assert.deepEqual(span(sql('Day', 'eq', '2026-02-30', { sub: 'exactDate' })), ['2026-03-02'])
  assert.deepEqual(span(sql('When', 'eq', '', { sub: 'today', today: at })), ['2026-12-31T00:00', '2027-01-01T00:00'])
  assert.deepEqual(span(sql('Dublin', 'eq', '2026-10-25', { sub: 'exactDate', today: at })), ['2026-10-24T23:00', '2026-10-25T23:00'])
  // counted back from a day in winter, midnight in summer stays at winter's time
  assert.deepEqual(span(sql('Dublin', 'eq', '100', { sub: 'daysAgo', today: at })), ['2026-09-22T00:00', '2026-09-23T00:00'])
  assert.deepEqual(span(sql('Dublin', 'gt', '2026-07-01 12:00:00', { sub: 'exactDate', today: at })), ['2026-07-01T11:00'])
  left('Dublin', 'eq', '', { sub: 'today', today: Date.UTC(2026, 2, 29, 12) }) // the day the clocks change
  left('Dublin', 'eq', '', { sub: 'today', zone: 'Mars/Base' })
})

test('filter code is read as NocoDB reads it, and an ordinary Postgres connection as before', () => {
  assert.equal(where('(Num,eq,1)~or(Num,eq,2)~and(Num,eq,3)'), 'WHERE ("num" = "1") OR ("num" = "2") AND ("num" = "3")')
  assert.equal(where('(Num,eq,1)~or~not(Num,eq,2)'), 'WHERE ("num" = "1") AND (NOT ("num" = "2"))')
  // a part that is left out goes with its own and / or
  assert.equal(where('(Num,eq,1)~or(Text,is,huh)~and(Num,eq,3)'), 'WHERE ("num" = "1") AND ("num" = "3")')
  assert.equal(where('(Text,blank)'), `WHERE ("text" IS NULL OR "text"::text = '')`)
  assert.equal(parseWhere('(Day,isWithin,pastNumberOfDays,3)', true).sub, 'pastNumberOfDays')
  for (const bad of ['(Num, eq,1)', '( Num,eq,1)', '(Num,eq,1) ~and (Num,eq,2)', '((Num,eq,1)~or(Num,eq,2))~and((Num,eq,3)~or(Num,eq,4))', '(Text,eq,a\nb)']) assert.throws(() => where(bad), (e) => e.status === 400, bad)
  assert.throws(() => parseWhere('(Text,blank)')); assert.throws(() => parseWhere('(A,eq,1)~or(B,eq,2)~and(C,eq,3)'))
  assert.equal(parseWhere('( A , eq ,1) ~and (B,eq,2)').t, 'and')
})

test('filters saved in a view: never filled in, or comparing two fields', () => {
  const view = (...filters) => viewWhere({ filters: filters.map(([title, comparison_op, value = null, more]) => ({ fk_column_id: 'c' + title, comparison_op, value, ...more })) }, cols, [])
  assert.equal(view(['Num', 'gt']), '(FALSE)')
  assert.equal(view(['Text', 'neq']), '(TRUE)')
  assert.equal(view(['Text', 'anyof'], ['Num', 'eq', '1', { logical_op: 'or' }]), '("num" = $1)')
  assert.match(view(['Day', 'lt', '2026-12-30']), /"day" < \$1::date/)
  assert.equal(view(['Num', 'neq', null, { fk_value_col_id: 'cStars' }]), '(("num" <> "stars" OR "num" IS NULL))')
  assert.throws(() => view(['Num', 'eq', '1', { enabled: false }]), /switched off/)
  assert.equal(compareFields(by('Day'), by('When'), 'eq'), 'FALSE')
  assert.throws(() => compareFields(by('Who'), by('Text'), 'eq'), /left to NocoDB/)
})
