import test from 'node:test'
import assert from 'node:assert/strict'
import { dotsFor, openDay, whenText } from '../src/touch-calendar-core.ts'

const d = (y, m, day, h = 0, min = 0) => new Date(y, m - 1, day, h, min)
const run = (from, n) => Array.from({ length: n }, (_, i) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + i))
const dec = run(d(2026, 11, 30), 35)

test('the open day is today, or the first day of another month, or the one tapped', () => {
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2026, 12, 24)), d(2026, 12, 24))
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2027, 3, 2)), d(2026, 12, 1))
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2027, 1, 2)), d(2026, 12, 1))              // today is a grey day of the next month
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2026, 12, 24), d(2026, 12, 7)), d(2026, 12, 7))
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2026, 12, 24), d(2027, 1, 2)), d(2027, 1, 2)) // a grey day can be tapped
  assert.deepEqual(openDay(dec, d(2026, 12, 1), d(2026, 12, 24), d(2026, 6, 7)), d(2026, 12, 24)) // not on the grid
})

test('without weekends, a hidden day is never the open one', () => {
  const work = run(d(2026, 7, 27), 35).filter((x) => x.getDay() !== 0 && x.getDay() !== 6)
  assert.deepEqual(openDay(work, d(2026, 8, 1), d(2026, 12, 24)), d(2026, 8, 3))   // 1 August 2026 is a Saturday
  assert.deepEqual(openDay(work, d(2026, 8, 1), d(2026, 8, 9)), d(2026, 8, 3))     // today is a hidden Sunday
})

test('up to four dots, then three and how many more', () => {
  assert.deepEqual(dotsFor([1, 2, 3, 4]), { dots: [1, 2, 3, 4], more: 0 })
  assert.deepEqual(dotsFor([1, 2, 3, 4, 5]), { dots: [1, 2, 3], more: 2 })
  assert.deepEqual(dotsFor([]), { dots: [], more: 0 })
})

test('when an entry is, in words', () => {
  const at = (start, end, startTime = true, endTime = true) => whenText({ start, end, startTime, endTime }, true, 'en-GB')
  assert.equal(at(d(2026, 12, 24, 10), d(2026, 12, 24, 12)), '10:00 to 12:00')
  assert.equal(at(d(2026, 12, 24, 10)), '10:00')
  assert.equal(at(d(2026, 12, 24), undefined, false), '')
  assert.equal(at(d(2026, 12, 24, 10), d(2026, 12, 24, 9)), '10:00')               // an end before the start is ignored
  assert.equal(at(d(2026, 12, 30, 10), d(2027, 1, 1, 16)), 'Wed 30 Dec, 10:00 to Fri 1 Jan, 16:00')
  assert.equal(at(d(2026, 12, 30), d(2027, 1, 1), false, false), 'Wed 30 Dec to Fri 1 Jan')
  assert.equal(whenText({ start: d(2026, 12, 24, 10), startTime: true }, false, 'en-GB'), '')
})
