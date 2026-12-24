// The big editors for fingers: the - and + of a number, the quick days of a date. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { choicesOf, nudge, quickDay } from '../src/touch-edit-core.ts'

test('minus and plus: whole steps, no rounding noise, a floor when there is one', () => {
  assert.equal(nudge('18', 1), '19')
  assert.equal(nudge('18.5', -1), '17.5')
  assert.equal(nudge('0.1', 0.2), '0.3')
  assert.equal(nudge('0', -1), '-1')
  assert.equal(nudge('0', -1, 0), '0')
  assert.equal(nudge('', 1), '1')           // an empty box counts as 0
  assert.equal(nudge('', -1, 0), '0')
  assert.equal(nudge('', 1, 0, 2026), '2026')  // an empty year starts at this one
})

test('quick days: across a month end and the clocks changing, and the time already chosen stays', () => {
  const now = new Date(2026, 9, 24, 23, 30)   // Ireland's clocks go back that night
  assert.equal(quickDay('', 0, false, now), '2026-10-24')
  assert.equal(quickDay('2026-01-01', 1, false, now), '2026-10-25')
  assert.equal(quickDay('', 2, false, now), '2026-10-26')
  assert.equal(quickDay('', 7, false, new Date(2026, 11, 28, 9, 5)), '2027-01-04')
  assert.equal(quickDay('2026-01-01T14:30', 1, true, now), '2026-10-25T14:30')
  assert.equal(quickDay('', 1, true, now), '2026-10-25T23:30')
})

test('multi choice values: text with commas or a list', () => {
  assert.deepEqual(choicesOf('Red, Blue'), ['Red', 'Blue'])
  assert.deepEqual(choicesOf(['Red']), ['Red'])
  assert.deepEqual(choicesOf(null), [])
  assert.deepEqual(choicesOf(''), [])
})
