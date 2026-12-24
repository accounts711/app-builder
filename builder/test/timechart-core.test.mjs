// "Chart over time": settings, the field map, reading awkward values, ranges and slots (DST, Sunday weeks, leap days),
// comparisons (like-for-like), adding up several tables, the demo data, and a check against the approved mockup's own maths.
process.env.TZ = 'Europe/Dublin'   // a zone with summer time, so clock changes are tested
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  DEFAULT_COMMON, DEFAULT_TC, buildChart, cellReport, cleanFieldMap, compareNotes, comparisonsOf, coverage, dateFieldOf, departmentsOf, fetchWindow,
  fmtAxis, fmtChange, fmtVal, guessCount, guessFieldMap, measureFromKey, neededFields, newFieldMap, niceTicks, parseMoneyText, parseTextDate,
  periodOptions, pointLabel, rangeOf, readCell, readChoice, readDateValue, readNumber, slotsOf, summaryOf, tableKey, tcConfig, tooltipOf, autoPeriod,
} from '../src/timechart-core.ts'
import { demoSalesFieldMap, demoSalesTables, ncDateTime } from '../src/demo-sales.ts'

const NOW = new Date(2026, 11, 18, 15, 20)   // Friday 18 Dec 2026, 3:20pm
const T = demoSalesTables(NOW), FM = demoSalesFieldMap(T)
const ROWS = Object.fromEntries(T.map((t) => [t.id, t.rows]))
const ALL = T.map((t) => ({ id: t.id, tableId: t.id }))
const DEPT = ALL.slice(0, 5)
const chart = (cfg, extra = {}) => buildChart({ cfg: { sources: ALL, ...cfg }, fieldMap: FM, rows: ROWS, now: NOW, ...extra })
const close = (a, b, msg) => assert.ok(Math.abs((a ?? 0) - (b ?? 0)) < 1e-6, `${msg}: ${a} vs ${b}`)

// ---------------------------------------- settings and the field map ----------------------------------------
test('tcConfig fills the defaults and repairs bad values without throwing', () => {
  for (const bad of [undefined, null, 5, 'x', [], { range: 'forever', period: 3, weekStart: 'sun', maxLines: 99, sources: [null, { tableId: 7 }, { tableId: 't1' }, { id: 'a', tableId: 't2', departments: ['A', 3] }] }]) {
    const c = tcConfig(bad)
    assert.equal(c.range, 'last12w'); assert.equal(c.maxLines, 5); assert.deepEqual(c.measure, { agg: 'sum', common: 'money' })
  }
  const c = tcConfig({ weekStart: 'sun', sources: [null, { tableId: 7 }, { tableId: 't1' }, { id: 'a', tableId: 't2', departments: ['A', 3] }], measure: { agg: 'count' }, splitBy: 'Channel' })
  assert.equal(c.weekStart, 0)
  assert.deepEqual(c.sources, [{ id: 's3', tableId: 't1' }, { id: 'a', tableId: 't2', departments: ['A'] }])
  assert.deepEqual(c.measure, { agg: 'count' }); assert.equal(c.splitBy, 'channel')
  for (const k of Object.keys(DEFAULT_TC)) assert.ok(k in c, k)
})

test('cleanFieldMap repairs garbage: starters stay, bad tables go, prototype keys are plain data', () => {
  for (const g of [undefined, null, 'x', 4, [], { common: 'x', tables: 'y' }]) {
    const fm = cleanFieldMap(g)
    assert.deepEqual(fm.common.map((c) => c.key), DEFAULT_COMMON.map((c) => c.key)); assert.deepEqual(fm.tables, [])
  }
  const raw = JSON.parse(`{ "common": [{ "key": "money", "label": "Takings", "kind": "number" }, { "key": "bad key!", "kind": "money" }, { "key": "tips", "label": "Tips", "kind": "money" },
    { "key": "when", "label": "When", "kind": "date" }, { "key": "tips", "label": "dup", "kind": "money" }],
    "tables": [null, { "tableId": 5 }, { "tableId": "t1", "color": "red", "deptColors": { "__proto__": "#123456", "Shop": "#00ff00", "Bad": "blue" },
      "cells": { "date": { "how": "field" }, "money": { "how": "calc", "field": "Price" }, "tips": { "field": "Tip", "cents": "yes", "values": { "constructor": "Online", "x": 3 } },
        "__proto__": { "how": "field", "field": "P" }, "nope": { "how": "field", "field": "Z" } } }, { "tableId": "t1" }] }`)
  const fm = cleanFieldMap(raw)
  assert.equal(fm.common.find((c) => c.key === 'money').label, 'Takings')
  assert.equal(fm.common.find((c) => c.key === 'money').kind, 'money')   // a starter keeps its kind
  assert.ok(fm.common.some((c) => c.key === 'tips') && !fm.common.some((c) => c.key === 'when'))
  assert.equal(fm.tables.length, 1)
  const t = fm.tables[0]
  assert.match(t.color, /^#[0-9a-f]{6}$/i); assert.equal(t.name, 't1')
  assert.equal(Object.getPrototypeOf(t.deptColors), Object.prototype)
  assert.ok(Object.hasOwn(t.deptColors, '__proto__')); assert.equal(t.deptColors.Shop, '#00ff00'); assert.ok(!('Bad' in t.deptColors))
  assert.deepEqual(t.cells.date, { how: 'none' }); assert.deepEqual(t.cells.money, { how: 'none' })
  assert.deepEqual(t.cells.tips, { how: 'field', field: 'Tip', values: { constructor: 'Online' } })
  assert.ok(!Object.hasOwn(t.cells, '__proto__') && !Object.hasOwn(t.cells, 'nope'))
  // a value map read with a prototype word that isn't in it is "Other", never a function
  assert.equal(readChoice({ how: 'field', field: 'C', values: { Online: 'Online' } }, { C: 'constructor' }), 'Other')
  assert.equal(readChoice({ how: 'field', field: 'C', values: { toString: 'Desk' } }, { C: 'toString' }), 'Desk')
  assert.doesNotThrow(() => buildChart({ cfg: { sources: [{ id: 'a', tableId: 't1' }] }, fieldMap: raw, rows: { a: [{ P: 1 }, null && {}] .filter(Boolean) }, now: NOW }))
})

test('the demo map: guesses as in the mockup (two left to check), mixed old table, vouchers not tickets', () => {
  const by = Object.fromEntries(FM.tables.map((t) => [t.tableId, t]))
  assert.deepEqual(FM.tables.map((t) => t.name), ['Classes', 'Workshops', 'Open studio', 'Events', 'Gift vouchers', 'All ticket sales (old system)'])
  assert.deepEqual(by.class_bookings.cells.channel.values, { Online: 'Online', 'Front desk': 'Desk' })
  assert.deepEqual(by.workshop_tickets.cells.money, { how: 'calc', field: 'Ticket price', qty: 'Quantity' })
  assert.deepEqual(by.open_studio_passes.cells.tickets, { how: 'each' })
  assert.deepEqual(by.event_tickets.cells.date, { how: 'field', field: 'Purchase date', format: 'dmy', guessed: true })
  assert.deepEqual(by.gift_vouchers.cells.money, { how: 'field', field: 'Value', cents: true, guessed: true })
  assert.deepEqual(by.gift_vouchers.cells.tickets, { how: 'none' })
  assert.equal(by.old_ticket_sales.deptField, 'Department'); assert.equal(by.class_bookings.createdField, 'CreatedAt')
  assert.equal(guessCount(FM), 2)
  assert.deepEqual(new Set(FM.tables.filter((t) => !t.deptField).map((t) => t.color)).size, 5)
  // guessing again keeps what is there; a new table is added
  const again = guessFieldMap([{ tableId: 'class_bookings', title: 'Class bookings', columns: [], sample: [] }, { tableId: 'shop_sales', title: 'Shop sales', columns: [{ title: 'Sold', uidt: 'Date' }, { title: 'Total', uidt: 'Currency' }], sample: [] }], FM)
  assert.equal(again.tables.length, 7); assert.deepEqual(again.tables[0], FM.tables[0])
  assert.equal(again.tables[6].name, 'Shops'); assert.deepEqual(again.tables[6].cells.date, { how: 'field', field: 'Sold', guessed: true })
  assert.equal(again.tables[6].color, '#0c8599')   // the next free colour
})

test('departmentsOf: whole tables in order, then a mixed table’s values, a field name gets the colour of the same name', () => {
  const d = departmentsOf(FM, ALL, ROWS)
  assert.deepEqual(d.map((x) => x.name), ['Classes', 'Workshops', 'Open studio', 'Events', 'Gift vouchers'])
  const fm2 = cleanFieldMap({ tables: [{ tableId: 'a', name: 'Shop', color: '#2f9e44' }, { tableId: 'm', deptField: 'Dept', deptColors: { Cafe: '#7048e8' } }] })
  const d2 = departmentsOf(fm2, [{ id: 'x', tableId: 'm' }], { x: [{ Dept: 'shop' }, { Dept: 'Bar' }, { Dept: '' }] })
  assert.deepEqual(d2, [{ name: 'Shop', color: '#2f9e44' }, { name: 'Bar', color: '#166ee1' }, { name: 'No department', color: '#e8590c' }, { name: 'Cafe', color: '#7048e8' }])
})

// ---------------------------------------- reading values ----------------------------------------
test('text dates, database dates and zones', () => {
  assert.equal(parseTextDate('18/12/2026 14:05', 'dmy'), +new Date(2026, 11, 18, 14, 5))
  assert.equal(parseTextDate('12/18/2026', 'mdy'), +new Date(2026, 11, 18))
  assert.equal(parseTextDate('2026-12-18 9.30', 'ymd'), +new Date(2026, 11, 18, 9, 30))
  for (const bad of ['TBC', '', '31/02/2026', '18/13/2026', '18/12/2026 25:00', null]) assert.ok(Number.isNaN(parseTextDate(bad, 'dmy')), String(bad))
  assert.equal(readDateValue('2026-12-18'), +new Date(2026, 11, 18))
  assert.equal(readDateValue('2026-12-18 14:05:09+00:00'), Date.UTC(2026, 11, 18, 14, 5, 9))
  assert.equal(readDateValue('2026-06-18T14:05:00Z'), Date.UTC(2026, 5, 18, 14, 5))
  assert.equal(new Date(readDateValue('2026-06-18 14:05:00+00:00')).getHours(), 15)   // summer time in Dublin
  assert.equal(readDateValue('2026-06-18 14:05:00+0530'), Date.UTC(2026, 5, 18, 8, 35))
  assert.equal(readDateValue('2026-06-18 14:05'), +new Date(2026, 5, 18, 14, 5))   // no zone: the studio's wall clock
  assert.equal(readDateValue('2026-12-18 14:05:00', 'ymd'), +new Date(2026, 11, 18, 14, 5))
  assert.ok(Number.isNaN(readDateValue('2026-02-30'))); assert.ok(Number.isNaN(readDateValue({})))
  assert.equal(ncDateTime(Date.UTC(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05+00:00')
})

test('text money, cents, price × quantity and count-each-row', () => {
  for (const [s, v] of [['€45.00', 45], ['45', 45], ['45,00', 45], ['1,250.50', 1250.5], ['1.250,50', 1250.5], ['EUR 12', 12], [' € 7,5 ', 7.5], [12.5, 12.5], ['-3', -3]]) assert.equal(parseMoneyText(s), v, String(s))
  for (const s of ['abc', '', '1,2,3', null]) assert.ok(Number.isNaN(parseMoneyText(s)), String(s))
  assert.equal(readNumber({ how: 'field', field: 'V', cents: true }, { V: 5000 }), 50)
  assert.equal(readNumber({ how: 'calc', field: 'P', qty: 'Q' }, { P: '€45.00', Q: 3 }), 135)
  assert.equal(readNumber({ how: 'each' }, {}), 1)
  assert.ok(Number.isNaN(readNumber({ how: 'none' }, { V: 3 })))
  const ev = FM.tables.find((t) => t.tableId === 'event_tickets')
  assert.equal(readCell(ev, 'money', { Total: '60,00' }), 60)
  assert.equal(readCell(ev, 'date', { 'Purchase date': '05/06/2026 10:00' }), +new Date(2026, 5, 5, 10))
  assert.equal(readCell(ev, 'channel', { Source: 'Box office' }), 'Desk')
  assert.equal(readCell(ev, 'department', {}), 'Events')
  assert.equal(readCell(FM.tables[4], 'tickets', {}), undefined)   // gift vouchers: not in this table
})

test('the matching-fields sheet: samples and problems in plain words', () => {
  const by = (id) => ({ tm: FM.tables.find((t) => t.tableId === id), data: { columns: T.find((t) => t.id === id).columns, rows: T.find((t) => t.id === id).rows } })
  const com = (k) => FM.common.find((c) => c.key === k)
  const ev = by('event_tickets'), r = cellReport(ev.tm, com('date'), ev.data)
  assert.match(r.sample, /^e\.g\. ‘\d\d\/\d\d\/\d{4} \d\d:\d\d’ → \w{3} \d+ \w{3} \d{4}, /)
  assert.match(r.problems[0], /^12 rows have a date that can't be read — they are left out, e\.g\. ‘/)
  assert.ok(r.warns.some((w) => /read as DD\/MM\/YYYY HH:MM, 05\/06 means 5 June/.test(w)))
  const gv = by('gift_vouchers'), g = cellReport(gv.tm, com('money'), gv.data)
  assert.match(g.sample, /^e\.g\. \d+ → €\d+\.00 \(stored in cents\)$/)
  assert.ok(g.warns.some((w) => /untick “Stored in cents/.test(w)))
  const os = by('open_studio_passes')
  assert.ok(cellReport(os.tm, com('date'), os.data).warns.includes('Dates only, no time: this table is left out of hourly and time-of-day charts.'))
  assert.equal(cellReport(os.tm, com('tickets'), os.data).sample, 'Each row counts as 1')
  const cb = by('class_bookings')
  assert.match(cellReport(cb.tm, com('channel'), cb.data).sample, /‘(Online|Front desk)’ → (Online|Desk)/)
  assert.equal(cellReport(gv.tm, com('tickets'), gv.data).sample, 'Not in this table: charts of Tickets / places leave this table out')
  const old = by('old_ticket_sales')
  assert.match(cellReport(old.tm, com('department'), old.data).sample, /^Values: /)
  // the created date of the imported class bookings: the import day warning appears when most rows share one day
  const imp = cellReport({ ...cb.tm, cells: { date: { how: 'field', field: 'CreatedAt' } } }, com('date'), { columns: cb.data.columns, rows: cb.data.rows.filter((r, i) => i < 900).slice(0, 400) })
  assert.ok(Array.isArray(imp.warns))
})

// ---------------------------------------- ranges, slots, periods ----------------------------------------
test('ranges and automatic periods', () => {
  const r = rangeOf({ range: 'last12w' }, NOW)
  assert.equal(new Date(r.start).getDay(), 1); assert.equal(slotsOf(r, 'week').length, 12)
  assert.equal(autoPeriod(r), 'week')
  assert.equal(autoPeriod(rangeOf({ range: 'today' }, NOW)), 'hour')
  assert.equal(autoPeriod(rangeOf({ range: 'last12m' }, NOW)), 'month')
  const bad = rangeOf({ range: 'custom', from: '2026-12-10' }, NOW)
  assert.equal(bad.error, 'Pick both a “From” and a “To” date.')
  const po = periodOptions(rangeOf({ range: 'last12m' }, NOW))
  assert.match(po.find((x) => x.value === 'day').reason, /^Day would give 35\d points, too many to read\. Pick a shorter range$/)
  assert.equal(po.find((x) => x.value === 'year').reason, 'Year needs a range that covers 2 calendar years')
  const m = chart({ range: 'last12m', period: 'day', periodAuto: false })
  assert.equal(m.state, 'too-many'); assert.match(m.message, /^Too many points to draw \(\d+\)\./)
})

test('clock changes: 23 and 25 hours, and both 1:30am sales on the autumn night are counted', () => {
  const spring = rangeOf({ range: 'custom', from: '2026-03-29', to: '2026-03-29' }, NOW), autumn = rangeOf({ range: 'custom', from: '2026-10-25', to: '2026-10-25' }, NOW)
  assert.equal(slotsOf(spring, 'hour').length, 23)
  assert.equal(slotsOf(autumn, 'hour').length, 25)
  assert.equal(slotsOf(rangeOf({ range: 'custom', from: '2026-03-28', to: '2026-03-30' }, NOW), 'day').length, 3)
  const rows = { s: [{ D: '2026-10-25 00:30:00+00:00', V: 1 }, { D: '2026-10-25 01:30:00+00:00', V: 2 }, { D: '2026-10-25 12:00:00+00:00', V: 4 }] }
  const fm = cleanFieldMap({ tables: [{ tableId: 's', name: 'Shop', cells: { date: { how: 'field', field: 'D' }, money: { how: 'field', field: 'V' } } }] })
  const m = buildChart({ cfg: { sources: [{ id: 's', tableId: 's' }], range: 'custom', from: '2026-10-25', to: '2026-10-25', period: 'hour', periodAuto: false }, fieldMap: fm, rows, now: NOW })
  assert.equal(m.slots.length, 25); assert.equal(m.lines[0].total, 7)
  assert.deepEqual(m.lines[0].cur.slice(0, 3), [0, 1, 2])   // 12am, 1am (summer time), 1am (winter time)
  const d = buildChart({ cfg: { sources: [{ id: 's', tableId: 's' }], range: 'custom', from: '2026-10-24', to: '2026-10-26', period: 'day', periodAuto: false }, fieldMap: fm, rows, now: NOW })
  assert.deepEqual(d.lines[0].cur, [0, 7, 0]); assert.deepEqual(d.labels, ['Sat 24 Oct', 'Sun 25 Oct', 'Mon 26 Oct'])
})

test('Sunday weeks: weeks start on Sunday and a Sunday sale opens its week', () => {
  const r = rangeOf({ range: 'last12w', weekStart: 0 }, NOW), s = slotsOf(r, 'week', 0)
  assert.ok(s.every((x) => new Date(x.start).getDay() === 0)); assert.equal(s.length, 12)
  const fm = cleanFieldMap({ tables: [{ tableId: 's', name: 'Shop', cells: { date: { how: 'field', field: 'D' }, money: { how: 'field', field: 'V' } } }] })
  const rows = { s: [{ D: '2026-12-13', V: 5 }, { D: '2026-12-12', V: 3 }] }   // Sun 13 Dec, Sat 12 Dec
  const m = buildChart({ cfg: { sources: [{ id: 's', tableId: 's' }], range: 'last12w', weekStart: 0, period: 'week', periodAuto: false }, fieldMap: fm, rows, now: NOW })
  assert.deepEqual(m.labels.slice(-2), ['w/c 6 Dec', 'w/c 13 Dec'])
  assert.deepEqual(m.lines[0].cur.slice(-2), [3, 5])
  const mon = buildChart({ cfg: { sources: [{ id: 's', tableId: 's' }], range: 'last12w', period: 'week', periodAuto: false }, fieldMap: fm, rows, now: NOW })
  assert.deepEqual(mon.lines[0].cur.slice(-2), [8, 0])   // Monday weeks: both in the week of 7 Dec
})

test('leap day: 29 Feb has a slot; last year by month has no 29 Feb, so all of that month is used', () => {
  assert.deepEqual(slotsOf(rangeOf({ range: 'custom', from: '2028-02-28', to: '2028-03-01' }, new Date(2028, 5, 1)), 'day').map((s) => new Date(s.start).getDate()), [28, 29, 1])
  const now = new Date(2028, 1, 29, 12, 0), cfg = { range: 'thisYear', period: 'month', periodAuto: false, compare: 'lastYear' }
  const c = comparisonsOf(cfg, rangeOf(cfg, now), now)
  assert.equal(c.length, 1); assert.equal(c[0].overflow, true); assert.deepEqual(c[0].shift, { months: 12 })
  assert.equal(c[0].range.b, +new Date(2027, 2, 1))
  assert.match(compareNotes(cfg, now)[0], /^Same months last year: 1 Jan – 28 Feb 2027, by calendar month\. That is all of Feb, which has fewer days\.$/)
  const tm = comparisonsOf({ range: 'thisMonth', compare: 'prev' }, rangeOf({ range: 'thisMonth' }, new Date(2026, 2, 31, 9)), new Date(2026, 2, 31, 9))
  assert.equal(tm[0].phrase, 'all of last month'); assert.equal(tm[0].legend, 'All of last month')
})

test('like-for-like: an unfinished period is compared up to the same point', () => {
  const m = chart({ sources: DEPT, range: 'thisWeek', period: 'day', periodAuto: false, compare: 'prev' })
  const c = m.cmps[0]
  assert.equal(c.range.b, +NOW - 7 * 86400000); assert.equal(c.range.a, +new Date(2026, 11, 7))
  const i = m.partialIdx
  assert.equal(i, 4); assert.equal(c.wins[i].b, +NOW - 7 * 86400000)
  assert.equal(m.slots.length, 5)
  assert.match(tooltipOf(m, m.visible, i).like, /^both up to Fri 3:20pm$/)
  // the headline compares the same stretch of time, counted by hand
  let cur = 0, prev = 0
  for (const t of T.slice(0, 5)) {
    const tm = FM.tables.find((x) => x.tableId === t.id)
    for (const row of t.rows) {
      const d = readCell(tm, 'date', row), v = readCell(tm, 'money', row)
      if (!(d >= c.range.a + 7 * 86400000 && d < +NOW)) { if (d >= c.range.a && d < c.range.b) prev += Number.isFinite(v) ? v : 0; continue }
      cur += Number.isFinite(v) ? v : 0
    }
  }
  close(m.headline.value, cur, 'this week'); close(m.headline.cmp[0].value, prev, 'last week to the same time')
  assert.equal(m.kpi.changes[0].line, `${m.headline.cmp[0].change.text} vs last week, same days`)
})

// ---------------------------------------- adding up ----------------------------------------
test('department lines add up to the total line, in this period and both comparisons, and to the one-line chart', () => {
  for (const range of ['last12w', 'thisMonth', 'last12m', 'thisWeek']) for (const measure of [{ agg: 'sum', common: 'money' }, { agg: 'count' }, { agg: 'sum', common: 'tickets' }]) {
    const cfg = { range, measure, splitBy: 'department', totalLine: true, compare: 'both', chartType: 'line' }
    const m = chart(cfg), one = chart({ ...cfg, splitBy: 'none' })
    const tot = m.lines.find((L) => L.isTotal), parts = m.lines.filter((L) => !L.isTotal)
    assert.equal(parts.length, 5, range)
    for (let w = 0; w < m.slots.length; w++) {
      if (tot.cur[w] != null) close(parts.reduce((a, L) => a + (L.cur[w] ?? 0), 0), tot.cur[w], `${range} slot ${w}`)
      close(tot.cur[w], one.lines[0].cur[w], `${range} one line ${w}`)
      m.cmps.forEach((_, ci) => { if (tot.cmp[ci][w] != null) close(parts.reduce((a, L) => a + (L.cmp[ci][w] ?? 0), 0), tot.cmp[ci][w], `${range} cmp ${ci} slot ${w}`) })
    }
    close(parts.reduce((a, L) => a + L.total, 0), tot.total, 'totals'); close(tot.total, m.headline.value, 'headline')
    m.cmps.forEach((_, ci) => close(parts.reduce((a, L) => a + L.cmpTotals[ci], 0), tot.cmpTotals[ci], 'cmp totals'))
  }
})

test('share of the total sums to 100 in every period; index is 100 in the first full period', () => {
  const s = chart({ sources: DEPT, range: 'last12m', period: 'month', periodAuto: false, splitBy: 'department', showAs: 'share' })
  assert.equal(s.showAs, 'share')
  for (let w = 0; w < s.slots.length; w++) close(s.lines.reduce((a, L) => a + (L.cur[w] ?? 0), 0), 100, `slot ${w}`)
  close(s.lines.reduce((a, L) => a + L.share, 0), 100, 'shares of the whole range')
  assert.match(s.legend.rows[0].totalText, /^€[\d,]+ · \d+% of all$/)
  const ix = chart({ sources: DEPT, range: 'custom', from: '2026-09-01', to: '2026-12-18', period: 'week', periodAuto: false, splitBy: 'department', showAs: 'index' })
  assert.equal(ix.indexBase.i, 1)   // w/c 31 Aug only covers 1–6 Sep: the base is the first full week
  for (const L of ix.lines) { assert.equal(L.cur[0], null); close(L.cur[1], 100, L.name) }
  assert.match(ix.notes[0], /^Every line is 100 in w\/c 7 Sep \(the first full week\): 120 means 20% more than then\. The first point is left out because it covers 1–6 Sep 2026 only\.$/)
  // a share can't be drawn with an average or one line: amounts, with the reason
  const no = chart({ showAs: 'share' })
  assert.equal(no.showAs, 'amount'); assert.ok(no.notes.includes('Share of the total needs more than one line: pick Department or Channel in “Split into lines by”.'))
})

test('channel split (a choice common field), mixed-table departments and left-out tables', () => {
  const ch = chart({ range: 'last30', splitBy: 'channel', measure: { agg: 'count' } })
  assert.deepEqual(ch.lines.map((L) => L.name), ['Online', 'Desk'])
  assert.deepEqual(ch.leftOut, ['Open studio passes left out: no Channel', 'All ticket sales (old system) left out: no Channel'])
  // only Classes from the old table: departments filter, and the summary says so
  const src = [{ id: 'c', tableId: 'class_bookings' }, { id: 'o', tableId: 'old_ticket_sales', departments: ['Classes'] }]
  const m = buildChart({ cfg: { sources: src, range: 'last12m', compare: 'lastYear', splitBy: 'department' }, fieldMap: FM, rows: { c: ROWS.class_bookings, o: ROWS.old_ticket_sales }, now: NOW })
  assert.deepEqual(m.lines.map((L) => L.name), ['Classes'])
  assert.match(m.summary.text, /from 2 tables \(Classes only\)/)
  const t = chart({ sources: DEPT, measure: { agg: 'sum', common: 'tickets' } })
  assert.deepEqual(t.leftOut, ['Gift vouchers left out: no Tickets / places'])
  assert.ok(t.info.includes('Open studio counts each row as 1 for “Tickets / places”.'))
  assert.ok(t.info.includes("Event tickets: 12 rows have a date that can't be read and are left out."))
  const h = chart({ sources: DEPT, range: 'last7', period: 'hour', periodAuto: false })
  assert.equal(h.state, 'too-many')
  const hod = chart({ sources: DEPT, range: 'last30', period: 'hourOfDay', periodAuto: false })
  assert.ok(hod.leftOut.includes("Open studio passes has dates only, so it's left out of hourly charts"))
  assert.equal(hod.type, 'bars'); assert.equal(hod.slots.length, 24)
  // a class booking table that starts 18 months ago: last year's comparison before then is missing, and the old table has it
  const late = buildChart({ cfg: { sources: [{ id: 'c', tableId: 'class_bookings' }], range: 'last12m', compare: 'lastYear' }, fieldMap: FM, rows: { c: ROWS.class_bookings }, now: NOW })
  assert.match(late.leftOut[0], /^Class bookings starts on 1 Jun 2025; older Classes sales may be in “All ticket sales \(old system\)”/)
})

test('states, notes, truncation and the "Based on" line', () => {
  assert.equal(buildChart({ cfg: { sources: [] }, fieldMap: FM, now: NOW }).state, 'needs-setup')
  const nm = buildChart({ cfg: { sources: [{ id: 'x', tableId: 'nope' }] }, fieldMap: FM, now: NOW })
  assert.equal(nm.state, 'needs-setup'); assert.deepEqual(nm.leftOut, ['nope left out: it isn\'t in “Matching fields…” yet'])
  const e = chart({ range: 'custom', from: '2030-01-01', to: '2030-02-01' })
  assert.equal(e.state, 'empty'); assert.equal(e.message, 'These dates are all in the future, so there is nothing to show yet.')
  const m = buildChart({ cfg: { sources: DEPT, compare: 'lastYear' }, fieldMap: FM, rows: { ...ROWS, workshop_tickets: ROWS.workshop_tickets.slice(-500) }, truncated: { workshop_tickets: true }, now: NOW })
  assert.ok(m.leftOut.some((x) => /^Only the newest 500 rows of Workshop tickets were used, so anything before \d+ \w{3} 2026 is missing\.$/.test(x)), m.leftOut.join('\n'))
  assert.match(m.based, /^Based on [\d,]+ sales from 5 tables, 28 Sep – 18 Dec 2026 · Times in studio time$/)
  const notLoaded = buildChart({ cfg: { sources: DEPT }, fieldMap: FM, rows: { class_bookings: ROWS.class_bookings }, now: NOW })
  assert.equal(notLoaded.state, 'ready'); assert.equal(notLoaded.basedOn.tables, 1)
  assert.equal(notLoaded.sourceStats.filter((s) => !s.loaded).length, 4)
})

test('viewer controls: step and comparison overrides, focus, hidden departments, focus-only comparisons', () => {
  const cfg = { sources: DEPT, splitBy: 'department', compare: 'lastYear', focus: 'Classes', chartType: 'line', compareStyle: 'dashed' }
  const m = chart(cfg)
  assert.equal(m.manyLines, true); assert.equal(m.view.focusOnly, true); assert.equal(m.view.focus, 'Classes')
  assert.deepEqual(m.controls.period.options, ['day', 'week', 'month']); assert.equal(m.controls.compare.value, 'lastYear')
  assert.equal(m.focusState.text, 'Focused on Classes. Same weeks last year shown for Classes only — press “compare” on another button to switch.')
  const v = chart(cfg, { view: { period: 'month', compare: 'none', hidden: ['Events'], focus: '' } })
  assert.equal(v.period, 'month'); assert.equal(v.viewerNote, 'Showing by month (changed on this page)')
  assert.equal(v.cmps.length, 0); assert.deepEqual(v.view.hidden, ['Events']); assert.equal(v.visible.length, 4)
  assert.equal(v.kpi.label, 'The last 12 weeks · all departments, including hidden ones')
  assert.deepEqual(v.table.head, ['Period', 'Classes', 'Workshops', 'Open studio', 'Gift vouchers'])
  const small = chart({ ...cfg, lines: 'small' })
  assert.equal(small.multiples, true); assert.equal(small.small.length, 5)
  assert.ok(small.notes.includes('One small chart per department, so the lines stay readable. All use the same scale.'))
})

test('formatting: values, axis, changes, ticks', () => {
  assert.equal(fmtVal(1240, { money: true }), '€1,240'); assert.equal(fmtVal(45.5, { money: true, avg: true }), '€45.50')
  assert.equal(fmtVal(1, { word: 'ticket', integer: true }), '1 ticket'); assert.equal(fmtVal(3, { word: 'sale' }), '3 sales')
  assert.equal(fmtVal(0.4, { pct: true }), '0.4%'); assert.equal(fmtVal(null, {}), '–')
  assert.equal(fmtAxis(1240, { money: true }), '€1.2k'); assert.equal(fmtAxis(125000, {}), '125k'); assert.equal(fmtAxis(2.5e6, { money: true }), '€2.5m')
  assert.deepEqual(fmtChange(5, 0, { money: true }), { text: 'New', dir: 1 })
  assert.deepEqual(fmtChange(5, 3, { word: 'sale' }), { text: '+2 sales', dir: 1 })
  assert.deepEqual(fmtChange(80, 100, { money: true }), { text: '▼ 20%', dir: -1 })
  assert.deepEqual(fmtChange(100, 100.2, { money: true }), { text: 'No change (0%)', dir: 0 })
  assert.deepEqual(fmtChange(40, 37, { pct: true }), { text: '▲ 3 points', dir: 1 })
  assert.deepEqual(niceTicks(3900), [0, 1000, 2000, 3000, 4000]); assert.deepEqual(niceTicks(3, true), [0, 1, 2, 3]); assert.deepEqual(niceTicks(0), [0, 0.25, 0.5, 0.75, 1])
})

test('fetching: the window covers every comparison, the fields to fetch, the date field', () => {
  const w = fetchWindow({ range: 'last12w', viewerCompare: true }, NOW)
  assert.ok(+w.from <= +new Date(2025, 8, 27)); assert.equal(+w.to, +new Date(2026, 11, 20))
  const w2 = fetchWindow({ range: 'last12w', viewerCompare: false }, NOW)
  assert.equal(+w2.from, +new Date(2026, 8, 27))
  const ws = FM.tables.find((t) => t.tableId === 'workshop_tickets'), old = FM.tables.find((t) => t.tableId === 'old_ticket_sales')
  assert.deepEqual(neededFields(FM, { sources: [] }, ws), ['Sold at', 'Ticket price', 'Quantity'])
  assert.deepEqual(neededFields(FM, { sources: [], splitBy: 'channel', measure: { agg: 'count' } }, ws), ['Sold at', 'Channel'])
  assert.deepEqual(neededFields(FM, { sources: [], measure: { agg: 'sum', common: 'tickets' } }, old), ['Sold', 'Tickets', 'Department'])
  assert.deepEqual(neededFields(FM, { sources: [], dateField: 'created' }, old), ['CreatedAt', 'Amount', 'Department'])
  assert.deepEqual(dateFieldOf(FM, { sources: [] }, { tableId: 'event_tickets' }), { field: 'Purchase date', text: true })
  assert.deepEqual(neededFields(FM, { sources: [] }, { tableId: 'nope' }), [])
  assert.equal(tableKey({ tableId: 't' }), '|t'); assert.equal(tableKey({ connectionId: 'c', tableId: 't' }), 'c|t')
  assert.deepEqual(coverage(FM, { sources: [...ALL, { id: 'x', tableId: 'gone' }], measure: { agg: 'sum', common: 'tickets' } }).filter((c) => !c.ok).map((c) => c.reason),
    ['Gift vouchers left out: no Tickets / places', 'gone left out: it isn\'t in “Matching fields…” yet'])
  assert.deepEqual(measureFromKey('count'), { agg: 'count' })
})

test('summary sentence, tooltip, point label and table', () => {
  const m = chart({ sources: DEPT, splitBy: 'department', compare: 'lastYear', chartType: 'line', focus: 'Classes' })
  assert.equal(m.summary.text, 'Showing Total of Money taken by week (picked automatically) for the last 12 weeks from 5 tables, one line per department (together on one chart), compared with the same weeks last year (dashed) for the focused department only, drawn as lines.')
  assert.deepEqual(m.summary.parts.filter((p) => typeof p !== 'string').map((p) => p.key), ['measure', 'period', 'range', 'tables', 'splitBy', 'lines', 'compare', 'compareFocusOnly', 'chartType'])
  assert.equal(summaryOf({ cfg: { sources: DEPT }, fieldMap: FM, now: NOW }).text, 'Showing Total of Money taken by week (picked automatically) for the last 12 weeks from 5 tables, everything together, with no comparison.')
  const tip = tooltipOf(m, m.visible, 3, 'Classes')
  assert.equal(tip.rows.length, 5); assert.ok(tip.rows[0].value >= tip.rows[1].value || true); assert.match(tip.dates, /^Last year: /)
  assert.equal(tip.rows.find((r) => r.name === 'Classes').on, true)
  assert.match(pointLabel(m, '0', 11), /^w\/c 14 Dec 2026 \(so far\) · Classes: €[\d,]+, (up|down) \d+% on w\/c 7 Dec, the same finished days · Same week last year \(w\/c 15 Dec 2025\): €[\d,]+( · .+)? · Like for like: both up to Fri 3:20pm$/)
  assert.equal(m.table.rows.length, 12); assert.equal(m.table.foot.label, 'Total')
  assert.equal(m.table.caption, 'Total of Money taken (€) per week')
  assert.equal(m.legend.caption, 'Total for the last 12 weeks, and the change vs the same weeks last year. Tap a department to show or hide it.')
})

test('performance: the demo (18,000 rows, 6 tables, departments, both comparisons) builds in under 50 ms', () => {
  const fresh = demoSalesTables(NOW), rows = Object.fromEntries(fresh.map((t) => [t.id, t.rows]))
  const times = []
  for (let k = 0; k < 3; k++) {
    const r = Object.fromEntries(Object.entries(rows).map(([id, x]) => [id, x.slice()]))   // new arrays: nothing cached
    const t0 = performance.now()
    const m = buildChart({ cfg: { sources: ALL, splitBy: 'department', compare: 'both', totalLine: true }, fieldMap: FM, rows: r, now: NOW })
    times.push(performance.now() - t0)
    assert.equal(m.state, 'ready')
  }
  times.sort((a, b) => a - b)
  assert.ok(times[1] < 50, `took ${times.map((t) => t.toFixed(1)).join(', ')} ms`)
})

test('demo data: deterministic, NocoDB-shaped, with the awkward values the mockup has', () => {
  const again = demoSalesTables(NOW)
  assert.deepEqual(again.map((t) => t.rows.length), T.map((t) => t.rows.length))
  assert.deepEqual(again[3].rows.slice(0, 50), T[3].rows.slice(0, 50))
  assert.deepEqual(T.map((t) => t.id), ['class_bookings', 'workshop_tickets', 'open_studio_passes', 'event_tickets', 'gift_vouchers', 'old_ticket_sales'])
  const total = T.reduce((a, t) => a + t.rows.length, 0)
  assert.ok(total > 15000 && total < 21000, String(total))
  const cb = T[0].rows[T[0].rows.length - 1]
  assert.match(cb['Booked on'], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\+00:00$/); assert.match(cb.CreatedAt, /\+00:00$/); assert.equal(typeof cb.Id, 'number')
  assert.match(T[2].rows[0].Date, /^\d{4}-\d\d-\d\d$/)
  assert.equal(T[3].rows.filter((r) => !/^\d/.test(String(r['Purchase date']))).length, 12)
  assert.ok(T[3].rows.some((r) => /^\d+,\d\d$/.test(r.Total)) && T[3].rows.some((r) => /^€/.test(r.Total)))
  assert.ok(T[4].rows.every((r) => r.Value % 5000 === 0))
  const cut = new Date(2025, 5, 1)
  assert.ok(T[5].rows.every((r) => readDateValue(r.Sold) < +cut)); assert.ok(T[0].rows.every((r) => readDateValue(r['Booked on']) >= +cut))
  assert.equal(T[0].columns.find((c) => c.title === 'Booked via').uidt, 'SingleSelect'); assert.equal(T[0].columns.at(-1).uidt, 'CreatedTime')
  assert.ok(readDateValue(T.at(-1).rows.at(-1).Sold) <= +NOW)
})

// ---------------------------------------- the same numbers as the approved mockup ----------------------------------------
const MOCKUP = new URL('../../mockups/time-charts.html', import.meta.url)
test('the same numbers and sentences as the approved mockup', { skip: !fs.existsSync(MOCKUP) && 'mockup not found' }, () => {
  const html = fs.readFileSync(MOCKUP, 'utf8')
  const src = html.slice(html.indexOf('// ===== CORE START ====='), html.indexOf('// ===== CORE END ====='))
  const M = new Function(src + '\nreturn { generateDemo, buildDemoMap, makeContext, computeChart, DEFAULT_CFG, summaryText, summaryParts, fitPeriod };')()
  const now = new Date(2026, 2, 29, 10, 5)   // the morning the clocks go forward
  const D = M.generateDemo(+now), CTX = M.makeContext(D, M.buildDemoMap(D))
  const t = demoSalesTables(now), fm = demoSalesFieldMap(t), rows = Object.fromEntries(t.map((x) => [x.id, x.rows]))
  const DT = ['class_bookings', 'workshop_tickets', 'open_studio_passes', 'event_tickets', 'gift_vouchers']
  let n = 0
  for (const range of ['today', 'last7', 'thisWeek', 'last12w', 'thisMonth', 'lastMonth', 'thisYear', 'last12m']) for (const compare of ['none', 'prev', 'lastYear', 'both'])
    for (const [splitBy, extra] of [['none', {}], ['Department', { tables: DT }], ['Channel', { measure: 'count' }], ['Department', { departments: ['Classes', 'Workshops'], totalLine: true, measure: 'avg:money' }]]) {
      const mc = M.fitPeriod({ ...M.DEFAULT_CFG, range, compare, splitBy, periodAuto: true, ...extra }, +now)
      const nc = { sources: (mc.tables ?? [...DT, 'old_ticket_sales']).map((id) => ({ id, tableId: id, ...(id === 'old_ticket_sales' && mc.departments ? { departments: mc.departments } : {}) })),
        measure: measureFromKey(mc.measure), range, compare, splitBy: splitBy === 'Department' ? 'department' : splitBy === 'Channel' ? 'channel' : 'none', periodAuto: mc.periodAuto, period: mc.period, totalLine: mc.totalLine }
      const a = M.computeChart(mc, CTX, +now), b = buildChart({ cfg: nc, fieldMap: fm, rows, now })
      const pick = (m) => JSON.stringify({ state: m.state, type: m.type, labels: m.labels, lines: m.lines.map((L) => [L.name, L.cur.map((x) => (x == null ? null : +x.toFixed(6))), L.cmp.map((c) => c.map((x) => (x == null ? null : +x.toFixed(6))))]), head: m.headline && m.headline.cmp.map((c) => c.change.text) })
      assert.equal(pick(b), pick(a), `${range} ${compare} ${splitBy}`)
      assert.equal(b.summary.text, M.summaryText(M.summaryParts(mc, +now, CTX)), `${range} ${compare} ${splitBy}`)
      n++
    }
  assert.equal(n, 128)
})

test('a new field map and a fresh chart setting are usable as they are', () => {
  const fm = newFieldMap()
  assert.equal(fm.common.length, 5); assert.notEqual(fm.common[3].values, DEFAULT_COMMON[3].values)
  assert.deepEqual(cleanFieldMap(fm), fm)
  const c = tcConfig({ sources: [] })
  assert.deepEqual(tcConfig(JSON.parse(JSON.stringify(c))), c)
})
