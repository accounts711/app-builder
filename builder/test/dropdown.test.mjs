// Finding a choice in a dropdown by typing.
import test from 'node:test'
import assert from 'node:assert/strict'
import { findChoices, hitOf } from '../src/dropdown-core.ts'

const list = (...labels) => labels.map((label) => ({ value: label, label }))
const found = (labels, q) => findChoices(list(...labels), q).map((o) => o.label)

test('nothing typed: every choice, in its own order', () => {
  assert.deepEqual(found(['Ready', 'Firing', 'To make'], ''), ['Ready', 'Firing', 'To make'])
  assert.deepEqual(found(['Ready', 'Firing'], '   '), ['Ready', 'Firing'])
})

test('capitals and accents do not matter, either way round', () => {
  assert.deepEqual(found(['Aoife', 'Seán', 'Niamh'], 'SEAN'), ['Seán'])
  assert.deepEqual(found(['Sean', 'Niamh'], 'seán'), ['Sean'])
})

test('what starts with it comes first, then a word that does, then the rest', () => {
  assert.deepEqual(found(['Matt glaze', 'Unglazed', 'Glaze lab'], 'gl'), ['Glaze lab', 'Matt glaze', 'Unglazed'])
})

test('every typed word must be there, in any order', () => {
  assert.deepEqual(found(['Raku weekend', 'Raku evening', 'Weekend class'], 'week raku'), ['Raku weekend'])
  assert.deepEqual(found(['Ready'], 'zzz'), [])
})

test('signs that mean something in a pattern are only signs', () => {
  assert.deepEqual(found(['Mug (large)', 'Mug'], '(l'), ['Mug (large)'])
  assert.deepEqual(found(['A.B', 'AxB'], 'a.b'), ['A.B'])
})

test('the part that matched is marked in the label as written', () => {
  const [a, b] = hitOf('Órla Seán', 'sean')
  assert.equal('Órla Seán'.slice(a, b), 'Seán')
  assert.equal(hitOf('Raku weekend', 'week raku'), undefined)
  assert.equal(hitOf('Ready', ''), undefined)
})
