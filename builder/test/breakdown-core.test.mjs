// A super sum split by department: lines that add up, ratios of their own, blanks, currencies, and each line's change.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readSplit, splitKind, splitLines, splitNoun, splitValues } from '../src/breakdown-core.ts'
import { calc, figureValue } from '../src/supersum-core.ts'
import { deltaPlan } from '../src/supersum-dates-core.ts'

const NOW = +new Date(2026, 11, 24, 15, 20)   // Thursday 24 Dec 2026
const scope = { mode: 'page', field: 'Day' }, lastWeek = { range: 'lastWeek' }
const fig = (name, extra = {}) => ({ id: name, name, agg: 'sum', field: name, tableId: 't', ...extra })
const cfg = (figs, code, breakdown = { by: 'Dept' }, extra = {}) => ({ figures: figs, mode: 'code', code, breakdown, ...extra })
const row = (Dept, orders, more = {}) => ({ Dept, orders, ads: 0, Day: '2026-12-15', ...more })
const run = (c, rows, more = {}) => {
  const all = Object.fromEntries(c.figures.map((f) => [f.id, rows]))
  const total = calc(c, Object.fromEntries(c.figures.map((f) => [f.id, figureValue(f, rows).value]))).value
  const old = more.old && { earlier: Object.fromEntries(c.figures.map((f) => [f.id, more.old])), plan: deltaPlan(c, scope, more.sel ?? lastWeek, NOW), scope }
  return splitLines(c, { rows: all, total, ...old, ...more })
}
const say = (r) => r.lines.map((l) => [l.label, l.amount, l.share, l.change?.text].filter((x) => x !== undefined).join(' '))
const ORDERS = [row('North', 150), row('South', 240), row('East', 60), row('West', 48), row('Online', 2)]

test('a sum: the lines add up to the headline, largest first, each with its share', () => {
  const r = run(cfg([fig('orders')], 'orders'), ORDERS)
  assert.deepEqual(say(r), ['South 240 48%', 'North 150 30%', 'East 60 12%', 'West 48 10%', 'Online 2 <1%'])
  assert.equal(r.lines.reduce((a, l) => a + Number(l.amount), 0), 500)
  assert.equal(r.missing, undefined); assert.equal(r.note, undefined); assert.equal(r.lines[0].bar, 48)
  assert.equal(r.lines[4].spoken, 'Online: 2, less than 1% of the total')
})
test('a ratio is worked out on each department’s own rows, with no share, no bar and a line saying so', () => {
  const c = cfg([fig('ads'), fig('orders')], 'div(ads, orders)', { by: 'Business' }, { format: 'currency', decimals: 2 })
  const r = run(c, [{ Business: 'A', ads: 10, orders: 5 }, { Business: 'A', ads: 20, orders: 5 }, { Business: 'B', ads: 9, orders: 1 }, { Business: 'C', ads: 4, orders: 0 }])
  assert.deepEqual(say(r), ['B €9.00', 'A €3.00'])   // C can't be worked out, now or before
  assert.equal(r.note, 'Each department’s own rate'); assert.ok(r.lines.every((l) => l.bar === undefined && l.share === undefined)); assert.equal(r.missing, undefined)
})
test('which formulas add up', () => {
  const f = [fig('a'), fig('b'), fig('n', { agg: 'count' }), fig('v', { agg: 'avg' }), fig('d', { agg: 'distinct' })]
  for (const code of ['a', 'a + b - n', 'a + coalesce(b, 0)', 'a * 0.23', '-a / 2', 'round(a + b, 0)', '(a + 0) * (2 + 1)', 'div(a, 2)', 'n']) assert.equal(splitKind(cfg(f, code)), 'sum', code)
  for (const code of ['a / b', 'div(a, b)', 'pct(a, b)', 'v', 'a - 5 / b']) assert.equal(splitKind(cfg(f, code)), 'rate', code)
  for (const code of ['a + 5', 'a * b', 'max(a, b)', 'd', 'if(a > 5, a, 0)', 'coalesce(a, 5)', 'abs(a)']) assert.equal(splitKind(cfg(f, code)), 'own', code)
})
test('blank rows: said underneath, or in a line of their own', () => {
  const rows = [row('A', 10), row('', 3), row(null, 2)], c = (b) => cfg([fig('orders')], 'orders', b, { format: 'currency', decimals: 0 })
  assert.equal(run(c({ by: 'Dept' }), rows).missing, 'Not shown: €5 in rows with no department')
  const r = run(c({ by: 'Dept', rest: 'Everything else' }), rows)
  assert.deepEqual(say(r), ['A €10 67%', 'Everything else €5 33%']); assert.equal(r.missing, undefined); assert.equal(r.lines[1].value, '')
  assert.equal(run(c({ by: 'Dept' }), [row('A', 10), row('', 0)]).missing, undefined)
})
test('chosen values: their order and names, the others together or said, and capitals do not matter', () => {
  const items = [{ value: 'east', label: 'Harbour' }, { value: 'South' }, { value: 'South' }, { value: 'Closed shop' }]
  const c = (b) => cfg([fig('orders')], 'orders', { by: 'Dept', items, ...b })
  assert.deepEqual(say(run(c({ sort: 'items', rest: 'Everything else' }), ORDERS)), ['Harbour 60 12%', 'South 240 48%', 'Everything else 200 40%'])
  assert.equal(run(c({}), ORDERS).missing, 'Not shown: 200 in rows not listed here')
  assert.deepEqual(say(run(c({ sort: 'items', hideZero: false }), ORDERS)), ['Harbour 60 12%', 'South 240 48%', 'Closed shop 0 0%'])
  assert.equal(run(c({ rest: 'Rest' }), ORDERS).lines.at(-1).value, undefined)         // several values: no single one to open
})
test('two currencies: each line in its own, one with both warns, and nothing is shared out or added', () => {
  const c = cfg([fig('orders')], 'orders', { by: 'Dept' }, { format: 'currency', currency: 'auto', decimals: 0 }), m = (d, n, Currency) => row(d, n, { Currency })
  const r = run(c, [m('Harbour', 10, 'EUR'), m('Hillside', 90, 'GBP'), m('Lakeside', 30, 'EUR'), m('Both', 1, 'EUR'), m('Both', 1, 'GBP')])
  assert.deepEqual(r.lines.map((l) => [l.label, l.amount]).slice(0, 3), [['Lakeside', '€30'], ['Harbour', '€10'], ['Hillside', '£90']])
  assert.match(r.lines[3].warn, /can’t be added together/); assert.ok(r.lines.every((l) => l.share === undefined && l.bar === undefined))
})
test('each line’s change uses the tile’s finished days, colours and quiet band', () => {
  const c = cfg([fig('orders')], 'orders', { by: 'Dept' }, { delta: { against: 'prev', goodWhen: 'down', neutralBand: 5 } }), O = { Day: '2026-12-08' }
  const r = run(c, [row('A', 112), row('B', 102), row('C', 4)], { old: [row('A', 100, O), row('B', 100, O), row('Gone', 7, O)] })
  assert.deepEqual(r.lines.map((l) => [l.label, l.change.text, l.change.tone]), [['A', '▲ 12%', 'bad'], ['B', '+2%', 'neutral'], ['C', 'New', 'bad'], ['Gone', '▼ 100%', 'good']])
  assert.equal(r.lines[0].spoken, 'A: 112, 51% of the total, up 12% on the week before')
  // today (the 24th) is in the amount and not in the change
  const u = run(c, [row('A', 10, { Day: '2026-12-21' }), row('A', 90, { Day: '2026-12-24' })], { sel: { range: 'thisWeek' }, old: [row('A', 5, { Day: '2026-12-14' })] })
  assert.deepEqual(say(u), ['A 100 100% ▲ 100%'])
  // the earlier days still on their way: no change yet, and nothing breaks
  assert.equal(run(c, [row('A', 1)], { plan: deltaPlan(c, scope, lastWeek, NOW), scope }).lines[0].change, undefined)
})
test('a ratio’s change is each department’s own', () => {
  const c = cfg([fig('ads'), fig('orders')], 'div(ads, orders)', { by: 'Dept' }, { delta: { against: 'prev' } }), O = { Day: '2026-12-08' }
  assert.equal(run(c, [row('A', 10, { ads: 30 }), row('B', 10, { ads: 10 })], { old: [row('A', 10, { ads: 20, ...O }), row('B', 5, { ads: 10, ...O })] }).lines.map((l) => l.change.text).join(), '▲ 50%,▼ 50%')
})
test('no rows, rows cut short, a figure that failed, and a table without the column', () => {
  const c = cfg([fig('orders')], 'orders', { by: 'Dept' }, { delta: { against: 'prev' } })
  assert.deepEqual(run(c, []), { lines: [] })
  const many = Array.from({ length: 1000 }, () => row('A', 1)); assert.equal(run(c, many, { old: [row('A', 1, { Day: '2026-12-08' })] }).lines[0].change, undefined)
  assert.match(run(cfg([fig('orders')], 'orders', { by: 'Shop' }), ORDERS).problem, /no “Shop” column/)
  const two = cfg([fig('orders'), fig('ads')], 'orders + ads'); assert.deepEqual(run(two, [row('A', 5)], { failed: ['ads'] }).lines, [])
})
test('one figure that failed: no line says a change; coarse rounding is not a sum; a tiny refund is not “−0%”', () => {
  const O = { Day: '2026-12-08' }, c = cfg([fig('orders'), fig('ads')], 'orders + coalesce(ads, 0)', { by: 'Dept' }, { delta: { against: 'prev' } })
  const r = splitLines(c, { rows: { orders: [row('A', 100)], ads: [] }, earlier: { orders: [row('A', 100, O)], ads: [row('A', 0, { ads: 150, ...O })] }, plan: deltaPlan(c, scope, lastWeek, NOW), scope, total: 100, failed: ['ads'] })
  assert.equal(r.lines[0].change, undefined); assert.equal(r.lines[0].amount, '100')
  const k = run(cfg([fig('orders')], 'round(orders / 1000, 0)', { by: 'Dept', hideZero: false }), [row('A', 400), row('B', 400), row('C', 400)]); assert.match(k.note, /don’t add up/); assert.equal(k.lines[0].share, undefined)
  assert.equal(run(cfg([fig('orders')], 'round(orders, 0)'), ORDERS).lines[0].share, '48%')
  assert.equal(run(cfg([fig('orders')], 'orders'), [row('A', 1000), row('B', -3)]).lines[1].share, '0%')
})
test('settings are read loosely, with defaults', () => {
  for (const b of [undefined, {}, { by: '' }, { by: 3 }, 'x']) assert.equal(readSplit({ breakdown: b }), undefined)
  const s = readSplit({ breakdown: { by: ' Dept ', items: ['A', { value: 'a' }, { value: 5 }, null, {}], show: ['share', 'nope'], max: '3', linkPage: { A: 'p1', B: 4 } } })
  assert.deepEqual([s.by, s.items, s.show, s.bars, s.sort, s.hideZero, s.max, [...s.pages]], ['Dept', [{ value: 'A' }, { value: '5' }], ['share'], true, 'value', true, 3, [['a', 'p1']]])
  assert.deepEqual([splitNoun('Business'), splitNoun('Shop'), splitNoun('Channel_Name'), splitNoun('x9')], ['department', 'shop', 'channel', 'group'])
})
test('linked records and choices of two', () => {
  const rows = [row([{ Id: 1, Title: 'A' }], 2), row({ Id: 9, Naam: 'B' }, 3), row(['A', 'B'], 4)]
  assert.deepEqual(say(run(cfg([fig('orders')], 'orders'), rows)), ['A, B 4 44%', 'B 3 33%', 'A 2 22%']); assert.deepEqual(splitValues('Dept', { x: rows }), ['A', 'A, B', 'B'])
})
