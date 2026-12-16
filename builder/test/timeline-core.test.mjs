// The timeline element's layout rules: the days shown, bars clipped to them, packing into lanes, grouping and colours.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_COLOR, EMPTY_GROUP, buildEntries, clipToWindow, colorOf, dayKey, layoutRows, packLanes, parseDay, pct, rangeLabel, textOn, titleOf, tooltipOf, windowFor,
} from '../src/timeline-core.ts'

const WED = new Date(2026, 11, 16, 14, 30)   // Wednesday 16 Dec 2026, mid-afternoon
const cols = [
  { title: 'Id', uidt: 'ID', pk: true },
  { title: 'Name', uidt: 'SingleLineText' }, { title: 'Role', uidt: 'SingleSelect', options: ['Studio', 'Shop'], colors: { Studio: '#cfdffe', Shop: '#ffdce5' } },
  { title: 'Team', uidt: 'SingleLineText' }, { title: 'From', uidt: 'Date' }, { title: 'To', uidt: 'Date' },
]
const cfg = { startField: 'From', endField: 'To', titleField: 'Name', colorField: 'Role' }
const rows = [
  { Id: 1, Name: 'Ana', Role: 'Studio', Team: 'A', From: '2026-12-14', To: '2026-12-18' },   // Mon–Fri this week
  { Id: 2, Name: 'Ben', Role: 'Shop', Team: 'A', From: '2026-12-16', To: '2026-12-16' },     // one day, overlaps Ana
  { Id: 3, Name: 'Cal', Role: 'Studio', Team: 'B', From: '2026-12-10', To: '2026-12-15' },   // starts before the week
  { Id: 4, Name: 'Dee', Team: 'B', From: '2026-12-19', To: '2027-01-02' },                   // runs past the week
  { Id: 5, Name: 'Eve', Team: 'A', From: '2026-12-21' },                                     // next week, no end
  { Id: 6, Name: 'Fay', Team: 'A', From: null, To: '2026-12-16' },                           // no start: left out
  { Id: 7, Name: 'Gus', Team: 'A', From: '2026-12-17', To: '2026-12-15' },                   // end before start: one day
]

test('dates: plain days stay local days, date-times fall on their day, junk is ignored', () => {
  assert.equal(dayKey(parseDay('2026-12-16')), '2026-12-16')
  assert.equal(dayKey(parseDay('2026-12-16 23:15:00')), '2026-12-16')
  assert.equal(dayKey(parseDay(new Date(2026, 11, 16, 9).toISOString())), '2026-12-16')
  assert.equal(parseDay(''), undefined); assert.equal(parseDay(null), undefined); assert.equal(parseDay('soon'), undefined)
})

test('the window starts on the week start of today and moves a whole window at a time', () => {
  const w = windowFor({}, WED)
  assert.equal(dayKey(w.from), '2026-12-14'); assert.equal(dayKey(w.to), '2026-12-20'); assert.equal(w.days.length, 7)   // Monday by default
  assert.equal(dayKey(windowFor({ weekStart: 0 }, WED).from), '2026-12-13')                                                // Sunday start
  const two = windowFor({ days: 14 }, WED, 14)
  assert.equal(dayKey(two.from), '2026-12-28'); assert.equal(dayKey(two.to), '2027-01-10'); assert.equal(two.days.length, 14)
  assert.equal(dayKey(windowFor({ days: 7 }, WED, -7).from), '2026-12-07')
  assert.equal(windowFor({ days: 30 }, WED).days.length, 30)
  assert.equal(windowFor(undefined, WED).days.length, 7)                                                                   // older apps with no settings
})

test('the window label reads naturally across months and years', () => {
  assert.equal(rangeLabel(new Date(2026, 11, 14), new Date(2026, 11, 20)), '14 – 20 Dec 2026')
  assert.equal(rangeLabel(new Date(2026, 10, 30), new Date(2026, 11, 6)), '30 Nov – 6 Dec 2026')
  assert.equal(rangeLabel(new Date(2026, 11, 28), new Date(2027, 0, 3)), '28 Dec 2026 – 3 Jan 2027')
  assert.equal(rangeLabel(new Date(2026, 11, 16), new Date(2026, 11, 16)), '16 Dec 2026')
})

test('records without a start are left out and counted; an end before the start becomes a one-day bar', () => {
  const { entries, skipped } = buildEntries(cfg, rows, cols)
  assert.equal(skipped, 1)
  assert.deepEqual(entries.map((e) => e.key), ['1', '2', '3', '4', '5', '7'])
  const gus = entries.find((e) => e.title === 'Gus')
  assert.equal(dayKey(gus.start), '2026-12-17'); assert.equal(dayKey(gus.end), '2026-12-17')
  const eve = entries.find((e) => e.title === 'Eve')
  assert.equal(dayKey(eve.end), '2026-12-21')                                          // no end field value: same day
  assert.equal(buildEntries({}, rows, cols).skipped, rows.length)                       // no start field chosen yet
  assert.equal(buildEntries({ startField: 'From' }, rows, []).entries[0].key, 'i0')     // no id column: position is the key
  assert.equal(tooltipOf(entries[0]), 'Ana\n14 – 18 Dec 2026')
})

test('bars are clipped to the window and placed in percent', () => {
  const w = windowFor({}, WED)
  const { entries } = buildEntries(cfg, rows, cols)
  const by = Object.fromEntries(entries.map((e) => [e.title, clipToWindow(e, w)]))
  const p = (k) => pct(k, 7)
  assert.equal(p(1), 14.29); assert.equal(p(7), 100)
  assert.deepEqual([by.Ana.left, by.Ana.width, by.Ana.clipLeft, by.Ana.clipRight], [0, p(5), false, false])          // Mon–Fri = 5 of 7 days
  assert.deepEqual([by.Ben.left, by.Ben.width], [p(2), p(1)])                                                          // Wednesday only
  assert.deepEqual([by.Cal.left, by.Cal.width, by.Cal.clipLeft, by.Cal.clipRight], [0, p(2), true, false])             // started before: Mon–Tue shown
  assert.deepEqual([by.Dee.left, by.Dee.width, by.Dee.clipLeft, by.Dee.clipRight], [p(5), p(2), false, true])          // carries on past Sunday
  assert.equal(by.Eve, undefined)                                                                                          // next week: not in this window
  assert.ok(clipToWindow(entries.find((e) => e.title === 'Eve'), windowFor({}, WED, 7)))
})

test('bars that overlap go in separate lanes; bars that do not share a lane', () => {
  const w = windowFor({}, WED)
  const { entries } = buildEntries(cfg, rows, cols)
  const lanes = packLanes(entries.map((e) => clipToWindow(e, w)).filter(Boolean))
  assert.equal(lanes.length, 2)
  assert.deepEqual(lanes[0].map((b) => b.entry.title), ['Cal', 'Ben', 'Gus', 'Dee'])   // Cal ends Tue, so Wed, Thu and Sat–Sun fit after it
  assert.deepEqual(lanes[1].map((b) => b.entry.title), ['Ana'])                        // Mon–Fri overlaps Cal, so it needs a lane of its own
  // two bars that touch (Cal ends Tue, a bar starting Tue) must not share a lane
  const touching = packLanes([clipToWindow(entries[2], w), clipToWindow({ ...entries[1], start: new Date(2026, 11, 15), end: new Date(2026, 11, 15) }, w)])
  assert.equal(touching.length, 2)
  assert.deepEqual(packLanes([]), [])
})

test('rows: one per group in order with the empty group last, or a single unlabelled row', () => {
  const w = windowFor({}, WED)
  const grouped = buildEntries({ ...cfg, groupField: 'Team' }, [...rows, { Id: 8, Name: 'Hal', From: '2026-12-15' }], cols)
  const out = layoutRows(grouped.entries, w, true)
  assert.deepEqual(out.map((r) => r.label), ['A', 'B', EMPTY_GROUP])
  assert.deepEqual(out[0].lanes.map((l) => l.map((b) => b.entry.title)), [['Ana'], ['Ben', 'Gus']])
  assert.deepEqual(out[1].lanes.map((l) => l.map((b) => b.entry.title)), [['Cal', 'Dee']])
  const flat = layoutRows(grouped.entries, w, false)
  assert.equal(flat.length, 1); assert.equal(flat[0].label, '')
  assert.deepEqual(layoutRows([], w, true), []); assert.deepEqual(layoutRows([], w, false), [])
})

test('colour: the choice colour from NocoDB, else the fixed colour, else the interface colour', () => {
  assert.equal(colorOf(cfg, rows[0], cols), '#cfdffe')
  assert.equal(colorOf(cfg, rows[3], cols), DEFAULT_COLOR)                               // Dee has no Role
  assert.equal(colorOf({ ...cfg, color: '#16a34a' }, rows[3], cols), '#16a34a')
  assert.equal(colorOf({ color: 'tomato' }, rows[0], cols), 'tomato')
  assert.equal(colorOf({ color: 'url(x)' }, rows[0], cols), DEFAULT_COLOR)               // only real colours reach a style
  assert.equal(colorOf({ colorField: 'Role' }, rows[0], []), DEFAULT_COLOR)              // column not loaded yet
  assert.equal(colorOf(undefined, rows[0], cols), DEFAULT_COLOR)
  assert.equal(textOn('#cfdffe'), '#111827'); assert.equal(textOn('#1d4ed8'), '#fff'); assert.equal(textOn('#fff'), '#111827'); assert.equal(textOn(DEFAULT_COLOR), '#fff')
})

test('titles: the template wins, then the title field, then the first text field', () => {
  const row = { Id: 9, Name: 'Ivy', Role: 'Shop', Team: 'C' }
  assert.equal(titleOf({ titleField: 'Name', titleTemplate: '{Name} · {Role}' }, row, cols), 'Ivy · Shop')
  assert.equal(titleOf({ titleField: 'Team' }, row, cols), 'C')
  assert.equal(titleOf({}, row, cols), 'Ivy')
  assert.equal(titleOf({ titleField: 'Missing' }, row, cols), 'Ivy')                    // falls back when the field is empty
  assert.equal(titleOf({}, { Id: 1 }, cols), 'Untitled')
  assert.equal(titleOf({ titleField: 'Link' }, { Link: [{ title: 'Kiln 2' }] }, cols), 'Kiln 2')
})
