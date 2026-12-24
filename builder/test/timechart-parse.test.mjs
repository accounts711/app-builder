// "Describe your chart": the 28 sentences of the mockup's self-test (on the demo app's field map, at several dates), and the
// reader generalised to any app's departments and common fields.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildChart, cleanFieldMap, effectivePeriod, rangeOf, tableKey, tcConfig, ymd } from '../src/timechart-core.ts'
import { EXAMPLE_SENTENCES, PHRASES, TEST_SENTENCES, applyParse, parseContextFor, parseDescription, parseStatusText, phrasesFor, showPhrase } from '../src/timechart-parse.ts'
import { demoSalesFieldMap, demoSalesTables } from '../src/demo-sales.ts'

const K = (id) => tableKey({ tableId: id })
const [CB, WT, OS, ET, GV, OLD] = ['class_bookings', 'workshop_tickets', 'open_studio_passes', 'event_tickets', 'gift_vouchers', 'old_ticket_sales'].map(K)
const ALL = [CB, WT, OS, ET, GV, OLD]
const sod = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()) }
const addDays = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n) }

/** The mockup's self-test expectations, in the built element's settings. */
function cases(now) {
  const t0 = sod(now), y = now.getFullYear()
  let sep1 = new Date(y, 8, 1); if (sep1 > t0) sep1 = new Date(y - 1, 8, 1)
  const weekDays = rangeOf({ range: 'thisWeek' }, now).days
  let d10 = new Date(y, 11, 10); if (d10 > t0) d10 = new Date(y - 1, 11, 10)
  const d20 = new Date(d10.getFullYear(), 11, 20), w0 = addDays(t0, -((t0.getDay() + 6) % 7))
  const money = { agg: 'sum', common: 'money' }, tickets = { agg: 'sum', common: 'tickets' }, count = { agg: 'count' }, avg = { agg: 'avg', common: 'money' }
  return [
    { expect: { measure: money, period: 'week', periodAuto: false, range: 'last12w', splitBy: 'department', compare: 'lastYear', sources: ALL }, status: 'check', check: 'measure' },
    { expect: { measure: money, period: 'day', periodAuto: false, range: 'thisMonth', splitBy: 'none', compare: 'prev', cumulative: true }, status: 'ok' },
    { expect: { measure: tickets, period: 'month', range: 'last12m', splitBy: 'department', compare: 'lastYear', compareStyle: 'dotted' }, status: 'ok' },
    { expect: { measure: count, splitBy: 'channel', range: 'thisWeek', compare: 'prev', periodAuto: true }, status: 'ok', effPeriod: weekDays > 2 ? 'day' : 'hour' },
    { expect: { period: 'weekday', range: 'last3m' }, status: 'ok' },
    { expect: { measure: avg, period: 'week', range: 'custom', from: ymd(sep1), to: ymd(t0), chartType: 'bars' }, status: 'ok' },
    { expect: { measure: money, splitBy: 'department', period: 'week', range: 'thisYear', compare: 'both' }, status: 'ok' },
    { expect: { measure: money, range: 'last7', compare: 'prev' }, status: 'ok' },
    { expect: { measure: money, range: 'last12w', period: 'week', compare: 'prev' }, status: 'ok' },
    { expect: { measure: money, range: 'last12m', period: 'month', compare: 'prev', chartType: 'auto' }, status: 'check', check: 'chartType', checkKind: 'conflict' },
    { expect: { measure: money, range: 'custom', from: ymd(d10), to: ymd(d20) }, status: 'ok' },
    { expect: { measure: money, range: 'thisMonth', compare: 'prev' }, status: 'check', check: 'measure' },
    { expect: { measure: money, range: 'last12w', period: 'week', compare: 'lastYear' }, status: 'ok' },
    { expect: { measure: tickets, range: 'custom', from: ymd(addDays(w0, -7)), to: ymd(addDays(w0, -1)) }, status: 'check', check: 'range', checkKind: 'warn' },
    { expect: { measure: money, range: 'last3m' }, status: 'check', check: 'range', checkKind: 'warn' },
    { expect: { measure: avg, period: 'week', dateField: 'created' }, status: 'check', check: 'dateField', checkKind: 'warn', noLeftovers: true },
    { expect: { measure: tickets, period: 'week', range: 'thisMonth' }, status: 'ok' },
    { expect: { sources: [CB, WT, OLD], departments: { [OLD]: ['Classes', 'Workshops'] }, splitBy: 'department', lines: 'overlay', period: 'week', range: 'last12w', compare: 'lastYear', measure: money }, status: 'check', check: 'measure', noLeftovers: true },
    { expect: { sources: ALL, departments: {}, showAs: 'share', splitBy: 'department', period: 'month', range: 'thisYear', measure: money, compare: 'none' }, status: 'ok' },
    { expect: { sources: ALL, splitBy: 'department', lines: 'overlay', totalLine: true, period: 'day', range: 'last30', measure: money }, status: 'ok' },
    { expect: { sources: ALL, showAs: 'index', splitBy: 'department', period: 'week', range: 'custom', from: ymd(sep1), to: ymd(t0) }, status: 'ok' },
    { expect: { sources: [ET, GV, OLD], departments: { [OLD]: ['Gift vouchers', 'Events'] }, splitBy: 'department', lines: 'small', period: 'month', measure: money }, status: 'ok', noLeftovers: true },
    { expect: { sources: [CB, WT, OS, ET, OLD], departments: { [OLD]: ['Classes', 'Workshops', 'Open studio', 'Events'] }, splitBy: 'department', range: 'last12w' }, status: 'ok', noLeftovers: true },
    { expect: { sources: [CB, OLD], departments: { [OLD]: ['Classes'] }, compare: 'lastYear', range: 'last12w', splitBy: 'none' }, status: 'ok', noLeftovers: true },
    { expect: { sources: ALL, departments: {}, splitBy: 'department', showAs: 'share', focus: 'Workshops', measure: money }, status: 'ok', noLeftovers: true },
    { expect: { sources: ALL, splitBy: 'department', showAs: 'index', range: 'custom', from: ymd(sep1), to: ymd(t0) }, status: 'ok', noLeftovers: true },
    { expect: { sources: [CB, OLD], departments: { [OLD]: ['Classes'] }, measure: money, period: 'month', range: 'last12m', compare: 'prev' }, status: 'ok', noLeftovers: true },
    { expect: { sources: [WT, OLD], departments: { [OLD]: ['Workshops'] }, range: 'last12m', compare: 'none' }, status: 'check', check: 'compare', checkKind: 'warn' },
  ].map((c, i) => ({ text: TEST_SENTENCES[i], ...c }))
}
const NOWS = [new Date(2026, 11, 18, 15, 20), new Date(2026, 2, 2, 9, 0), new Date(2025, 8, 1, 12, 0), new Date(2028, 1, 29, 18, 45)]
const FM = demoSalesFieldMap(demoSalesTables(NOWS[0]))
const BASE = tcConfig({ sources: [], focus: 'Classes', weekStart: 1, partial: 'hide', maxLines: 8 })

test('the 28 sentences of the mockup self-test give the same settings, at several dates', () => {
  assert.equal(TEST_SENTENCES.length, 28)
  for (const now of NOWS) {
    const ctx = parseContextFor(FM, now)
    for (const t of cases(now)) {
      const p = parseDescription(t.text, ctx), cfg = applyParse(BASE, p), problems = []
      const got = { ...cfg, sources: cfg.sources.map(tableKey), departments: Object.fromEntries(cfg.sources.filter((s) => s.departments).map((s) => [tableKey(s), s.departments])) }
      for (const [k, v] of Object.entries(t.expect)) if (JSON.stringify(got[k]) !== JSON.stringify(v)) problems.push(`${k}: got ${JSON.stringify(got[k])}, wanted ${JSON.stringify(v)}`)
      if (p.status !== t.status) problems.push(`status: got ${p.status}, wanted ${t.status} (${JSON.stringify(p.checks.map((c) => c.question))} ${JSON.stringify(p.unused)})`)
      if (t.check && !p.checks.some((c) => c.key === t.check && c.kind === (t.checkKind || 'choose'))) problems.push(`no ${t.checkKind || 'question'} about ${t.check}`)
      if (t.noLeftovers && p.unused.length) problems.push(`words not used: ${p.unused.join(', ')}`)
      if (t.effPeriod && effectivePeriod(cfg, rangeOf(cfg, now)) !== t.effPeriod) problems.push(`automatic period is not ${t.effPeriod}`)
      // presentation settings are kept
      if (cfg.partial !== 'hide' || cfg.maxLines !== 8) problems.push('presentation settings were not kept')
      assert.deepEqual(problems, [], `${now.toDateString()}: “${t.text}”`)
    }
  }
})

test('what the reader says: used phrases, questions with options, status text', () => {
  const ctx = parseContextFor(FM, NOWS[0])
  const p = parseDescription(TEST_SENTENCES[0], ctx)
  assert.equal(p.status, 'check'); assert.equal(parseStatusText(p), 'Understood · 1 thing to check')
  const q = p.checks[0]
  assert.equal(q.question, 'Total of Money taken?'); assert.equal(q.said, 'ticket sales'); assert.equal(q.why, '“ticket sales” could mean money, tickets or the number of sales.')
  assert.deepEqual(q.options.map((o) => [o.label, o.value]), [['Total of Money taken (€)', 'sum:money'], ['Total of Tickets / places', 'sum:tickets'], ['Number of sales (rows)', 'count']])
  assert.deepEqual(q.options[2].changes, { measure: { agg: 'count' } })
  assert.deepEqual(p.used.find((u) => u.setting === 'Compare with'), { phrase: 'compared with the same weeks last year', setting: 'Compare with', value: 'Compare with: The same time last year' })
  const ok = parseDescription('Daily takings this month vs last month, running total', ctx)
  assert.equal(parseStatusText(ok), 'Understood everything')
  const fail = parseDescription('purple elephants', ctx)
  assert.equal(fail.status, 'failed'); assert.deepEqual(fail.unused, ['purple elephants']); assert.equal(parseStatusText(fail), 'Didn’t understand — try the examples below')
  const dates = parseDescription('takings from 31 Feb to 3 Mar', ctx)
  assert.ok(dates.checks.some((c) => c.kind === 'note' && c.key === 'range'))
  const fixed = parseDescription('takings last week', ctx)
  assert.equal(fixed.checks[0].question, '“last week” became fixed dates (7–13 Dec 2026). A saved chart will keep showing these dates.')
  const stacked = parseDescription('money per month, stacked, vs last year', ctx)
  assert.equal(stacked.changes.chartType, 'auto'); assert.ok(stacked.used.some((u) => u.value === 'Chart type: not used (see the check)'))
  const share = parseDescription('average sale by department as a share', ctx)
  assert.ok(share.checks.some((c) => c.key === 'showAs' && /needs a total, not an average/.test(c.question)))
  assert.deepEqual(EXAMPLE_SENTENCES, [TEST_SENTENCES[17], TEST_SENTENCES[18], TEST_SENTENCES[1]])
})

test('department words come from the field map: another app’s departments, titles and plurals', () => {
  const fm = cleanFieldMap({ tables: [
    { tableId: 'cafe', title: 'Café orders', name: 'Café', color: '#166ee1', cells: { date: { how: 'field', field: 'When' }, money: { how: 'field', field: 'Total' } } },
    { tableId: 'shop', title: 'Shop sales', name: 'Shop', color: '#e8590c', cells: { date: { how: 'field', field: 'When' }, money: { how: 'field', field: 'Total' } } },
    { connectionId: 'pg', tableId: 'kids', title: 'Kids club', name: 'Kids club', color: '#2f9e44', cells: { date: { how: 'field', field: 'When' } } },
    { tableId: 'till', title: 'Old till', deptField: 'Area', cells: { date: { how: 'field', field: 'When' } } },
  ], common: [{ key: 'tips', label: 'Tips', kind: 'money' }, { key: 'payment', label: 'Payment', kind: 'choice', values: ['Card', 'Cash'] }] })
  const ctx = parseContextFor(fm, NOWS[0], { deptValues: { '|till': ['Café', 'Shop', 'Bar'] } })
  const p = parseDescription('compare the shop and kids club weekly vs last year', ctx)
  assert.deepEqual(p.changes.sources, ['|shop', 'pg|kids', '|till']); assert.deepEqual(p.changes.departments, { '|till': ['Shop', 'Kids club'] })
  assert.equal(p.changes.splitBy, 'department'); assert.deepEqual(p.named, ['Shop', 'Kids club'])
  assert.deepEqual(parseDescription('café orders by month', ctx).changes.sources, ['|cafe', '|till'])
  assert.deepEqual(parseDescription('everything except the bar', ctx).changes.departments, { '|till': ['Café', 'Shop'] })
  const tips = parseDescription('tips per week by payment', ctx)
  assert.deepEqual(tips.changes.measure, { agg: 'sum', common: 'tips' }); assert.equal(tips.changes.splitBy, 'payment')
  assert.equal(parseDescription('card vs cash this month', ctx).changes.splitBy, 'payment')
  assert.equal(tips.status, 'ok')
  // applying keeps an existing source's id, makes ids for new ones, and drops a focus the sentence doesn't name
  const before = tcConfig({ sources: [{ id: 'mine', tableId: 'shop' }], focus: 'Café', chartType: 'stacked' })
  const after = applyParse(before, p)
  assert.deepEqual(after.sources, [{ id: 'mine', tableId: 'shop' }, { id: 's_kids', connectionId: 'pg', tableId: 'kids' }, { id: 's_till', tableId: 'till', departments: ['Shop', 'Kids club'] }])
  assert.equal(after.focus, undefined); assert.equal(after.chartType, 'auto')
  // and the result draws
  const rows = { mine: [{ When: '2026-12-01', Total: 5 }], s_kids: [{ When: '2026-12-03' }], s_till: [{ When: '2026-12-02', Area: 'Shop' }, { When: '2026-12-02', Area: 'Bar' }] }
  const m = buildChart({ cfg: { ...after, measure: { agg: 'count' } }, fieldMap: fm, rows, now: NOWS[0] })
  assert.equal(m.state, 'ready'); assert.deepEqual(m.lines.map((L) => L.name), ['Shop', 'Kids club']); assert.equal(m.headline.value, 3)   // the Bar row is not used
})

test('the phrase table: placeholders in PHRASES, the real rows for an app', () => {
  assert.ok(PHRASES.some((e) => e.dept && e.group === 'Tables in this chart'))
  assert.ok(PHRASES.every((e) => e.group && e.phrases.length && e.show))
  const rows = phrasesFor(parseContextFor(FM, NOWS[0]))
  const cls = rows.find((e) => e.group === 'Tables in this chart' && e.phrases.includes('classes'))
  assert.deepEqual(cls.phrases, ['classes', 'class', 'class bookings', 'class booking'])
  assert.ok(rows.find((e) => e.phrases.includes('gift vouchers')).phrases.includes('gift voucher'))
  assert.ok(rows.some((e) => e.show === 'Channel' && e.phrases.includes('online vs desk')))
  assert.equal(showPhrase('{vs} {last} {n} days'), 'vs last N days')
})

test('“the difference”: shown as a difference, with the period before when nothing else is named', () => {
  const ctx = parseContextFor(FM, NOWS[0]), of = (t) => { const p = parseDescription(t, ctx); return [applyParse(BASE, p), p] }
  for (const [t, compare] of [['takings per week, last 12 weeks, difference only', 'prev'], ['takings per week vs last year, difference only', 'lastYear'], ['takings per week vs the period before as a difference', 'prev']]) {
    const [c, p] = of(t); assert.equal(c.showAs, 'difference', t); assert.equal(c.compare, compare, t); assert.deepEqual(p.unused, [], t)
  }
})
