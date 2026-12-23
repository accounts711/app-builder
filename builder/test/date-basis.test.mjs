// Which date an element goes by, said on screen, and money in two currencies on the plain Number tile and bar chart.
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
useHooks('./ts-hooks.mjs')
const B = await import('../src/date-basis-core.ts')
const D = await import('../src/supersum-dates-core.ts')
const N = await import('../src/normalize-core.ts')
const E = await import('../src/elements.ts')
const T = await import('../src/timechart-core.ts')
const { layoutProblems } = await import('../../server/layout-check.mjs')

const FM = T.cleanFieldMap(undefined), block = (type, config, more) => ({ id: 'b', type, title: 'B', span: 6, config, ...more })
const page = (field) => ({ mode: 'page', field })
const say = (b, dated = true, fm = FM) => B.dateNote({ ...b, config: { dateNote: true, ...b.config } }, dated, fm)

test('nothing is said unless it is asked for; your own words win', () => {
  const b = block('grid', { dateScope: page('Class Date') })
  assert.equal(B.dateNote(b, true, FM), '')
  assert.equal(say(b), 'By the date in “Class Date”')
  assert.equal(B.dateNote({ ...b, config: { ...b.config, dateNote: ' Counted on the day of the class ' } }, false, FM), 'Counted on the day of the class')
  assert.equal(B.dateNote({ ...b, config: { ...b.config, dateNote: '  ' } }, true, FM), '')
  assert.equal(say(b, false), '', 'a list without dates goes by none')
})
test('each kind of element names its own date', () => {
  const fig = (id, more) => ({ id, name: id, tableId: 't', agg: 'sum', field: 'x', ...more })
  assert.equal(say(block('supersum', { dateScope: page('Order Date'), supersum: { mode: 'code', code: 'a + b', figures: [fig('a'), fig('b'), fig('unused', { dateField: 'Other' })] } })), 'By the date in “Order Date”')
  assert.equal(say(block('supersum', { dateScope: page('Order Date'), supersum: { mode: 'code', code: 'a / b', figures: [fig('a', { label: 'Sales' }), fig('b', { label: 'Places', dateField: 'Class Date' })] } })), 'By the date in “Order Date” (Sales) and the date in “Class Date” (Places)')
  assert.equal(say(block('summary', { dateScope: page('Day'), summary: { figures: [fig('a')], template: 'We took {a}.' } })), 'By the date in “Day”')
  assert.equal(say(block('calendar', { calendar: { mode: 'heat', sources: [], heat: { dateField: 'Day' } } }), false), 'By the date in “Day”')
  assert.equal(say(block('calendar', { calendar: { sources: [{ id: 's', startField: 'Class Date', label: 'Classes' }] } }), false), 'By the date in “Class Date”')
  assert.equal(say(block('timeline', { timeline: { startField: 'Start' } }), false), 'By the date in “Start”')
  assert.equal(say(block('timechart', { timechart: { sources: [{ id: 's', tableId: 't', dateField: 'Event Day' }] } }), false), 'By the date in “Event Day”')
  assert.equal(say(block('timechart', { dateScope: page('Day'), timechart: { sources: [{ id: 's', tableId: 't' }], measures: [{ id: 'm', agg: 'count' }] } })), 'By the date in “Day”')
  const map = T.cleanFieldMap({ common: [{ key: 'date', label: 'Sale date', kind: 'date' }], tables: [{ tableId: 't', cells: { date: { how: 'field', field: 'Paid On' } } }] })
  assert.equal(say(block('timechart', { timechart: { sources: [{ id: 's', tableId: 't' }] } }), false, map), 'By the date in “Paid On”')
  assert.equal(say(block('timechart', { timechart: { sources: [{ id: 's', tableId: 't' }], dateField: 'created' } }), false, map), 'By the day each row was added')
  assert.equal(say(block('text', { text: 'x' })), '')
})
test('a whole page at once keeps words already written, and new elements on a dated page say it', () => {
  const out = B.sayDates([block('grid', {}), block('supersum', { dateNote: 'Mine' }), block('text', { text: 'x' })])
  assert.deepEqual(out.map((b) => b.config.dateNote), [true, 'Mine', undefined])
  assert.equal(E.newBlock('grid', 't', true).config.dateNote, true); assert.equal(E.newBlock('grid', 't').config.dateNote, undefined)
})
test('damaged settings are refused on saving and repaired on import', () => {
  const lay = (config, dateRange) => ({ pages: [{ id: 'p', name: 'P', blocks: [block('grid', config)], ...(dateRange ? { dateRange } : {}) }] })
  assert.deepEqual(layoutProblems(lay({ dateNote: true }, { enabled: true, note: 'x' })), []); assert.deepEqual(layoutProblems(lay({ dateNote: 'By class day' })), [])
  const bad = lay({ dateNote: 3 }, { enabled: true, note: ['x'] })
  assert.equal(layoutProblems(bad).length, 2); assert.match(layoutProblems(bad).join(), /dateRange\.note/); assert.match(layoutProblems(bad).join(), /dateNote/)
  assert.deepEqual(layoutProblems(N.repairLayout(bad).layout), []); assert.equal(N.normalizeBlock(bad.pages[0].blocks[0]).config.dateNote, undefined)
})
test('euros and pounds are never added on a Number tile or in a bar', () => {
  const rows = [{ Amount: 10, Currency: 'EUR' }, { Amount: 5, Currency: 'GBP' }], auto = { format: 'currency', currency: 'auto' }
  assert.equal(D.rowsCurrency(undefined, 'sum', 'Amount', rows), undefined); assert.equal(D.rowsCurrency({ format: 'currency' }, 'sum', 'Amount', rows), undefined, 'as saved before')
  assert.match(D.rowsCurrency(auto, 'sum', 'Amount', rows).mixed, /€ and £/)
  assert.equal(D.rowsCurrency(auto, 'sum', 'Amount', rows.slice(1)).sign, '£'); assert.equal(D.rowsCurrency(auto, 'count', undefined, rows), undefined)
  // the editor is warned about a sum that has no currency chosen
  assert.match(D.rowsWarning(undefined, 'sum', 'Amount', [rows]), /€ and £/); assert.equal(D.rowsWarning(auto, 'sum', 'Amount', [rows]), undefined)
  assert.equal(D.rowsWarning(undefined, 'sum', 'Amount', rows.map((r) => [r])), undefined, 'a bar for each currency adds nothing together')
  assert.equal(D.rowsWarning(undefined, 'count', undefined, [rows]), undefined)
})
