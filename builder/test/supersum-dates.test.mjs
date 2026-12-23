// Super sum tiles over time: the filters each figure gets, the change against earlier days, and money in more than one currency.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { changeText, currenciesIn, datedFigure, deltaPlan, deltaProblem, deltaResult, deltaText, tileCurrency, tileDates } from '../src/supersum-dates-core.ts'

const NOW = +new Date(2026, 11, 22, 15, 20)   // Tuesday 22 Dec 2026
const last7 = { range: 'last7' }, lastWeek = { range: 'lastWeek' }, scope = { mode: 'page', field: 'Day' }
const fig = (name, extra = {}) => ({ id: name, name, agg: 'sum', field: 'Amount', tableId: 't', ...extra })
const cfg = (figures, code, extra = {}) => ({ figures, mode: 'code', code, ...extra })
const row = (Day, Amount, Currency) => ({ Day, Amount, ...(Currency === undefined ? {} : { Currency }) })
const days = (f) => (f.filters ?? []).map((x) => `${x.field} ${x.op} ${x.value}`)

test('filters: added to a figure’s own; previous reads the days before; none and undated figures are untouched', () => {
  const f = fig('a', { filters: [{ field: 'Status', op: 'eq', value: 'Paid' }] })
  assert.equal(datedFigure(f, undefined, null, 'prev', NOW), f)   // the very same object, so the very same request
  assert.equal(datedFigure(f, { mode: 'page' }, last7, 'prev', NOW), f)
  assert.deepEqual(days(datedFigure(f, scope, last7, 'prev', NOW)), ['Status eq Paid', 'Day gte 2026-12-16', 'Day lt 2026-12-23'])
  assert.deepEqual(days(datedFigure({ ...f, dateField: 'Paid on', filters: undefined }, scope, last7, 'prev', NOW)), ['Paid on gte 2026-12-16', 'Paid on lt 2026-12-23'])
  const none = fig('n', { dateScope: 'none', dateField: 'Day' }); assert.equal(datedFigure(none, scope, last7, 'prev', NOW), none)
  const prev = fig('p', { dateScope: 'previous' })
  assert.deepEqual(days(datedFigure(prev, scope, last7, 'prev', NOW)), ['Day gte 2026-12-09', 'Day lt 2026-12-16'])
  assert.deepEqual(days(datedFigure(prev, scope, last7, 'none', NOW)), ['Day gte 2026-12-09', 'Day lt 2026-12-16'])
  assert.deepEqual(days(datedFigure(prev, scope, last7, 'lastYear', NOW)), ['Day gte 2025-12-17', 'Day lt 2025-12-24'])
})
test('the dates written under a tile', () => {
  assert.equal(tileDates(cfg([fig('a')], 'a'), scope, last7, 'prev', NOW), '16 Dec to 22 Dec 2026')
  assert.equal(tileDates(cfg([fig('a', { dateScope: 'previous' })], 'a'), scope, last7, 'prev', NOW), '9 Dec to 15 Dec 2026')
  assert.equal(tileDates(cfg([fig('a', { dateScope: 'none' })], 'a'), scope, last7, 'prev', NOW), undefined)
  assert.equal(tileDates(cfg([fig('a')], 'a'), undefined, null, 'prev', NOW), undefined)
})

const D = (extra = {}) => ({ delta: { against: 'prev', ...extra } })
const change = (c, current, earlier, sel = last7, sign) => deltaResult(c, scope, deltaPlan(c, scope, sel, NOW), current, earlier, sign)
test('the change leaves today out on one side and the matching day out on the other', () => {
  const c = cfg([fig('a')], 'a', D()), plan = deltaPlan(c, scope, last7, NOW)
  assert.deepEqual(days(plan.reads[0]), ['Day gte 2026-12-09', 'Day lt 2026-12-15']); assert.equal(plan.windows.soFar, true)
  const o = change(c, { a: [row('2026-12-22', 5000), row('2026-12-21', 60), row('2026-12-16', 52)] }, { a: [row('2026-12-14', 100)] })
  assert.deepEqual([o.delta.text, o.delta.tone], ['▲ 12%', 'good'])
  const t = deltaText(o, plan.windows)
  assert.equal(t.text, '▲ 12% on the 7 days before'); assert.equal(t.soFar, 'so far, finished days only')
  assert.equal(t.spoken, 'Up 12% on the 7 days before, so far, finished days only, better. 16–21 Dec 2026 against 9–14 Dec 2026.'); assert.match(t.title, /16–21 Dec 2026 against 9–14 Dec 2026/)
})
test('the change is worked out from the whole formula, with undated figures the same on both sides', () => {
  const c = cfg([fig('ads'), fig('orders', { agg: 'count', field: undefined }), fig('goal', { dateScope: 'none' })], 'ads / orders + goal * 0', D({ goodWhen: 'down', show: 'both' }))
  assert.deepEqual(deltaPlan(c, scope, lastWeek, NOW).reads.map((f) => f.id), ['ads', 'orders'])
  const now = [row('2026-12-14', 30), row('2026-12-20', 50)], was = [row('2026-12-08', 50)]
  const o = change({ ...c, format: 'currency' }, { ads: now, orders: now, goal: [row('', 9)] }, { ads: was, orders: was }, lastWeek, '£')
  assert.deepEqual([o.delta.text, o.delta.tone], ['▼ 20% (£10.00)', 'good'])
  const t = deltaText(o, deltaPlan(c, scope, lastWeek, NOW).windows)
  assert.equal(t.text, '▼ 20% (£10.00) on the week before'); assert.match(t.spoken, /^Down 20% \(£10\.00\) on the week before, better\./); assert.equal(t.soFar, '')
})
test('nothing before is New, never Infinity or NaN; nothing now is no change line at all', () => {
  const c = cfg([fig('a')], 'a', D()), w = deltaPlan(c, scope, lastWeek, NOW).windows
  const n = change(c, { a: [row('2026-12-15', 5)] }, { a: [] }, lastWeek)
  assert.equal(deltaText(n, w).text, 'New: nothing in the week before')
  const avg = cfg([fig('a', { agg: 'avg' })], 'a', D()), m = change(avg, { a: [row('2026-12-15', 5)] }, { a: [] }, lastWeek)
  assert.equal(deltaText(m, w).text, 'New: nothing to compare with in the week before'); assert.equal(m.delta.tone, 'neutral')
  assert.equal(change(avg, { a: [] }, { a: [row('2026-12-08', 5)] }, lastWeek), null)
  assert.equal(change(cfg([fig('a')], '1 / a', D()), { a: [] }, { a: [] }, lastWeek), null)
})
test('a change that can’t be trusted is not shown, and says why', () => {
  const c = cfg([fig('a', { limit: 2 })], 'a', D()), two = [row('2026-12-15', 5), row('2026-12-16', 5)]
  assert.match(change(c, { a: two }, { a: [] }, lastWeek).note, /too many rows/); assert.match(change(c, { a: [] }, { a: two }, lastWeek).note, /too many rows/)
  const one = cfg([fig('a')], 'a', D())
  assert.match(change(one, { a: [row('soon', 5)] }, { a: [] }, lastWeek).note, /can’t be read/)
  assert.equal(change(one, { a: [] }, { a: [] }, { range: 'today' }).note, 'No finished day to compare yet')
  assert.deepEqual(deltaPlan(one, scope, { range: 'today' }, NOW), { windows: null, reads: [] })
})
test('settings that rule a change out, in plain words', () => {
  assert.equal(deltaProblem(cfg([fig('a')], 'a', D()), scope, last7), undefined); assert.equal(deltaProblem(cfg([fig('a')], 'a'), undefined, null), undefined)
  assert.match(deltaProblem(cfg([fig('a')], 'a', D()), undefined, null), /needs dates/)
  assert.match(deltaProblem(cfg([fig('a'), fig('b', { dateScope: 'previous' })], 'a - b', D()), scope, last7), /“b” already reads/)
  assert.equal(deltaProblem(cfg([fig('a'), fig('b', { dateScope: 'previous' })], 'a', D()), scope, last7), undefined)   // b is not in the formula
  assert.match(deltaProblem(cfg([fig('a')], 'a', D()), { mode: 'page' }, last7), /no date field/)
  assert.match(deltaProblem(cfg([fig('a', { dateScope: 'none' })], 'a', D()), scope, last7), /reads every date/)
  assert.equal(deltaPlan(cfg([fig('a')], 'a'), scope, last7, NOW), undefined); assert.equal(deltaPlan(cfg([fig('a')], 'a', { delta: { against: 'none' } }), scope, last7, NOW), undefined)
})
test('the size of a change: the tile’s own format, and points between percentages', () => {
  assert.equal(changeText(3, { figures: [], format: 'percent' }), '3 points'); assert.equal(changeText(1, { figures: [], format: 'percent' }), '1 point')
  assert.equal(changeText(340, { figures: [], format: 'currency', decimals: 0 }, '£'), '£340'); assert.equal(changeText(5, { figures: [], suffix: ' orders' }), '5 orders')
  const c = cfg([fig('a')], 'a', { ...D({ show: 'amount' }), format: 'currency', decimals: 0 })
  assert.equal(change(c, { a: [row('2026-12-15', 100.2)] }, { a: [row('2026-12-08', 100)] }, lastWeek).delta.text, 'No change')   // never "▲ €0"
})

test('currency: one gives its sign, two are never added together', () => {
  const c = cfg([fig('a')], 'a', { format: 'currency', currency: 'auto' })
  const of = (...codes) => tileCurrency(c, { a: codes.map((x, i) => row('2026-12-15', i + 1, x)) })
  assert.deepEqual(of('EUR', '€', 'eur', '', null), { sign: '€' }); assert.deepEqual(of(['GBP']), { sign: '£' }); assert.deepEqual(of('usd'), { sign: '$' })
  assert.equal(of('EUR', '£').mixed, 'These rows are in € and £, which can’t be added together. Filter to one currency.')
  assert.match(of('EUR', 'GBP', 'CHF').mixed, /€, £ and CHF/); assert.equal(of('CHF').sign, 'CHF ')
  assert.deepEqual(of(undefined, ''), { sign: '', none: true })
})
test('currency: only rows that put money into the result count', () => {
  const eur = [row('2026-12-15', 5, 'EUR')], gbp = [row('2026-12-15', 5, 'GBP')], c = { format: 'currency', currency: 'auto' }
  assert.ok(tileCurrency(cfg([fig('a'), fig('b')], 'a + b', c), { a: eur, b: gbp }).mixed)                                              // across figures too
  assert.deepEqual(tileCurrency(cfg([fig('a'), fig('b', { agg: 'count' })], 'a / b', c), { a: eur, b: gbp }), { sign: '€' })             // counting is not money
  assert.deepEqual(tileCurrency(cfg([fig('a'), fig('b')], 'a', c), { a: eur, b: gbp }), { sign: '€' })                                   // b is not used
  assert.deepEqual(tileCurrency(cfg([fig('a')], 'a', c), { a: [...eur, row('2026-12-15', null, 'GBP')] }), { sign: '€' })                // no amount
  assert.deepEqual(currenciesIn(cfg([fig('a', { field: undefined, rowExpr: '[Amount] * 2' })], 'a', { ...c, currencyField: 'Cur' }), { a: [{ Amount: 1, Cur: 'gbp' }] }), ['GBP'])
})
test('currency: fixed is taken at its word; without the setting nothing changes', () => {
  const mix = { a: [row('2026-12-15', 5, 'EUR'), row('2026-12-15', 5, 'GBP')] }
  assert.deepEqual(tileCurrency(cfg([fig('a')], 'a', { format: 'currency', currency: 'GBP' }), mix), { sign: '£' })
  assert.equal(tileCurrency(cfg([fig('a')], 'a', { format: 'currency' }), mix), undefined); assert.equal(tileCurrency(cfg([fig('a')], 'a', { currency: 'auto' }), mix), undefined)
  const c = cfg([fig('a')], 'a', { ...D(), format: 'currency', currency: 'auto' })
  assert.match(change(c, { a: [row('2026-12-15', 5, 'EUR')] }, { a: [row('2026-12-08', 5, 'GBP')] }, lastWeek).note, /another currency/)
})
