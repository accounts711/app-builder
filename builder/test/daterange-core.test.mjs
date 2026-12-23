// The date range at the top of a page: addresses, windows, the days a change is compared over, and the change itself.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanSel, defaultSel, deltaOf, deltaWindows, presetsOf, previousWindow, readSearch, scopeSel, windowFilters, windowOf, writeSearch } from '../src/daterange-core.ts'
import { rangeOf, ymd } from '../src/timechart-core.ts'

const NOW = new Date(2026, 11, 22, 15, 20)   // Tuesday 22 Dec 2026
const span = (w) => [ymd(w.start), ymd(w.end - 1)]
const S = (range) => ({ range })

test('a range survives the address, next to whatever else is in it', () => {
  assert.equal(writeSearch('?demo', S('last7')), '?demo&range=last7')
  assert.equal(writeSearch('?demo&range=last7', { range: 'custom', from: '2026-12-01', to: '2026-12-22' }), '?demo&from=2026-12-01&to=2026-12-22')
  assert.equal(writeSearch('?demo&range=last7', undefined), '?demo'); assert.equal(writeSearch('?range=last7', undefined), '')
  assert.deepEqual(readSearch('?demo&from=2026-12-01&to=2026-12-22'), { range: 'custom', from: '2026-12-01', to: '2026-12-22' })
  assert.deepEqual(readSearch('?range=ytd'), S('thisYear'))
  for (const bad of ['', '?range=forever', '?from=2026-12-01', '?from=2026-12-22&to=2026-12-01', '?from=x&to=y', '?range=custom']) assert.equal(readSearch(bad), undefined, bad)
})
test('presets and the opening range are repaired, not trusted', () => {
  assert.deepEqual(presetsOf({ enabled: true, presets: ['last7', 'ytd', 'nope', 'last7'] }), ['last7', 'thisYear'])
  assert.ok(presetsOf(undefined).includes('custom')); assert.ok(presetsOf({ enabled: true, presets: [] }).length > 3)
  assert.deepEqual(defaultSel({ enabled: true, default: 'custom' }), S('last12w'))
  assert.equal(cleanSel('custom', '2026-02-30', '2026-03-01'), undefined)
})
test('windows cover the same days as a chart on that range', () => {
  for (const k of ['today', 'last7', 'last28', 'last30', 'thisWeek', 'lastWeek', 'last12w', 'thisMonth', 'lastMonth', 'last3m', 'thisYear', 'last12m']) {
    const w = windowOf(S(k), NOW), r = rangeOf({ range: k }, NOW)
    assert.deepEqual([w.start, w.end], [r.start, r.end], k)
  }
  assert.deepEqual(span(windowOf(S('last28'), NOW)), ['2026-11-25', '2026-12-22'])
  assert.deepEqual(span(windowOf(S('lastWeek'), NOW)), ['2026-12-14', '2026-12-20'])
  assert.equal(windowOf(S('thisMonth'), NOW).label, '1 Dec to 22 Dec 2026')
  assert.equal(windowOf(S('last12m'), NOW).label, '1 Jan to 22 Dec 2026')
  assert.equal(windowOf(S('today'), NOW).label, '22 Dec 2026')
  assert.deepEqual(windowFilters('Day', windowOf(S('lastWeek'), NOW)).map((f) => [f.op, f.value, f.date]), [['gte', '2026-12-14', true], ['lt', '2026-12-21', true]])
})
test('a change never uses today, and both sides have the same days', () => {
  const w = deltaWindows(S('thisWeek'), 'prev', NOW)      // Monday is the only finished day
  assert.deepEqual([span(w.cur), span(w.prev), w.soFar, w.phrase], [['2026-12-21', '2026-12-21'], ['2026-12-14', '2026-12-14'], true, 'the same days last week'])
  const l = deltaWindows(S('last7'), 'prev', NOW)
  assert.deepEqual([span(l.cur), span(l.prev)], [['2026-12-16', '2026-12-21'], ['2026-12-09', '2026-12-14']])
  const done = deltaWindows(S('lastWeek'), 'prev', NOW)
  assert.deepEqual([span(done.cur), span(done.prev), done.soFar], [['2026-12-14', '2026-12-20'], ['2026-12-07', '2026-12-13'], false])
  assert.equal(deltaWindows(S('today'), 'prev', NOW), null)                                        // nothing finished yet
  assert.equal(deltaWindows(S('thisWeek'), 'prev', new Date(2026, 11, 21, 9)), null)               // on a Monday
  const ly = deltaWindows(S('lastWeek'), 'lastYear', NOW)
  assert.equal(new Date(ly.prev.start).getDay(), 1); assert.equal(ymd(ly.prev.start), '2025-12-15')   // a Monday against a Monday
  assert.deepEqual(span(deltaWindows(S('thisMonth'), 'prev', NOW).prev), ['2026-11-01', '2026-11-21'])
  assert.deepEqual(span(deltaWindows(S('thisYear'), 'prev', NOW).prev), ['2025-01-01', '2025-12-21'])
  // across the clock change (25 Oct 2026) the days still match
  const dst = deltaWindows({ range: 'custom', from: '2026-10-19', to: '2026-10-25' }, 'prev', NOW)
  assert.deepEqual(span(dst.prev), ['2026-10-12', '2026-10-18'])
  assert.deepEqual(span(previousWindow(S('lastMonth'), 'prev', NOW)), ['2026-10-01', '2026-10-31'])
})
test('which dates an element shows: none for anything saved before', () => {
  assert.equal(scopeSel(undefined, S('last7')), null)
  assert.equal(scopeSel({ mode: 'none' }, S('last7')), null)
  assert.deepEqual(scopeSel({ mode: 'page' }, S('last7')), S('last7'))
  assert.equal(scopeSel({ mode: 'page' }, undefined), null)
  assert.deepEqual(scopeSel({ mode: 'fixed', range: 'lastWeek' }, S('last7')), S('lastWeek'))
  assert.equal(scopeSel({ mode: 'fixed' }, S('last7')), null)
})
test('the change in words: direction, good or bad, New, and no NaN', () => {
  const eur = (v) => '€' + Math.round(v)
  assert.deepEqual(deltaOf(112, 100, {}, eur), { text: '▲ 12%', tone: 'good', dir: 1, isNew: false })
  assert.deepEqual(deltaOf(88, 100, { goodWhen: 'down' }, eur), { text: '▼ 12%', tone: 'good', dir: -1, isNew: false })
  assert.equal(deltaOf(112, 100, { goodWhen: 'down' }, eur).tone, 'bad')
  assert.equal(deltaOf(112, 100, { show: 'amount' }, eur).text, '▲ €12'); assert.equal(deltaOf(112, 100, { show: 'both' }, eur).text, '▲ 12% (€12)')
  assert.deepEqual(deltaOf(101, 100, { neutralBand: 2 }, eur), { text: '+1%', tone: 'neutral', dir: 0, isNew: false })
  assert.deepEqual(deltaOf(5, 0, {}, eur), { text: 'New', tone: 'good', dir: 1, isNew: true })
  assert.equal(deltaOf(0, 0, {}, eur).text, 'No change'); assert.equal(deltaOf(100.1, 100, {}, eur).text, 'No change')
  assert.equal(deltaOf(-50, -100, {}, eur).text, '▲ 50%')          // a smaller refund is up
  for (const [a, b] of [[NaN, 1], [1, NaN], [1, null], [undefined, 1], [Infinity, 1]]) assert.equal(deltaOf(a, b, {}, eur), null)
})
test('30 and 31 March against February: the same number of days on both sides, and never more than there are', () => {
  for (const [now, cur, prev] of [[new Date(2027, 2, 29, 12), ['2027-03-01', '2027-03-28'], ['2027-02-01', '2027-02-28']], [new Date(2027, 2, 30, 12), ['2027-03-01', '2027-03-28'], ['2027-02-01', '2027-02-28']], [new Date(2027, 2, 31, 12), ['2027-03-01', '2027-03-28'], ['2027-02-01', '2027-02-28']], [new Date(2028, 2, 31, 12), ['2028-03-01', '2028-03-29'], ['2028-02-01', '2028-02-29']]]) {
    const w = deltaWindows(S('thisMonth'), 'prev', now)
    assert.deepEqual([span(w.cur), span(w.prev)], [cur, prev], String(now))
  }
  const leap = deltaWindows(S('thisYear'), 'prev', new Date(2028, 2, 1, 12))
  assert.deepEqual([span(leap.cur), span(leap.prev)], [['2028-01-01', '2028-02-28'], ['2027-01-01', '2027-02-28']])
  // a whole month is compared with the whole month before, whatever their lengths
  assert.deepEqual(span(deltaWindows(S('lastMonth'), 'prev', new Date(2027, 3, 10)).cur), ['2027-03-01', '2027-03-31'])
})
