import test from 'node:test'
import assert from 'node:assert/strict'
import { acrossOf, cardFields, linesOf, peopleFields, wordsOf } from '../src/card-core.ts'
import { gridFields } from '../src/grid-fields.ts'
import { headingFields, headingText } from '../src/heading-core.ts'
import { neededFields } from '../src/related-core.ts'
import { defaultSel, singleDay } from '../src/daterange-core.ts'
import { normalizeBlock } from '../src/normalize-core.ts'
import { layoutProblems } from '../../server/layout-check.mjs'

const cols = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Name', uidt: 'SingleLineText' }, { title: 'Price', uidt: 'Decimal' }, { title: 'At', uidt: 'SingleLineText' }, { title: 'Note', uidt: 'LongText' }, { title: 'Pic', uidt: 'Attachment' }, { title: 'Extra', uidt: 'LongText' }]
const rows = [{ Id: 1, Name: 'Ann', Price: 5, At: '14:30' }, { Id: 2, Name: 'Bob', Price: '7.5', At: '9:05' }]

test('card lines: one per row, and a line with nothing to say goes', () => {
  assert.deepEqual(linesOf('{Name}\n{Note}\n\nPaid €{sum:Price|money}', '', rows, cols), ['Ann', 'Paid €12.50'])
  assert.deepEqual(linesOf(undefined, '', rows, cols), []); assert.deepEqual(linesOf(7, '', rows, cols), [])
  assert.equal(wordsOf('', '', rows, cols, 'x'), 'x'); assert.equal(wordsOf('{Note}', '', rows, cols, 'x'), 'x')
})
test('money and 12-hour times in words', () => {
  assert.equal(headingText('{Price|money}', '', rows, cols), '5.00')
  assert.equal(headingText('{At|time12}', '', rows, cols), '2:30 PM'); assert.equal(headingText('{earliest:At|time12}', '', rows, cols), '9:05 AM'); assert.equal(headingText('{At|time}', '', rows, cols), '14:30')
  assert.equal(headingText('{At|time12}', '', [{ At: '00:10' }], cols), '12:10 AM'); assert.equal(headingText('{At|time12}', '', [{ At: '12:00' }], cols), '12:00 PM')
  assert.deepEqual(headingFields('{At|time12} {sum:Price|money}'), ['At', 'Price'])
})
test('the fields cards and people read are asked for', () => {
  const cards = { photo: 'Pic', title: '{Name}', lines: '{Note}', pill: 'At', groupNote: '{sum:Price}' }
  assert.deepEqual(cardFields(cards).sort(), ['At', 'Name', 'Note', 'Pic', 'Price'])
  const got = gridFields({ id: 'a', type: 'grid', config: { columns: [{ field: 'Name' }], cards } }, cols)
  assert.ok(got.includes('Note') && got.includes('Pic') && !got.includes('Extra'))
  assert.deepEqual(peopleFields({ title: '{Name}', side: '{Price}', notes: ['Note'] }), ['Name', 'Price', 'Note'])
  assert.ok(neededFields({ paths: [], fields: ['Name'], people: { side: '{Price}' } }, cols).includes('Price'))
})
test('cards side by side stay within 1 to 4', () => { assert.deepEqual([undefined, 0, 3, 9, 'x'].map(acrossOf), [1, 1, 3, 4, 1]) })
test('one day at a time opens on today, and knows a single day', () => {
  assert.deepEqual(defaultSel({ enabled: true, look: 'day', default: 'last12w' }), { range: 'today' })
  assert.equal(singleDay({ range: 'custom', from: '2030-01-02', to: '2030-01-02' }, Date.now()), '2030-01-02'); assert.equal(singleDay({ range: 'custom', from: '2030-01-02', to: '2030-01-03' }, Date.now()), undefined); assert.equal(singleDay({ range: 'last7' }, Date.now()), undefined)
})
test('damaged card settings are refused by the server and dropped on screen', () => {
  const block = (config) => ({ id: 'x', type: 'grid', title: 'T', span: 12, config }), said = (config) => layoutProblems({ pages: [{ id: 'p', name: 'P', blocks: [block(config)] }] })
  assert.equal(said({ cards: { title: '{Name}', across: 2 } }).length, 0); assert.equal(said({ cards: [] }).length, 1); assert.equal(said({ cards: { lines: 5 } }).length, 1); assert.equal(said({ headLead: 4 }).length, 1)
  assert.equal(normalizeBlock(block({ cards: 'yes' })).config.cards, undefined); assert.equal(normalizeBlock(block({ cards: { title: 'A', lines: 5 } })).config.cards.lines, undefined)
  assert.equal(normalizeBlock({ ...block({ related: { paths: [], fields: [], people: 'x' } }), type: 'relatedlist' }).config.related.people, undefined)
})
