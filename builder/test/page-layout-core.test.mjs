// Page layout by drag and drop: rows as the browser draws them, and dropping an element beside, above or below another.
import test from 'node:test'
import assert from 'node:assert/strict'
import { rowsOf, dropBlock, sideAt, moveBlock, removeBlock, gridColumnOf } from '../src/page-layout-core.ts'

const B = (spec) => spec.split(' ').map((s) => { const [id, span] = s.split(':'); return { id, span: +span } })
const show = (bs) => rowsOf(bs).map((r) => r.map((id) => `${id}:${bs.find((b) => b.id === id).span}`).join(' ')).join(' | ')

test('rows wrap like the browser', () => {
  assert.deepEqual(rowsOf(B('a:12 b:6 c:6 d:4 e:12')), [['a'], ['b', 'c'], ['d'], ['e']])
  assert.deepEqual(rowsOf(B('a:4 b:4 c:4 d:8 e:5')), [['a', 'b', 'c'], ['d'], ['e']])
  assert.deepEqual(rowsOf([]), [])
})

test('pointer zones: outer quarters are beside, the middle is above or below', () => {
  assert.equal(sideAt(10, 50, 400, 200), 'left')
  assert.equal(sideAt(390, 150, 400, 200), 'right')
  assert.equal(sideAt(200, 40, 400, 200), 'above')
  assert.equal(sideAt(200, 160, 400, 200), 'below')
})

const flat = (bs) => show(bs)   // rows as drawn, with widths

test('two full-width elements dropped side by side share the row', () => {
  assert.equal(show(dropBlock(B('a:12 b:12 c:12'), 'b', 'a', 'right')), 'a:6 b:6 | c:12')
  assert.equal(show(dropBlock(B('a:12 b:12 c:12'), 'c', 'a', 'left')), 'c:6 a:6 | b:12')
})

test('a narrow element dropped into a row with room keeps its width', () => {
  assert.equal(show(dropBlock(B('a:6 b:12 c:4'), 'c', 'a', 'right')), 'a:6 c:4 | b:12')
})

test('a third element joins a full row by sharing the target, never wrapping the row', () => {
  assert.equal(show(dropBlock(B('a:6 b:6 c:12'), 'c', 'b', 'right')), 'a:6 b:3 c:3')
  assert.equal(show(dropBlock(B('a:4 b:4 c:4 d:12'), 'd', 'a', 'left')), 'd:2 a:2 b:4 c:4')
})

test('free columns at the end of a row are used before shrinking the target', () => {
  assert.equal(show(dropBlock(B('a:8 b:12'), 'b', 'a', 'right')), 'a:6 b:6')
  assert.equal(show(dropBlock(B('a:4 b:12'), 'b', 'a', 'right')), 'a:4 b:8')
})

test('a target too narrow to share: the widest in the row give up columns, or it goes below', () => {
  assert.equal(show(dropBlock(B('a:2 b:8 c:2 g:12'), 'g', 'c', 'right')), 'a:2 b:6 c:2 g:2')
  assert.equal(show(dropBlock(B('a:2 b:2 c:2 d:2 e:2 f:2 g:12'), 'g', 'c', 'right')), 'a:2 b:2 c:2 d:2 e:2 f:2 | g:12')
})

test('leaving a full row gives the columns back to the elements left behind', () => {
  assert.equal(show(dropBlock(B('a:6 b:6 c:12'), 'b', 'c', 'below')), 'a:12 | c:12 | b:6')
  assert.equal(show(dropBlock(B('a:4 b:4 c:4 d:12'), 'b', 'd', 'above')), 'a:6 c:6 | b:4 | d:12')
})

test('a gap the person left on purpose is not filled', () => {
  assert.equal(show(dropBlock(B('a:4 b:4 c:12'), 'b', 'c', 'below')), 'a:4 | c:12 | b:4')
})

test('above / below makes a row of its own, keeping its width', () => {
  assert.equal(show(dropBlock(B('a:12 b:12 c:6'), 'c', 'a', 'above')), 'c:6 | a:12 | b:12')
  assert.equal(show(dropBlock(B('a:6 b:6 c:4 d:4'), 'c', 'a', 'above')), 'c:4 | a:6 b:6 | d:4')
})

test('above / below targets the whole row, not the middle of it', () => {
  assert.equal(show(dropBlock(B('a:6 b:6 c:12'), 'c', 'b', 'above')), 'c:12 | a:6 b:6')
  assert.equal(show(dropBlock(B('x:12 a:6 b:6'), 'x', 'a', 'below')), 'a:6 b:6 | x:12')
})

test('a row with room above the target can not swallow the moved element or the target', () => {
  assert.equal(show(dropBlock(B('x:6 t:12 m:12'), 'm', 't', 'right')), 'x:6 | t:6 m:6')
  assert.equal(show(dropBlock(B('x:6 t:12 m:12'), 'm', 't', 'left')), 'x:6 | m:6 t:6')
  assert.equal(show(dropBlock(B('x:8 t:6 u:6 m:4'), 'm', 't', 'left')), 'x:8 | m:3 t:3 u:6')
  assert.equal(show(dropBlock(B('a:3 b:4 c:12'), 'a', 'c', 'left')), 'b:4 | a:3 c:9')
})

test('rows the person did not touch stay exactly as they were', () => {
  assert.equal(show(dropBlock(B('a:10 b:5 c:2 d:2 e:2 f:9'), 'b', 'a', 'below')), 'a:10 | b:5 | c:2 d:2 e:2 | f:9')
  assert.equal(show(dropBlock(B('a:7 b:4 c:4 d:5'), 'b', 'd', 'right')), 'a:7 | c:4 d:4 b:4')
  assert.equal(show(dropBlock(B('a:4 b:11 c:2'), 'b', 'a', 'left')), 'b:8 a:4 | c:2')
})

test('row starts are kept in the list (newRow), so the browser draws the same rows', () => {
  const out = dropBlock(B('x:6 t:12 m:12'), 'm', 't', 'right')
  assert.deepEqual(out.map((b) => [b.id, !!b.newRow]), [['x', false], ['t', true], ['m', false]])
  assert.deepEqual(rowsOf([{ id: 'a', span: 4 }, { id: 'b', span: 4, newRow: true }]), [['a'], ['b']])
  assert.deepEqual(rowsOf([{ id: 'a', span: 4, newRow: true }]), [['a']])
})

test('reordering inside its own row keeps every width', () => {
  assert.equal(show(dropBlock(B('a:4 b:4 c:4'), 'c', 'a', 'left')), 'c:4 a:4 b:4')
  assert.equal(show(dropBlock(B('a:6 b:6'), 'a', 'b', 'right')), 'b:6 a:6')
})

test('the up and down buttons swap elements but keep the rows', () => {
  const bs = dropBlock(B('x:6 t:12 m:12'), 'm', 't', 'right')   // x | t m
  assert.equal(show(moveBlock(bs, 'm', -1)), 'x:6 | m:6 t:6')
  assert.equal(show(moveBlock(bs, 't', -1)), 't:6 | x:6 m:6')
  assert.equal(moveBlock(bs, 'x', -1), bs)
})

test('nothing changes for a drop on itself or on an unknown element', () => {
  const bs = B('a:12 b:12')
  assert.equal(dropBlock(bs, 'a', 'a', 'left'), bs)
  assert.equal(dropBlock(bs, 'a', 'zz', 'left'), bs)
})

test('other fields of each element are kept, and the input is not changed', () => {
  const bs = [{ id: 'a', span: 12, title: 'A', config: { k: 1 } }, { id: 'b', span: 12, title: 'B', config: {} }]
  const out = dropBlock(bs, 'b', 'a', 'right')
  assert.deepEqual(out.map((b) => [b.id, b.span, b.title]), [['a', 6, 'A'], ['b', 6, 'B']])
  assert.equal(out[0].config, bs[0].config)
  assert.deepEqual(bs.map((b) => b.span), [12, 12])
})

test('random layouts: every promise holds', () => {
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  const SIDES = ['left', 'right', 'above', 'below']
  for (let k = 0; k < 20000; k++) {
    const n = 2 + rnd(8)
    const bs = Array.from({ length: n }, (_, i) => ({ id: 'b' + i, span: 2 + rnd(11), ...(rnd(3) === 0 ? { newRow: true } : {}) }))
    const d = bs[rnd(n)].id, t = bs[rnd(n)].id, side = SIDES[rnd(4)]
    if (d === t) continue
    const before = rowsOf(bs), out = dropBlock(bs, d, t, side), after = rowsOf(out)
    const msg = `${side} ${d}→${t}: ${show(bs)}  =>  ${show(out)}`
    assert.deepEqual(out.map((b) => b.id).sort(), bs.map((b) => b.id).sort(), msg)
    for (const r of after) assert.ok(r.reduce((s, id) => s + out.find((b) => b.id === id).span, 0) <= 12, 'row too wide ' + msg)
    for (const b of out) assert.ok(b.span >= 2 && b.span <= 12, 'span ' + msg)
    // rows other than the one left and the one joined are unchanged
    const src = before.findIndex((r) => r.includes(d)), tr = before.findIndex((r) => r.includes(t))
    const key = (r, list) => r.map((id) => id + ':' + list.find((b) => b.id === id).span).join(' ')
    const untouched = before.filter((_, i) => i !== src && i !== tr).map((r) => key(r, bs))
    const kept = after.map((r) => key(r.filter((id) => id !== d), out))
    for (const r of untouched) assert.ok(kept.includes(r), 'untouched row changed ' + msg)
    if (side === 'left' || side === 'right') {
      const tRow = after.find((r) => r.includes(t))
      if (!tRow.includes(d)) assert.ok(after[after.indexOf(tRow) + 1]?.length === 1 && after[after.indexOf(tRow) + 1][0] === d, 'not beside, not below ' + msg)
    } else {
      assert.equal(after.find((r) => r.includes(d)).length, 1, 'not alone ' + msg)
    }
  }
})

// ---------- heights (height-core.ts) ----------
import { HEIGHTS, heightOf, heightPx, withFill, withHeight } from '../src/height-core.ts'

test('heights: each element keeps its own value where it always did', () => {
  const grid = { type: 'grid', config: { style: { maxHeight: 500 } } }
  assert.deepEqual(heightOf(grid), { value: 500, fill: false })
  assert.equal(withHeight(grid, 700).config.style.maxHeight, 700)
  assert.equal(withHeight(grid, 700, true).config.style.fillHeight, true)
  const rv = { type: 'review', config: { review: { sources: [{ tableId: 't' }], height: 600 } } }
  assert.deepEqual(heightOf(rv), { value: 600, fill: false })
  assert.equal(withHeight(rv, 400).config.review.height, 400)
  assert.deepEqual(withHeight(rv, 400).config.review.sources, [{ tableId: 't' }])
  const kb = { type: 'kanban', config: {} }
  assert.equal(heightPx(kb), undefined)
  assert.equal(withHeight(kb, 480).config.height, 480)
})

test('heights: defaults, clamping, back to Automatic, and elements without one', () => {
  assert.equal(heightPx({ type: 'grid', config: {} }), 360)
  assert.equal(heightPx({ type: 'calendar', config: {} }), 104)
  assert.equal(withHeight({ type: 'kanban', config: {} }, 50).config.height, HEIGHTS.kanban.min)
  assert.equal(withHeight({ type: 'timechart', config: {} }, 99999).config.height, HEIGHTS.timechart.max)
  assert.equal(heightOf({ type: 'gallery', config: { height: -3 } }).value, undefined)
  assert.equal(heightOf({ type: 'gallery', config: { height: '300' } }).value, undefined)
  assert.equal(withHeight({ type: 'gallery', config: { height: 300, x: 1 } }, undefined).config.height, undefined)
  assert.equal(withHeight({ type: 'gallery', config: { height: 300, x: 1 } }, undefined).config.x, 1)
  const text = { type: 'notes', config: { text: 'hi' } }   // editor notes have no height
  assert.equal(withHeight(text, 300), text)
  assert.deepEqual(heightOf(text), { fill: false })
})

test('deleting the element that starts a row keeps the row where it was', () => {
  const bs = dropBlock(B('x:6 t:12 m:12'), 'm', 't', 'right')   // x | t m
  assert.equal(show(removeBlock(bs, 't')), 'x:6 | m:6')
  assert.equal(show(removeBlock(bs, 'x')), 't:6 m:6')
  assert.equal(removeBlock(bs, 'zz'), bs)
  assert.equal(gridColumnOf({ span: 6, newRow: true }), '1 / span 6')
  assert.equal(gridColumnOf({ span: 6 }), 'span 6')
})

test('heights: older saved values are kept as they are; the standard value is stored as not set; fill leaves the height alone', () => {
  assert.equal(heightOf({ type: 'grid', config: { style: { maxHeight: 2400 } } }).value, 2400)
  assert.equal(heightPx({ type: 'grid', config: { style: { maxHeight: 0 } } }), 360)
  assert.equal(withHeight({ type: 'grid', config: { style: { maxHeight: 500 } } }, 360).config.style.maxHeight, undefined)
  assert.equal(withHeight({ type: 'calendar', config: { height: 140 } }, 104).config.height, undefined)
  const g = withFill({ type: 'grid', config: { style: { maxHeight: 2400 } } }, true)
  assert.deepEqual(g.config.style, { maxHeight: 2400, fillHeight: true })
  assert.equal(withFill(g, false).config.style.fillHeight, undefined)
  assert.equal(withFill({ type: 'review', config: { review: { sources: [1], height: 900 } } }, true).config.review.height, 900)
})

test('people using the app: a hidden editor note that starts a row passes the row start on', async () => {
  const { shownBlocks } = await import('../src/page-layout-core.ts')
  const bs = [{ id: 'x', span: 6 }, { id: 'n', span: 4, newRow: true, type: 'notes' }, { id: 'y', span: 4 }]
  assert.deepEqual(rowsOf(shownBlocks(bs)), [['x'], ['y']])
  assert.deepEqual(shownBlocks([{ id: 'n', span: 4, type: 'notes' }, { id: 'y', span: 4 }]).map((b) => [b.id, !!b.newRow]), [['y', false]])
  const same = [{ id: 'a', span: 6 }, { id: 'b', span: 6, newRow: true }]
  assert.deepEqual(shownBlocks(same), same)
})

test('heights for the whole element: tiles, super sums, text, buttons, forms and dividers', async () => {
  const { boxHeight } = await import('../src/height-core.ts')
  assert.equal(boxHeight({ type: 'number', config: {} }), undefined)
  assert.deepEqual(boxHeight({ type: 'number', config: { height: 180 } }), { px: 180, align: 'center' })
  assert.deepEqual(boxHeight({ type: 'supersum', config: { height: 240 } }), { px: 240, align: 'center' })
  assert.deepEqual(boxHeight({ type: 'text', config: { height: 300 } }), { px: 300, align: 'top' })
  assert.deepEqual(boxHeight({ type: 'form', config: { height: 900 } }), { px: 900, align: 'top' })
  assert.deepEqual(boxHeight({ type: 'divider', config: { height: 40 } }), { px: 40, align: 'center' })
  assert.equal(boxHeight({ type: 'kanban', config: { height: 400 } }), undefined)   // content height, drawn by the board itself
  assert.equal(withHeight({ type: 'button', config: {} }, 10).config.height, HEIGHTS.button.min)
})
