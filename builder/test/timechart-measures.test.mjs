// Charts with several numbers read straight from a table's columns: names, two scales, currencies never added together, the
// big number, the change at each point, legends, filters asked of the database, and one read shared by several charts.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
const C = await import('../src/timechart-core.ts')
const D = await import('../src/timechart-data.ts')
const { parseWhere } = await import('../../server/where.mjs')

const NOW = new Date(2026, 11, 22, 15, 20)     // Tuesday
const at = (n) => C.ymd(new Date(2026, 11, 22 - n))
// one row per day for 60 weeks: sales in the thousands, ad spend in the tens, orders in ones
const day = (n, more = {}) => ({ 'Period Start': at(n), Sales: 3000, 'Ad Spend': 60, Orders: 20 + (n < 9 ? 5 : 0), Currency: 'EUR', Shop: 'North', ...more })
const ROWS = Array.from({ length: 420 }, (_, n) => day(n))
const SRC = [{ id: 's1', tableId: 'results', dateField: 'Period Start' }]
const M = {
  ads: { id: 'ads', label: 'Ad spend', agg: 'sum', field: 'Ad Spend', format: 'currency', currency: 'auto' },
  orders: { id: 'orders', label: 'Orders made', agg: 'sum', field: 'Orders', format: 'number', decimals: 0 },
  sales: { id: 'sales', label: 'Sales', agg: 'sum', field: 'Sales', format: 'currency', currency: 'auto' },
}
const chart = (cfg, rows = ROWS, extra = {}) => C.buildChart({ cfg: { sources: SRC, range: 'last12w', period: 'week', periodAuto: false, viewerCompare: false, ...cfg }, fieldMap: undefined, rows: { s1: rows }, names: { s1: 'Results' }, now: NOW, ...extra })
const noNaN = (m) => assert.ok(!/NaN|Infinity|undefined/.test(JSON.stringify([m.lines, m.legend, m.table, m.kpi, m.sentence, m.notes, m.leftOut, m.based])), 'no broken numbers')

test('ad spend and orders on one chart: two named lines, two scales, no field map', () => {
  const m = chart({ measures: [M.ads, M.orders] })
  assert.equal(m.state, 'ready'); assert.deepEqual(m.lines.map((L) => L.name), ['Ad spend', 'Orders made'])
  assert.deepEqual(m.lines.map((L) => !!L.right), [false, true])
  assert.equal(m.lines[0].cur[5], 420); assert.equal(m.lines[1].cur[5], 140)
  assert.deepEqual([m.axes.left.title, m.axes.right.title], ['Ad spend (€)', 'Orders made'])
  assert.equal(m.axes.left.yMax, 420); assert.equal(m.axes.right.yMax, 175)
  assert.equal(m.type, 'line'); assert.equal(m.kpi, null, 'numbers of different kinds are never added into one big number')
  assert.match(m.sentence, /^Showing Ad spend and Orders made by week for the last 12 weeks from Results/)
  assert.match(m.based, /^Based on 79 rows from 1 table/)
  const t = C.tooltipOf(m, m.visible, 5)
  assert.deepEqual(t.rows.map((r) => [r.name, r.value]), [['Ad spend', '€420'], ['Orders made', '140']])
  assert.deepEqual(m.table.rows[5].cells.map((c) => c.text), ['€420', '140']); assert.deepEqual(m.legend.rows.map((r) => r.totalText.slice(0, 1)), ['€', '1'])
  noNaN(m)
})
test('one unit, one scale, unless a line is put on the right by hand', () => {
  const same = chart({ measures: [M.sales, M.ads] })
  assert.equal(same.axes, null); assert.equal(same.unit.fmt.sign, '€')
  const two = chart({ measures: [M.sales, { ...M.ads, axis: 'right' }] })
  assert.equal(two.axes.left.yMax, 21000); assert.equal(two.axes.right.yMax, 420)      // both can be read
  assert.equal(two.kpi, null)
  const three = chart({ measures: [M.sales, M.orders, { id: 'h', label: 'Hours', field: 'Orders', format: 'hours' }] })
  assert.ok(three.multiples); assert.equal(three.axes, null); assert.ok(three.notes.some((n) => /more kinds of unit/.test(n)))
  assert.equal(chart({ measures: [M.ads, M.orders], chartType: 'stacked' }).type, 'line')
})
test('two currencies are never added together', () => {
  const mixed = [...ROWS, ...ROWS.map((r) => ({ ...r, Currency: '£', Sales: 1000 }))]
  const m = chart({ measures: [M.sales] }, mixed)
  assert.deepEqual(m.lines.map((L) => [L.name, L.cur[5]]), [['Sales (€)', 21000], ['Sales (£)', 7000]])
  assert.ok(m.axes && m.kpi === null); assert.equal(m.axes.right.unit.fmt.sign, '£')
  const gb = chart({ measures: [M.sales] }, mixed.filter((r) => r.Currency === '£'))
  assert.equal(gb.lines.length, 1); assert.equal(gb.axis(1640), '£1.6k'); assert.equal(gb.kpi.text, '£79,000'); assert.equal(gb.lines[0].label, 'Sales')
  // split into lines: refused, except by the currency itself
  const no = chart({ measures: [M.sales], splitBy: 'field:Shop' }, mixed)
  assert.equal(no.state, 'needs-setup'); assert.match(no.message, /€ and £, which can't be added together/); assert.equal(no.lines.length, 0)
  const by = chart({ measures: [M.sales], splitBy: 'field:Currency' }, mixed)
  assert.deepEqual(by.lines.map((L) => L.base.fmt.sign).sort(), ['£', '€']); assert.equal(by.kpi, null)
  // a currency with nothing in these dates gets no line; rows with none given go with the only one there is
  const old = [...ROWS.slice(0, 80), ...ROWS.slice(300).map((r) => ({ ...r, Currency: 'GBP' }))]
  assert.deepEqual(chart({ measures: [M.sales] }, old).lines.map((L) => L.name), ['Sales'])
  const blanks = ROWS.map((r, i) => (i % 2 ? { ...r, Currency: null } : r))
  assert.equal(chart({ measures: [M.sales] }, blanks).lines.length, 2, 'rows with no currency are shown apart, not assumed to be euros')
  noNaN(m); noNaN(by)
})
test('several numbers and a split together are refused in plain words', () => {
  const m = chart({ measures: [M.ads, M.orders], splitBy: 'field:Shop' })
  assert.equal(m.state, 'needs-setup'); assert.match(m.message, /not both/)
  const one = chart({ measures: [M.orders], splitBy: 'field:Shop' }, [...ROWS, ...ROWS.map((r) => ({ ...r, Shop: 'South', Orders: 1 }))])
  assert.deepEqual(one.lines.map((L) => L.name).sort(), ['North', 'South']); assert.match(one.kpi.label, /^Orders made/)
  assert.equal(chart({ measures: [{ id: 'x', agg: 'sum' }] }).state, 'needs-setup')
})
test('the big number: hidden, one measure, an average, or your own words', () => {
  assert.equal(chart({ measures: [M.orders], headline: { show: false } }).kpi, null)
  const k = chart({ measures: [M.ads, M.orders], headline: { show: true, measure: 'orders', label: 'Orders in this period' } }).kpi
  assert.equal(k.label, 'Orders in this period'); assert.equal(k.value, 79 * 20 + 9 * 5)
  const a = chart({ measures: [M.ads, M.orders], headline: { show: true, measure: 'orders', agg: 'avg' } }).kpi
  assert.equal(Math.round(a.value), Math.round((10 * 140 + 175 ) / 11)); assert.match(a.label, /average per week/)
})
test('the author’s own sentence; the “Describe your chart” text of saved charts is left alone', () => {
  assert.equal(chart({ measures: [M.ads], subtitle: 'How the ads did.' }).sentence, 'How the ads did.')
  assert.equal(chart({ measures: [M.ads], subtitle: false }).sentence, ''); assert.equal(C.tcConfig({ describe: false }).subtitle, false)
  assert.match(chart({ measures: [M.ads], describe: 'ads by week' }).sentence, /^Showing/)
  assert.equal(chart({ measures: [M.ads], showBasedOn: false }).based, '')
})
test('the change at each point: last whole week against the week before, never the unfinished one', () => {
  const m = chart({ measures: [M.ads, M.orders], pointDelta: { against: 'prevPoint' } }), L = m.lines[1], last = m.slots.length - 1
  assert.equal(L.deltas[last], null, 'this week is not over'); assert.equal(L.deltas[0], null)
  const d = L.deltas[last - 1]
  assert.deepEqual([L.cur[last - 1], L.cur[last - 2], d.text, d.tone, d.vs], [175, 140, '▲ 25%', 'good', 'w/c 7 Dec'])
  assert.match(C.pointLabel(m, '1', last - 1), /w\/c 14 Dec 2026 · Orders made: 175, up 25% on w\/c 7 Dec$/)
  assert.equal(C.tooltipOf(m, m.visible, last - 1).rows[1].delta.text, '▲ 25%')
  assert.equal(chart({ measures: [M.orders], pointDelta: { against: 'prevPoint', goodWhen: 'down' } }).lines[0].deltas[last - 1].tone, 'bad')
  const ly = chart({ measures: [M.orders], pointDelta: { against: 'samePointLastYear', show: 'both' } }).lines[0].deltas[last - 1]
  assert.deepEqual([ly.text, ly.vs], ['▲ 25% (35)', 'the same week last year'])
  // nothing before, and nothing at all
  const gap = ROWS.map((r, n) => (n >= 9 && n <= 15 ? { ...r, Orders: 0 } : r)), g = chart({ measures: [M.orders], pointDelta: { against: 'prevPoint' } }, gap).lines[0].deltas[last - 1]
  assert.deepEqual([g.text, g.vs], ['New', 'nothing in w/c 7 Dec'])
  assert.equal(chart({ measures: [M.orders], pointDelta: { against: 'samePointLastYear' } }, ROWS.slice(0, 80)).lines[0].deltas[5].text, 'New')
  // a percentage moves by points; a running total and days of the week have no change per point
  const pc = chart({ measures: [{ id: 'p', field: 'P', agg: 'avg', format: 'percent' }], pointDelta: { against: 'prevPoint' } }, ROWS.map((r, n) => ({ ...r, P: n < 9 ? 33 : 30 }))).lines[0].deltas[last - 1]
  assert.equal(pc.text, '▲ 3 points')
  assert.equal(chart({ measures: [M.orders], cumulative: true, pointDelta: { against: 'prevPoint' } }).lines[0].deltas, undefined)
  noNaN(m)
})
test('lines split by a field: only values with something in the range; blank ones are mentioned', () => {
  const rows = [...ROWS.slice(0, 80), day(1, { Shop: 'Gone', Orders: 0 }), day(200, { Shop: 'Old' }), day(3, { Shop: '', Orders: 7 }), day(4, { Shop: 'South' })]
  const names = (legend) => chart({ measures: [M.orders], splitBy: 'field:Shop', ...(legend ? { legend } : {}) }, rows).lines.map((L) => L.name).sort()
  assert.deepEqual(names(), ['North', 'South']); assert.deepEqual(names({ hideZero: false }), ['Gone', 'North', 'Old', 'South']); assert.deepEqual(names({ hideBlank: false }), ['', 'North', 'South'])
  assert.ok(chart({ measures: [M.orders], splitBy: 'field:Shop' }, rows).leftOut.some((t) => /^Rows with no “Shop” \(7\) are not drawn/.test(t)))
})
test('awkward data and settings never break a chart', () => {
  const junk = [{}, { 'Period Start': 'x' }, { 'Period Start': at(1), Sales: 'abc', Currency: { a: 1 } }, day(2, { Currency: ['EUR'] })]
  for (const measures of [[M.sales], [M.sales, M.orders], [{ field: 'Nope' }], [{ agg: 'count' }], [{ common: 'money' }], [null, 3, {}], [M.ads, { ...M.ads }]])
    for (const range of ['today', 'last7', 'lastWeek', 'thisYear', 'custom']) for (const period of ['day', 'week', 'weekday', 'hour']) for (const more of [{}, { compare: 'both', showAs: 'index' }, { splitBy: 'field:Shop', totalLine: true }, { chartType: 'table', lines: 'small', partial: 'hide', pointDelta: { against: 'samePointLastYear', labels: 'all' } }])
      for (const rows of [junk, [], undefined, ROWS]) noNaN(chart({ measures, range, period, ...more }, rows))
})
test('two scales: 0 is at the same height on both, and everything fits', () => {
  for (const [l, r] of [[[0, 100], [0, 5]], [[-50, 100], [0, 5]], [[0, 100], [-5, 0]], [[-10, 0], [0, 7]], [[-3, 9], [-8, 2]], [[0], [0]], [[], [0, 1]], [[-10, 0], [-4, 0]], [[0, 0.001], [0, 1e9]]]) {
    const [a, b] = C.pairScales(l, r), z = (s) => -s.lo / (s.top - s.lo), at = JSON.stringify([l, r, a, b])
    assert.ok(a.top > a.lo && b.top > b.lo, at); assert.ok(Math.abs(z(a) - z(b)) < 1e-6, at)
    for (const [s, t] of [[a, l], [b, r]]) for (const v of t) assert.ok(v >= s.lo - 1e-9 && v <= s.top + 1e-9, at)
  }
  assert.deepEqual(C.pairScales([0, 50, 100], [0, 5]), [{ lo: 0, top: 100 }, { lo: 0, top: 5 }])
})
test('formats: currency, percent, hours, compact', () => {
  const f = (v, kind, more = {}) => [C.fmtVal(v, { fmt: { kind, ...more } }), C.fmtAxis(v, { fmt: { kind, ...more } })]
  assert.deepEqual(f(1640.4, 'currency', { sign: '£' }), ['£1,640', '£1.6k']); assert.deepEqual(f(-12.5, 'currency', { sign: '€', dec: 2 }), ['−€12.50', '−€12.50'])
  assert.deepEqual(f(31.25, 'percent'), ['31.3%', '31.3%']); assert.deepEqual(f(42.5, 'hours'), ['42.5 hours', '42.5h']); assert.deepEqual(f(1, 'hours'), ['1 hour', '1h'])
  assert.deepEqual(f(1234, 'compact'), ['1.2k', '1.2k']); assert.deepEqual(f(-0.2, 'number', { dec: 0 }), ['0', '-0.2'])
})

test('a pasted design with the new settings is read, and every mistake is named', async () => {
  const { readDesign } = await import('../src/timechart-design.ts'), none = { common: [], tables: [] }
  const ok = { type: 'timechart', title: 'Ads', config: { sources: [{ tableId: 'results', dateField: 'Period Start', filters: [{ field: 'Shop', op: 'eq', value: 'North' }] }], measures: [M.ads, { ...M.orders, axis: 'right' }],
    headline: { show: true, measure: 'orders', agg: 'avg' }, subtitle: 'Mine', showBasedOn: false, legend: { hideZero: false }, pointDelta: { against: 'prevPoint', labels: 'last' } } }
  const r = readDesign(ok, none)
  assert.deepEqual(r.errors, []); assert.deepEqual(r.cfg.measures.map((m) => m.id), ['ads', 'orders']); assert.equal(r.cfg.sources[0].filters.length, 1); assert.equal(r.cfg.subtitle, 'Mine'); assert.equal(r.cfg.pointDelta.labels, 'last')
  assert.deepEqual(readDesign({ config: r.cfg }, none).cfg, r.cfg, 'copy and paste gives the same chart')
  const bad = (config) => readDesign({ config: { ...ok.config, ...config } }, none).errors.join('\n')
  assert.match(bad({ measures: [{ id: 'a', agg: 'total', field: 'X' }] }), /Number 1 in "measures": "agg" must be/)
  assert.match(bad({ measures: [{ id: 'a' }] }), /needs "field"/); assert.match(bad({ measures: [] }), /1 to 6/); assert.match(bad({ measures: [M.ads, M.ads] }), /same "id"/)
  assert.match(bad({ sources: [{ tableId: 'results' }] }), /needs "dateField"/); assert.match(bad({ sources: [{ tableId: 'results', dateField: 'D', filters: [{ op: 'eq' }] }] }), /"filters" must be a list/)
  assert.match(bad({ headline: { measure: 'zz' } }), /no number with the id "zz"/); assert.match(bad({ pointDelta: { labels: 'last' } }), /needs "against"/); assert.match(bad({ splitBy: 'field:Shop' }), /not both/)
  assert.match(bad({ constructor: 1 }), /Unknown setting "constructor"/); assert.match(bad({ headline: { toString: 1 } }), /unknown setting "toString"/)
})

// ---------------------------------------- what is asked of the database ----------------------------------------
let n = 0
function fakeNoco(rows) {
  const log = []
  globalThis.fetch = async (url) => {
    const u = new URL('http://x' + url)
    if (u.pathname.includes('/meta/tables/')) return new Response(JSON.stringify({ columns: [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Period Start', uidt: 'Date' }, ...['Sales', 'Ad Spend', 'Orders'].map((title) => ({ title, uidt: 'Decimal' })), { title: 'Currency', uidt: 'SingleLineText' }, { title: 'Shop', uidt: 'SingleSelect' }] }))
    log.push({ fields: u.searchParams.get('fields').split(','), where: u.searchParams.get('where') })
    return new Response(JSON.stringify({ list: rows, pageInfo: { totalRows: rows.length, isLastPage: true } }))
  }
  return log
}
const specOf = (cfg, id = 'tbl' + n) => { const sources = [{ ...SRC[0], tableId: id, filters: [{ field: 'Shop', op: 'eq', value: 'North' }] }]; return D.sourceSpec({ common: [], tables: [] }, { sources, range: 'last12w', viewerCompare: false, ...cfg }, sources[0], NOW) }
test('only this shop, these dates and these columns are asked for', async () => {
  n++; const log = fakeNoco([ROWS[0]])
  await D.loadSource(specOf({ measures: [M.ads, M.orders] }))
  assert.equal(log.length, 1); assert.deepEqual(log[0].fields, ['Ad Spend', 'Currency', 'Orders', 'Period Start'])
  assert.match(log[0].where, /\(Shop,eq,North\)/); assert.match(log[0].where, /Period Start,gte,exactDate,2026-10-04/)
  assert.ok(parseWhere(log[0].where))
})
test('charts of the same dates asking at the same moment share one read with every column', async () => {
  n++; const log = fakeNoco([ROWS[0]])
  const [x, y] = await Promise.all([D.loadSource(specOf({ measures: [M.ads] })), D.loadSource(specOf({ measures: [M.orders] }))])
  assert.equal(log.length, 1); assert.deepEqual(log[0].fields, ['Ad Spend', 'Currency', 'Orders', 'Period Start'])
  assert.equal(x.rows, y.rows)
  // other dates are read on their own: a wide read could reach the row limit and lose the older chart's rows
  n++; const log3 = fakeNoco([ROWS[0]])
  await Promise.all([D.loadSource(specOf({ measures: [M.ads], range: 'last7' })), D.loadSource(specOf({ measures: [M.orders], range: 'lastMonth' }))])
  assert.equal(log3.length, 2); assert.equal(log3.filter((l) => /,lt,exactDate,/.test(l.where)).length, 1)
  // everyone leaving before the read starts doesn't spoil it for whoever comes next
  n++; const log4 = fakeNoco([ROWS[0]]), off = new AbortController(), s1 = specOf({ measures: [M.ads] })
  const left = D.loadSource(s1, { signal: off.signal }); off.abort(); await assert.rejects(left, { name: 'AbortError' })
  assert.equal((await D.loadSource({ ...s1 })).rows.length, 1); assert.equal(log4.length, 1)
  // another shop is another read; one chart leaving doesn't stop the other
  n++; const log2 = fakeNoco([ROWS[0]]), ctrl = new AbortController(), c = specOf({ measures: [M.ads] }), d = { ...specOf({ measures: [M.orders] }) }, e = { ...c, filters: [{ field: 'Shop', op: 'eq', value: 'South' }], key: 'other' }
  const gone = D.loadSource(c, { signal: ctrl.signal }), stay = D.loadSource(d), other = D.loadSource(e)
  ctrl.abort()
  await assert.rejects(gone, { name: 'AbortError' }); assert.equal((await stay).rows.length, 1); await other
  assert.equal(log2.length, 2)
})

// ---------- found by review ----------
test('a week or month cut short by the end of the range gets no change and does not pull the average down', () => {
  const flat = Array.from({ length: 200 }, (_, n) => day(n, { Orders: 10 })), delta = { pointDelta: { against: 'prevPoint' } }
  const m = chart({ measures: [M.orders], range: 'lastMonth', headline: { show: true, agg: 'avg' }, ...delta }, flat), L = m.lines[0]
  assert.deepEqual(L.cur, [10, 70, 70, 70, 70, 10])
  assert.deepEqual(L.deltas.map((d) => d && d.text), [null, null, 'No change', 'No change', 'No change', null])
  assert.equal(m.kpi.value, 70)
  assert.equal(m.clippedNote, 'The first point covers Sun 1 Nov 2026 only, and the last one Mon 30 Nov 2026 only'); assert.match(C.pointLabel(m, '0', 5), /Mon 30 Nov 2026 only/)
  const old = C.buildChart({ cfg: { sources: SRC, range: 'lastMonth', period: 'week', periodAuto: false, measure: { agg: 'count' } }, fieldMap: { common: [{ key: 'date', label: 'Sale date', kind: 'date' }], tables: [{ tableId: 'results', name: 'A', color: '#166ee1', cells: { date: { how: 'field', field: 'Period Start' } } }] }, rows: { s1: flat }, now: NOW })
  assert.equal(old.clippedNote, 'The first point covers Sun 1 Nov 2026 only'); assert.equal(old.clippedEnd, -1, 'saved charts look as they did')
  const mo = chart({ measures: [M.orders], range: 'custom', from: '2026-09-01', to: '2026-11-10', period: 'month', ...delta }, flat).lines[0]
  assert.equal(mo.deltas[2], null)
})
test('money split by its own currency: no share of euros and pounds together, and one currency keeps its sign', () => {
  const both = [...ROWS, ...ROWS.map((r) => ({ ...r, Currency: 'GBP' }))], cfg = { measures: [M.sales], splitBy: 'field:Currency' }
  const m = chart({ ...cfg, showAs: 'share' }, both)
  assert.equal(m.showAs, 'amount'); assert.match(m.showAsNote, /different currencies/); assert.ok(!m.legend.rows.some((r) => /% of all/.test(r.totalText)))
  assert.match(C.showAsReason({ sources: SRC, ...cfg }, 'share'), /different currencies/)
  const eur = chart(cfg)
  assert.equal(eur.kpi.text, '€237,000'); assert.equal(eur.axis(500), '€500')
  assert.equal(chart({ ...cfg, headline: { show: true, measure: 'sales', agg: 'avg' } }).kpi.text, '€21,000')
})
test('the big number of an average is the average of the rows, not of the weeks or of the lines added up', () => {
  const avg = { id: 'a', agg: 'avg', field: 'Price', format: 'currency', currency: 'EUR' }, rows = ROWS.filter((_, n) => n < 14 || n > 48).map((r, n) => ({ ...r, Price: 40, Shop: n % 2 ? 'A' : 'B' }))
  assert.equal(chart({ measures: [avg], headline: { show: true, agg: 'avg' } }, rows).kpi.value, 40)
  assert.equal(chart({ measures: [avg], splitBy: 'field:Shop', headline: { show: true, agg: 'avg' } }, rows).kpi.value, 40)
})
test('rows with no value have no line, but still count in the total line and in 100%', () => {
  const rows = ROWS.map((r, n) => ({ ...r, Orders: 10, Shop: ['A', 'B', '', ''][n % 4] })), cfg = { measures: [M.orders], splitBy: 'field:Shop' }
  const m = chart({ ...cfg, totalLine: true }, rows), all = m.lines.find((L) => L.isTotal)
  assert.equal(all.total, m.kpi.value); assert.equal(m.lines.length, 3)
  const s = chart({ ...cfg, showAs: 'share' }, rows)
  assert.ok(s.lines.every((L) => L.share > 24 && L.share < 26), JSON.stringify(s.lines.map((L) => L.share)))
})
test('tick boxes count as 1, and looked-up values may come as a list of one', () => {
  const rows = ROWS.map((r, n) => ({ ...r, Paid: n % 2 === 0, Look: [5] }))
  const m = chart({ measures: [{ id: 't', field: 'Paid' }, { id: 'l', field: 'Look' }] }, rows)
  assert.deepEqual(m.lines.map((L) => L.total), [40, 79 * 5]); assert.ok(!m.leftOut.some((t) => /can't be read/.test(t)))
})
test('matched money with no format of its own keeps its currencies apart, and is € when no row says', () => {
  const fieldMap = { common: [{ key: 'date', label: 'Sale date', kind: 'date' }, { key: 'money', label: 'Money taken', kind: 'money' }], tables: [{ tableId: 'results', name: 'Shop', color: '#166ee1', cells: { date: { how: 'field', field: 'Period Start' }, money: { how: 'field', field: 'Sales' } } }] }
  const cfg = { measures: [{ id: 'x', agg: 'sum', common: 'money' }] }, both = [...ROWS, ...ROWS.map((r) => ({ ...r, Currency: 'GBP' }))]
  assert.deepEqual(chart(cfg, both, { fieldMap }).lines.map((L) => L.name), ['Money taken (€)', 'Money taken (£)'])
  assert.equal(chart(cfg, ROWS.map(({ Currency: _c, ...r }) => r), { fieldMap }).kpi.text, '€237,000')
  assert.ok(C.neededFields(C.cleanFieldMap(fieldMap), { sources: SRC, ...cfg }, SRC[0]).includes('Currency'))
})
test('notes and words are true: created date, a currency that starts later, tiny moves, the bottom row', () => {
  assert.doesNotMatch(chart({ measures: [M.orders], dateField: 'created' }).sentence + chart({ measures: [M.orders], dateField: 'created' }).based, /Created date/)
  const late = [...ROWS, ...ROWS.slice(0, 20).map((r) => ({ ...r, Currency: 'GBP' }))]
  assert.ok(!chart({ measures: [M.sales] }, late).leftOut.some((t) => /starts on/.test(t)))
  const tiny = chart({ measures: [{ id: 'p', field: 'P', agg: 'avg', format: 'percent' }], pointDelta: { against: 'prevPoint' } }, ROWS.map((r, n) => ({ ...r, P: n < 9 ? 3.4 : 3 }))).lines[0].deltas[10]
  assert.deepEqual([tiny.text, tiny.tone, tiny.dir], ['No change', 'neutral', 0])
  const price = { id: 'pr', field: 'Sales', agg: 'avg' }
  assert.equal(chart({ measures: [price, M.orders] }).table.foot.label, 'Whole range'); assert.match(chart({ measures: [M.orders] }).table.foot.label, /^Total/)
})
test('the same table twice, each with its own date column', () => {
  const rows = ROWS.map((r) => ({ ...r, E: r['Period Start'] })), a = rows.map(({ E: _e, ...r }) => r), b = rows.map(({ 'Period Start': _p, ...r }) => r)
  const m = C.buildChart({ cfg: { sources: [SRC[0], { id: 's2', tableId: 'results', dateField: 'E' }], range: 'last12w', period: 'week', periodAuto: false, viewerCompare: false, measures: [M.orders] }, fieldMap: undefined, rows: { s1: a, s2: b }, now: NOW })
  assert.equal(m.lines[0].cur[5], 280)
})
test('a leftover “average” from the matched fields does not limit a chart that reads columns, and the other way round', async () => {
  const old = { sources: SRC, measure: { agg: 'avg', common: 'money' }, splitBy: 'field:Shop' }
  assert.equal(C.showAsReason({ ...old, measures: [M.orders] }, 'share'), '')
  assert.match(C.showAsReason({ ...old, measure: { agg: 'count' }, measures: [{ ...M.orders, agg: 'avg' }] }, 'share'), /not an average/)
  const { readDesign } = await import('../src/timechart-design.ts'), r = (m) => readDesign({ sources: SRC, measures: [m], splitBy: 'field:Shop', chartType: 'stacked', compare: 'none' }, { common: [], tables: [] }).errors.join()
  assert.equal(r(M.orders), ''); assert.match(r({ ...M.orders, agg: 'avg' }), /average/)
})
const MAP = { common: [{ key: 'date', label: 'Sale date', kind: 'date' }, { key: 'money', label: 'Money taken', kind: 'money' }], tables: [{ tableId: 'results', name: 'A', color: '#166ee1', cells: { date: { how: 'field', field: 'Period Start' }, money: { how: 'field', field: 'Sales' } } }] }
test('the date column beside “Follow the page’s date range” goes only to tables that have no date otherwise', () => {
  const src = [{ id: 's1', tableId: 'results' }], cols = { sources: src, measures: [M.orders] }, none = C.cleanFieldMap(undefined), map = C.cleanFieldMap(MAP)
  assert.equal(C.withScopeDate(cols, 'Period Start', none).sources[0].dateField, 'Period Start')
  assert.equal(C.withScopeDate(cols, 'Paid On', map), cols, 'a matched date stays'); assert.equal(C.withScopeDate(cols, undefined, none), cols)
  assert.equal(C.withScopeDate({ ...cols, sources: SRC }, 'Other', none).sources[0].dateField, 'Period Start')
})
test('currencies stay apart whatever the split, and however many tables', () => {
  const two = (over, r1, r2, more) => C.buildChart({ cfg: { sources: [SRC[0], { id: 's2', tableId: 'other', dateField: 'Period Start' }], range: 'last12w', period: 'week', periodAuto: false, viewerCompare: false, ...over }, rows: { s1: r1, s2: r2 }, now: NOW, ...more })
  const eur = ROWS, gbp = ROWS.map((r) => ({ ...r, Currency: 'GBP', Sales: 1000 })), cut = (rows) => rows.map(({ Currency: _c, ...r }) => r)
  const m = two({ measures: [M.sales], splitBy: 'field:Currency' }, eur, gbp)
  assert.deepEqual(m.lines.map((L) => [L.name, L.cur[5]]), [['Sales (€)', 21000], ['Sales (£)', 7000]]); assert.equal(m.kpi, null); noNaN(m)
  const matched = { measures: [{ id: 'x', agg: 'sum', common: 'money' }] }
  const s = chart({ ...matched, splitBy: 'field:Currency', showAs: 'share' }, [...eur, ...gbp], { fieldMap: MAP })
  assert.equal(s.showAs, 'amount'); assert.match(s.showAsNote, /different currencies/)
  assert.match(C.showAsReason({ sources: SRC, ...matched, splitBy: 'field:Currency' }, 'share', C.cleanFieldMap(MAP)), /different currencies/)
  // matched money that names no currency is in euros, like it always was
  const both = { ...MAP, tables: [...MAP.tables, { ...MAP.tables[0], tableId: 'other', name: 'B' }] }, one = two(matched, eur, cut(eur), { fieldMap: both })
  assert.equal(one.lines.length, 1); assert.equal(one.kpi.text, '€474,000')
  // money with no currency is never put in euros by a chart that reads columns
  const part = chart({ measures: [M.sales], splitBy: 'field:Currency' }, [...eur, ...cut(eur).slice(0, 5)])
  assert.deepEqual(part.lines.map((L) => L.name), ['Sales (€)', 'Sales (no currency)']); assert.equal(part.kpi, null)
})
test('what the row limit cut off gets no change and does not count in the average', () => {
  const flat = Array.from({ length: 35 }, (_, n) => day(n, { Orders: 100 }))      // the oldest row read is a Wednesday
  const m = chart({ measures: [M.orders], headline: { show: true, agg: 'avg' }, pointDelta: { against: 'prevPoint' } }, flat, { truncated: { s1: true } })
  assert.equal(m.kpi.value, 700); assert.deepEqual(m.lines[0].deltas.filter(Boolean).map((d) => d.text), ['No change', 'No change', 'No change'])
})
test('with a share of the total, the change is in points of the share', () => {
  const rows = ROWS.flatMap((r, n) => [{ ...r, Shop: 'A', Orders: n < 16 ? 15 : 10 }, { ...r, Shop: 'B', Orders: n < 16 ? 40 : 10 }]), i = 9
  const L = (against) => chart({ measures: [M.orders], splitBy: 'field:Shop', showAs: 'share', pointDelta: { against } }, rows).lines.find((x) => x.name === 'A')
  const a = L('prevPoint'), at2 = a.cur.findIndex((v) => v < 40)
  assert.ok(at2 > 0 && at2 <= i + 1); assert.deepEqual([a.deltas[at2].text, a.deltas[at2].tone], ['▼ 23 points', 'bad']); assert.equal(L('samePointLastYear').deltas[at2].text, '▼ 23 points')
})
test('leaving out blank values changes neither the total line, the average nor the colours of the others', () => {
  const rows = ROWS.map((r, n) => ({ ...r, Orders: 10, Shop: n % 5 ? 'A' : '' })), cfg = { measures: [M.orders], splitBy: 'field:Shop' }
  assert.equal(chart({ ...cfg, headline: { show: true, agg: 'avg' } }, rows).kpi.value, 70)
  assert.deepEqual(chart({ ...cfg, totalLine: true }, rows).lines.map((L) => [L.name, L.total]), [['A', 630], ['All', 790]])
  const seven = [...ROWS.flatMap((r, n) => ['A', 'B', 'C', 'D', 'E', 'F', 'G'].flatMap((Shop, k) => (Shop === 'D' && n < 100 ? [] : Array.from({ length: Shop === 'D' ? 9 : 7 - k }, () => ({ ...r, Shop })))))]
  const m = chart(cfg, seven); assert.equal(m.lines.length, 6); assert.equal(new Set(m.lines.map((L) => L.color)).size, 6)
})
test('with two currencies the notes about the table are still there, once', () => {
  const some = [...ROWS.slice(0, 20), ...ROWS.slice(0, 20).map((r) => ({ ...r, Currency: 'GBP' }))].map((r, n) => (n === 3 || n === 25 || n === 26 ? { ...r, Sales: 'x' } : r))
  const notes = chart({ measures: [M.sales] }, some).leftOut
  assert.equal(notes.filter((t) => /starts on 3 Dec/.test(t)).length, 1); assert.deepEqual(notes.filter((t) => /can't be read/.test(t)).map((t) => t.match(/\d+/)[0]), ['3'])
})
test('the bottom row is named after the numbers that are shown', () => {
  assert.match(chart({ measures: [M.orders, { id: 'pr', field: 'Sales', agg: 'avg' }] }, ROWS, { view: { hidden: ['Orders made'] } }).table.foot.label, /^Average/)
})
