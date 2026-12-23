// Which elements follow a page's dates, the filters they get, the address between pages, and switching a whole page over.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { addressSel, asCustom, calendarDay, customProblem, daysBefore, daysOf, followPage, followTables, guessDateField, needsDateField, scopeFilters, searchFor, switchRange, withoutField } from '../src/datescope-core.ts'
import { ymd } from '../src/timechart-core.ts'

const NOW = +new Date(2026, 11, 22, 15, 20)   // Tuesday 22 Dec 2026
const S = (range) => ({ range })
const custom = (from, to) => ({ range: 'custom', from, to })

test('an element without date settings, or without a date field, gets no filter at all', () => {
  assert.equal(scopeFilters(undefined, null, NOW), undefined)
  assert.equal(scopeFilters({ mode: 'page' }, S('last7'), NOW), undefined)
  assert.deepEqual(scopeFilters({ mode: 'page', field: 'Day' }, S('last7'), NOW), [{ field: 'Day', op: 'gte', value: '2026-12-16', date: true }, { field: 'Day', op: 'lt', value: '2026-12-23', date: true }])
})
test('custom dates still to come cover those days, not today', () => {
  const w = daysOf(custom('2027-01-04', '2027-01-10'), NOW)
  assert.deepEqual([ymd(w.start), ymd(w.end), w.label, w.error], ['2027-01-04', '2027-01-11', '4 Jan to 10 Jan 2027', undefined])
  const p = daysBefore(custom('2027-01-04', '2027-01-10'), 'prev', NOW)
  assert.deepEqual([ymd(p.start), ymd(p.end)], ['2026-12-28', '2027-01-04'])
  assert.deepEqual(asCustom(S('lastWeek'), NOW), custom('2026-12-14', '2026-12-20'))
})
test('typed dates: plain messages, and a year being typed is not a date yet', () => {
  assert.equal(customProblem('2026-12-01', '2026-12-22'), undefined)
  assert.equal(customProblem('2026-12-22', '2026-12-22'), undefined)
  assert.match(customProblem('', '2026-12-22'), /Pick both/); assert.match(customProblem('2026-02-30', '2026-12-22'), /Pick both/)
  assert.match(customProblem('0202-12-01', '2026-12-22'), /year 2000/); assert.match(customProblem('2026-12-22', '2026-12-01'), /on or before/)
})
test('a calendar opens on the end of the range, never past today unless the whole range is', () => {
  const at = (s) => ymd(calendarDay(s, NOW))
  assert.equal(at(S('lastMonth')), '2026-11-30'); assert.equal(at(S('last12w')), '2026-12-22')
  assert.equal(at(custom('2026-12-01', '2027-01-31')), '2026-12-22'); assert.equal(at(custom('2027-02-01', '2027-02-28')), '2027-02-01')
})
test('the dates go along between pages of one app and stay behind on the way out', () => {
  const s = '?demo&range=last7'
  assert.equal(searchFor(s, '/app/5/p1', '/app/5/p2'), s); assert.equal(searchFor(s, '/app/5', '/app/5/p2'), s)
  for (const to of ['/', '/app/6/p1', '/app/55', '/edit/5', '/account']) assert.equal(searchFor(s, '/app/5/p1', to), '?demo', to)
  assert.equal(searchFor('?from=2026-12-01&to=2026-12-22', '/app/5/p1', '/'), '')
  assert.equal(searchFor(s, '/', '/app/5'), '?demo')
  // an address without dates is passed on letter for letter, as it always was
  for (const x of ['', '?demo', '?a=b%20c&x=', '?arrange=1&into=2']) assert.equal(searchFor(x, '/app/5/p1', '/'), x)
  assert.equal(addressSel('?from=0002-01-01&to=2026-12-22'), undefined); assert.deepEqual(addressSel('?demo&range=last28'), S('last28')); assert.equal(addressSel('?demo'), undefined)
})
test('a date field is only guessed when there is no doubt', () => {
  const c = (title, uidt) => ({ title, uidt })
  assert.equal(guessDateField([c('Name', 'SingleLineText'), c('Day', 'Date'), c('CreatedAt', 'CreatedTime'), c('UpdatedAt', 'DateTime')]), 'Day')
  assert.equal(guessDateField([c('Starts', 'DateTime'), c('Ends', 'Date')]), undefined); assert.equal(guessDateField([c('Day', 'SingleLineText')]), undefined)
})
test('"make every element follow" changes only the elements that can, and keeps chosen fields', () => {
  const b = (id, type, extra = {}, config = {}) => ({ id, type, title: id, span: 6, config, ...extra })
  const blocks = [
    b('text', 'text'), b('grid', 'grid', { tableId: 't1' }, { limit: 50 }), b('kept', 'bar', { tableId: 't1' }, { dateScope: { mode: 'fixed', range: 'last7', field: 'Paid on' } }),
    b('unsure', 'number', { tableId: 't2' }), b('cal', 'calendar'), b('chart', 'timechart'), b('line', 'timeline', { tableId: 't1' }),
    b('same', 'supersum', {}, { supersum: { figures: [{ id: 'a', name: 'a', agg: 'count', tableId: 't1' }, { id: 'b', name: 'b', agg: 'count', tableId: 't1' }] } }),
    b('mix', 'supersum', {}, { supersum: { figures: [{ id: 'a', name: 'a', agg: 'count', tableId: 't1' }, { id: 'b', name: 'b', agg: 'count', tableId: 't3' }, { id: 'c', name: 'c', agg: 'count', tableId: 't2' }] } }),
  ]
  const before = JSON.stringify(blocks), out = followPage(blocks, (_c, t) => ({ t1: 'Day', t3: 'Week' })[t]), by = Object.fromEntries(out.map((x) => [x.id, x]))
  assert.equal(JSON.stringify(blocks), before)
  assert.equal(by.text, blocks[0]); assert.equal(by.line, blocks[6])
  assert.deepEqual(by.grid.config, { limit: 50, dateScope: { mode: 'page', field: 'Day' } }); assert.deepEqual(by.kept.config.dateScope, { mode: 'page', field: 'Paid on' })
  assert.deepEqual(by.cal.config.dateScope, { mode: 'page' }); assert.deepEqual(by.chart.config.dateScope, { mode: 'page' })
  assert.deepEqual(by.same.config.dateScope, { mode: 'page', field: 'Day' })
  assert.deepEqual(by.mix.config.supersum.figures.map((f) => f.dateField), ['Day', 'Week', undefined])
  assert.deepEqual(out.filter(needsDateField).map((x) => x.id), ['unsure', 'mix'])
  assert.deepEqual([...new Set(followTables(blocks).map((x) => x[1]))].sort(), ['t1', 't2', 't3'])
})
test('switching the range off keeps settings worth keeping', () => {
  assert.equal(switchRange({ enabled: true }, false), undefined); assert.equal(switchRange(undefined, false), undefined)
  assert.deepEqual(switchRange({ enabled: true, default: 'last7' }, false), { enabled: false, default: 'last7' }); assert.deepEqual(switchRange({ enabled: false, default: 'last7' }, true), { enabled: true, default: 'last7' })
  assert.deepEqual(withoutField({ mode: 'fixed', range: 'last7', field: 'Day' }), { mode: 'fixed', range: 'last7' })
})

test('days are cut at midnight here, also in summer, when the database cuts them an hour later', async () => {
  const { rowsOfDays, widerFilters } = await import('../src/datescope-core.ts'), { windowFilters } = await import('../src/daterange-core.ts')
  const days = (a, b) => ({ field: 'At', start: +new Date(a + 'T00:00:00'), end: +new Date(b + 'T00:00:00') })
  // like the database: midnight UTC
  const table = (rows) => { const asked = []; return { asked, read: async (filters) => { asked.push(filters.map((f) => f.op + ' ' + f.value).join(', ')); return rows.filter((r) => filters.every((f) => (f.op === 'gte' ? r.At.slice(0, 10) >= f.value : f.op === 'lt' ? r.At.slice(0, 10) < f.value : r[f.field] === f.value))) } } }
  const rows = [{ n: 1, At: '2026-07-05 23:30:00+00:00' }, { n: 2, At: '2026-07-08 12:00:00+00:00' }, { n: 3, At: '2026-07-12 23:30:00+00:00' }], d = days('2026-07-06', '2026-07-13'), f = [{ field: 'n', op: 'neq0', value: '' }, ...windowFilters('At', d)]
  const t = table(rows), got = await rowsOfDays(t.read, f.slice(1), d, 200)
  assert.deepEqual(got.rows.map((r) => r.n), [1, 2]); assert.equal(got.cut, true); assert.deepEqual(t.asked, ['gte 2026-07-05, lt 2026-07-13'])
  assert.equal(widerFilters(f, d)[0], f[0])
  // winter: exactly the request it was
  const w = days('2026-12-07', '2026-12-14'), tw = table(rows)
  assert.equal((await rowsOfDays(tw.read, windowFilters('At', w), w, 200)).cut, false); assert.deepEqual(tw.asked, ['gte 2026-12-07, lt 2026-12-14'])
  // more rows than are read, or no date in the rows: the database's own days
  assert.equal((await rowsOfDays(table(rows).read, f.slice(1), d, 2)).cut, false)
  const hidden = await rowsOfDays(async () => [{ n: 1 }], f.slice(1), d, 200); assert.deepEqual(hidden, { rows: [{ n: 1 }], cut: false })
  // no dates: one ordinary read
  assert.equal((await rowsOfDays(table(rows).read, [], undefined, 200)).rows.length, 3)
})
