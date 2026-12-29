// The calendar for picking a span of days in a filter ("is within → pick dates on a calendar").
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { clickDay, dayRole, monthWeeks, openMonth, shiftMonth, spanLabel } from '../src/range-calendar-core.ts'
import { spanConds, spanOf, spanValue } from '../src/touch-forms-core.ts'

const NOW = new Date(2026, 11, 29, 16, 0)   // Tuesday 29 Dec 2026

test('a month is whole weeks, Monday first', () => {
  const w = monthWeeks(2026, 11)   // December 2026 starts on a Tuesday
  assert.equal(w[0][0].day, '2026-11-30'); assert.equal(w[0][0].inMonth, false)
  assert.equal(w[0][1].day, '2026-12-01'); assert.equal(w[0][1].inMonth, true)
  assert.ok(w.every((r) => r.length === 7))
  const last = w[w.length - 1]
  assert.equal(last[3].day, '2026-12-31'); assert.equal(last[4].day, '2027-01-01'); assert.equal(last[4].inMonth, false)
  assert.equal(monthWeeks(2027, 1).length, 4)   // February 2027 starts on a Monday and has 28 days
})

test('the month it opens on, and the arrows', () => {
  assert.deepEqual(openMonth({ from: '2026-11-03', to: '2026-11-20' }, NOW), [2026, 10])
  assert.deepEqual(openMonth(undefined, NOW), [2026, 11])
  assert.deepEqual(shiftMonth([2026, 11], 1), [2027, 0])
  assert.deepEqual(shiftMonth([2027, 0], -1), [2026, 11])
})

test('a click on the first day, then the last (either way round)', () => {
  let s = clickDay(undefined, '2026-12-10')
  assert.deepEqual(s, { from: '2026-12-10', to: '', done: false })
  assert.deepEqual(clickDay(s, '2026-12-20'), { from: '2026-12-10', to: '2026-12-20', done: true })
  assert.deepEqual(clickDay(s, '2026-12-01'), { from: '2026-12-01', to: '2026-12-10', done: true })
  assert.deepEqual(clickDay(s, '2026-12-10'), { from: '2026-12-10', to: '2026-12-10', done: true })   // one day
  // a whole span already chosen: the next click starts again
  assert.deepEqual(clickDay({ from: '2026-12-01', to: '2026-12-05' }, '2026-12-15'), { from: '2026-12-15', to: '', done: false })
})

test('how each day looks, with the span previewed under the mouse', () => {
  const s = { from: '2026-12-10', to: '2026-12-12' }
  assert.equal(dayRole(s, '2026-12-10'), 'start'); assert.equal(dayRole(s, '2026-12-11'), 'between'); assert.equal(dayRole(s, '2026-12-12'), 'end')
  assert.equal(dayRole(s, '2026-12-13'), '')
  const half = { from: '2026-12-10', to: '' }
  assert.equal(dayRole(half, '2026-12-10'), 'both')
  assert.equal(dayRole(half, '2026-12-08', '2026-12-07'), 'between')
  assert.equal(dayRole(half, '2026-12-07', '2026-12-07'), 'start'); assert.equal(dayRole(half, '2026-12-10', '2026-12-07'), 'end')
})

test('the words on the button', () => {
  assert.equal(spanLabel({ from: '2026-12-01', to: '2026-12-07' }, NOW), '1 Dec – 7 Dec')
  assert.equal(spanLabel({ from: '2026-12-28', to: '2027-01-03' }, NOW), '28 Dec 2026 – 3 Jan 2027')
  assert.equal(spanLabel({ from: '2026-12-05', to: '2026-12-05' }, NOW), '5 Dec')
  assert.equal(spanLabel({ from: '2026-12-05', to: '' }, NOW), 'from 5 Dec')
  assert.equal(spanLabel({ from: '', to: '' }, NOW), 'Pick dates')
})

test('the chosen days filter as both days included', () => {
  const v = spanValue('2026-11-01', '2026-11-30')
  assert.deepEqual(spanOf(v), { from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(spanConds('Collect on', v), [{ field: 'Collect on', op: 'onafter', value: '2026-11-01' }, { field: 'Collect on', op: 'onbefore', value: '2026-11-30' }])
  assert.deepEqual(spanConds('Collect on', spanValue('', '')), [])   // nothing picked yet: no filter
})
