// Old and new layouts must keep opening, and designs must be movable between servers. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LAYOUT_VERSION, migrateLayout, stampVersion, stripDangerousKeys, collectRefs, rewriteRefs, planMapping, applyMapping,
  makeExport, parseImport, exportFileName, describeLayout, brokenBy, EXPORT_FORMAT, EXPORT_VERSION,
} from '../src/portable.ts'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'))
const clone = (v) => JSON.parse(JSON.stringify(v))

// ---------- migrations ----------
test('every saved layout in the fixtures opens, and opening is repeatable and does not touch the original', () => {
  const files = readdirSync(join(here, 'fixtures')).filter((f) => f.startsWith('layout-'))
  assert.ok(files.length >= 3)
  for (const f of files) {
    const original = fixture(f), before = clone(original)
    const a = migrateLayout(original)
    assert.deepEqual(original, before, `${f}: the input must not change`)
    const b = migrateLayout(a.layout)
    assert.deepEqual(b.layout, a.layout, `${f}: migrating again changes nothing`)
    assert.deepEqual(b.notes, [], `${f}: nothing left to repair`)
    assert.ok(Array.isArray(a.layout.pages)); assert.ok(a.layout.version >= LAYOUT_VERSION)
    const ids = new Set()
    for (const p of a.layout.pages) {
      assert.ok(typeof p.id === 'string' && p.id && Array.isArray(p.blocks), `${f}: page shape`)
      for (const bl of p.blocks) {
        assert.ok(bl.id && !ids.has(bl.id), `${f}: element ids are unique`); ids.add(bl.id)
        assert.ok(bl.span >= 1 && bl.span <= 12 && typeof bl.config === 'object' && bl.config !== null, `${f}: element shape`)
      }
    }
  }
})

test('the first-build layout is repaired: repeated ids, impossible widths, missing lists, unreadable pages', () => {
  const r = migrateLayout(fixture('layout-v1-early.json'))
  assert.equal(r.from, 1); assert.equal(r.layout.version, LAYOUT_VERSION); assert.equal(r.newer, false)
  assert.equal(r.layout.pages.length, 2, 'the page that was a string is dropped; the others stay')
  assert.notEqual(r.layout.pages[0].id, r.layout.pages[1].id)
  assert.deepEqual(r.layout.pages[1].blocks, [])
  const blocks = r.layout.pages[0].blocks
  assert.equal(new Set(blocks.map((b) => b.id)).size, 3)
  assert.deepEqual(blocks.map((b) => b.span), [12, 12, 1])
  assert.deepEqual(blocks[1].config, {})
  // legacy settings are still there, untouched (older shapes are still understood by the elements themselves)
  assert.deepEqual(blocks[0].config.fields, ['Item', 'Status', 'Total'])
  assert.deepEqual(blocks[0].config.filterBar[0], { field: 'Status', kind: 'select' })
  assert.ok(r.notes.length >= 4 && r.notes.every((n) => typeof n === 'string'))
})

test('a modern layout comes through unchanged apart from its version', () => {
  const before = fixture('layout-v1-modern.json')
  const r = migrateLayout(before)
  assert.deepEqual(r.notes, [])
  assert.deepEqual({ ...r.layout, version: 1 }, before)
  assert.equal(r.layout.version, LAYOUT_VERSION)
})

test('a layout from a newer builder is kept whole: unknown elements, pages and settings survive, and the version is not lowered', () => {
  const before = fixture('layout-future.json')
  const r = migrateLayout(before)
  assert.equal(r.newer, true); assert.equal(r.from, 99); assert.equal(r.layout.version, 99)
  assert.deepEqual(r.layout, before, 'nothing is removed or changed')
  assert.equal(stampVersion(r.layout).version, 99)
  assert.equal(stampVersion({ ...before, version: 1 }).version, LAYOUT_VERSION)
})

test('odd inputs never throw', () => {
  for (const bad of [null, undefined, 5, 'x', [], {}, { pages: 'nope' }, { version: 'abc', pages: [null, 3, { blocks: 'x' }] }, { version: -4, pages: [] }, { version: 2.5, pages: [] }]) {
    const r = migrateLayout(bad)
    assert.ok(Array.isArray(r.layout.pages), JSON.stringify(bad))
    assert.ok(r.layout.version >= LAYOUT_VERSION)
  }
})

test('dangerous keys in a file never get into the app', () => {
  const polluted = JSON.parse('{"a":{"__proto__":{"x":1},"constructor":{"y":2},"ok":3}}')
  const clean = stripDangerousKeys(polluted)
  assert.deepEqual(Object.keys(clean.a), ['ok'])
  assert.equal({}.x, undefined)
})

// ---------- references to one server ----------
test('every connection, table and view a design uses is found, including inside calendars, super sums, buttons and portal pages', () => {
  const refs = collectRefs(fixture('layout-v1-modern.json'))
  assert.deepEqual(refs.connections.map((c) => `${c.id}:${c.kind}`).sort(), ['conn-db:database', 'conn-n8n:n8n'])
  assert.deepEqual(refs.tables.map((t) => `${t.connectionId ?? ''}|${t.id}`).sort(), ['conn-db|tbl-orders', '|tbl-classes'].sort())
  assert.deepEqual(refs.views.map((v) => v.id), ['vw-open'])
})

test('rewriting touches the same places that were collected, and nothing else', () => {
  const l = fixture('layout-v1-modern.json')
  const out = rewriteRefs(l, {
    connection: (id) => 'N-' + id, table: (c, id) => 'T-' + id, view: (c, t, id) => 'V-' + id,
  })
  const again = collectRefs(out)
  assert.deepEqual(again.connections.map((c) => c.id).sort(), ['N-conn-db', 'N-conn-n8n'])
  assert.deepEqual(again.tables.map((t) => t.id).sort(), ['T-tbl-classes', 'T-tbl-orders'])
  assert.deepEqual(again.views.map((v) => v.id), ['V-vw-open'])
  const g = out.pages[0].blocks[0]
  assert.equal(g.config.recordViewId, 'pv1', 'ids inside the design (saved popup views) are left alone')
  assert.equal(g.config.actions[0].webhook, '/webhook/send')
  assert.deepEqual(rewriteRefs(l, {}), l, 'an empty rewriter is a no-op')
})

test('a related records list’s step tables move with the app, on the connection of the popup’s table', () => {
  const rel = (id, t1, t2) => ({ id, kind: 'related', x: 0, y: 0, w: 12, h: 5, related: { paths: [[{ linkField: 'L', tableId: t1 }, { linkField: 'A', tableId: t2 }]], fields: ['Name'] } })
  const l = {
    version: 1, name: 'x',
    popupViews: [{ id: 'pv', name: 'Event', layout: { items: [rel('r1', 'lst', 'att')] } }],
    pages: [{ id: 'p', name: 'P', blocks: [
      { id: 'b1', type: 'grid', title: '', span: 12, tableId: 'ses', connectionId: 'c1', config: { recordViewId: 'pv' } },
      { id: 'b2', type: 'grid', title: '', span: 12, tableId: 'ord', config: { record: { items: [rel('r2', 'mem', 'cls')] } } },
    ] }],
  }
  const seen = []
  const out = rewriteRefs(l, { table: (c, id) => { seen.push(`${c ?? ''}|${id}`); return id === 'cls' ? undefined : 'T-' + id } })
  assert.deepEqual(out.popupViews[0].layout.items[0].related.paths[0].map((h) => h.tableId), ['T-lst', 'T-att'])
  assert.deepEqual(out.pages[0].blocks[1].config.record.items[0].related.paths[0].map((h) => h.tableId), ['T-mem', undefined], 'a table with no match here is dropped')
  assert.ok(seen.includes('c1|lst') && seen.includes('c1|att'), 'a saved layout’s steps use the connection of the element that opens it')
  assert.ok(seen.includes('|mem'), 'the default connection')
  assert.ok(collectRefs(l).tables.some((t) => t.id === 'att' && t.connectionId === 'c1'), 'exported with the app')
})

test('a saved layout opened only from a related list’s rows takes that list’s connection (listed in any order)', () => {
  const rel = (id, t, view) => ({ id, kind: 'related', x: 0, y: 0, w: 12, h: 5, related: { paths: [[{ linkField: 'L', tableId: t }]], fields: ['Name'], ...(view ? { recordViewId: view } : {}) } })
  const l = {
    version: 1, name: 'x',
    popupViews: [{ id: 'inner', name: 'Person', layout: { items: [rel('r2', 'ord')] } }, { id: 'outer', name: 'Event', layout: { items: [rel('r1', 'att', 'inner')] } }],
    pages: [{ id: 'p', name: 'P', blocks: [
      { id: 'b1', type: 'grid', title: '', span: 12, tableId: 'ses', connectionId: 'c1', config: { recordViewId: 'outer' } },
      // a saved layout that was deleted: the block's own layout counts
      { id: 'b2', type: 'grid', title: '', span: 12, tableId: 'x', connectionId: 'c2', config: { recordViewId: 'gone', record: { items: [rel('r3', 'own')] } } },
    ] }],
  }
  const seen = []
  rewriteRefs(l, { table: (c, id) => { seen.push(`${c ?? ''}|${id}`); return id } })
  assert.ok(seen.includes('c1|att') && seen.includes('c1|ord'), seen.join(' '))
  assert.ok(seen.includes('c2|own'), seen.join(' '))
  assert.equal(seen.filter((x) => x.endsWith('|ord')).length, 1, 'each saved layout once')
})

const catalog = {
  connections: [
    { id: 'db-new', name: 'Studio DB', kind: 'database', type: 'nocodb', isDefault: true },
    { id: 'n8n-new', name: 'Studio n8n', kind: 'n8n' },
    { id: 'n8n-other', name: 'Other n8n', kind: 'n8n' },
  ],
  tables: { '': [{ id: 'T9', title: 'Classes' }], 'db-new': [{ id: 'T1', title: 'Orders' }, { id: 'T2', title: 'Classes' }] },
  views: { 'db-new|T1': [{ id: 'V1', title: 'Open orders' }, { id: 'V2', title: 'All' }] },
}
const twoDbs = { ...catalog, connections: [...catalog.connections, { id: 'db-two', name: 'Second DB', kind: 'database', type: 'nocodb' }] }   // nothing to choose between them by
const refs = {
  connections: [{ id: 'conn-db', kind: 'database', name: 'Studio DB' }, { id: 'conn-n8n', kind: 'n8n', name: 'studio n8n' }],
  tables: [{ connectionId: 'conn-db', id: 'tbl-orders', title: 'orders' }, { id: 'tbl-classes', title: 'Classes' }],
  views: [{ connectionId: 'conn-db', tableId: 'tbl-orders', id: 'vw-open', title: 'Open orders' }],
}

test('mapping onto another server matches by name when ids differ, and says what it could not match', () => {
  const m = planMapping(refs, catalog)
  assert.deepEqual(m.connections, { 'conn-db': 'db-new', 'conn-n8n': 'n8n-new' })
  assert.deepEqual(m.tables, { 'conn-db|tbl-orders': 'T1', '|tbl-classes': 'T9' })
  assert.deepEqual(m.views, { 'conn-db|tbl-orders|vw-open': 'V1' })
  const missing = planMapping({ ...refs, connections: [{ id: 'conn-db', kind: 'database', name: 'Unknown DB' }, refs.connections[1]] }, twoDbs)
  assert.equal(missing.connections['conn-db'], null)
  assert.equal(missing.tables['conn-db|tbl-orders'], null, 'tables of an unmatched connection cannot be matched')
  assert.equal(missing.views['conn-db|tbl-orders|vw-open'], null)
})

test('the same ids are kept when the target is the same server, unless the name says it is a different thing', () => {
  const same = planMapping(
    { connections: [{ id: 'db-new', kind: 'database', name: 'Studio DB' }], tables: [{ connectionId: 'db-new', id: 'T1', title: 'Orders' }], views: [{ connectionId: 'db-new', tableId: 'T1', id: 'V2', title: 'All' }] }, catalog)
  assert.deepEqual([same.connections['db-new'], same.tables['db-new|T1'], same.views['db-new|T1|V2']], ['db-new', 'T1', 'V2'])
  const renamed = planMapping({ connections: [], tables: [{ connectionId: 'db-new', id: 'T1', title: 'Classes' }], views: [] }, { ...catalog, connections: catalog.connections })
  assert.equal(renamed.tables['db-new|T1'] ?? null, null, 'unknown connection in refs: not guessed')
  const byTitle = planMapping({ connections: [{ id: 'db-new', kind: 'database', name: 'Studio DB' }], tables: [{ connectionId: 'db-new', id: 'T1', title: 'Classes' }], views: [] }, catalog)
  assert.equal(byTitle.tables['db-new|T1'], 'T2', 'same id but a different title: the title wins')
})

test('applying a mapping rewrites the design; unmatched ids stay as they were; unmatched views are dropped', () => {
  const l = fixture('layout-v1-modern.json')
  const a = applyMapping(l, planMapping(refs, catalog))
  const g = a.layout.pages[0].blocks[0]
  assert.deepEqual([g.connectionId, g.tableId, g.viewId], ['db-new', 'T1', 'V1'])
  assert.equal(g.config.actions[0].connectionId, 'n8n-new')
  assert.equal(a.layout.pages[3].portal.connectionId, 'n8n-new')
  const s2 = a.layout.pages[1].blocks[0].config.calendar.sources[1]
  assert.equal(s2.connectionId, undefined); assert.equal(s2.tableId, 'T9')
  assert.deepEqual(a.unmatched, { connections: 0, tables: 0 }); assert.equal(a.droppedViews, 0)

  const m = planMapping({ ...refs, connections: [{ id: 'conn-db', kind: 'database', name: 'Nope' }, refs.connections[1]] }, twoDbs)
  const b = applyMapping(l, m)
  assert.equal(b.layout.pages[0].blocks[0].connectionId, 'conn-db', 'kept, not lost')
  assert.equal(b.layout.pages[0].blocks[0].tableId, 'tbl-orders')
  assert.equal(b.layout.pages[0].blocks[0].viewId, undefined)
  assert.deepEqual(b.unmatched, { connections: 1, tables: 1 }); assert.equal(b.droppedViews, 1)
  assert.deepEqual(l, fixture('layout-v1-modern.json'), 'the source is untouched')
})

// ---------- the export file ----------
test('export then import round-trips the layout, names the things it uses, and holds no secrets', () => {
  const layout = fixture('layout-v1-modern.json')
  const file = makeExport([{ name: 'Studio', published: true, layout, refs }], new Date('2026-11-11T10:00:00Z'))
  assert.equal(file.format, EXPORT_FORMAT); assert.equal(file.formatVersion, EXPORT_VERSION); assert.equal(file.generator.layoutVersion, LAYOUT_VERSION)
  assert.equal(file.apps[0].layout.version, LAYOUT_VERSION)
  const text = JSON.stringify(file)
  assert.ok(!/secret|password|token/i.test(text.replace(/"(source|kind)":"[^"]*"/g, '')), 'no credentials in the file')
  const back = parseImport(text)
  assert.equal(back.ok, true)
  assert.equal(back.apps.length, 1)
  assert.deepEqual({ ...back.apps[0].layout, version: 1 }, layout)
  assert.deepEqual(back.apps[0].refs.connections.map((c) => c.name).filter(Boolean).sort(), ['Studio DB', 'studio n8n'])
  assert.equal(back.apps[0].published, true)
  assert.deepEqual(describeLayout(back.apps[0].layout), { pages: 4, elements: 4, portalPages: 1 })
})

test('import takes an export file, a bare layout, or the server’s saved rows, and brings each up to date', () => {
  const early = fixture('layout-v1-early.json')
  const one = parseImport(JSON.stringify(early))
  assert.equal(one.ok, true); assert.equal(one.apps[0].layout.version, LAYOUT_VERSION); assert.ok(one.apps[0].notes.length > 0); assert.ok(one.notes[0].includes('single layout'))
  const rows = parseImport(JSON.stringify({ next: 3, rows: [
    { Id: 1, name: 'A', layout: JSON.stringify(fixture('layout-v1-modern.json')) },
    { Id: 2, name: 'B', layout: JSON.stringify({ ...early, unpublished: true, draft: { ...early, name: 'B draft' } }) },
  ] }))
  assert.equal(rows.ok, true); assert.equal(rows.apps.length, 2)
  assert.equal(rows.apps[1].layout.name, 'B draft', 'the latest work is taken')
  assert.equal(rows.apps[1].published, false)
  assert.ok(!('draft' in rows.apps[1].layout) && !('unpublished' in rows.apps[1].layout))
  assert.equal(parseImport(JSON.stringify([{ layout: early }])).ok, true)
  // ids are collected from the layout even when the file has no names
  assert.ok(rows.apps[0].refs.tables.some((t) => t.id === 'tbl-orders'))
})

test('import explains what is wrong with a file instead of failing', () => {
  const bad = (text, re) => { const r = parseImport(text); assert.equal(r.ok, false, text); assert.match(r.error, re, text) }
  bad('not json {', /not valid JSON/)
  bad('42', /does not look like an exported app/)
  bad('{"hello":1}', /does not look like an exported app/)
  bad(JSON.stringify({ format: EXPORT_FORMAT, formatVersion: 1, apps: [] }), /No app with pages/)
  bad(JSON.stringify({ format: EXPORT_FORMAT, formatVersion: 1 }), /no apps/)
  bad(JSON.stringify({ format: EXPORT_FORMAT, formatVersion: 'x', apps: [] }), /format number/)
  bad(JSON.stringify({ format: EXPORT_FORMAT, formatVersion: EXPORT_VERSION + 1, apps: [{ layout: { pages: [] } }] }), /newer builder/)
  bad(JSON.stringify([{ layout: 'oops' }, { layout: { name: 'x' } }]), /No app with pages/)
})

test('an imported file cannot smuggle in prototype keys', () => {
  const r = parseImport('{"format":"app-builder-export","formatVersion":1,"apps":[{"name":"x","layout":{"pages":[],"__proto__":{"polluted":true},"constructor":{"a":1}}}]}')
  assert.equal(r.ok, true)
  assert.equal({}.polluted, undefined)
  assert.ok(!Object.prototype.hasOwnProperty.call(r.apps[0].layout, 'constructor'))
})

test('export file names are tidy', () => {
  assert.equal(exportFileName('Studio — Orders & Classes!', new Date('2026-11-11T10:00:00Z')), 'studio-orders-classes-2026-11-11.app-builder.json')
  assert.equal(exportFileName('', new Date('2026-11-11T10:00:00Z')), 'app-2026-11-11.app-builder.json')
})

test('record review blocks: every table they use is listed, remapped on import, and kept when opened', () => {
  const rv = { id: 'r1', type: 'review', title: 'Review', span: 12, config: { review: { sources: [
    { id: 's1', label: 'A', connectionId: 'c1', tableId: 'tA', viewId: 'vA', actions: [{ id: 'a1', label: 'Go', webhook: '/webhook/x', connectionId: 'n1' }], badges: [{ id: 'b', icon: 'star', label: 'x', when: [{ field: 'F', op: 'eq', value: '1' }] }] },
    { id: 's2', label: 'B', tableId: 'tB', badges: [] }] } } }
  const layout = { version: LAYOUT_VERSION, name: 'R', pages: [{ id: 'p', name: 'P', blocks: [rv] }] }
  const refs = collectRefs(layout)
  assert.deepEqual(refs.tables.map((t) => t.id).sort(), ['tA', 'tB'])
  assert.deepEqual(refs.views.map((v) => v.id), ['vA'])
  assert.deepEqual(refs.connections.map((c) => c.id).sort(), ['c1', 'n1']) // the database and the n8n of the record view's buttons
  const moved = rewriteRefs(layout, { table: (_c, id) => 'new-' + id, view: (_c, _t, id) => 'new-' + id, connection: (id) => 'new-' + id })
  const src = moved.pages[0].blocks[0].config.review.sources
  assert.deepEqual(src.map((s) => s.tableId), ['new-tA', 'new-tB'])
  assert.equal(src[0].viewId, 'new-vA'); assert.equal(src[0].connectionId, 'new-c1'); assert.equal(src[0].actions[0].connectionId, 'new-n1')
  assert.deepEqual(src[0].badges, rv.config.review.sources[0].badges) // the badge conditions are field names, not ids: untouched
  const opened = migrateLayout(clone(layout)).layout
  assert.deepEqual(opened.pages[0].blocks[0], rv)
})

test('form blocks: their table and connection are listed and remapped on import, and kept when opened', () => {
  const fm = { id: 'f1', type: 'form', title: 'Add', span: 6, connectionId: 'c1', tableId: 'tA', config: { form: { fields: [{ id: 'x', field: 'Item', required: true }, { id: 'y', field: 'Status', hidden: true, default: 'New' }], roles: ['supervisor'], columns: 2 } } }
  const layout = { version: LAYOUT_VERSION, name: 'F', pages: [{ id: 'p', name: 'P', blocks: [fm] }] }
  const refs = collectRefs(layout)
  assert.deepEqual(refs.tables.map((t) => t.id), ['tA']); assert.deepEqual(refs.connections.map((c) => c.id), ['c1'])
  const moved = rewriteRefs(layout, { table: (_c, id) => 'new-' + id, connection: (id) => 'new-' + id })
  assert.equal(moved.pages[0].blocks[0].tableId, 'new-tA'); assert.equal(moved.pages[0].blocks[0].connectionId, 'new-c1')
  assert.deepEqual(moved.pages[0].blocks[0].config, fm.config) // fields are column names, not ids: untouched
  assert.deepEqual(migrateLayout(clone(layout)).layout.pages[0].blocks[0], fm)
})

test('moving between NocoDB and Postgres: tables match when names differ only by capitals, spaces and underscores', () => {
  // the design came from NocoDB ("Pottery Classes", ids like m3x9) and goes to Postgres (pottery_classes, the id IS the name), and back
  const toPg = { connections: [{ id: 'pg', kind: 'database', name: 'Studio Postgres' }], tables: { pg: [{ id: 'pottery_classes', title: 'pottery_classes' }, { id: 'orders', title: 'orders' }, { id: 'order_items', title: 'order_items' }] }, views: {} }
  const fromNoco = { connections: [{ id: 'nc', kind: 'database', name: 'Studio Postgres' }], tables: [{ connectionId: 'nc', id: 'm3x9', title: 'Pottery Classes' }, { connectionId: 'nc', id: 'm4', title: 'Orders' }], views: [] }
  const a = planMapping(fromNoco, toPg)
  assert.deepEqual(a.tables, { 'nc|m3x9': 'pottery_classes', 'nc|m4': 'orders' })
  const toNoco = { connections: [{ id: 'nc', kind: 'database', name: 'Studio Postgres' }], tables: { nc: [{ id: 'm3x9', title: 'Pottery Classes' }, { id: 'm4', title: 'Orders' }] }, views: {} }
  const fromPg = { connections: [{ id: 'pg', kind: 'database', name: 'Studio Postgres' }], tables: [{ connectionId: 'pg', id: 'pottery_classes', title: 'pottery_classes' }, { connectionId: 'pg', id: 'orders', title: 'orders' }], views: [] }
  assert.deepEqual(planMapping(fromPg, toNoco).tables, { 'pg|pottery_classes': 'm3x9', 'pg|orders': 'm4' })
  // two tables that only differ by those characters are never guessed between
  const twins = { ...toPg, tables: { pg: [{ id: 'a_b', title: 'a_b' }, { id: 'ab', title: 'ab' }] } }
  assert.equal(planMapping({ connections: fromNoco.connections, tables: [{ connectionId: 'nc', id: 'x', title: 'A B' }], views: [] }, twins).tables['nc|x'], null)
})

test('charts over time: their tables and the shared field map are listed, remapped together on import, and kept when opened', () => {
  const tc = { id: 't1', type: 'timechart', title: 'Sales', span: 12, config: { timechart: { sources: [
    { id: 's1', connectionId: 'c1', tableId: 'tA' }, { id: 's2', tableId: 'tB', departments: ['Mugs'] }], measure: { agg: 'sum', common: 'money' }, range: 'last12w' } } }
  const fieldMap = { common: [{ key: 'date', label: 'Sale date', kind: 'date', builtIn: true }], tables: [
    { connectionId: 'c1', tableId: 'tA', name: 'Classes', color: '#2f6fb0', cells: { date: { how: 'field', field: 'Sold' } } },
    { tableId: 'tB', name: 'Shop', color: '#c0522d', deptField: 'Dept', cells: { date: { how: 'field', field: 'When' } } },
    { connectionId: 'c1', tableId: 'tC', name: 'Spare', color: '#777777', cells: {} }] }
  const layout = { version: LAYOUT_VERSION, name: 'T', fieldMap, pages: [{ id: 'p', name: 'P', blocks: [tc] }] }
  const refs = collectRefs(layout)
  assert.deepEqual(refs.tables.map((t) => t.id).sort(), ['tA', 'tB', 'tC']) // a mapped table on no chart still travels with the app
  assert.deepEqual(refs.connections.map((c) => c.id), ['c1'])
  const moved = rewriteRefs(layout, { table: (_c, id) => 'new-' + id, connection: (id) => 'new-' + id })
  const src = moved.pages[0].blocks[0].config.timechart.sources
  assert.deepEqual(src.map((s) => [s.connectionId, s.tableId]), [['new-c1', 'new-tA'], [undefined, 'new-tB']])
  assert.deepEqual(src.map((s) => s.id), ['s1', 's2']); assert.deepEqual(src[1].departments, ['Mugs'])
  assert.deepEqual(moved.fieldMap.tables.map((t) => [t.connectionId, t.tableId]), [['new-c1', 'new-tA'], [undefined, 'new-tB'], ['new-c1', 'new-tC']])
  assert.deepEqual(moved.fieldMap.tables[0].cells, fieldMap.tables[0].cells) // field names, not ids: untouched
  assert.deepEqual(moved.fieldMap.common, fieldMap.common)
  // a broken field map never throws
  assert.doesNotThrow(() => rewriteRefs({ ...layout, fieldMap: { tables: 'x' } }, { table: (_c, id) => id }))
  assert.doesNotThrow(() => rewriteRefs({ ...layout, fieldMap: 7 }, { table: (_c, id) => id }))
  const opened = migrateLayout(clone(layout)).layout
  assert.deepEqual(opened.pages[0].blocks[0], tc); assert.deepEqual(opened.fieldMap, fieldMap)
})

// ---------- a connection with another name and id ----------
const nc = (id, name, more = {}) => ({ id, name, kind: 'database', type: 'nocodb', ...more })
const ids = (...l) => l.map((id) => ({ id, title: `Table ${id}` }))
const using = (conn, ...tables) => ({ connections: [conn], tables: tables.map((id) => ({ connectionId: conn.id, id, title: `Table ${id}` })), views: [] })
const old = nc('old', 'Studio data')

test('a connection with another name: the one holding most of the design’s table ids is chosen, and says why', () => {
  const cat = { connections: [nc('a', 'First', { isDefault: true }), nc('b', 'Second'), nc('c', 'Third')], tables: { '': ids('x'), a: ids('x'), b: ids('t1', 't2', 'x'), c: ids('t3') }, views: {} }
  const m = planMapping(using(old, 't1', 't2', 't3'), cat)
  assert.equal(m.connections.old, 'b'); assert.match(m.chosen.old, /2 of the 3 tables/)
  assert.deepEqual(m.tables, { 'old|t1': 't1', 'old|t2': 't2', 'old|t3': null })
  // the same name or id on a connection that holds none of them does not win from it
  assert.equal(planMapping(using(old, 't1', 't2'), { ...cat, connections: [...cat.connections, nc('d', 'Studio data')], tables: { ...cat.tables, d: ids('y') } }).connections.old, 'b')
  assert.equal(planMapping(using(old, 't1', 't2'), { ...cat, connections: [...cat.connections, nc('old', 'Studio data')], tables: { ...cat.tables, old: ids('y') } }).connections.old, 'b')
  // but one that could not list its tables, or holds some, stays
  for (const own of [[], ids('t1')]) assert.equal(planMapping(using(old, 't1', 't2'), { ...cat, connections: [...cat.connections, nc('d', 'Studio data')], tables: { ...cat.tables, d: own } }).connections.old, 'd')
  // what the person chose always counts
  const own = planMapping(using(old, 't1', 't2'), cat, { connections: { old: null } })
  assert.equal(own.connections.old, null); assert.deepEqual(own.chosen, {})
})

test('a NocoDB connection and the Postgres behind it hold the same table ids: the same type is chosen', () => {
  const pg = { id: 'pg', name: 'Behind it', kind: 'database', type: 'postgres', isDefault: true }
  const cat = { connections: [pg, nc('n', 'Live')], tables: { '': ids('t1'), pg: ids('t1'), n: ids('t1') }, views: {} }
  assert.equal(planMapping(using(old, 't1'), cat).connections.old, 'n')
  assert.equal(planMapping(using({ ...old, type: 'postgres' }, 't1'), cat).connections.old, 'pg')
  assert.equal(planMapping(using(old, 't1'), { ...cat, connections: [{ ...pg, name: 'Studio data' }, nc('n', 'Live')] }).connections.old, 'n', 'also when the Postgres one has the name')
  assert.equal(planMapping(using({ ...old, type: undefined }, 't1'), cat).connections.old, 'pg', 'type not known: the default')
})

test('no table ids to go by: the only connection of that type is chosen; between several nothing is guessed', () => {
  const n8n = { id: 'w', kind: 'n8n', name: 'Flows', type: 'n8n' }, here = (id) => ({ id, name: id, kind: 'n8n', type: 'n8n' })
  const one = planMapping({ connections: [old, n8n], tables: [], views: [] }, { connections: [nc('a', 'Any'), { ...nc('p', 'Pg'), type: 'postgres' }, here('w1')], tables: {}, views: {} })
  assert.deepEqual(one.connections, { old: 'a', w: 'w1' }); assert.match(one.chosen.w, /only n8n connection/)
  const many = planMapping({ connections: [old, n8n], tables: [], views: [] }, { connections: [nc('a', 'Any'), nc('b', 'Other'), here('w1'), here('w2')], tables: {}, views: {} })
  assert.deepEqual(many.connections, { old: null, w: null })
  // less than half of the tables, but in the default one
  const def = planMapping(using(old, 't1', 't2', 't3'), { connections: [nc('a', 'Any', { isDefault: true }), nc('b', 'Other')], tables: { a: ids('t1'), b: ids('z') }, views: {} })
  assert.equal(def.connections.old, 'a')
})

test('what will not work is counted per element, page and connection before importing', () => {
  const l = fixture('layout-v1-modern.json')
  assert.deepEqual(brokenBy(l, planMapping(refs, catalog)), { elements: 0, pages: 0, connections: {} })
  const m = planMapping({ ...refs, connections: [{ id: 'conn-db', kind: 'database', name: 'Nope' }, { id: 'conn-n8n', kind: 'n8n', name: 'Nope' }] }, twoDbs)
  // the grid, the button, the calendar, the super sum and the portal page
  assert.deepEqual(brokenBy(l, m), { elements: 5, pages: 4, connections: { 'conn-db': 3, 'conn-n8n': 3 } })
  const table = planMapping(refs, catalog); table.tables['|tbl-classes'] = null
  assert.deepEqual(brokenBy(l, table), { elements: 2, pages: 2, connections: {} })
})

// ---------- no place forgotten ----------
/**
 * A layout with every connection, table and view id that types.ts allows, made from the types themselves: a setting added there is
 * in it by itself. If this test fails, rewriteRefs (portable.ts) does not reach the new setting yet, so importing would leave old ids in it.
 */
function layoutWithEveryRef() {
  const types = new Map()
  const src = (name) => readFileSync(join(here, '..', 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '')
  const main = src('types.ts')
  for (const text of [main, ...[...main.matchAll(/^import type .* from '\.\/([\w-]+)'/gm)].map((m) => src(`${m[1]}.ts`))]) {
    for (const m of text.matchAll(/export (?:interface (\w+)(?: extends (\w+))?\s*(?=\{)|type (\w+) = )/g)) {
      const at = m.index + m[0].length
      if (m[1]) types.set(m[1], (m[2] ? `${m[2]} & ` : '') + text.slice(at, closing(text, at) + 1))
      else types.set(m[3], /^[\s\S]*?(?=\n[^\s}]|$(?![\s\S]))/.exec(text.slice(at))[0])
    }
  }
  function closing(t, i) { for (let d = 0; i < t.length; i++) { if ('{[('.includes(t[i])) d++; else if ('}])'.includes(t[i]) && --d === 0) return i } throw new Error('types.ts could not be read') }
  function split(t, sep) {   // at the separator, outside brackets
    const out = []; let from = 0
    for (let i = 0; i < t.length; i++) {
      if ('{[('.includes(t[i])) { i = closing(t, i); continue }
      sep.lastIndex = i; const m = sep.exec(t); if (m) { out.push(t.slice(from, i)); from = i + m[0].length; i = from - 1 }
    }
    return [...out, t.slice(from)].map((x) => x.trim()).filter(Boolean)
  }
  const made = []
  const sample = (type, path, within) => {
    const t = type.trim(), key = path.split('.').at(-1)
    if (/(connection|table|view)Id$/i.test(key) && key !== 'recordViewId') { made.push(path); return `old:${path}` }   // recordViewId: a layout inside the app itself
    if (key === 'kind' && t.includes("'related'")) return 'related'
    const parts = split(t, /[|&]/y)
    if (parts.length > 1) { const all = parts.map((x) => sample(x, path, within)).filter((x) => x !== undefined); return all.every((x) => !Array.isArray(x) && typeof x === 'object') && all.length ? Object.assign({}, ...all) : all[0] }
    if (t.endsWith('[]')) { const one = sample(t.slice(0, -2), path, within); return one === undefined ? undefined : [one] }
    if (t.startsWith('(')) return sample(t.slice(1, -1), path, within)
    const rec = /^(?:Record<[^,]+,|Array<|Partial<)([\s\S]+)>$/.exec(t)
    if (rec) { const one = sample(rec[1], path, within); return one === undefined ? undefined : t.startsWith('R') ? { some: one } : t.startsWith('A') ? [one] : one }
    if (t.startsWith('{')) {
      const o = {}
      for (const f of split(t.slice(1, -1), /[;\n]/y)) { const m = /^(\w+)\??:\s*([\s\S]+)$/.exec(f); const v = m && sample(m[2], `${path}.${m[1]}`, within); if (v !== undefined && v !== null) o[m[1]] = v }
      return Object.keys(o).length ? o : undefined
    }
    return types.has(t) && !within.includes(t) ? sample(types.get(t), path, [...within, t]) : undefined
  }
  return { layout: sample('AppLayout', 'app', []), made }
}

test('importing reaches every place of a design that can hold a connection, table or view id', () => {
  const { layout, made } = layoutWithEveryRef()
  // the test itself still reads the types: one of each sort of place
  for (const p of ['pages.blocks.viewId', 'pages.portal.connectionId', 'pages.blocks.config.button.connectionId', 'pages.blocks.config.actions.copy.days.tableId', 'pages.blocks.config.calendar.sources.linked.tableId',
    'pages.blocks.config.calendar.heat.viewId', 'pages.blocks.config.supersum.figures.tableId', 'pages.blocks.config.summary.figures.tableId', 'pages.blocks.config.alert.figures.tableId', 'pages.blocks.config.timechart.sources.tableId',
    'pages.blocks.config.review.sources.record.items.related.paths.tableId', 'pages.blocks.config.times.blocked.tableId', 'pages.blocks.config.times.webhookConnectionId', 'pages.blocks.config.drill.viewId',
    'pages.blocks.config.related.action.alsoUpdate.tableId', 'popupViews.actions.connectionId', 'popupViews.layout.items.related.second.alsoUpdate.tableId', 'fieldMap.tables.tableId']) assert.ok(made.includes(`app.${p}`), `not in the made-up design: ${p}`)
  const move = (id) => id.replace(/^old:/, 'new:')
  const out = rewriteRefs(layout, { connection: move, table: (_c, id) => move(id), view: (_c, _t, id) => move(id) })
  const left = []
  const walk = (v) => { if (typeof v === 'string') { if (v.startsWith('old:')) left.push(v.slice(4)) } else if (v && typeof v === 'object') Object.values(v).forEach(walk) }
  walk(out)
  assert.deepEqual(left, [], 'rewriteRefs in portable.ts leaves these ids of the old server')
  const seen = collectRefs(layout), all = [...seen.connections, ...seen.tables, ...seen.views].map((x) => x.id.slice(4))
  assert.deepEqual([...new Set(all)].sort(), [...new Set(made)].sort(), 'and all are in the export file')
})
