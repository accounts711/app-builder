// The big filter and form controls for fingers: what a tap means and the words shown. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chipText, dayWords, offeredOps, periodLabel, quickDates, showWords, spanConds, spanOf, stepNumber, switchOp, tapChoice } from '../src/touch-forms-core.ts'

const NOW = new Date(2026, 11, 24, 9, 5)

test('minus and plus', () => {
  assert.equal(stepNumber('', 1), '1'); assert.equal(stepNumber('', -1), '0')
  assert.equal(stepNumber('18', 1), '19'); assert.equal(stepNumber('0', -1), '0'); assert.equal(stepNumber('0.5', -1), '0')
  assert.equal(stepNumber('2.50', 1), '3.50'); assert.equal(stepNumber('0.1', 1), '1.1'); assert.equal(stepNumber('-3', -1), '-4'); assert.equal(stepNumber('x', 1), 'x')
})

test('a tap on a choice', () => {
  assert.deepEqual(tapChoice({ op: 'anyof', values: ['A'] }, 'many', 'B'), { values: ['A', 'B'] })
  assert.deepEqual(tapChoice({ op: 'anyof', values: ['A'] }, 'many', 'A'), { values: [] })
  assert.deepEqual(tapChoice({ op: 'is' }, 'one', 'A'), { value: 'A' })
  assert.deepEqual(tapChoice({ op: 'is', value: 'A' }, 'one', 'A'), { value: undefined })
  assert.deepEqual(tapChoice({ op: 'is', value: 'A' }, 'one', 'B'), { op: 'anyof', value: undefined, values: ['A', 'B'] })
  assert.deepEqual(tapChoice({ op: 'isnt', value: 'A' }, 'one', 'B'), { op: 'noneof', value: undefined, values: ['A', 'B'] })
  assert.deepEqual(tapChoice({ op: 'is', value: 'A' }, 'one', 'B', true), { value: 'B' })   // the operator is locked: one at a time
})

test('another operator keeps the choices when it can', () => {
  assert.deepEqual(switchOp({ op: 'gte', value: '5' }, 'number', 'lt', 'number'), { op: 'lt' })
  assert.deepEqual(switchOp({ op: 'is', value: 'A' }, 'one', 'noneof', 'many'), { op: 'noneof', value: undefined, values: ['A'] })
  assert.deepEqual(switchOp({ op: 'contains', value: 'x' }, 'text', 'empty', 'none'), { op: 'empty', value: undefined, values: undefined })
  assert.deepEqual(offeredOps(['is', 'isnt', 'anyof', 'noneof', 'empty'], 'select'), ['anyof', 'noneof', 'empty'])
})

test('two dates chosen by hand', () => {
  assert.equal(spanOf('this_week'), undefined); assert.equal(spanConds('D', 'past_14'), undefined)
  assert.deepEqual(spanConds('D', '..'), [])
  assert.deepEqual(spanConds('D', '2026-12-01..'), [{ field: 'D', op: 'onafter', value: '2026-12-01' }])
  assert.deepEqual(spanConds('D', '2026-12-09..2026-12-01').map((c) => c.value), ['2026-12-01', '2026-12-09'])
})

test('words for days and periods', () => {
  assert.equal(dayWords('2026-12-24', NOW), 'Today'); assert.equal(dayWords('2026-12-31', NOW), 'Thu 31 Dec')
  assert.equal(dayWords('2027-01-07', NOW), 'Thu 7 Jan 2027'); assert.equal(dayWords('0002-01-07', NOW), ''); assert.equal(dayWords('', NOW), '')
  assert.equal(periodLabel('this_week'), 'This week'); assert.equal(periodLabel('past_month'), 'Past month')
  assert.equal(periodLabel('past_30'), 'Past 30 days'); assert.equal(periodLabel('next_N'), 'Next … days')
})

test('quick dates; a date-time keeps its time', () => {
  assert.deepEqual(quickDates('2026-12-31', false, NOW).map((q) => [q.value, q.on]), [['2026-12-24', false], ['2026-12-25', false], ['2026-12-31', true], ['2027-01-07', false]])
  assert.equal(quickDates('2026-12-01T14:30', true, NOW)[1].value, '2026-12-25T14:30'); assert.equal(quickDates('', true, NOW)[0].value, '2026-12-24T09:05')
})

test('what a chip says', () => {
  const c = (op, x = {}) => ({ field: 'f', op, ...x })
  assert.equal(chipText('Status', 'select', c('anyof', { values: ['Firing', 'Ready'] })), 'Firing or Ready')
  assert.equal(chipText('Status', 'select', c('anyof', { values: ['A', 'B', 'C'] })), 'Status: 3 chosen')
  assert.equal(chipText('Status', 'select', c('isnt', { value: 'A' })), 'Status: not A')
  assert.equal(chipText('Paid', 'checkbox', c('checked')), 'Paid'); assert.equal(chipText('Paid', 'checkbox', c('unchecked')), 'Paid: no')
  assert.equal(chipText('Has pictures', 'attachment', c('nempty')), 'Has pictures')
  assert.equal(chipText('Total', 'number', c('gte', { value: '20' })), 'Total at least 20')
  assert.equal(chipText('Item', 'text', c('contains', { value: 'mug' })), 'Item: mug')
  assert.equal(chipText('Ordered', 'date', c('within', { value: 'this_week' })), 'Ordered: this week')
  assert.equal(chipText('Ordered', 'date', c('within', { value: '2026-12-01..2026-12-24' })), 'Ordered: 1 Dec to 24 Dec')
  assert.equal(chipText('Ordered', 'date', c('before', { value: '2026-12-24' })), 'Ordered before 24 Dec')
})

test('the button that closes the panel', () => {
  assert.equal(showWords(4, 'Orders'), 'Show 4 orders'); assert.equal(showWords(1, 'Orders'), 'Show 1 order'); assert.equal(showWords(1, 'Classes'), 'Show 1 class')
  assert.equal(showWords(1, 'Entries'), 'Show 1 entry'); assert.equal(showWords(2, 'POS Sales'), 'Show 2 records'); assert.equal(showWords(0, 'Orders'), 'No orders match'); assert.equal(showWords(3, 'Status'), 'Show 3 records')
})
