// Results pages: numbers worked out from other numbers, targets, rolling averages, sources not connected yet, the small line and
// status dot on a tile, the rows behind a number, the heat calendar, the summary in words, and pages taken out, put in and copied.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
const C = await import('../src/timechart-core.ts')
const Design = await import('../src/timechart-design.ts')
const Drill = await import('../src/drill-core.ts')
const Spark = await import('../src/spark-core.ts')
const Heat = await import('../src/heat-core.ts')
const Sum = await import('../src/summary-core.ts')
const Part = await import('../src/part-core.ts')
const { collectRefs } = await import('../src/portable.ts')
const { normalizeBlock, repairLayout } = await import('../src/normalize-core.ts')
const { parseInline } = await import('../src/markdown.ts')
const { layoutProblems } = await import('../../server/layout-check.mjs')

const NOW = new Date(2026, 11, 22, 15, 20).getTime()     // Tuesday
const on = (n) => new Date(2026, 11, 22 - n), at = (n) => C.ymd(on(n))
const day = (n, more = {}) => ({ Day: at(n), Sales: 1000, Wages: 300, Orders: 20, Currency: 'EUR', ...more })
const ROWS = Array.from({ length: 200 }, (_, n) => day(n))
const chart = (cfg, rows = ROWS) => C.buildChart({ cfg: { sources: [{ id: 's', tableId: 'r', dateField: 'Day' }], range: 'last28', period: 'day', periodAuto: false, viewerCompare: false, ...cfg }, fieldMap: undefined, rows: { s: rows }, names: { s: 'Results' }, now: new Date(NOW) })
const sales = { id: 'sales', label: 'Sales', agg: 'sum', field: 'Sales', format: 'currency' }, wages = { id: 'wages', label: 'Wages', agg: 'sum', field: 'Wages', format: 'currency' }
const share = { id: 'share', label: 'Wage share', agg: 'sum', expr: 'pct(wages, sales)', format: 'percent', decimals: 0 }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)

test('a ratio is worked out from each period’s totals, and nothing to divide by leaves a gap', () => {
  const m = chart({ measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, share] }, ROWS.map((r, n) => (n === 3 ? { ...r, Sales: 0 } : n === 4 ? { ...r, Sales: 3000 } : r)))
  assert.equal(m.state, 'ready'); assert.deepEqual(m.lines.map((l) => l.name), ['Wage share'])       // the two it is made of are not drawn
  const v = m.lines[0].cur, n = v.length
  assert.equal(v[n - 4], null); near(v[n - 5], 10); near(v[n - 6], 30)
  const week = chart({ period: 'week', measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, share] }, ROWS.map((r, i) => (i === 10 ? { ...r, Sales: 7000 } : r)))
  assert.ok(week.lines[0].cur.some((x) => x != null && Math.abs(x - 2100 / 13000 * 100) < 1e-9), 'a week divides its totals, it does not average the days')
})
test('a formula never mixes euro and pounds', () => {
  const two = [...ROWS, ...ROWS.map((r) => ({ ...r, Currency: 'GBP', Sales: 500, Wages: 100 }))]
  const m = chart({ measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, share] }, two)
  assert.equal(m.lines.length, 2, 'one line per currency')
  assert.deepEqual(m.lines.map((l) => Math.round(l.cur[5])).sort(), [20, 30])
})
test('problems with a formula are said in words', () => {
  const list = [sales, wages, share]
  assert.equal(C.exprProblem(share, list), null)
  for (const expr of ['', 'pct(wages, tips)', 'pct(wages', 'share + 1']) assert.ok(C.exprProblem({ ...share, expr }, list), expr)
})
test('a target is drawn at its value, kept in view and named', () => {
  const m = chart({ measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, share], targets: [{ measure: 'share', value: 60, label: 'Target 60%' }] })
  assert.equal(m.targets.length, 1); assert.equal(m.targets[0].value, 60); assert.match(m.table.caption, /Target 60%/); assert.ok(m.yMax >= 60)
  assert.deepEqual(chart({ measures: [sales] }).targets ?? [], [])
})
test('a rolling average covers the last N points and reaches back before the chart', () => {
  const m = chart({ measures: [{ ...sales, smooth: { type: 'movingAverage', window: 7 } }] }, ROWS.map((r, n) => (n === 5 ? { ...r, Sales: 8000 } : r)))
  const L = m.lines[0], n = L.cur.length
  near(L.roll[0], 1000); near(L.roll[n - 6], 2000); near(L.cur[n - 6], 8000); near(L.roll[n - 7], 1000)
  assert.equal(chart({ measures: [sales] }).lines[0].roll, undefined)
  // a smoothed ratio divides the rolling totals: 7 × 300 ÷ (6 × 1000 + 8000), not the average of seven percentages
  const r = chart({ measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, { ...share, smooth: { type: 'movingAverage', window: 7 } }] }, ROWS.map((x, k) => (k === 5 ? { ...x, Sales: 8000 } : x)))
  near(r.lines[0].roll[n - 6], 15); assert.ok(r.notes.some((x) => /worked out from the totals of that day and the 6 before it/.test(x)))
})
test('a source that is not connected yet is named and draws nothing', () => {
  const m = chart({ measures: [sales, { id: 'p', agg: 'sum', placeholder: { label: 'Card till', note: 'not connected yet' } }] })
  assert.equal(m.lines.length, 1); assert.deepEqual(m.pending.map((p) => p.label ?? p.name), ['Card till'])
  assert.equal(chart({ measures: [{ id: 'p', agg: 'sum', placeholder: { label: 'Card till' } }] }).state, 'empty')
})
test('the describe-by-JSON box takes the new keys and refuses broken ones', () => {
  const read = (cfg) => Design.readDesign({ sources: [{ tableId: 'r', dateField: 'Day' }], ...cfg }, { common: [], tables: [] }).errors ?? []
  assert.deepEqual(read({ measures: [{ ...sales, hidden: true }, { ...wages, hidden: true }, { ...share, smooth: { type: 'movingAverage', window: 7 } }, { id: 'p', agg: 'sum', placeholder: { label: 'Till' } }], targets: [{ measure: 'share', value: 30, label: 'Target' }] }), [])
  assert.match(read({ measures: [sales, share] }).join(' '), /formula/)
  for (const bad of [{ smooth: { window: 1 } }, { hidden: 'yes' }, { placeholder: 'x' }, { goodWhen: 'left' }]) assert.equal(read({ measures: [{ ...sales, ...bad }] }).length, 1, JSON.stringify(bad))
  for (const t of [{ value: 'x' }, { value: 1, measure: 'gone' }, { value: 1, style: 'wavy' }]) assert.equal(read({ measures: [sales], targets: [t] }).length, 1, JSON.stringify(t))
})

const tile = { figures: [{ id: 'f', name: 'sales', tableId: 'r', agg: 'sum', field: 'Sales' }], mode: 'code', code: 'sales', spark: { period: 'day', points: 5 } }, scope = { mode: 'page', field: 'Day' }
test('the small line: finished periods only, one number each', () => {
  const s = Spark.sparkSlots({ period: 'day', points: 5 }, NOW)
  assert.deepEqual([C.ymd(s[0].start), C.ymd(s[4].start), C.ymd(s[4].end)], ['2026-12-17', '2026-12-21', '2026-12-22'])
  const w = Spark.sparkSlots({ period: 'week', points: 2 }, NOW)
  assert.deepEqual(w.map((x) => C.ymd(x.start)), ['2026-12-07', '2026-12-14']); assert.equal(new Date(w[0].start).getDay(), 1)
  const plan = Spark.sparkPlan(tile, scope, NOW)
  assert.deepEqual(Spark.sparkValues(tile, scope, plan, { f: ROWS.map((r, n) => (n === 0 ? { ...r, Sales: 9e9 } : n === 1 ? { ...r, Sales: 2000 } : r)) }, {}), [1000, 1000, 1000, 1000, 2000])
  const cur = { ...tile, format: 'currency', currency: 'auto' }
  assert.match(Spark.sparkValues(cur, scope, plan, { f: [day(1), day(2, { Currency: 'GBP' })] }, {}).note, /more than one currency/)
  assert.equal(Spark.sparkPlan({ ...tile, spark: undefined }, scope, NOW), undefined)
  assert.equal(Spark.sparkPath([1, null, 3, 4], 100, 20).d.match(/M/g).length, 2)     // a gap breaks the line
})
test('the status dot has words', () => {
  const rules = [{ op: 'lte', value: 30, color: '#0a0', label: 'On target' }, { op: 'gt', value: 30, color: '#a00' }], f = (n) => `${n}%`
  assert.deepEqual(Spark.statusOf(30, rules, f), { color: '#0a0', text: 'On target' }); assert.deepEqual(Spark.statusOf(31, rules, f), { color: '#a00', text: 'above 30%' })
  assert.equal(Spark.statusOf(NaN, rules, f), undefined); assert.equal(Spark.statusOf(1, [{ op: 'gt', value: 0, color: 'amber' }], f).color, '#f59f00')
})

test('the rows behind a number: its days, its own filters, and what was clicked', () => {
  const d = { tableId: 'o', dateField: 'Ordered', match: 'Shop', filters: [{ field: 'Paid', op: 'eq', value: true }] }, start = on(8).getTime(), end = on(1).getTime()
  const f = Drill.drillFilters(d, { title: 'x', start, end, value: 'Harbour' })
  assert.deepEqual(f.slice(0, 2), [d.filters[0], { field: 'Shop', op: 'eq', value: 'Harbour' }]); assert.ok(f.slice(2).every((x) => x.field === 'Ordered') && f.length > 2)
  assert.equal(Drill.drillReady({ tableId: 'o' }), false); assert.equal(Drill.drillLimit({ limit: 99999 }), 1000)
  assert.deepEqual(['2026-12-14', 'week'].length && Drill.rowDays({ rowPeriod: 'week' }, { D: '2026-12-14' }, 'D'), { start: on(8).getTime(), end: on(1).getTime() })
  assert.equal(Drill.rowDays({}, { D: null }, 'D'), undefined)
  assert.equal(Drill.drillCount(200, 200, 1340), 'The newest 200 of 1,340 rows')
  assert.deepEqual(Drill.sourceLabels(['Till', { name: 'Card till', status: 'pending' }, 4, null, '']), [{ name: 'Till', pending: false }, { name: 'Card till', pending: true }])
})

const heat = { tableId: 'r', dateField: 'Day', valueField: 'Sales', format: 'currency', currency: 'EUR' }
test('heat: a day against the same weekday, never today, never two currencies', () => {
  const run = (cfg, rows) => Heat.buildHeat({ ...heat, ...cfg }, rows, on(10).getTime(), on(-3).getTime(), NOW)
  const h = run({}, ROWS.map((r, n) => (n === 2 ? { ...r, Sales: 500 } : n === 3 ? { ...r, Sales: 1500 } : r)))
  assert.deepEqual([4, 2, 3].map((n) => h.days.get(at(n)).step), [3, 1, 5])
  assert.deepEqual([h.days.get(at(0)).state, h.days.get(at(0)).step, h.days.get(at(-1)).state], ['today', undefined, 'future'])
  assert.match(h.days.get(at(2)).say, /far below usual \(usually €1,000 on a Sunday, −50%\)/)
  assert.equal(run({}, ROWS.slice(0, 15)).days.get(at(4)).step, undefined, 'too few earlier days to judge')
  assert.match(run({ currency: 'auto' }, [day(1), day(2, { Currency: 'GBP' })]).error, /can’t be added together/)
  assert.equal(run({ compare: 'fixed', min: 0, max: 1000 }, ROWS).days.get(at(4)).step, 5)
  assert.equal(Heat.heatShade({ goodWhen: 'down' }, 1), 5)
})

test('the summary: real figures only, finished days, and problems named', () => {
  const figures = [{ id: 'a', name: 'orders', tableId: 'r', agg: 'sum', field: 'Orders', goodWhen: 'up' }], sel = { range: 'custom', from: at(7), to: at(1) }
  const now = Array.from({ length: 7 }, (_, n) => day(n + 1)), was = Array.from({ length: 7 }, (_, n) => day(n + 8, { Orders: 10 }))
  const say = (template, w = was, rows = now) => { const r = Sum.writeSummary({ figures, template }, scope, sel, 'prev', NOW, { a: rows }, { a: w }); return r.spans.map((s) => s.text).join('') }
  assert.match(say('Orders are {dir(orders)} {pct(orders)} at {orders}, from {prev(orders)}, on {before}.'), /^Orders are up 100% at 140, from 70, on the .+\.$/)
  assert.equal(say('Orders {dir(orders, grew, fell, held steady)}.', now.map((r, n) => day(n + 8))), 'Orders held steady.')
  assert.equal(say('Orders are {dir(orders)} {pct(orders)} today', now.map((r, n) => day(n + 8))), 'Orders are flat today')
  assert.ok(!/NaN|Infinity/.test(say('{pct(orders)} {change(orders)}', [])))
  assert.equal(Sum.templateProblems('{orders} {tips} {shout(orders)}', figures).length, 2)
  assert.deepEqual(Sum.templateProblems(Sum.starterTemplate(figures), figures), [])
})

test('pills in text', () => {
  assert.deepEqual(parseInline('a ==green: On track== b'), [{ k: 'text', text: 'a ' }, { k: 'pill', tone: 'green', children: [{ k: 'text', text: 'On track' }] }, { k: 'text', text: ' b' }])
  assert.equal(parseInline('==new==')[0].tone, ''); assert.deepEqual(parseInline('a == b == c'), [{ k: 'text', text: 'a == b == c' }]); assert.deepEqual(parseInline('\\==x=='), [{ k: 'text', text: '==x==' }])
})

const B = (id, type, config, more = {}) => ({ id, type, title: 'T', span: 6, config, ...more })
const eq = (value) => [{ field: 'Dept', op: 'eq', value }]
const PAGE = { id: 'p', name: 'Cafe results', dateRange: { enabled: true }, blocks: [
  B('g', 'grid', { filters: eq('Cafe'), recordViewId: 'v', actions: [{ id: 'x', label: 'Go', sendFrom: 'k' }] }, { tableId: 'r', title: 'Cafe list' }),
  B('k', 'supersum', { supersum: { figures: [{ id: 'f', name: 'n', tableId: 'r', agg: 'count', filters: eq('cafe') }] }, drill: { tableId: 'o', dateField: 'D', filters: [{ any: eq('Cafe') }] } }),
  B('h', 'calendar', { calendar: { sources: [], mode: 'heat', heat: { tableId: 'r2', filters: [{ field: 'Dept', op: 'in', values: ['Cafe', 'Shop'] }] } } }),
  B('t', 'text', { text: 'All about the Cafe, not the Cafeteria.' }), B('n', 'number', { filters: eq('Shop') }, { tableId: 'r' })] }
const APP = { version: 1, name: 'A', pages: [PAGE, { id: 'q', name: 'Other', blocks: [] }], popupViews: [{ id: 'v', name: 'V', layout: { items: [] } }, { id: 'w', name: 'W', layout: { items: [] } }] }
test('duplicating a page for another department swaps the value in every filter, and only there', () => {
  assert.deepEqual(Part.pageValues(PAGE)[0], { field: 'Dept', value: 'Cafe', count: 4 })
  const before = JSON.stringify(PAGE), r = Part.duplicateFor(PAGE, { name: 'Shop results', from: { field: 'Dept', value: 'Cafe' }, to: 'Classes', words: true }), [g, k, h, t, n] = r.page.blocks
  assert.equal(r.swapped, 4); assert.equal(JSON.stringify(PAGE), before)
  assert.equal(g.config.filters[0].value, 'Classes'); assert.equal(k.config.supersum.figures[0].filters[0].value, 'Classes'); assert.equal(k.config.drill.filters[0].any[0].value, 'Classes')
  assert.deepEqual(h.config.calendar.heat.filters[0].values, ['Classes', 'Shop']); assert.equal(n.config.filters[0].value, 'Shop'); assert.equal(g.title, 'Classes list')
  assert.equal(t.config.text, 'All about the Classes, not the Cafeteria.'); assert.deepEqual(r.untouched, ['T'])
  assert.equal(new Set([...PAGE.blocks, ...r.page.blocks].map((b) => b.id)).size, 10); assert.equal(g.config.actions[0].sendFrom, k.id)
})
test('a page out and in again: new ids, its popup layouts with it, nothing else changed', () => {
  const p = Part.takePart(APP, 'p'); assert.deepEqual(p.layout.popupViews.map((v) => v.id), ['v'])
  assert.deepEqual(p.refs.tables.map((t) => t.id).sort(), ['o', 'r', 'r2'])
  const got = Part.readPart(Part.partText(p)); assert.equal(got.ok, true); assert.equal(got.kind, 'page')
  const same = Part.putPart(APP, got, 'q'); assert.equal(same.layout.popupViews.length, 2, 'the same popup layout is shared'); assert.equal(same.layout.pages.at(-1).name, 'Cafe results 2'); assert.deepEqual(same.layout.pages.slice(0, 2), APP.pages)
  const other = Part.putPart({ ...APP, popupViews: [{ id: 'v', name: 'Mine', layout: { items: [1] } }] }, got, 'q'), id = other.layout.popupViews[1].id
  assert.notEqual(id, 'v'); assert.equal(other.layout.pages.at(-1).blocks[0].config.recordViewId, id)
  assert.deepEqual(layoutProblems(same.layout), [])
})
test('one element out and in; text that is not a part is refused', () => {
  const got = Part.readPart(Part.partText(Part.takePart(APP, 'p', 'k'))); assert.equal(got.kind, 'element')
  const r = Part.putPart(APP, got, 'q'); assert.equal(r.layout.pages[1].blocks.length, 1); assert.equal(r.layout.pages[1].blocks[0].id, r.blockId); assert.notEqual(r.blockId, 'k')
  assert.equal(Part.readPart('{"type":"text","config":{"text":"hi"}}').kind, 'element')
  for (const bad of ['', 'x', '[]', '{}', '{"format":"app-builder-part","kind":"page"}', '{"format":"app-builder-export","apps":[]}']) assert.equal(Part.readPart(bad).ok, false, bad)
  assert.equal({}.polluted, undefined); Part.readPart('{"type":"text","config":{"__proto__":{"polluted":1}}}'); assert.equal({}.polluted, undefined)
})

test('the new settings are checked when saving and repaired when importing', () => {
  const L = (type, config) => ({ version: 1, name: 'x', pages: [{ id: 'p', name: 'R', blocks: [B('b', type, config)] }] })
  const bad = [['number', { sources: 'x' }], ['number', { emptyState: { a: 1 } }], ['number', { drill: 'x' }], ['number', { drill: { filters: 'x' } }], ['number', { drill: { columns: 'x' } }], ['summary', { summary: { figures: 'x' } }], ['summary', { summary: { figures: [], template: 4 } }],
    ['summary', { summary: { figures: [{ filters: 3 }] } }], ['calendar', { calendar: { sources: [], heat: 'x' } }], ['calendar', { calendar: { sources: [], heat: { filters: 'x' } } }], ['supersum', { supersum: { figures: [], spark: 5 } }], ['timechart', { timechart: { sources: [], targets: 'x' } }]]
  for (const [type, config] of bad) {
    const l = L(type, config); assert.equal(layoutProblems(l).length, 1, JSON.stringify(config))
    const r = repairLayout(structuredClone(l)); assert.deepEqual(layoutProblems(r.layout), [], JSON.stringify(config)); assert.equal(r.fixed, 1)
    assert.doesNotThrow(() => normalizeBlock(l.pages[0].blocks[0]))
  }
  // the split of a super sum, and the arrows of the page's dates
  for (const b of ['x', { by: 5 }, { by: 'a', items: 'x' }, { by: 'a', items: [3] }, { by: 'a', show: 'share' }, { by: 'a', show: ['share', 'colour'] }, { by: 'a', rest: 4 }, { by: 'a', linkPage: ['p'] }]) {
    const l = L('supersum', { supersum: { figures: [], breakdown: b } }); assert.equal(layoutProblems(l).length, 1, JSON.stringify(b))
    const r = repairLayout(structuredClone(l)); assert.deepEqual(layoutProblems(r.layout), []); assert.equal(r.fixed, 1); assert.doesNotThrow(() => normalizeBlock(l.pages[0].blocks[0]))
  }
  // the difference, the shading and the buttons of a chart over time
  for (const t of [{ showAs: 'gap' }, { gapFill: 'x' }, { gapFill: { a: 's' } }, { maxGroups: 1 }, { startShown: 'all' }, { legendOrder: 'big' }, { autoSummary: 'yes' }, { viewerDates: 1 }, { splitExclude: 'x' }, { splitExclude: [3] }, { labels: ['x'] }, { labels: { a: 1 } }, { linkPage: 4 }]) {
    const l = L('timechart', { timechart: { sources: [], ...t } }); assert.equal(layoutProblems(l).length, 1, JSON.stringify(t))
    const r = repairLayout(structuredClone(l)); assert.deepEqual(layoutProblems(r.layout), [], JSON.stringify(t)); assert.equal(r.fixed, 1)
  }
  for (const [c, left] of [['x', undefined], [{ A: '#112233', B: 'red' }, { A: '#112233' }]]) {
    const l = { ...L('text', {}), departmentColours: c }; assert.equal(layoutProblems(l).length, 1); const r = repairLayout(l); assert.deepEqual(layoutProblems(r.layout), []); assert.deepEqual(r.layout.departmentColours, left)
  }
  for (const d of [{ step: 'yes' }, { stepBy: 'day' }]) {
    const l = L('text', {}); l.pages[0].dateRange = { enabled: true, ...d }
    assert.equal(layoutProblems(l).length, 1); assert.deepEqual(repairLayout(l).layout.pages[0].dateRange, { enabled: true })
  }
  const ok = L('supersum', { supersum: { figures: [], breakdown: { by: 'Shop', items: [{ value: 'A', label: 'a' }], rest: 'Rest', show: ['amount', 'share'], linkPage: { A: 'p' } } } }); ok.pages[0].dateRange = { enabled: true, step: false, stepBy: 'week' }
  assert.deepEqual(layoutProblems(ok), []); assert.equal(repairLayout(ok).layout, ok)
  const fine = L('supersum', { sources: ['A', { name: 'B', status: 'pending' }], emptyState: 'Not yet', drill: { tableId: 't', dateField: 'd', columns: ['a'], filters: [] }, supersum: { figures: [], spark: { points: 5 }, statusDot: true } })
  assert.deepEqual(layoutProblems(fine), []); assert.equal(repairLayout(fine).layout, fine)
})
test('a page copied for another department swaps it in a split list, and leaves a list of all of them alone', () => {
  const tile = (id, items, linkPage) => B(id, 'supersum', { supersum: { figures: [], breakdown: { by: 'Shop', items, ...(linkPage ? { linkPage } : {}) } } })
  const page = { id: 'p', name: 'R', blocks: [tile('a', [{ value: 'North', label: 'North shop' }], { North: 'x', East: 'y' }), tile('b', [{ value: 'North' }, { value: 'South' }]), tile('c', ['north'])] }
  assert.deepEqual(Part.pageValues(page).map((v) => [v.field, v.value, v.count]), [['Shop', 'North', 3], ['Shop', 'South', 1]])
  const r = Part.duplicateFor(page, { name: 'S', from: { field: 'Shop', value: 'North' }, to: 'South', words: true }), got = r.page.blocks.map((b) => b.config.supersum.breakdown)
  assert.deepEqual(got[0], { by: 'Shop', items: [{ value: 'South', label: 'South shop' }], linkPage: { East: 'y' } }); assert.deepEqual(got[1].items, [{ value: 'North' }, { value: 'South' }]); assert.deepEqual(got[2].items, ['South'])
  const short = Part.duplicateFor({ ...page, blocks: [tile('s', [{ value: 'North', label: 'Seaside' }])] }, { name: 'S', from: { field: 'Shop', value: 'North' }, to: 'South' })
  assert.deepEqual(short.page.blocks[0].config.supersum.breakdown.items, [{ value: 'South' }])   // never the old name on the new shop's number
  assert.equal(r.swapped, 2); assert.equal(page.blocks[0].config.supersum.breakdown.items[0].value, 'North')
})
test('exporting an app names the tables of the new settings too', () => {
  assert.deepEqual(collectRefs({ version: 1, name: 'x', pages: [{ id: 'p', name: 'R', blocks: [B('s', 'summary', { summary: { figures: [{ id: 'f', name: 'n', tableId: 'sum' }] }, drill: { tableId: 'dr' } }), B('c', 'calendar', { calendar: { heat: { tableId: 'he' } } })] }] }).tables.map((t) => t.id).sort(), ['dr', 'he', 'sum'])
})

test('a page for another department: a chart that splits by something else keeps its names and pages', () => {
  const tc = (id, splitBy, filters) => ({ id, type: 'timechart', title: id, span: 12, config: { timechart: { sources: [{ id: 's1', tableId: 't', ...(filters ? { filters } : {}) }], splitBy, labels: { North: 'N' }, linkPage: { North: 'p1' } } } })
  const f = [{ field: 'Shop', op: 'eq', value: 'North' }], page = { id: 'p', name: 'P', blocks: [tc('swapped', 'field:Shop', f), tc('all', 'field:Shop'), tc('other', 'field:City', f)] }
  const got = Part.duplicateFor(page, { name: 'S', from: { field: 'Shop', value: 'North' }, to: 'South' }).page.blocks.map((b) => Object.keys(b.config.timechart.labels).length)
  assert.deepEqual(got, [0, 1, 1])
})
