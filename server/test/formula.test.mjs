import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codeOf, compile, fieldsOf, formulaOf, parseFormula, Unsure } from '../formula.mjs'

const here = [{ id: 'cnum', name: 'num', uidt: 'Number', type: 'bigint' }, { id: 'cdec', name: 'de"c', uidt: 'Decimal', type: 'numeric' }, { id: 'ctxt', name: 'txt', uidt: 'SingleLineText', type: 'text' }, { id: 'cchk', name: 'chk', uidt: 'Checkbox', type: 'boolean' },
  { id: 'cday', name: 'day', uidt: 'Date', type: 'date' }, { id: 'cat', name: 'at', uidt: 'DateTime', type: 'timestamp without time zone', time: 'timestamp' }, { id: 'cjs', name: 'js', uidt: 'JSON', type: 'json' }]
const field = (formula, more) => ({ id: 'cf', uidt: 'Formula', colOptions: { formula, ...more } })
const none = async () => undefined
const of = (formula, fields = [], plainOf = none) => formulaOf(field(formula), here, fields, plainOf)
const kind = async (formula) => (await of(formula))?.plain?.kind

test('formula text: order of operators, as NocoDB reads them', () => {
  const show = (x) => (x.n === 'two' ? `(${show(x.a)}${x.op}${show(x.b)})` : x.n === 'minus' ? `-${show(x.a)}` : x.n === 'call' ? `${x.f}[${x.args.map(show)}]` : x.v)
  const tree = (s) => show(parseFormula(s))
  assert.equal(tree('1 + 2 * 3 - 4'), '((1+(2*3))-4)')
  assert.equal(tree('{{ca}} > 3 & "x"'), '((ca>3)&x)')
  assert.equal(tree('1 < 2 == TRUE()'), '((1<2)==TRUE[])')
  assert.equal(tree('{{ca}} = -(1 + 2)'), '(ca==-(1+2))')
  assert.equal(tree("concat('a\\'b', \"c\\n\")"), "CONCAT[a'b,c\n]")
  assert.deepEqual(fieldsOf(parseFormula('IF({{ca}}, {{cb}} + 1, -{{ca}})')), ['ca', 'cb', 'ca'])
  for (const bad of ['', '1 +', '"open', '(1', '1 2', '{Title}', 'TRUE', '1e3', '#', 'IF(1,)', 'a.b']) assert.throws(() => parseFormula(bad), Unsure, bad)
})

test('the kind of answer of a formula', async () => {
  assert.equal(await kind('{{cnum}} * 2'), 'number')
  assert.equal(await kind('{{ctxt}} + 1'), 'text')
  assert.equal(await kind('{{cnum}} > 3'), 'boolean')
  assert.equal(await kind('IF({{cchk}}, {{cday}}, {{cat}})'), 'datetime')
  assert.equal(await kind('IF({{cchk}}, {{cday}}, "none")'), 'text')
  assert.equal(await kind('DATEADD({{cday}}, 1, "month")'), 'datetime')
  assert.equal((await of('BLANK()')).plain, undefined)
  const year = await of('YEAR({{cday}})') // (NocoDB gives these as text)
  assert.match(year.sql, /::text/); assert.equal(year.plain, undefined)
})

test('what was not proven the same is left to NocoDB', async () => {
  for (const f of ['NOPE({{cnum}})', 'constructor({{cnum}})', '{{cjs}}', '{{cgone}}', '{{cnum}} > "3"', '{{ctxt}} * 2', 'LEFT({{ctxt}}, {{cnum}})', 'REGEX_MATCH({{ctxt}}, {{ctxt}})', 'DATEADD({{cday}}, 1, "days")', 'DATETIME_DIFF({{cday}}, {{cat}}, "ms")', 'NOW() & ""', 'WEEKDAY({{cday}}, "x")', '{{cday}} == "2026-02-30"', 'IF(1, BLANK())', 'ROUND({{cnum}}, 99)']) assert.equal(await of(f), undefined, f)
  assert.equal(await formulaOf(field('1', { error: 'broken' }), here, [], none), undefined)
  assert.equal(await formulaOf({ uidt: 'Formula', colOptions: {} }, here, [], none), undefined)
})

test('texts and field names never reach the SQL as they are', async () => {
  const { sql } = await of(`CONCAT("'; DROP TABLE x; --", {{cdec}}, '\\\\')`)
  assert.ok(!sql.includes('DROP') && !sql.includes('\\')); assert.ok(sql.includes('t."de""c"'))
  assert.equal(await of('"a\0b"'), undefined)
  assert.equal(await of("DATESTR(\"2026-01-01'\")"), undefined)
})

test('a formula in a formula, and fields of other tables through their plain value', async () => {
  const fields = [field('{{cnum}} + 1'), { ...field('{{cf}} & "x"'), id: 'cg' }, { ...field('{{cloop}}'), id: 'cloop' }, { id: 'cr', uidt: 'Rollup', colOptions: {} }, { id: 'cb', uidt: 'Lookup', colOptions: {} }]
  assert.equal((await of('{{cg}}', fields)).plain.kind, 'text')
  assert.equal(await of('{{cloop}}', fields), undefined)
  assert.equal(await of('{{cr}} + 1', fields), undefined)
  assert.equal(await of('{{ce}} == {{cnum}}', [{ ...field('BLANK()'), id: 'ce' }]), undefined) // (not the same to NocoDB as BLANK() itself)
  const plain = async (f) => (f.id === 'cr' ? { sql: '(SELECT 5)', kind: 'number' } : { sql: '(SELECT TRUE)', kind: 'boolean' })
  assert.match((await of('{{cr}} + 1', fields, plain)).sql, /\(SELECT 5\)/)
  assert.ok(await of('IF({{cb}}, 1, 2)', fields, plain))
  assert.equal(await of('{{cb}}', fields, plain), undefined) // (empty or not: NocoDB makes a difference that the plain value does not show)
})

test('a moment inside a text comes out the way NocoDB writes it', async () => {
  const { read } = await of('{{ctxt}} & ""')
  assert.equal(read('on 2026-06-01 10:00:00.7'), 'on 2026-06-01 10:00:00+00:00')
  assert.equal(read('2026-06-01 10:00:00+01:00!'), '2026-06-01 09:00:00+00:00!')
  assert.equal(read('2026-06-01 10:00 T'), '2026-06-01 10:00 T')
  assert.equal(read('2026-06-01T10:00:00Z'), '2026-06-01T10:00:00Z')
  assert.equal(read(null), null); assert.equal(read(''), '')
  for (const odd of ['2026-02-31 10:00:00', '12026-06-01 10:00:00']) assert.throws(() => read(odd), { status: 400 })
})

test('buttons, barcodes and QR codes', async () => {
  const b = await codeOf({ uidt: 'Button', colOptions: { type: 'url', label: 'Go', formula: '"https://x.test/" & {{cnum}}' } }, here, [], none)
  assert.deepEqual(b.read('https://x.test/1'), { type: 'url', label: 'Go', url: 'https://x.test/1' }); assert.deepEqual(b.read(null), { type: 'url', label: 'Go', url: null })
  assert.deepEqual((await codeOf({ uidt: 'Button', colOptions: { type: 'webhook', label: 'Hook' } }, here, [], none)).read(null), { type: 'webhook', label: 'Hook', fk_webhook_id: null })
  assert.equal(await codeOf({ uidt: 'Button', colOptions: { type: 'ai', label: 'AI' } }, here, [], none), undefined)
  assert.equal((await codeOf({ uidt: 'QrCode', colOptions: {} }, here, [], none)).read('x'), undefined)
  assert.equal((await codeOf({ uidt: 'Barcode', colOptions: { fk_barcode_value_column_id: 'cnum' } }, here, [], none)).read(7, (c, v) => v), 7)
  assert.equal(await codeOf({ uidt: 'Barcode', colOptions: { fk_barcode_value_column_id: 'cjs' } }, here, [], none), undefined)
})

test('a formula that would become enormous is refused, quickly', () => {
  let x = { n: 'field', v: 'a' }
  for (let i = 0; i < 60; i++) x = { n: 'call', f: 'VALUE', args: [{ n: 'two', op: '&', a: x, b: x }] }
  assert.throws(() => compile({ ...x }, () => ({ sql: 't."a"', kind: 'text' })), Unsure)
})

test('DATETIME_FORMAT: the pieces NocoDB knows, everything else as it stands', async () => {
  const shape = async (f) => { const m = /decode\('([0-9a-f]*)'/.exec((await of(`DATETIME_FORMAT({{cat}}, ${JSON.stringify(f)})`))?.sql ?? ''); return m ? Buffer.from(m[1], 'hex').toString() : undefined }
  assert.equal(await shape('dddd, D MMMM YYYY'), 'FMDay", "FMDD" "FMMonth" "YYYY')
  assert.equal(await shape('ddd DD/MM/YY h:mm A'), 'Dy" "DD"/"MM"/"YY" "FMHH12":"MI" "AM')
  assert.equal(await shape('YYYYMMDDTHH:mm:ssZ'), 'YYYYMMDD"T"HH24":"MI":"SS"Z"')
  assert.equal(await shape('[Week of] Do [x'), '"Week of "FMDDth" [x"')
  assert.equal(await shape('YYY MMMMM DDo d a'), 'YY"Y "FMMonthFMMM" "DD"o "D" "am')
  for (const f of ['', 'hello', 'LT', 'D "x"', 'D \\ M']) assert.equal(await shape(f), undefined, f)
  assert.match((await of('DATETIME_FORMAT({{cday}})')).sql, new RegExp(Buffer.from('YYYY"-"MM"-"DD" "HH24":"MI').toString('hex')))
  for (const f of ['DATETIME_FORMAT({{cat}}, {{ctxt}})', 'DATETIME_FORMAT({{ctxt}}, "YYYY")', 'DATETIME_FORMAT({{cnum}}, "YYYY")']) assert.equal(await of(f), undefined, f)
})

test('what a record says of itself', async () => {
  const cols = [...here, { id: 'cid', name: 'id', uidt: 'ID', type: 'integer', pk: true }, { id: 'cmade', name: 'created_at', uidt: 'CreatedTime', type: 'timestamp without time zone', time: 'timestamp' }]
  const mine = (f) => formulaOf(field(f), cols, [], none)
  assert.equal((await mine('RECORD_ID()')).plain.kind, 'text'); assert.equal((await mine('CREATED_TIME()')).plain.kind, 'datetime')
  assert.equal(await mine('LAST_MODIFIED_TIME()'), undefined); assert.equal(await mine('RECORD_ID(1)'), undefined); assert.equal(await of('RECORD_ID()'), undefined)
})

test('SUBSTITUTE with a number, LOG with a base, POWER of a field, EVEN, ODD, URLENCODE, JSON_EXTRACT', async () => {
  for (const f of ['SUBSTITUTE({{ctxt}}, "l", "L", 2)', 'SUBSTITUTE({{ctxt}}, "l", {{ctxt}}, -1)', 'URLENCODE({{ctxt}})']) assert.equal(await kind(f), 'text', f)
  for (const f of ['LOG(2, {{cnum}})', 'POWER({{cdec}}, {{cnum}})', 'EVEN({{cnum}})', 'ODD({{cdec}})', 'VALUE({{ctxt}})']) assert.equal(await kind(f), 'number', f)
  for (const f of ['SUBSTITUTE({{ctxt}}, "l", "L", 0)', 'SUBSTITUTE({{ctxt}}, "", "L", 1)', 'SUBSTITUTE({{ctxt}}, "l", "L", {{cnum}})', 'LOG(2, {{ctxt}})', 'EVEN({{ctxt}})']) assert.equal(await of(f), undefined, f)
  const j = await of('JSON_EXTRACT({{cjs}}, ".a.b[0]")')
  assert.ok(j.sql && !j.plain)
  for (const f of ['{{cjs}}', 'JSON_EXTRACT({{cjs}}, ".a") & "x"', 'ISBLANK({{cjs}})', '{{cjs}} = {{cjs}}', 'IF({{cnum}}, {{cjs}}, {{cjs}})', "JSON_EXTRACT({{cjs}}, \".a')\")", 'JSON_EXTRACT({{ctxt}}, ".a")', 'COUNTA({{cjs}})']) assert.equal(await of(f), undefined, f)
})
