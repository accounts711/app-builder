// Relative dates in filters, like Airtable: "today", "one week ago", "number of days from now", an exact date, and the
// "is within" periods. The same values work in fixed filters (NocoDB code and loaded rows), the people's filter bar and badges.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DATE_MODES, WITHIN_PRESETS, dateMode, dateValue, filterActive, filterMatches, filterWhere, isDayFilter, markDateFilters, presetRange, resolveDay } from '../src/filter-core.ts'
import { matchFilter } from '../src/review-core.ts'
import { parseWhere } from '../../server/where.mjs'

const NOW = new Date(2026, 11, 16, 10, 30) // Wednesday 16 December 2026

test('relative dates resolve to a day as of now', () => {
  const r = (v, now = NOW) => resolveDay(v, now)
  assert.equal(r('today'), '2026-12-16')
  assert.equal(r('tomorrow'), '2026-12-17')
  assert.equal(r('yesterday'), '2026-12-15')
  assert.equal(r('one_week_ago'), '2026-12-09')
  assert.equal(r('one_week_from_now'), '2026-12-23')
  assert.equal(r('one_month_ago'), '2026-11-16')
  assert.equal(r('one_month_from_now'), '2027-01-16')        // over the year end
  assert.equal(r('days_ago:3'), '2026-12-13')
  assert.equal(r('days_from_now:20'), '2027-01-05')
  assert.equal(r('days_ago:0'), '2026-12-16')
  assert.equal(r('2026-12-24'), '2026-12-24')                  // exact date
  assert.equal(r('Today'), '2026-12-16')                       // older apps typed it by hand
  assert.equal(r('one_month_ago', new Date(2026, 2, 31)), '2026-02-28') // 31 March minus a month stays in February
  assert.equal(r('one_month_from_now', new Date(2028, 0, 31)), '2028-02-29') // leap year
})

test('half-made or wrong values are not a day (so they filter nothing)', () => {
  for (const v of [undefined, '', 'days_ago:', 'days_from_now:', 'soon', '2026-13-01', '2026-02-30']) assert.equal(resolveDay(v, NOW), undefined, String(v))
})

test('date values round-trip through their mode', () => {
  assert.deepEqual(dateMode('days_ago:5'), { mode: 'days_ago', days: '5' })
  assert.deepEqual(dateMode('2026-12-24'), { mode: 'exact', date: '2026-12-24' })
  assert.deepEqual(dateMode(''), { mode: 'exact', date: '' })
  assert.equal(dateValue('days_from_now', '12'), 'days_from_now:12')
  assert.equal(dateValue('days_ago', '1x2'), 'days_ago:12')   // only digits are kept
  assert.equal(dateValue('one_week_ago'), 'one_week_ago')
  assert.equal(dateValue('exact', undefined, '2026-01-02'), '2026-01-02')
  for (const m of DATE_MODES) if (!m.exact) assert.equal(dateMode(dateValue(m.id, '4')).mode, m.id)
})

test('which filters compare days: only those on date fields', () => {
  assert.equal(isDayFilter({ field: 'D', op: 'eq', value: '2026-12-24', date: true }), true)
  assert.equal(isDayFilter({ field: 'Pickup', op: 'eq', value: 'Today' }), false)     // a choice field with an option "Today"
  assert.equal(isDayFilter({ field: 'T', op: 'eq', value: '2026-12-24' }), false)    // no date flag: plain value, as before
  assert.equal(filterWhere({ field: 'Pickup', op: 'eq', value: 'Today' }, NOW), '(Pickup,eq,Today)')
  assert.equal(filterMatches({ Pickup: 'Today' }, { field: 'Pickup', op: 'eq', value: 'Today' }, NOW), true)
  assert.equal(isDayFilter({ field: 'D', op: 'within', value: 'today', date: true }), false)
  assert.equal(isDayFilter({ field: 'N', op: 'gt', value: '5' }), false)
})

test('date filters as NocoDB filter code, by whole days', () => {
  const w = (op, value) => filterWhere({ field: 'Collect by', op, value, date: true }, NOW)
  assert.equal(w('eq', 'today'), '((Collect by,gte,exactDate,2026-12-16)~and(Collect by,lt,exactDate,2026-12-17))')
  assert.equal(w('neq', 'today'), '((Collect by,is,blank)~or(Collect by,lt,exactDate,2026-12-16)~or(Collect by,gte,exactDate,2026-12-17))')
  assert.equal(w('lt', 'one_week_ago'), '(Collect by,lt,exactDate,2026-12-09)')
  assert.equal(w('gt', 'days_from_now:3'), '(Collect by,gte,exactDate,2026-12-20)')
  assert.equal(w('lte', '2026-12-31'), '(Collect by,lt,exactDate,2027-01-01)')
  assert.equal(w('gte', 'yesterday'), '(Collect by,gte,exactDate,2026-12-15)')
  assert.equal(w('eq', 'days_ago:'), '')                       // no number yet: no filter
  assert.equal(filterActive({ field: 'Collect by', op: 'eq', value: 'days_ago:', date: true }), false)
  // an older filter on a text field keeps its plain meaning
  assert.equal(filterWhere({ field: 'Code', op: 'eq', value: '2026-12-24' }, NOW), '(Code,eq,2026-12-24)')
})

test('the code they make is read by the Postgres filter reader too', () => {
  for (const [op, value] of [['eq', 'today'], ['neq', 'tomorrow'], ['lt', 'one_month_ago'], ['gte', 'days_ago:10']]) {
    const code = filterWhere({ field: 'Collect by', op, value, date: true }, NOW)
    assert.doesNotThrow(() => parseWhere(code), code)
  }
  for (const id of ['past_month', 'next_year', 'last_week', 'this_year', 'next_wk', 'past_14']) {
    assert.doesNotThrow(() => parseWhere(filterWhere({ field: 'When', op: 'within', value: id }, NOW)), id)
  }
})

test('loaded rows (demo data, grid and calendar rules): same answers, date-times by their day', () => {
  const m = (raw, op, value) => filterMatches({ D: raw }, { field: 'D', op, value, date: true }, NOW)
  assert.equal(m('2026-12-16', 'eq', 'today'), true)
  assert.equal(m('2026-12-16T23:30:00', 'eq', 'today'), true)
  assert.equal(m('2026-12-17', 'eq', 'today'), false)
  assert.equal(m('2026-12-08', 'lt', 'one_week_ago'), true)
  assert.equal(m('2026-12-09', 'lt', 'one_week_ago'), false)
  assert.equal(m('2026-12-09', 'lte', 'one_week_ago'), true)
  assert.equal(m('2026-12-20', 'gt', 'days_from_now:3'), true)
  assert.equal(m('2026-12-19', 'gt', 'days_from_now:3'), false)
  assert.equal(m('2026-12-19', 'gte', 'days_from_now:3'), true)
  assert.equal(m(null, 'neq', 'today'), true)                    // an empty date "is not" today
  assert.equal(m(null, 'lt', 'today'), false)                    // and is not before it
  assert.equal(m('2026-12-01', 'eq', 'days_ago:'), true)         // half-made filter: everything passes
})

test('"is within" periods, like Airtable', () => {
  assert.deepEqual(presetRange('past_month', NOW), ['2026-11-16', '2026-12-17'])
  assert.deepEqual(presetRange('past_year', NOW), ['2025-12-16', '2026-12-17'])
  assert.deepEqual(presetRange('next_wk', NOW), ['2026-12-16', '2026-12-24'])
  assert.deepEqual(presetRange('next_wk', NOW), presetRange('next_7', NOW))
  assert.deepEqual(presetRange('next_month', NOW), ['2026-12-16', '2027-01-17'])
  assert.deepEqual(presetRange('next_year', NOW), ['2026-12-16', '2027-12-17'])
  assert.deepEqual(presetRange('last_week', NOW), ['2026-12-07', '2026-12-14'])
  assert.deepEqual(presetRange('last_month', NOW), ['2026-11-01', '2026-12-01'])
  assert.deepEqual(presetRange('next_calmonth', NOW), ['2027-01-01', '2027-02-01'])
  assert.deepEqual(presetRange('this_year', NOW), ['2026-01-01', '2027-01-01'])
  assert.deepEqual(presetRange('past_14', NOW), ['2026-12-02', '2026-12-17'])
  // every listed period works, except the two "number of days…" entries, which the editor turns into past_14 / next_14
  for (const p of WITHIN_PRESETS) if (!p.id.endsWith('_N')) assert.ok(presetRange(p.id, NOW), p.id)
  assert.equal(presetRange('past_N', NOW), undefined)
})

test('record review badges understand relative dates too', () => {
  const row = { Due: '2026-12-08' }
  assert.equal(matchFilter(row, { field: 'Due', op: 'lt', value: 'one_week_ago' }, NOW), true)
  assert.equal(matchFilter(row, { field: 'Due', op: 'lt', value: 'days_ago:10' }, NOW), false)
  assert.equal(matchFilter(row, { field: 'Due', op: 'lt', value: 'today' }, NOW), true)   // the old way still works
})

test('saved filters are marked from the table: date fields compare days, others stay plain', () => {
  const cols = [{ title: 'Collect by', uidt: 'Date' }, { title: 'When', uidt: 'DateTime' }, { title: 'Pickup', uidt: 'SingleSelect' }]
  const saved = [
    { field: 'Collect by', op: 'lt', value: 'today' },                                   // typed by hand before
    { field: 'Pickup', op: 'eq', value: 'Today', date: true },                           // a wrong flag is taken away
    { field: '', op: 'eq', any: [{ field: 'When', op: 'eq', value: '2026-12-16' }, { field: 'Pickup', op: 'eq', value: 'Now' }] },
  ]
  const m = markDateFilters(saved, cols)
  assert.equal(m[0].date, true)
  assert.equal(m[1].date, undefined)
  assert.equal(m[2].any[0].date, true)
  assert.equal(m[2].any[1].date, undefined)
  assert.equal(saved[0].date, undefined)                     // the saved app itself is not changed
  assert.equal(markDateFilters(saved, []), saved)           // fields unknown: as they are
  assert.equal(filterWhere(m[0], NOW), '(Collect by,lt,exactDate,2026-12-16)')
})

test("NocoDB's own spelling of relative dates (older or hand-written filters) is understood", () => {
  assert.deepEqual(dateMode('oneWeekAgo'), { mode: 'one_week_ago' })
  assert.deepEqual(dateMode('daysAgo,3'), { mode: 'days_ago', days: '3' })
  assert.deepEqual(dateMode('daysFromNow, 10'), { mode: 'days_from_now', days: '10' })
  assert.deepEqual(dateMode('exactDate,2026-12-24'), { mode: 'exact', date: '2026-12-24' })
  assert.deepEqual(dateMode('today,'), { mode: 'today' })
  assert.equal(resolveDay('daysAgo,3', NOW), '2026-12-13')
  assert.equal(resolveDay('exactDate,2026-12-24', NOW), '2026-12-24')
})

test('a number of days beyond about 270 years is a typing slip: no filter rather than a broken one', () => {
  assert.equal(resolveDay('days_ago:800000', NOW), undefined)
  assert.equal(presetRange('next_3000000', NOW), undefined)
  assert.equal(filterActive({ field: 'D', op: 'lt', value: 'days_ago:800000', date: true }), false)
  assert.ok(resolveDay('days_from_now:36500', NOW).startsWith('2126-'))
  assert.equal(presetRange('past_', NOW), undefined)        // the number box emptied while retyping
})

test('a date-time with a zone counts on the day it is where the app is open', () => {
  const at = new Date(2026, 11, 16, 23, 30)                  // 23:30 local on the 16th
  const f = { field: 'When', op: 'eq', value: 'today', date: true }
  assert.equal(filterMatches({ When: at.toISOString() }, f, NOW), true)
  assert.equal(filterMatches({ When: '2026-12-16 09:00' }, f, NOW), true)   // no zone: read as written
})
