// Related lists, headings, alerts, many numbers, columns of elements and copies of a page: the rules without a screen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRelated } from '../src/related-core.ts'
import { addTotals, actionState, opensItself, parentsOf, tooEarly, totalsText } from '../src/relatedlist-core.ts'
import { headingFields, headingText, sectionsOf } from '../src/heading-core.ts'
import { alertState } from '../src/alert-core.ts'
import { hideNode, notFound, pageHit, splitNumbers, startsHidden } from '../src/lookup-core.ts'
import { fold } from '../src/search-core.ts'
import { columnsOf, dropBlock, moveBlock, removeBlock, rowsOf, shownBlocks } from '../src/page-layout-core.ts'
import { duplicateFor } from '../src/part-core.ts'
import { normalizeBlock } from '../src/normalize-core.ts'
import { layoutProblems } from '../../server/layout-check.mjs'

const col = (title, uidt = 'SingleLineText', pk) => ({ id: title, title, uidt, pk })
const A = { label: 'Check in', groupLabel: 'Check in all {count}', restLabel: 'Check in the rest', progress: '{done} of {count} checked in', doneWhen: { field: 'In', op: 'eq', value: 'Yes' }, set: { In: 'Yes' } }

test('the words on a group’s button follow how many are in', () => {
  const of = (...v) => { const s = actionState(A, v.map((In) => ({ In }))); return [s.label, s.progress, s.left] }
  assert.deepEqual(of('No', null, 'No'), ['Check in all 3', '', 3]); assert.deepEqual(of('Yes', 'No', null), ['Check in the rest', '1 of 3 checked in', 2]); assert.deepEqual(of('No'), ['Check in', '', 1]); assert.equal(of('Yes', 'Yes')[2], 0)
  const now = +new Date(2026, 10, 9, 23, 50); assert.equal(tooEarly('2026-11-09', now), false); assert.equal(tooEarly('2026-11-10', now), true); assert.equal(tooEarly('2026-11-01', now), false); assert.equal(tooEarly(null, now), false)
})
test('sessions: what is over goes last, the next one opens, and the same heading is one', () => {
  const cols = [col('Id', 'ID', true), col('Title'), col('At', 'DateTime')], at = (h) => new Date(2026, 10, 9, h).toISOString(), now = +new Date(2026, 10, 9, 14)
  const rows = [{ Id: 1, Title: 'Early', At: at(9) }, { Id: 2, Title: 'Now', At: at(13) }, { Id: 3, Title: 'Late', At: at(16) }, { Id: 4, Title: 'late', At: at(16) }]
  const c = { titleTemplate: '{Title}', startField: 'At', finishedLast: true, sameHeading: true, open: 'first-upcoming' }, p = parentsOf(rows, cols, c, now)
  assert.deepEqual(p.map((x) => [x.title, x.keys, x.over, !!x.now]), [['Now', [2], false, true], ['Late', [3, 4], false, false], ['Early', [1], true, false]]); assert.deepEqual(opensItself(p, 'first-upcoming'), [p[0].id]); assert.equal(opensItself(p, 'all').length, 3); assert.deepEqual(opensItself(p, undefined), [])
  assert.match(parentsOf([{ Id: 1, At: at(9) }], cols, { titleTemplate: '{At|time} · {Title}' }, now)[0].title, /^09:00$/, 'an empty part leaves no dot')
})
test('headings: earliest, lists and the fallback group', () => {
  const cols = [col('Time', 'DateTime'), col('Item'), col('N', 'Number')], rows = [{ Time: new Date(2026, 10, 9, 14, 30).toISOString(), Item: 'Mug', N: 2 }, { Time: new Date(2026, 10, 9, 9, 5).toISOString(), Item: 'mug', N: 3 }, { Item: 'Bowl' }]
  assert.equal(headingText('{name} · {count} · from {earliest:Time|time} · {list:Item} · {sum:N}', 'Ann', rows, cols), 'Ann · 3 · from 09:05 · Mug, Bowl · 5'); assert.deepEqual(headingFields('{name} {earliest:Time|time} {Item}'), ['Time', 'Item'])
  assert.deepEqual(sectionsOf([{ O: 'x', M: 'a' }, { O: '', M: 'Bo' }, { O: 'X' }], 'O', undefined, 'M').map((s) => [s.name, s.rows.length]), [['x', 2], ['Bo', 1]])
  assert.equal(sectionsOf([{ O: 'Box T' }, { O: 'BOX T' }], 'O', undefined, undefined, false).length, 2, 'lists saved before stay as they were')
})
test('an alert shows when it should and never takes a failure for nought', () => {
  const c = { figures: [{ id: 'f', name: 'people', tableId: 't', agg: 'count' }], showWhen: [{ figure: 'people', count: 'gt', value: 0 }], template: 'Closed, but {people} booked' }
  assert.deepEqual(alertState(c, { f: { rows: [{}, {}] } }), { show: true, text: 'Closed, but 2 booked' }); assert.equal(alertState(c, { f: { rows: [] } }).show, false); assert.equal(alertState(c, {}), undefined)
  const bad = alertState(c, { f: { rows: [], err: 'no answer' } }); assert.equal(bad.show, false); assert.match(bad.failed, /no answer/)
})
test('pasted numbers and hidden rows', () => {
  const s = splitNumbers('ab1, AB1\n#c2  d3'); assert.deepEqual([s.numbers.length, s.over], [3, 0]); assert.equal(splitNumbers(Array.from({ length: 130 }, (_, i) => 'n' + i).join('\n')).over, 30)
  assert.deepEqual(notFound([{ T: 'AB1' }], ['T'], ['ab1', 'zz']), ['zz']); assert.equal(fold('Séan'), 'Sean'); assert.ok(pageHit(['Séan Byrne'], 'sean'))
  const f = [{ field: 'S', op: 'eq', value: 'Collected' }]; assert.ok(startsHidden({ S: 'Collected' }, f)); assert.ok(!startsHidden({ S: 'New' }, f)); assert.ok(hideNode(f)); assert.equal(hideNode([]), undefined)
})

const L = () => [{ id: 'a', span: 7 }, { id: 'b', span: 5 }, { id: 'c', span: 4, under: true }, { id: 'd', span: 12 }]
const say = (bs) => columnsOf(bs).map((c) => c.map((b) => b.id).join('/') + ':' + c[0].span).join(' ')
test('elements under one another share a column, and survive being moved or removed', () => {
  assert.equal(say(L()), 'a:7 b/c:5 d:12'); assert.deepEqual(rowsOf(L()), [['a', 'b'], ['d']])
  assert.equal(say(removeBlock(L(), 'b')), 'a:7 c:5 d:12', 'the next one takes the place and width')
  assert.equal(say(shownBlocks(L().map((b) => (b.id === 'b' ? { ...b, type: 'notes' } : b)))), 'a:7 c:5 d:12')
  assert.equal(say(dropBlock(L(), 'd', 'c', 'above')), 'a:7 b/d/c:5'); assert.equal(say(dropBlock(L(), 'c', 'd', 'below')), 'a:7 b:5 d:12 c:5')
  const two = [{ id: 'A', span: 6 }, { id: 'D', span: 6, under: true }, { id: 'B', span: 6 }, { id: 'C', span: 12 }]
  assert.equal(say(dropBlock(two, 'D', 'C', 'below')), 'A:6 B:6 C:12 D:6', 'the row it left stays as it was')
  const m = moveBlock(L(), 'c', -1); assert.equal(say(m), 'a:7 c/b:5 d:12')
  for (const from of ['a', 'b', 'c', 'd']) for (const to of ['a', 'b', 'c', 'd']) for (const side of ['left', 'right', 'above', 'below']) assert.deepEqual(dropBlock(L(), from, to, side).map((b) => b.id).sort(), ['a', 'b', 'c', 'd'], `${from} ${side} ${to}`)
  assert.ok(!removeBlock([{ id: 'a', span: 6 }, { id: 'b', span: 3, under: true }], 'a')[0].under)
})
test('a copied page’s tiles go to the copy’s parts', () => {
  const page = { id: 'p1', name: 'Desk', blocks: [{ id: 'x', type: 'number', title: '', span: 6, config: { tile: { goto: { pageId: 'p1', blockId: 'y' } } } }, { id: 'y', type: 'grid', title: 'G', span: 6, config: {} }, { id: 'z', type: 'number', title: '', span: 6, config: { tile: { goto: { pageId: 'p2' } } } }] }
  const c = duplicateFor(page, { name: 'Two' }).page; assert.deepEqual(c.blocks[0].config.tile.goto, { pageId: c.id, blockId: c.blocks[1].id }); assert.notEqual(c.id, 'p1'); assert.equal(c.blocks[2].config.tile.goto.pageId, 'p2')
})
test('a damaged button is left out on screen and refused on saving', () => {
  const b = (action) => ({ id: 'l', type: 'relatedlist', title: 'L', span: 6, config: { related: { paths: [], fields: [], action } } }), said = (x) => layoutProblems({ name: 'A', pages: [{ id: 'p', name: 'P', blocks: [x] }] })
  assert.deepEqual(normalizeBlock(b(A)).config.related.action, A); assert.deepEqual(said(b(A)), [])
  for (const bad of ['x', { label: 'x' }, { ...A, set: [] }, { ...A, alsoUpdate: { tableId: 't' } }]) { assert.equal(normalizeBlock(b(bad)).config.related.action, undefined); assert.equal(said(b(bad)).length, 1) }
  assert.equal(said({ ...b(A), under: 'yes' }).length, 1)
  // the smaller second button is checked the same way, and a damaged one leaves the first alone
  const two = (second) => { const x = b(A); x.config.related.second = second; return x }
  assert.deepEqual(normalizeBlock(two({ ...A, confirm: 'Sure about {names}?' })).config.related.second.confirm, 'Sure about {names}?')
  for (const bad of ['x', { label: 'x' }, { ...A, confirm: 5 }, { ...A, alsoUpdate: { tableId: 't' } }]) { const n = normalizeBlock(two(bad)).config.related; assert.equal(n.second, undefined); assert.deepEqual(n.action, A); assert.equal(said(two(bad)).length, 1) }
})

// two listings of one session: 5 tickets on each to begin with, and people who got their money back
const world = (listings, people) => {
  const cols = { ses: [col('Id', 'ID', true), { ...col('Listings', 'Links'), linkTo: 'lis' }], lis: [col('Id', 'ID', true), col('Live', 'Number'), col('Issued', 'Number'), { ...col('People', 'Links'), linkTo: 'ppl' }], ppl: [col('Id', 'ID', true), col('Name'), col('State')] }
  return { columns: async (t) => cols[t], linked: async (t, _c, key) => (t === 'ses' ? listings : people.filter((p) => p.of === key)) }
}
const countOf = async (listings, people, more = {}) => (await loadRelated('ses', 1, { paths: [[{ linkField: 'Listings' }, { linkField: 'People' }]], fields: ['Name'], filters: [{ field: 'State', op: 'neq', value: 'Refunded' }], countBy: { step: 0, field: 'Live', issued: 'Issued' }, ...more }, world(listings, people))).counted
test('people booked: a refund the count has not caught up with is taken off, and never twice', async () => {
  const p = (Id, of, State = 'OK') => ({ Id, of, Name: 'P' + Id, State }), ppl = [p(1, 1), p(2, 1), p(3, 1, 'Refunded'), p(4, 2), p(5, 2, 'Refunded')]
  assert.equal(await countOf([{ Id: 1, Live: 5, Issued: 5 }, { Id: 2, Live: 4, Issued: 4 }], ppl), 7, 'neither refund is off yet')
  assert.equal(await countOf([{ Id: 1, Live: 4, Issued: 5 }, { Id: 2, Live: 4, Issued: 4 }], ppl), 7, 'one is off, one is not')
  assert.equal(await countOf([{ Id: 1, Live: 4, Issued: 5 }, { Id: 2, Live: 3, Issued: 4 }], ppl), 7, 'both are off already')
  assert.equal(await countOf([{ Id: 1, Live: 1, Issued: 1 }, { Id: 2, Live: 1, Issued: 1 }], ppl), 3, 'never fewer than the people listed')
  assert.equal(await countOf([{ Id: 1, Live: 5, Issued: 5 }, { Id: 2, Live: 4, Issued: 4 }], ppl, { countBy: { step: 0, field: 'Live' } }), 9, 'without the setting the count is as it was')
})
test('words that follow their number, and a list’s own numbers', () => {
  const cols = [col('Who'), col('N', 'Number')], rows = [{ Who: 'Ann', N: 1 }, { Who: 'ann ', N: 2 }, { Who: 'Bo', N: null }]
  assert.equal(headingText('{count piece/pieces} · {unique:Who|customer/customers} · {sum:N}', '', rows, cols), '3 pieces · 2 customers · 3')
  assert.equal(headingText('{count piece/pieces} · {unique:Who|customer/customers}', '', rows.slice(0, 1), cols), '1 piece · 1 customer')
  assert.deepEqual(headingFields('{count piece/pieces} · {unique:Who|customer/customers} · {sum:N}'), ['Who', 'N'])
  const t = { count: 12, lists: 1, done: 3, left: 9, missing: 1, next: '14:00' }
  assert.equal(totalsText('{lists session/sessions} · {done} of {count} in · next at {next}', t), '1 session · 3 of 12 in · next at 14:00')
  assert.equal(totalsText('{lists session/sessions} · next at {next}', { ...t, lists: 2, next: undefined }), '2 sessions'); assert.equal(totalsText('{missing ticket/tickets} without a name', t), '1 ticket without a name')
})
test('a tile can add two lists, and one that can’t be read makes it unknown', () => {
  const t = (count, next) => ({ count, lists: 1, done: 1, left: count - 1, missing: 0, ...(next ? { next } : {}) })
  assert.deepEqual(addTotals([t(5, '16:00'), t(3, '14:00')]), { count: 8, lists: 2, done: 2, left: 6, missing: 0, next: '14:00' })
  assert.equal(addTotals([t(5), 'bad']), 'bad'); assert.equal(addTotals([t(5), undefined]), undefined); assert.equal(addTotals([]), undefined)
})
test('something about to start can count as on now', () => {
  const row = [{ Id: 1, T: 'A', S: '2026-11-09T14:00:00' }], cols = [col('Id', 'ID', true), col('T'), col('S', 'DateTime')], at = (h, m) => +new Date(2026, 10, 9, h, m), on = (soonMin, now) => parentsOf(row, cols, { titleTemplate: '{T}', startField: 'S', soonMin }, now)[0].now
  assert.equal(on(30, at(13, 45)), true); assert.equal(on(30, at(13, 20)), false); assert.equal(on(undefined, at(13, 45)), false); assert.equal(on(undefined, at(14, 5)), true)
})
test('a copied tile takes its number from the copied list, and damaged tile settings are dropped', () => {
  const page = { id: 'p1', name: 'Desk', blocks: [{ id: 'x', type: 'number', title: '', span: 6, config: { tile: { from: { blockId: 'y', what: 'count', more: [{ blockId: 'x' }] } } } }, { id: 'y', type: 'relatedlist', title: 'L', span: 6, config: {} }] }
  const c = duplicateFor(page, { name: 'Two' }).page; assert.equal(c.blocks[0].config.tile.from.blockId, c.blocks[1].id); assert.equal(c.blocks[0].config.tile.from.more[0].blockId, c.blocks[0].id)
  const b = { id: 'n', type: 'number', title: '', span: 6, config: { tile: { caption: 'C', from: 'y', sub: 'text' } } }
  assert.deepEqual(normalizeBlock(b).config.tile, { caption: 'C' }); assert.ok(layoutProblems({ name: 'A', pages: [{ id: 'p', name: 'P', blocks: [b] }] }).length > 0)
})
