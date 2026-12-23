// Elements with parts missing or damaged: filled in when drawn, never changed in what is saved; and the check when saving.
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeBlock } from '../src/normalize-core.ts'
import { layoutProblems } from '../../server/layout-check.mjs'

const B = (type, config, more = {}) => ({ id: 'b', type, title: 'T', span: 6, config, ...more })
test('nothing wrong: the very same element', () => {
  for (const b of [B('grid', { filters: [], columns: [{ field: 'A' }] }), B('text', {}), B('calendar', { calendar: { sources: [{ id: 's', label: 'x', fill: { mode: 'fixed', color: '#fff' }, border: { mode: 'none' }, text: { mode: 'auto' } }] } }),
    B('supersum', { supersum: { figures: [{ id: 'f', name: 'a', agg: 'count' }] } }), B('review', { review: { sources: [{ id: 's', label: '', badges: [] }] } }), B('future', { anything: 1 })]) assert.equal(normalizeBlock(b), b, b.type)
})
test('a calendar table saved without border, text and fill gets them; the saved one is untouched', () => {
  const b = B('calendar', { calendar: { view: 'week', sources: [{ id: 's', tableId: 't', fill: { mode: 'option', field: 'X' } }, null, { fill: 'red' }] } }), before = JSON.stringify(b)
  const n = normalizeBlock(b), [s, u] = n.config.calendar.sources
  assert.deepEqual([s.fill, s.border, s.text], [{ mode: 'option', field: 'X' }, { mode: 'none' }, { mode: 'auto' }])
  assert.equal(n.config.calendar.sources.length, 2); assert.equal(u.fill.mode, 'auto'); assert.equal(n.config.calendar.view, 'week')
  assert.equal(JSON.stringify(b), before); assert.equal(normalizeBlock(b), n)     // same answer again, so nothing redraws
})
test('damaged settings never throw', () => {
  for (const type of ['grid', 'calendar', 'supersum', 'review', 'timechart', 'form', 'text']) for (const config of [undefined, null, 'x', 5, [], { calendar: 'x', supersum: [], review: 4, filters: 'a', columns: {} }, { calendar: { sources: {} }, supersum: { figures: 'x', terms: 3 }, review: { sources: [1, {}] } }]) {
    const n = normalizeBlock(B(type, config, { span: undefined }))
    assert.equal(n.span, 12); assert.ok(n.config && typeof n.config === 'object'); assert.ok(!('filters' in n.config) || n.config.filters === undefined)
  }
  assert.deepEqual(normalizeBlock(B('grid', {}, { dateScope: { mode: 'page', field: 'Day' } })).config.dateScope, { mode: 'page', field: 'Day' })
})
test('saving names the page, the element and the setting; unknown things pass', () => {
  const L = (...blocks) => ({ pages: [{ id: 'p', name: 'Results', blocks }] })
  assert.deepEqual(layoutProblems(L(B('grid', {}), { id: 'n', type: 'from-the-future', config: { x: 1 } }, { id: 'c', type: 'calendar', title: 'C', config: { calendar: { sources: [{ id: 's' }] } } })), [])
  assert.deepEqual(layoutProblems({ pages: [{ id: 'q', name: 'Portal', portal: {} }] }), [])
  assert.deepEqual(layoutProblems(L(B('grid', { filters: 'x' }))), ['“T” on page “Results”: "filters" must be a list.'])
  assert.deepEqual(layoutProblems(L(B('calendar', { calendar: { sources: [3] } }))), ['“T” on page “Results”: "calendar.sources[0]" must be a group of settings ({ … }).'])
  assert.match(layoutProblems(L(B('grid', {}), B('grid', {})))[0], /same "id"/)
  assert.match(layoutProblems({ pages: [{ id: 'p', name: 'R', blocks: [], dateRange: { default: 'forever' } }] })[0], /dateRange\.default/)
  assert.deepEqual(layoutProblems({}), ['The design has no list of pages.'])
})

test('a problem the stored app has is recognised after its page or element is renamed or moved', async () => {
  const { layoutIssues } = await import('../../server/layout-check.mjs'), keys = (l) => layoutIssues(l).map((x) => x.key).sort()
  const two = [{ id: 'a', type: 'grid', title: 'One', config: { sort: 'x' } }, { id: 'a', type: 'grid', title: 'Two', config: {} }, { id: 's', type: 'supersum', title: 'S', config: { supersum: { figures: [{ id: 'f1', filters: 3 }, { id: 'f2' }] } } }]
  const was = { pages: [{ id: 'p', name: 'Results', blocks: two }] }
  const now = { pages: [{ id: 'p', name: 'Renamed', blocks: [{ ...two[2], title: 'T', config: { supersum: { figures: [{ id: 'f2' }, { id: 'f1', filters: 3 }] } } }, { ...two[1], title: 'New name' }, two[0]] }] }
  assert.equal(keys(was).length, 3); assert.deepEqual(keys(now), keys(was)); assert.notDeepEqual(layoutProblems(now), layoutProblems(was))
  assert.ok(keys({ pages: [{ ...was.pages[0], blocks: [...two, { id: 'n', type: 'grid', config: { sort: 'x' } }] }] }).some((k) => !keys(was).includes(k)))
})
test('an imported app with settings that can never be used is repaired, so it can be saved; a good one is left alone', async () => {
  const { repairLayout } = await import('../src/normalize-core.ts')
  const bad = { name: 'A', pages: [{ id: 'p', name: 'P', blocks: [{ id: 'a', type: 'grid', title: 'G', span: 6, config: { sort: 'x', style: [], filters: 'no', limit: 5 } }, { id: 'a', type: 'grid', title: 'H', span: 6, config: {} }, 7, { id: 'c', type: 'timechart', title: 'C', span: 12, config: { timechart: { sources: [null, { id: 's', tableId: 't', filters: 'x' }], measures: 'y' } } }, { id: 'q', type: 'calendar', title: 'K', span: 6, config: { calendar: { sources: [3] } } }] }] }
  assert.ok(layoutProblems(bad).length > 5)
  const r = repairLayout(bad); assert.deepEqual(layoutProblems(r.layout), []); assert.equal(r.fixed, 5)
  assert.equal(r.layout.pages[0].blocks[0].config.limit, 5); assert.equal(r.layout.pages[0].blocks[1].id, 'a-2')
  const good = { name: 'B', pages: [{ id: 'p', name: 'P', blocks: [{ id: 'a', type: 'grid', title: 'G', span: 6, config: { limit: 5 } }] }, { id: 'x', name: 'X', portal: {} }] }
  assert.equal(repairLayout(good).layout, good)
})
test('dates written beside the settings move into them, and can then be switched off', () => {
  const b = normalizeBlock({ id: 'c', type: 'calendar', title: 'C', span: 6, dateScope: { mode: 'page' }, config: { calendar: { sources: [] } } })
  assert.deepEqual(b.config.dateScope, { mode: 'page' }); assert.ok(!('dateScope' in b))
  const { dateScope: _d, ...config } = b.config; assert.equal(normalizeBlock({ ...b, config }).config.dateScope, undefined)
})
test('whatever is damaged in an imported app, what the repair hands back can be saved', async () => {
  const { repairLayout } = await import('../src/normalize-core.ts'), junk = [3, 'x', true, [], [3], {}, [{}], null, { sources: 'x', figures: {}, terms: [1], colors: [null], measures: 7 }, { sources: [{ id: 's', filters: 'x' }, 4], figures: [{ id: 'f', filters: {} }], terms: [{}], colors: 'c' }]
  let seed = 7
  const pick = (a) => a[(seed = (seed * 1103515245 + 12345) % 2147483648) % a.length]
  const keys = ['filters', 'sort', 'style', 'columns', 'calendar', 'supersum', 'review', 'timechart', 'dateScope', 'record', 'tile', 'actions']
  for (let n = 0; n < 3000; n++) {
    const blocks = Array.from({ length: 3 }, (_, i) => pick([{ id: pick(['a', 'b', '', undefined, 4]), type: pick(['grid', 'review', 'calendar', 'supersum', 'timechart', 'later', undefined, 5]), title: pick(['T', undefined, 3]), config: pick([undefined, null, 5, Object.fromEntries(keys.slice(i, i + 6).map((k) => [k, pick(junk)]))]) }, 9, null, { id: 'q', type: 'grid', config: { limit: 5 } }]))
    const layout = { name: 'A', pages: [{ id: pick(['p', '', undefined]), name: 'P', blocks: pick([blocks, blocks, blocks, undefined, 'x']), dateRange: pick([undefined, 3, { default: 'forever', presets: 3 }, { enabled: true, default: 'ytd' }]) }, pick([5, null, { id: 'z', name: 'Z', portal: {} }, { id: 'y', name: 'Y', blocks: [] }])] }
    const before = JSON.stringify(layout), r = repairLayout(layout)
    assert.deepEqual(layoutProblems(r.layout), [], before); assert.equal(JSON.stringify(layout), before, 'the design handed in is not changed')
    if (!layoutProblems(layout).length && !r.fixed) assert.equal(r.layout, layout)
    if (layoutProblems(layout).length) assert.ok(r.fixed, before)
  }
})
test('a portal page without a list of elements does not upset the others', async () => {
  const { sendsRowsOf } = await import('../src/grid-fields.ts')
  assert.equal(sendsRowsOf([undefined, { type: 'button', config: { sendFrom: 'g' } }], 'g'), true)
})
