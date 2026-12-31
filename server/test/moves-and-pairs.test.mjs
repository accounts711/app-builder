// A card moved on a board also sets what the design says; a form's own "must not be before"; and plain words for a table that is
// not there. The real server against a small fake NocoDB.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 20000 + Math.floor(Math.random() * 1000), NC = PORT + 1000, ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.mjs')
const rows = [{ Id: 1, Title: 'Jug', Stage: 'Wet', Changed: null, By: '' }]
const cols = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Title', uidt: 'SingleLineText' }, { title: 'Stage', uidt: 'SingleSelect', colOptions: { options: [{ title: 'Wet' }, { title: 'Dry' }] } }, { title: 'Changed', uidt: 'DateTime' }, { title: 'By', uidt: 'SingleLineText' },
  { title: 'Doors', uidt: 'Time' }, { title: 'Close', uidt: 'Time' }, { title: 'Opens', uidt: 'DateTime' }, { title: 'Shuts', uidt: 'DateTime' }, { title: 'Total', uidt: 'Formula' }]
const noco = createServer((req, res) => {
  const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }, p = new URL(req.url, 'http://x').pathname
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (p.includes('mgone')) return send({ error: 'ERR_TABLE_NOT_FOUND', message: "Table 'mgone' not found" }, 404)
    if (p === '/api/v2/meta/tables/pots') return send({ id: 'pots', title: 'Pots', columns: cols })
    const one = /\/records\/(\d+)$/.exec(p)
    if (one) { const r = rows.find((x) => x.Id === +one[1]); return r ? send(r) : send({ error: 'ERR_RECORD_NOT_FOUND', message: `Record '${one[1]}' not found` }, 404) }
    if (req.method === 'PATCH') { const d = JSON.parse(b); Object.assign(rows.find((x) => x.Id === d.Id), d); return send({ Id: d.Id }) }
    if (req.method === 'POST') { const r = { Id: rows.length + 1, ...JSON.parse(b) }; rows.push(r); return send({ Id: r.Id }) }
    send({ list: rows, pageInfo: { totalRows: rows.length, isLastPage: true } })
  })
})
const client = () => { let cookie = ''; return async (method, path, body) => { const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc?.startsWith('session=')) cookie = sc.split(';')[0]; return { status: r.status, json: await r.json().catch(() => undefined) } } }
const admin = client(), sup = client()
let proc, dir, conn, app
const board = { id: 'k', type: 'kanban', title: 'Stages', span: 12, tableId: 'pots', config: { groupBy: 'Stage', editable: true, editRoles: ['supervisor'], editFields: ['Stage'], moveSet: [{ field: 'Changed', value: 'now' }, { field: 'By', value: 'board' }] } }
const form = (id, config, tableId = 'pots') => ({ id, type: 'form', title: 'Add', span: 12, tableId, config: { form: { roles: ['supervisor'], fields: config } } }), f = (field, o = {}) => ({ id: field, field, ...o })
const publish = async (blocks) => { const r = await admin('PUT', '/api/apps', { rowId: app, mode: 'publish', layout: { version: 2, popupViews: [], name: 'Pots', pages: [{ id: 'p', name: 'P', blocks }] } }); assert.equal(r.status, 200); app = r.json.rowId }
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ab-moves-'))
  await new Promise((r) => noco.listen(NC, '127.0.0.1', r))
  await new Promise((r, x) => { proc = spawn(process.execPath, [ENTRY], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(PORT), DATA_DIR: dir, EDITOR_PASSWORD: 'moves-pass-1', APP_DIST: join(dir, 'no'), NODE_ENV: 'production', SKIP_ENV_FILE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] }); proc.stdout.on('data', (d) => String(d).includes('App server on') && r()); proc.on('exit', x) })
  await admin('POST', '/api/login', { password: 'moves-pass-1' })
  conn = (await admin('POST', '/api/connections', { type: 'nocodb', name: 'Fake', url: `http://127.0.0.1:${NC}`, secret: 'tok', baseId: 'b1', writable: true })).json.id
  await publish([board, form('f', [f('Title'), f('Doors'), f('Close', { label: 'Closing time', notBefore: 'Doors' }), f('Opens'), f('Shuts', { notBefore: 'Opens' })]), form('gone', [f('Title')], 'mgone')])
  await admin('POST', '/api/users', { username: 'sue', password: 'sue-pass-1', role: 'supervisor', apps: 'all' }); assert.equal((await sup('POST', '/api/login', { username: 'sue', password: 'sue-pass-1' })).status, 200)
})
after(async () => { proc.removeAllListeners('exit'); proc.kill('SIGTERM'); noco.close(); rmSync(dir, { recursive: true, force: true }) })
const move = (changes, more = { move: true }) => sup('PATCH', '/api/records', { appId: app, blockId: 'k', key: 1, changes, ...more })

test('a moved card also sets the design’s fields, in one undo; the page cannot widen it', async () => {
  const r = await move({ Stage: 'Dry' }), row = rows[0]
  assert.equal(r.status, 200); assert.ok(Math.abs(Date.parse(row.Changed) - Date.now()) < 5000); assert.deepEqual([row.Stage, row.By], ['Dry', 'board'])
  assert.equal((await sup('POST', '/api/records/undo', { undo: r.json.undo })).status, 200); assert.deepEqual([row.Stage, row.Changed, row.By], ['Wet', null, ''])
  assert.equal((await move({ Stage: 'Dry' }, {})).status, 200); assert.deepEqual([row.Stage, row.Changed], ['Dry', null], 'an ordinary edit of the field is no move')
  assert.equal((await move({ By: 'me' })).status, 403); assert.equal((await move({ Stage: 'Wet', Changed: '2026-01-01' })).status, 403); assert.equal(row.Changed, null)
})
test('a setting that no longer fits the table is said, and nothing is written', async () => {
  const at = rows[0].Stage
  for (const [field, why] of [['Gone', /not in the table any more/], ['Total', /cannot be set/], ['Id', /cannot be set/]]) {
    await publish([{ ...board, config: { ...board.config, moveSet: [{ field, value: 'x' }] } }]); const r = await move({ Stage: at === 'Wet' ? 'Dry' : 'Wet' })
    assert.equal(r.status, 400); assert.match(r.json.error, why); assert.equal(rows[0].Stage, at)
  }
})
test('a form: one field must not be before another; past midnight only when somebody said so', async () => {
  await publish([form('f', [f('Title'), f('Doors'), f('Close', { label: 'Closing time', notBefore: 'Doors' }), f('Opens'), f('Shuts', { notBefore: 'Opens' })]), form('gone', [f('Title')], 'mgone')])
  const n = rows.length, add = (values, more) => sup('POST', '/api/records', { appId: app, blockId: 'f', values, ...more })
  const day = await add({ Opens: '2026-06-01T10:00:00.000Z', Shuts: '2026-06-01T09:00:00.000Z' }); assert.equal(day.status, 400); assert.equal(day.json.error, '“Shuts” must not be before “Opens”.')
  assert.equal((await add({ Opens: '2026-06-01T10:00:00.000Z', Shuts: '2026-06-01T09:00:00.000Z' }, { nextDay: ['Shuts'] })).status, 400, 'days are never the next day')
  const night = { Doors: '22:00', Close: '01:00' }, no = await add(night); assert.equal(no.status, 400); assert.match(no.json.error, /“Closing time” is before “Doors”.*next day/); assert.equal(rows.length, n)
  assert.equal((await add(night, { nextDay: ['Close'] })).status, 200); assert.equal((await add({ Doors: '10:00', Close: '10:00' })).status, 200); assert.equal((await add({ Close: '01:00' })).status, 200)
})
test('a table that is not there: plain words for staff, which table for an admin, for reading and for saving', async () => {
  const plain = 'This part of the page is not set up here yet.'
  for (const path of ['api/v2/meta/tables/mgone', 'api/v2/tables/mgone/records?limit=5', 'api/v2/tables/mgone/records/count']) {
    const s = await sup('GET', `/nocodb/@${conn}/${path}`), a = await admin('GET', `/nocodb/@${conn}/${path}`)
    assert.deepEqual([s.status, s.json.error], [404, plain]); assert.equal(a.status, 404); assert.match(a.json.error, /“mgone” was not found in “Fake”/)
  }
  const save = (c) => c('POST', '/api/records', { appId: app, blockId: 'gone', values: { Title: 'x' } }); assert.equal((await save(sup)).json.error, plain); assert.match((await save(admin)).json.error, /“mgone”/)
  assert.match((await sup('GET', `/nocodb/@${conn}/api/v2/tables/pots/records/77`)).json.message, /Record '77' not found/, 'a record that is gone is something else')
})
