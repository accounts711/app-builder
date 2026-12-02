// Runs the Super sum engine straight from the TypeScript source (Node strips the types).
import test from 'node:test'
import assert from 'node:assert/strict'
import { calc, checkFormula, colorFor, figureValue, formatResult, formulaCode, parse, evaluate, slugName, uniqueName, termsToCode, FormulaError } from '../src/supersum-core.ts'
import { parseWhere, whereMatches, checkWhere, resolveDate } from '../src/where.ts'

const fig = (name, extra = {}) => ({ id: name, name, agg: 'sum', ...extra })
const run = (code, vars = {}) => evaluate(parse(code), (n) => (n in vars ? vars[n] : undefined))

test('formula: arithmetic, precedence, brackets, powers, unary minus', () => {
  assert.equal(run('1 + 2 * 3'), 7)
  assert.equal(run('(1 + 2) * 3'), 9)
  assert.equal(run('2 ^ 3 ^ 2'), 512)
  assert.equal(run('-2 ^ 2'), -4)
  assert.equal(run('10 - 4 - 3'), 3)
  assert.equal(run('7 % 4'), 3)
  assert.equal(run('a / b * 100', { a: 1, b: 4 }), 25)
  assert.equal(run('.5 + 1e2'), 100.5)
})

test('formula: division by zero is "no value", never Infinity or a crash', () => {
  assert.ok(Number.isNaN(run('1 / 0')))
  assert.equal(run('div(1, 0, 0)'), 0)
  assert.equal(run('coalesce(1 / 0, 7)'), 7)
  assert.ok(Number.isNaN(run('pct(5, 0)')))
  assert.equal(run('pct(1, 4)'), 25)
})

test('formula: comparisons, and/or/not, if() only works out the chosen side', () => {
  assert.equal(run('if(3 > 2 and not 0, 10, 20)'), 10)
  assert.equal(run('if(1 == 2 || 2 != 2, 1, 0)'), 0)
  assert.equal(run('if(1, 5, ghost)'), 5) // the unused side is never looked at
  assert.equal(run('3 <= 3'), 1)
})

test('formula: functions', () => {
  assert.equal(run('round(2.345, 2)'), 2.35)
  assert.equal(run('round(2.5)'), 3)
  assert.equal(run('max(1, 9, 4) - min(3, 2)'), 7)
  assert.equal(run('clamp(150, 0, 100)'), 100)
  assert.equal(run('abs(-3) + floor(2.9) + ceil(2.1) + sqrt(9) + pow(2, 3)'), 3 + 2 + 3 + 3 + 8)
})

test('formula: [bracketed names] allow spaces; names are not case-sensitive in figures', () => {
  assert.equal(run('[Total income] - costs', { 'Total income': 10, costs: 4 }), 6)
  const cfg = { figures: [fig('income'), fig('costs', { label: 'Running costs' })], mode: 'code', code: 'INCOME - [running costs]' }
  assert.equal(calc(cfg, { income: 10, costs: 3 }).value, 7)
})

test('formula: clear errors, with the place they happened', () => {
  const err = (c) => { try { parse(c); return null } catch (e) { assert.ok(e instanceof FormulaError); return e } }
  assert.match(err('1 +').message, /ends too soon/)
  assert.match(err('(1 + 2').message, /closing/)
  assert.match(err('1 $ 2').message, /Unexpected/)
  assert.match(err('foo(1)').message, /no function called/)
  assert.match(err('round()').message, /takes/)
  assert.match(err('[x').message, /closing/)
  assert.equal(err('1 + * 2').pos, 4)
  assert.match(err('').message, /Add something/)
  assert.match(err('1 2').message, /Unexpected/)
})

test('formula: nothing in it can reach code or the page', () => {
  for (const bad of ['constructor', 'alert(1)', 'process.exit()', '__proto__', 'a.b']) {
    const r = calc({ figures: [fig('a')], mode: 'code', code: bad }, { a: 1 })
    assert.ok(Number.isNaN(r.value) && r.error, bad)
  }
})

test('calc: unknown figure names are reported, missing values give "no value"', () => {
  const cfg = { figures: [fig('a'), fig('b')], mode: 'code', code: 'a / b' }
  assert.equal(calc(cfg, { a: 1, b: 4 }).value, 0.25)
  assert.ok(Number.isNaN(calc(cfg, { a: 1, b: 0 }).value))
  assert.ok(Number.isNaN(calc(cfg, { a: 1 }).value))          // b not loaded yet
  assert.match(calc({ ...cfg, code: 'a / zzz' }, {}).error, /zzz/)
  assert.match(checkFormula('a / zzz', cfg.figures), /zzz/)
  assert.equal(checkFormula('a / b', cfg.figures), null)
})

test('point-and-click formula becomes code (and groups become brackets)', () => {
  const terms = [
    { node: { k: 'group', terms: [{ node: { k: 'fig', name: 'income' } }, { op: '-', node: { k: 'fig', name: 'costs' } }] } },
    { op: '/', node: { k: 'fig', name: 'income' } },
    { op: '*', node: { k: 'num', value: 100 } },
  ]
  assert.equal(termsToCode(terms), '(income - costs) / income * 100')
  assert.equal(formulaCode({ mode: 'builder', terms }), '(income - costs) / income * 100')
  assert.equal(termsToCode([{ node: { k: 'fig', name: 'Total income' } }]), '[Total income]')
  const cfg = { figures: [fig('income'), fig('costs')], mode: 'builder', terms }
  assert.equal(calc(cfg, { income: 200, costs: 150 }).value, 25)
})

test('figures: count, sum, average, smallest, largest, different values', () => {
  const rows = [{ T: 10, S: 'a' }, { T: '20', S: 'b' }, { T: null, S: 'a' }, { T: '', S: '' }, { T: '€1,000.50', S: 'c' }]
  const v = (f) => figureValue({ id: 'x', name: 'x', agg: 'sum', ...f }, rows)
  assert.equal(v({ agg: 'count' }).value, 5)
  assert.equal(v({ agg: 'count', field: 'S' }).value, 4)               // only rows with something in S
  assert.equal(v({ field: 'T' }).value, 1030.5)                        // blanks are skipped, "€1,000.50" is read
  assert.equal(v({ agg: 'avg', field: 'T' }).value, 1030.5 / 3)        // blanks are not zeros
  assert.equal(v({ agg: 'min', field: 'T' }).value, 10)
  assert.equal(v({ agg: 'max', field: 'T' }).value, 1000.5)
  assert.equal(v({ agg: 'distinct', field: 'S' }).value, 3)
  assert.ok(Number.isNaN(figureValue({ id: 'x', name: 'x', agg: 'avg', field: 'T' }, []).value))
  assert.equal(figureValue({ id: 'x', name: 'x', agg: 'sum', field: 'T' }, []).value, 0)
  assert.match(v({ field: undefined }).error, /Choose the field/)
})

test('figures: per-row formula, and a clear error for a field that does not exist', () => {
  const rows = [{ Qty: 2, Price: 5 }, { Qty: 3, Price: '4' }, { Qty: 1, Price: null }]
  assert.equal(figureValue({ id: 'x', name: 'x', agg: 'sum', rowExpr: '[Qty] * Price' }, rows).value, 22)
  assert.match(figureValue({ id: 'x', name: 'x', agg: 'sum', rowExpr: 'Qty * Nope' }, rows).error, /no field called “Nope”/)
  assert.match(figureValue({ id: 'x', name: 'x', agg: 'sum', rowExpr: 'Qty *' }, rows).error, /Per-row formula/)
})

test('figures: warns when the row limit was reached (so a total is not silently partial)', () => {
  const rows = Array.from({ length: 50 }, () => ({ T: 1 }))
  assert.equal(figureValue({ id: 'x', name: 'x', agg: 'sum', field: 'T', limit: 50 }, rows).truncated, true)
  assert.equal(figureValue({ id: 'x', name: 'x', agg: 'sum', field: 'T', limit: 51 }, rows).truncated, false)
})

test('showing the result: formats, fallback and colours', () => {
  assert.equal(formatResult(1234.5, {}), '1,234.5')
  assert.equal(formatResult(1234.567, { decimals: 1 }), '1,234.6')
  assert.equal(formatResult(12.5, { format: 'percent' }), '12.5%')
  assert.equal(formatResult(1234.5, { format: 'currency' }), '€1,234.50')
  assert.equal(formatResult(-5, { format: 'currency', prefix: '$' }), '−$5.00')
  assert.equal(formatResult(12500, { format: 'compact' }), '12.5K')
  assert.equal(formatResult(3, { suffix: ' orders' }), '3 orders')
  assert.equal(formatResult(NaN, {}), '—')
  assert.equal(formatResult(Infinity, { fallback: 'n/a' }), 'n/a')
  const cfg = { color: '#111', colors: [{ op: 'lt', value: 10, color: 'red' }, { op: 'gte', value: 50, color: 'green' }] }
  assert.equal(colorFor(5, cfg), 'red'); assert.equal(colorFor(60, cfg), 'green'); assert.equal(colorFor(20, cfg), '#111'); assert.equal(colorFor(NaN, cfg), '#111')
})

test('names: slugs and uniqueness', () => {
  assert.equal(slugName('Total income (€)'), 'total_income')
  assert.equal(slugName('2024 sales'), 'figure_2024_sales')
  assert.equal(slugName('and'), 'and_1')
  assert.equal(uniqueName('income', ['Income', 'income_2']), 'income_3')
})

// ---- filter code on demo rows ----
const rows = [
  { Id: 1, Status: 'Ready', Total: 25, Item: 'Mug', Due: '2025-03-10', Paid: true, Tags: 'a, b' },
  { Id: 2, Status: 'Firing', Total: 40, Item: 'Bowl', Due: '2025-03-12', Paid: false, Tags: 'b' },
  { Id: 3, Status: 'Ready', Total: 5, Item: 'Vase', Due: null, Paid: true, Tags: '' },
]
const ids = (code) => rows.filter((r) => whereMatches(parseWhere(code), r)).map((r) => r.Id)

test('filter code on demo data', () => {
  assert.deepEqual(ids('(Status,eq,Ready)'), [1, 3])
  assert.deepEqual(ids('(Status,eq,ready)~and(Total,gt,10)'), [1])
  assert.deepEqual(ids('((Status,eq,Firing)~or(Total,lt,10))'), [2, 3])
  assert.deepEqual(ids('~not(Status,eq,Ready)'), [2])
  assert.deepEqual(ids('(Item,like,u)'), [1])
  assert.deepEqual(ids('(Item,in,Mug,Vase)'), [1, 3])
  assert.deepEqual(ids('(Total,btw,10,30)'), [1])
  assert.deepEqual(ids('(Due,is,blank)'), [3])
  assert.deepEqual(ids('(Due,gte,2025-03-11)'), [2])
  assert.deepEqual(ids('(Paid,is,true)'), [1, 3])
  assert.deepEqual(ids('(Tags,anyof,b)'), [1, 2])
  assert.deepEqual(ids('(Tags,allof,a,b)'), [1])
  assert.deepEqual(ids(`(Due,lt,exactDate,2025-03-11)`), [1])
  assert.deepEqual(ids('(Due,gt,daysAgo,100000)'), [1, 2]) // far in the past: everything with a date
})

test('filter code: checks as you type', () => {
  assert.equal(checkWhere('', ['Status']), null)
  assert.equal(checkWhere('(Status,eq,Ready)', ['Status', 'Total']), null)
  assert.match(checkWhere('(Nope,eq,1)', ['Status']), /No field called “Nope”/)
  assert.match(checkWhere('(Status,eq,1', []), /closing/)
  assert.match(checkWhere('(a,eq,1)~and(b,eq,2)~or(c,eq,3)', []), /brackets/)
  assert.equal(resolveDate('exactDate', '2025-01-02'), '2025-01-02')
})

import { renameInCode, renameInTerms } from '../src/supersum-core.ts'
test('renaming a figure updates the formula (whole names only)', () => {
  assert.equal(renameInCode('income - income_tax + [income]', 'income', 'sales'), 'sales - income_tax + sales')
  assert.equal(renameInCode('round(a / b, 2)', 'a', 'orders'), 'round(orders / b, 2)')
  assert.equal(renameInCode('1 +', 'a', 'b'), '1 +') // unreadable code is left alone
  const t = [{ node: { k: 'group', terms: [{ node: { k: 'fig', name: 'a' } }] } }, { op: '*', node: { k: 'fig', name: 'b' } }]
  assert.equal(termsToCode(renameInTerms(t, 'a', 'x y')), '([x y]) * b')
})
