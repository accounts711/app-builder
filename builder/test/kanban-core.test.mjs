// Kanban lanes (order, hidden, empties) and the colours select choices get. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_LANE, allLanes, laneOrder, laneValue, moveItem, sectionOrder, setHidden, toggled } from '../src/kanban-core.ts'
import { hexToRgb, luminance, soft, solid, textOn, toHex } from '../src/select-colors.ts'

const options = ['Painted', 'Glazed', 'In Kiln', 'Ready']

test('lanes: the saved order first, then the remaining choices, then values only seen in rows', () => {
  assert.deepEqual(laneOrder(['Ready', 'Painted'], options), options) // no saved order: the choices as NocoDB lists them
  assert.deepEqual(laneOrder(['Ready', 'Painted'], options, ['In Kiln', 'Painted']), ['In Kiln', 'Painted', 'Glazed', 'Ready'])
  assert.deepEqual(laneOrder(['Ready', 'Odd one', 'Painted'], options), [...options, 'Odd one']) // a value that is not a choice comes after
  assert.deepEqual(laneOrder(['B', 'A', 'C'], [], ['C']), ['C', 'B', 'A']) // a text field: order of appearance, saved order still wins
})

test('lanes: every choice shows even with no cards, hidden ones are left out, the empty lane shows when rows have nothing', () => {
  assert.deepEqual(laneOrder([], options), options)
  assert.deepEqual(laneOrder(['Painted'], options, [], ['Glazed', 'Ready']), ['Painted', 'In Kiln'])
  assert.deepEqual(laneOrder([EMPTY_LANE, 'Painted'], options), [...options, EMPTY_LANE])
  assert.deepEqual(laneOrder(['Painted'], options, [EMPTY_LANE, 'Ready']), ['Ready', 'Painted', 'Glazed', 'In Kiln']) // no empty rows: no empty lane
  assert.deepEqual(laneOrder(['Painted'], options, ['Gone']), options) // a saved lane whose choice was renamed and has no cards is skipped
  assert.deepEqual(laneOrder(['Painted'], options, ['Painted', 'Painted']), options) // no repeats
})

test('dropping on a lane saves its name; the empty lane clears the field', () => {
  assert.equal(laneValue('Ready'), 'Ready')
  assert.equal(laneValue(EMPTY_LANE), null)
})

test('the inspector lists every lane, hidden or not, and can move and hide them', () => {
  assert.deepEqual(allLanes(options, ['Ready']), ['Ready', 'Painted', 'Glazed', 'In Kiln'])
  assert.deepEqual(allLanes(options, ['Gone', 'Ready'], ['Odd']), ['Ready', 'Painted', 'Glazed', 'In Kiln', 'Odd'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 1), ['a', 'b', 'c']) // already last
  assert.deepEqual(moveItem(['a', 'b', 'c'], 0, -1), ['a', 'b', 'c'])
  assert.deepEqual(setHidden([], 'Ready', true), ['Ready'])
  assert.deepEqual(setHidden(['Ready', 'Glazed'], 'Ready', false), ['Glazed'])
  assert.deepEqual(setHidden(['Ready'], 'Ready', true), ['Ready'])
  assert.deepEqual([...toggled(new Set(['a']), 'b')], ['a', 'b'])
  assert.deepEqual([...toggled(new Set(['a', 'b']), 'a')], ['b'])
})

test('grouped sections: choices in their order, other values as they come, the empty group last', () => {
  assert.deepEqual(sectionOrder([EMPTY_LANE, 'Ready', 'Odd', 'Painted'], options), ['Painted', 'Ready', 'Odd', EMPTY_LANE])
  assert.deepEqual(sectionOrder(['10:00', '09:00']), ['10:00', '09:00']) // no choices: order of appearance
  assert.deepEqual(sectionOrder([]), [])
})

test('select colours: hex is read in its three shapes, and the text colour follows the brightness', () => {
  assert.deepEqual(hexToRgb('#FFA374'), { r: 255, g: 163, b: 116 })
  assert.deepEqual(hexToRgb('ffa374ff'), { r: 255, g: 163, b: 116 }) // 8 digits: the alpha is dropped
  assert.deepEqual(hexToRgb('#fff'), { r: 255, g: 255, b: 255 })
  assert.equal(hexToRgb('red'), undefined)
  assert.equal(hexToRgb(''), undefined)
  assert.equal(hexToRgb(undefined), undefined)
  assert.equal(toHex({ r: 255, g: 163, b: 116 }), '#ffa374')
  assert.ok(luminance({ r: 255, g: 255, b: 255 }) > 0.99 && luminance({ r: 0, g: 0, b: 0 }) === 0)
  assert.equal(textOn('#FFA374'), '#000') // apricot: dark text
  assert.equal(textOn('#EF4444'), '#fff') // red: white text
  assert.equal(textOn('#1F4FD1'), '#fff') // cobalt
  assert.equal(textOn('#22C55E'), '#000') // green reads best with dark text
  assert.equal(textOn('nope'), '#000')
})

test('select colours: a solid badge and a soft tint, nothing for a missing colour', () => {
  assert.deepEqual(solid('#EF4444'), { bg: '#ef4444', fg: '#fff' })
  assert.equal(solid(undefined), undefined)
  const s = soft('#3D74F0')
  assert.ok(s.bg.includes('#3d74f0') && s.bg.includes('var(--panel)'))
  assert.ok(s.fg.includes('#3d74f0') && s.fg.includes('var(--ink)'))
  assert.equal(soft('not a colour'), undefined)
})
