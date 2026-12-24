// A record on a tablet: choices side by side, narrow layouts, pinned buttons.
import test from 'node:test'
import assert from 'node:assert/strict'
import { oneColumn, pinnedButtons, roomForChoices, segmentsOf } from '../src/record-touch-core.ts'

const status = { title: 'Status', uidt: 'SingleSelect', options: ['To make', 'Firing', 'Ready', 'Collected'] }
const at = (id, x, y, w, h, more = {}) => ({ id, kind: 'field', field: id, x, y, w, h, ...more })
const spot = (items) => Object.fromEntries(items.map((i) => [i.id, [i.x, i.y, i.w, i.h]]))

test('choices side by side: a few short ones only', () => {
  assert.deepEqual(segmentsOf(status, 'Firing'), status.options)
  assert.deepEqual(segmentsOf(status, null), status.options)
  assert.equal(segmentsOf(status, 'Lost'), undefined)   // not a choice any more: it must stay readable
  assert.equal(segmentsOf({ ...status, options: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'a'), undefined)
  assert.equal(segmentsOf({ ...status, options: ['Waiting for collection', 'No'] }, 'No'), undefined)
  assert.equal(segmentsOf({ ...status, options: ['Only one'] }, null), undefined)
  assert.equal(segmentsOf({ ...status, uidt: 'MultiSelect' }, null), undefined)
  assert.equal(segmentsOf(undefined, 'x'), undefined)
})

test('pinned buttons: never one the layout places, never one kept out of the record', () => {
  const acts = [{ id: 'a' }, { id: 'b' }, { id: 'c', inRecord: false }]
  const ids = (l) => pinnedButtons(l, acts).map((a) => a.id)
  assert.deepEqual(ids(undefined), ['a', 'b'])
  assert.deepEqual(ids({ headerButtons: false }), ['a', 'b'])                                                  // the simple list
  assert.deepEqual(ids({ items: [{ id: '1', kind: 'button', buttonId: 'a', x: 0, y: 0, w: 6, h: 1 }] }), ['b'])
  assert.deepEqual(ids({ headerButtons: false, items: [at('t', 0, 0, 12, 1)] }), [])                           // as in the popup today
  assert.deepEqual(pinnedButtons(undefined, undefined), [])
})

test('one column: reading order, groups keep their elements, spacers go', () => {
  const items = [at('b', 6, 0, 6, 1), at('a', 0, 0, 6, 4), at('gap', 0, 4, 12, 1, { kind: 'spacer' }),
    at('m2', 6, 6, 6, 1, { group: 'g' }), { id: 'g', kind: 'group', label: 'Box', x: 0, y: 5, w: 12, h: 2 }, at('m1', 0, 6, 6, 1, { group: 'g' }), at('z', 0, 7, 12, 1)]
  const r = oneColumn(items)
  assert.deepEqual(r.map((i) => i.id), ['a', 'b', 'g', 'm1', 'm2', 'z'])
  assert.deepEqual(spot(r), { a: [0, 0, 12, 1], b: [0, 1, 12, 1], g: [0, 2, 12, 3], m1: [0, 3, 12, 1], m2: [0, 4, 12, 1], z: [0, 5, 12, 1] })
})

test('one column: a group without a title, and an empty one', () => {
  assert.deepEqual(spot(oneColumn([{ id: 'g', kind: 'group', x: 0, y: 0, w: 6, h: 2 }, at('m', 0, 0, 6, 1, { group: 'g' }), { id: 'e', kind: 'group', x: 6, y: 0, w: 6, h: 2 }])),
    { g: [0, 0, 12, 1], m: [0, 0, 12, 1], e: [0, 1, 12, 1] })
})

test('room for choices: a narrow dropdown gets its own row and pushes the rest down', () => {
  const items = [at('t', 0, 0, 12, 1), at('s', 0, 1, 4, 1), at('n', 4, 1, 4, 1), at('d', 8, 1, 4, 1), at('p', 0, 2, 12, 5)]
  assert.deepEqual(spot(roomForChoices(items, (i) => i.id === 's')), { t: [0, 0, 12, 1], s: [0, 1, 12, 1], n: [0, 2, 6, 1], d: [6, 2, 6, 1], p: [0, 3, 12, 5] })
  assert.equal(roomForChoices(items, () => false), items)
})

test('room for choices: alone in its row it only widens; beside a tall picture it stays put', () => {
  assert.deepEqual(spot(roomForChoices([at('s', 0, 0, 4, 1), at('p', 0, 1, 12, 1)], (i) => i.id === 's')), { s: [0, 0, 12, 1], p: [0, 1, 12, 1] })
  const beside = [at('p', 0, 0, 8, 4), at('s', 8, 1, 4, 1)]
  assert.deepEqual(roomForChoices(beside, (i) => i.id === 's'), beside)
})
