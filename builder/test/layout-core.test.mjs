import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRESETS, applyStyle, boxLook, duplicate, groupOf, hasStyle, isSystemField, membersOf, moveGroup, place, presetOf, removeItem, resolve } from '../src/layout-core.ts'

const f = (id, x, y, w = 6, h = 1, more = {}) => ({ id, kind: 'field', field: id, x, y, w, h, ...more })
const g = (id, x, y, w, h, more = {}) => ({ id, kind: 'group', label: 'Box', x, y, w, h, ...more })
const at = (items, id) => items.find((i) => i.id === id)

test('moving an element pushes what it overlaps down, as before', () => {
  const items = [f('a', 0, 0), f('b', 0, 1), f('c', 6, 0)]
  const out = resolve(items.map((i) => (i.id === 'b' ? { ...i, y: 0 } : i)), 'b')
  assert.deepEqual([at(out, 'b').y, at(out, 'a').y, at(out, 'c').y], [0, 1, 0])
})

const fm = (id, x, y, gid, w = 6, h = 1) => f(id, x, y, w, h, { group: gid })

test('an element joins the box it is dropped in and leaves it when dragged out', () => {
  let items = [g('G', 0, 0, 12, 3), f('a', 0, 5)]
  items = place(items.map((i) => (i.id === 'a' ? { ...i, y: 0 } : i)), 'a')          // dropped on the title row
  assert.equal(at(items, 'a').group, 'G')
  assert.equal(at(items, 'a').y, 1, 'just below the title')
  items = place(items.map((i) => (i.id === 'a' ? { ...i, y: 6 } : i)), 'a')          // dragged out
  assert.equal(at(items, 'a').group, undefined)
  assert.deepEqual(membersOf(at(items, 'G'), items), [])
  // arrow keys (title row does not count): stepping up out of the top of a box
  const up = place([g('G', 0, 1, 12, 2), fm('e', 0, 1, 'G')], 'e', false)
  assert.equal(at(up, 'e').group, undefined)
  const r = resolve(up, 'e')
  assert.equal(at(r, 'e').y, 1)
  assert.equal(at(r, 'G').y, 2, 'the box makes way below it')
})

test('a full box grows instead of pushing its elements out', () => {
  // review case: titled G (rows 0-2) with a, b; a new field n dropped at row 1
  const items = [g('G', 0, 0, 12, 3), fm('a', 0, 1, 'G'), fm('b', 0, 2, 'G'), f('z', 0, 3), fm('n', 0, 1, 'G')]
  const out = resolve(items, 'n')
  assert.deepEqual(['n', 'a', 'b'].map((k) => at(out, k).y), [1, 2, 3])
  assert.equal(at(out, 'G').h, 4)
  assert.equal(at(out, 'b').group, 'G')
  assert.equal(at(out, 'z').y, 4, 'whatever was below the box moves down')
})

test('a box pushed by another keeps its own elements (and no strangers)', () => {
  // review case: G (y0 h2), H (y2 h2) with m at y3, loose L at y4 h2; G resized to h4
  const items = [g('G', 0, 0, 12, 4, { hideLabel: true }), g('H', 0, 2, 12, 2), fm('m', 0, 3, 'H'), f('L', 0, 4, 12, 2)]
  const out = resolve(items, 'G')
  assert.equal(at(out, 'H').y, 4)
  assert.equal(at(out, 'm').y, 5, 'm moved with H')
  assert.ok(at(out, 'L').y >= 6, 'L made way for H')
  assert.deepEqual(membersOf(at(out, 'H'), out).map((x) => x.id), ['m'])
})

test('dragging a box over loose elements pushes them; it never swallows them', () => {
  // review case: loose L1 (y0), L2 (y1); titled G (y3 h3) with m (y4); G dragged to y0
  const base = [f('L1', 0, 0, 12), f('L2', 0, 1, 12), g('G', 0, 3, 12, 3), fm('m', 0, 4, 'G')]
  const out = resolve(moveGroup(base, 'G', 0, 0), 'G')
  assert.deepEqual([at(out, 'G').y, at(out, 'm').y], [0, 1])
  assert.ok(at(out, 'L1').y >= 3 && at(out, 'L2').y >= 4)
  assert.deepEqual(membersOf(at(out, 'G'), out).map((x) => x.id), ['m'])
})

test('giving a box a title makes room for it; removing a box keeps its elements', () => {
  const items = [g('G', 0, 0, 12, 2, { hideLabel: true }), fm('a', 0, 0, 'G'), fm('b', 0, 1, 'G')]
  const titled = resolve(items.map((i) => (i.id === 'G' ? { ...i, hideLabel: undefined } : i)), 'G')
  assert.deepEqual([at(titled, 'a').y, at(titled, 'b').y, at(titled, 'G').h], [1, 2, 3])
  const gone = removeItem(titled, 'G')
  assert.equal(gone.length, 2)
  assert.ok(gone.every((i) => i.group === undefined))
})

test('an element in a narrower box is kept within its columns', () => {
  const out = resolve([g('G', 0, 0, 6, 2), fm('a', 4, 1, 'G', 6)], 'G')
  assert.deepEqual([at(out, 'a').x, at(out, 'a').w], [0, 6])
  const narrow = resolve([g('G', 0, 0, 4, 2), fm('a', 2, 1, 'G', 6)], 'G')
  assert.deepEqual([at(narrow, 'a').x, at(narrow, 'a').w], [0, 4])
})

test('duplicating copies design elements (a box with its texts), never fields, and pushes what is below', () => {
  let n = 0
  const id = () => 'n' + n++
  const items = [g('G', 0, 0, 12, 2), { id: 't', kind: 'text', text: 'hi', x: 0, y: 1, w: 6, h: 1, group: 'G' }, fm('a', 6, 1, 'G'), f('F', 0, 2, 12)]
  const r = duplicate(items, 'G', id)
  const copy = at(r.items, r.id)
  assert.equal(copy.y, 2)
  const inside = membersOf(copy, r.items)
  assert.deepEqual(inside.map((i) => i.kind), ['text'])
  assert.equal(inside[0].y, 3)
  assert.ok(at(r.items, 'F').y >= 4, 'the field below is not captured by the copy')
  assert.equal(groupOf(at(r.items, 'F'), r.items), undefined)
  assert.equal(duplicate(items, 'a', id).id, undefined)
})

test('looks: presets replace every style field; classes and colours for the popup', () => {
  const it = f('a', 0, 0, 6, 1, { color: '#dc2626', bold: true })
  const card = applyStyle(it, PRESETS.find((p) => p.id === 'card').style)
  assert.equal(card.color, undefined)
  assert.equal(card.bold, undefined)
  assert.equal(presetOf(card), 'card')
  assert.equal(presetOf(it), undefined)
  assert.equal(presetOf(f('b', 0, 0)), 'plain')
  assert.equal(hasStyle(f('b', 0, 0, 6, 1, { size: 'large' })), false)
  // what the old editor saved for unstyled text counts as unstyled
  const old = { id: 't', kind: 'text', text: 'x', align: 'left', bold: false, size: 'normal', x: 0, y: 0, w: 12, h: 1 }
  assert.equal(hasStyle(old), false)
  assert.equal(presetOf(old), 'plain')
  assert.match(boxLook({ ...old, valign: 'top' }).className, /va-top/)
  const look = boxLook({ ...card, accent: '#7c3aed', frame: 'accent', labelCaps: true, align: 'center', valign: 'center', size: 'xl', italic: true, fill: 'url(x)' })
  assert.match(look.className, /fr-accent/)
  assert.match(look.className, /caps/)
  assert.match(look.className, /al-center/)
  assert.match(look.className, /va-center/)
  assert.match(look.className, /sz-xl/)
  assert.equal(look.style['--accent-c'], '#7c3aed')
  assert.equal(look.style['--fill'], undefined, 'only colour codes are used')
  assert.match(boxLook(g('G', 0, 0, 12, 2)).className, /fr-card/, 'groups are cards unless set otherwise')
  assert.equal(boxLook(f('x', 0, 0)).className, '')
})

test("NocoDB's own columns go under More fields", () => {
  for (const t of ['Id', 'nc_order', '__nc_deleted', 'nc_row_meta', 'nc_created_by']) assert.equal(isSystemField(t), true, t)
  assert.equal(isSystemField('CreatedAt', 'CreatedTime'), false)
  assert.equal(isSystemField('Booking Name', 'SingleLineText'), false)
})
