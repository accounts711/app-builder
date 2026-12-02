// NocoDB's own record history: turning its audit rows into ours, merging, and failing quietly. No network: a fake `get` is passed in.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchNocoHistory, mapAudit, mergeHistory, toIso } from '../nocoaudit.mjs'

const meta = (o) => JSON.stringify({ column_meta: Object.fromEntries(Object.entries(o).map(([title, type], i) => [i, { id: 'c' + i, title, type }])) })
const row = (op, details, extra = {}) => ({ id: 'a' + Math.random(), op_type: op, user: 'owner@example.com', created_at: '2026-11-15 22:42:24', details, ...extra })

test('times without a zone are read as UTC', () => {
  assert.equal(toIso('2026-11-15 22:42:24'), '2026-11-15T22:42:24.000Z')
  assert.equal(toIso('2026-11-15T22:42:24+01:00'), '2026-11-15T21:42:24.000Z')
  assert.equal(toIso('nonsense'), undefined); assert.equal(toIso(undefined), undefined)
})

test('an update becomes before/after changes, without system fields or unchanged values', () => {
  const e = mapAudit(row('DATA_UPDATE', JSON.stringify({
    old_data: { Qty: 2, Status: 'New', UpdatedAt: 'a' }, data: { Qty: 9, Status: 'New', UpdatedAt: 'b' },
    ...JSON.parse(meta({ Qty: 'Number', Status: 'SingleSelect', UpdatedAt: 'LastModifiedTime' })),
  })))
  assert.deepEqual(e.changes, { Qty: { from: 2, to: 9 } })
  assert.equal(e.action, 'edit'); assert.equal(e.source, 'nocodb'); assert.equal(e.who, 'owner@example.com'); assert.equal(e.at, '2026-11-15T22:42:24.000Z')
})
test('an update that only touched system fields is dropped', () => {
  assert.equal(mapAudit(row('DATA_UPDATE', { old_data: { UpdatedAt: 'a' }, data: { UpdatedAt: 'b' }, column_meta: {} })), undefined)
})
test('an insert lists what was filled in; deletes and links become short notes', () => {
  const c = mapAudit(row('DATA_INSERT', { data: { Item: 'Mug', Note: null, Id: 5 }, column_meta: { a: { title: 'Id', type: 'ID' } } }))
  assert.equal(c.action, 'create'); assert.deepEqual(c.created, { Item: 'Mug' })
  assert.equal(mapAudit(row('DATA_DELETE', '{}')).note, 'Deleted this record')
  assert.equal(mapAudit(row('DATA_LINK', '{}')).action, 'note')
})
test('pictures are shown as a count, never as links', () => {
  const e = mapAudit(row('DATA_UPDATE', {
    old_data: { Photo: [{ url: 'https://x/1.png' }] }, data: { Photo: [{ url: 'https://x/1.png' }, { url: 'https://x/2.png' }] }, column_meta: { p: { title: 'Photo', type: 'Attachment' } },
  }))
  assert.deepEqual(e.changes.Photo, { from: '1 picture', to: '2 pictures' })
  assert.ok(!JSON.stringify(e).includes('https://'))
})
test('things that are not data changes, and broken rows, are skipped', () => {
  assert.equal(mapAudit(row('COMMENT_CREATE', '{}')), undefined)
  assert.equal(mapAudit(row('DATA_UPDATE', 'not json')), undefined)
  assert.equal(mapAudit({ op_type: 'DATA_UPDATE', details: '{}' }), undefined) // no time
  assert.equal(mapAudit(null), undefined)
})

test('merging: our own edit is not shown twice, other NocoDB changes are, in time order', () => {
  const ours = [{ at: '2026-11-15T22:42:24.000Z', who: 'sue', action: 'edit', changes: { Qty: { from: 2, to: 9 } } }]
  const theirs = [
    { at: '2026-11-15T22:42:25.500Z', who: 'owner@example.com', source: 'nocodb', action: 'edit', changes: { Qty: { from: 2, to: 9 }, UpdatedBy: { from: 'x', to: 'y' } } }, // the same save, seen by NocoDB
    { at: '2026-11-15T22:40:00.000Z', who: 'owner@example.com', source: 'nocodb', action: 'edit', changes: { Note: { from: null, to: 'typed in NocoDB' } } },
    { at: '2026-11-15T22:42:25.000Z', who: 'owner@example.com', source: 'nocodb', action: 'edit', changes: { Qty: { from: 9, to: 11 } } }, // same time, different value
    { at: '2026-11-15T23:00:00.000Z', who: 'owner@example.com', source: 'nocodb', action: 'note', note: 'Deleted this record' },
  ]
  const m = mergeHistory(ours, theirs)
  assert.equal(m.length, 4)
  assert.deepEqual(m.map((e) => e.at), [...m.map((e) => e.at)].sort())
  assert.ok(m.some((e) => e.changes?.Note)); assert.ok(m.some((e) => e.changes?.Qty?.to === 11)); assert.ok(m.some((e) => e.note))
  assert.equal(m.filter((e) => e.changes?.Qty?.to === 9).length, 1)
  assert.equal(m.find((e) => e.changes?.Qty?.to === 9).who, 'sue') // ours wins, with the real person's name
})
test('merging with nothing on either side', () => {
  assert.deepEqual(mergeHistory([], []), [])
  assert.equal(mergeHistory([{ at: '2026-01-01T00:00:00.000Z', action: 'edit', changes: {} }], []).length, 1)
})

const conn = { url: 'http://nc.local/', secret: 'tok', baseId: 'pbase' }
test('fetching: builds the right call, follows the paging cursor, maps the rows', async () => {
  const urls = []
  const pages = [
    { list: [row('DATA_UPDATE', { old_data: { A: 1 }, data: { A: 2 }, column_meta: {} }, { id: 'id2' })], pageInfo: { isLastPage: false } },
    { list: [row('DATA_INSERT', { data: { A: 1 }, column_meta: {} }, { id: 'id1' })], pageInfo: { isLastPage: true } },
  ]
  const r = await fetchNocoHistory(conn, 'mtable', 7, { get: async (u) => { urls.push(u); return { status: 200, json: pages.shift() } } })
  assert.equal(r.ok, true); assert.equal(r.entries.length, 2)
  assert.match(urls[0], /^http:\/\/nc\.local\/api\/v2\/internal\/noco\/pbase\?/)
  assert.match(urls[0], /operation=recordAuditList/); assert.match(urls[0], /fk_model_id=mtable/); assert.match(urls[0], /row_id=7/)
  assert.match(urls[1], /cursor=id2%7C/) // the last row's id and time, as NocoDB expects
})
test('fetching: every kind of failure is a plain message, not an exception', async () => {
  const get = (status, json) => async () => ({ status, json })
  assert.equal((await fetchNocoHistory(conn, 't', 1, { get: get(404) })).status, 404)
  assert.match((await fetchNocoHistory(conn, 't', 1, { get: get(403) })).message, /did not allow/)
  assert.match((await fetchNocoHistory(conn, 't', 1, { get: get(500) })).message, /500/)
  assert.match((await fetchNocoHistory(conn, 't', 1, { get: get(200, { nope: 1 }) })).message, /understand/)
  const boom = await fetchNocoHistory(conn, 't', 1, { get: async () => { throw new Error('ECONNREFUSED') } })
  assert.equal(boom.ok, false); assert.match(boom.message, /ECONNREFUSED/)
})
