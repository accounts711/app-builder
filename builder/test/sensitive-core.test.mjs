import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { alsoOpenOn, pageAsks, pageSensitive, sectionRenamed, sectionSensitive, setSectionSensitive } from '../src/sensitive-core.ts'
import { takePart, putPart } from '../src/part-core.ts'
import { migrateLayout } from '../src/portable.ts'
import * as server from '../../server/visits.mjs'

const b = (id, tableId, extra) => ({ id, type: 'grid', title: id, span: 12, tableId, config: {}, ...extra })
const app = () => ({ version: 2, name: 'A', sensitiveSections: ['money'], pages: [{ id: '1', name: 'Open', blocks: [b('x', 't1'), b('y', 't2', { sensitive: true })] }, { id: '2', name: 'Pay', group: 'Money', blocks: [b('z', 't1')] }, { id: '3', name: 'S', group: 'Other', sensitive: true, blocks: [b('q', 't2')] }] })

test('the builder and the server agree on what is sensitive', () => {
  for (const s of [undefined, null, false, true, 'no', 0]) for (const group of [undefined, 'Money', ' MONEY ', 'other']) for (const list of [undefined, [], ['money'], [' Money'], 'money']) for (const bs of [undefined, true]) {
    const l = { sensitiveSections: list }, p = { sensitive: s, group, blocks: [b('a', 't', { sensitive: bs })] }
    assert.equal(pageSensitive(l, p), server.pageSensitive(l, p), JSON.stringify([s, group, list])); assert.equal(pageAsks(l, p), server.pageAsks(l, p))
  }
})
test('a section keeps its protection when it is renamed, joined or taken apart', () => {
  const l = app(); assert.ok(sectionSensitive(l, 'Money ')); assert.ok(!sectionSensitive(l, undefined))
  const r = sectionRenamed(l, 'Money', 'Accounts'); assert.deepEqual(r.sensitiveSections, ['accounts'])
  const j = sectionRenamed(l, 'Money', 'Other'); assert.equal(j.sensitiveSections, undefined); assert.equal(j.pages[1].sensitive, true)
  const none = sectionRenamed(l, 'Money', undefined); assert.equal(none.pages[1].sensitive, true); assert.ok(!('sensitiveSections' in none))
  assert.equal(sectionRenamed(l, 'Other', 'New'), l); assert.equal(sectionRenamed(l, 'Money', 'MONEY'), l)
  const off = setSectionSensitive(l, 'money', false); assert.ok(!('sensitiveSections' in off)); assert.deepEqual(setSectionSensitive(l, 'Other', true).sensitiveSections, ['money', 'other'])
})
test('warns when the same table is open on another page', () => {
  const l = app(), t = (bs) => bs.map((x) => x.tableId)
  assert.deepEqual([...alsoOpenOn(l, l.pages[1], undefined, t)], [['t1', ['Open']]]); assert.deepEqual([...alsoOpenOn(l, l.pages[2], undefined, t)], [], 'only behind a PIN elsewhere')
  l.pages[0].blocks.push(b('k', 't2')); assert.deepEqual([...alsoOpenOn(l, l.pages[0], l.pages[0].blocks[1], t)], [['t2', ['Open']]])
})
test('taken to another app, or saved and opened again, it stays protected', () => {
  const l = app(), page = takePart(l, '2'), el = takePart(l, '2', 'z')
  assert.equal(page.layout.pages[0].sensitive, true); assert.equal(el.layout.pages[0].blocks[0].sensitive, true); assert.equal(takePart(l, '1', 'x').layout.pages[0].blocks[0].sensitive, undefined)
  const put = putPart({ version: 2, name: 'B', pages: [{ id: 'h', name: 'H', blocks: [] }] }, { kind: 'page', layout: page.layout }, 'h'); assert.ok(pageSensitive(put.layout, put.layout.pages.at(-1)))
  const m = migrateLayout(app()).layout; assert.deepEqual(m.sensitiveSections, ['money']); assert.equal(m.pages[0].blocks[1].sensitive, true)
})
test('the token of a visit is never kept on the device', () => assert.doesNotMatch(readFileSync(new URL('../src/visit.ts', import.meta.url), 'utf8'), /localStorage|sessionStorage|cookie/))
test('a sensitive setting of the wrong kind in an imported app becomes one that can be saved, and always towards asking', async () => {
  const { repairLayout } = await import('../src/normalize-core.ts'), { layoutProblems } = await import('../../server/layout-check.mjs'), { pageSensitive: serverSays } = await import('../../server/visits.mjs')
  const app = (sensitiveSections, sensitive) => ({ name: 'A', sensitiveSections, pages: [{ id: 'p', name: 'P', group: 'Accounts', sensitive, blocks: [{ id: 'b', type: 'grid', title: 'T', span: 6, sensitive, config: {} }] }] })
  for (const bad of ['yes', 'no', 1, 0, {}, []]) { const r = repairLayout(app(undefined, bad)); assert.deepEqual(layoutProblems(r.layout), []); assert.equal(r.layout.pages[0].sensitive, true); assert.equal(r.layout.pages[0].blocks[0].sensitive, true); assert.ok(r.fixed > 0) }
  for (const bad of ['accounts', ['Accounts', 5, null], {}, true, 7]) { const r = repairLayout(app(bad)); assert.deepEqual(layoutProblems(r.layout), []); assert.ok(serverSays(r.layout, r.layout.pages[0]), JSON.stringify(bad)) }
  assert.ok(!serverSays(repairLayout(app(false)).layout, { group: 'Accounts' })); const fine = app(['accounts'], true); assert.equal(repairLayout(fine).layout, fine)
})
