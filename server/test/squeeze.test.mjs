// Answers travel compressed, and what NocoDB says about a table is trimmed and kept for a moment. The real server, a pretend NocoDB.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer, request } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { takesGzip } from '../squeeze.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const list = Array.from({ length: 300 }, (_, i) => ({ Id: i + 1, Title: 'Evening wheel class ' + i, Notes: i % 2 ? 'Bring an apron – é' : null }))
const RECORDS = JSON.stringify({ list, pageInfo: { totalRows: 300 } }), PICTURE = Buffer.alloc(50000, 7)
let metaAsked = 0, metaSays = 200, dropped = 0, base, port, dir, proc, conn, logs = ''
const column = (id, more) => ({ id, title: 'F ' + id, column_name: id, uidt: 'SingleLineText', pk: null, meta: { long: 'x'.repeat(500) }, ...more })
const nocodb = createServer(async (req, res) => {
  const p = req.url.split('?')[0], type = { 'content-type': 'application/json; charset=utf-8' }
  if (p === '/api/v2/meta/tables/classes') {
    metaAsked++; await wait(40)
    if (metaSays !== 200) { res.writeHead(metaSays, type); return res.end('{"msg":"not now"}') }
    res.writeHead(200, type); return res.end(JSON.stringify({ id: 'classes', title: 'Classes', meta: { a: 1 }, views: [1], columns: [column('c1', { pk: true }), column('c2', { colOptions: { id: 'x', options: [{ id: 'o1', title: 'Open', color: '#abc', order: 1, fk_column_id: 'c2' }] } }), column('c3', { uidt: 'Links', colOptions: { type: 'hm', fk_related_model_id: 'guests', fk_index_name: 'i' } })] }))
  }
  if (p === '/api/v2/tables/classes/records') { res.writeHead(200, { ...type, etag: '"abc"', 'content-length': Buffer.byteLength(RECORDS) }); return res.end(req.method === 'HEAD' ? undefined : RECORDS) }
  if (p === '/api/v2/tables/zipped/records') { const b = gzipSync(RECORDS); res.writeHead(200, { ...type, 'content-encoding': 'gzip', 'content-length': b.length }); return res.end(b) }
  if (p === '/api/v2/tables/few/records') { const b = '{"list":[]}'; res.writeHead(200, { ...type, 'content-length': b.length }); return res.end(b) }
  if (p === '/api/v2/tables/broken/records') { res.writeHead(200, type); res.write(RECORDS.slice(0, 9000)); return setTimeout(() => res.destroy(), 30) }
  if (p === '/api/v2/tables/endless/records') { res.on('close', () => { clearInterval(t); dropped++ }); res.writeHead(200, type); const t = setInterval(() => res.write(RECORDS), 5); return }
  if (p.startsWith('/download/')) { res.writeHead(200, { 'content-type': 'image/png', 'content-length': PICTURE.length, 'cache-control': 'public, max-age=60' }); return res.end(PICTURE) }
  res.writeHead(404, type); res.end('{"msg":"no such table"}')
})
/** A plain request: nothing is unpacked or added on the way. */
const raw = (path, { method = 'GET', cookie = admin, headers = {}, body } = {}) => new Promise((ok, no) => {
  const r = request(base + path, { method, headers: { cookie, 'content-type': 'application/json', ...headers } }, (res) => {
    const parts = []; res.on('data', (d) => parts.push(d)); res.on('error', no)
    res.on('end', () => { const b = Buffer.concat(parts); ok({ status: res.statusCode, headers: res.headers, body: b, text: () => String(res.headers['content-encoding'] === 'gzip' ? gunzipSync(b) : b) }) })
  })
  r.on('error', no); r.end(body && JSON.stringify(body))
})
const signIn = async (body) => { const r = await raw('/api/login', { method: 'POST', cookie: '', body }); assert.equal(r.status, 200); return r.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ') }
const GZ = { headers: { 'accept-encoding': 'gzip, deflate, br' } }, data = (rest) => `/nocodb/@${conn}/${rest}`
let admin = '', sue
before(async () => {
  await new Promise((r) => nocodb.listen(0, '127.0.0.1', r))
  port = await new Promise((r) => { const s = createServer().listen(0, () => { const n = s.address().port; s.close(() => r(n)) }) })
  base = `http://127.0.0.1:${port}`; dir = mkdtempSync(join(tmpdir(), 'ab-squeeze-'))
  proc = spawn(process.execPath, [fileURLToPath(new URL('../index.mjs', import.meta.url))], { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DATA_DIR: dir, EDITOR_PASSWORD: 'admin-pass-1', APP_DIST: join(dir, 'nodist'), SKIP_ENV_FILE: '1', NOCODB_URL: '', NOCODB_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
  await new Promise((ok, no) => { proc.stdout.on('data', (d) => { logs += d; if (logs.includes('App server on')) ok() }); proc.stderr.on('data', (d) => { logs += d }); proc.on('exit', () => no(new Error(logs))) })
  admin = await signIn({ password: 'admin-pass-1' })
  conn = JSON.parse((await raw('/api/connections', { method: 'POST', body: { type: 'nocodb', name: 'Data', url: `http://127.0.0.1:${nocodb.address().port}`, secret: 'tok', baseId: 'b1' } })).body).id
  const made = await raw('/api/users', { method: 'POST', body: { username: 'sue', password: 'sue-pass-1', role: 'floor' } }); assert.equal(made.status, 200, String(made.body))
  sue = await signIn({ username: 'sue', password: 'sue-pass-1' })
})
after(() => { proc?.removeAllListeners('exit'); proc?.kill('SIGTERM'); nocodb.closeAllConnections(); nocodb.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })

test('which browsers take gzip', () => {
  const takes = (h) => takesGzip({ headers: h === undefined ? {} : { 'accept-encoding': h } })
  for (const h of ['gzip', 'br, GZIP;q=0.5', '*', 'deflate, gzip ; q=1']) assert.ok(takes(h), h)
  for (const h of [undefined, '', 'br', 'gzip;q=0', 'gzip; q=0.0, *', '*;q=0', 'x-gzip-not']) assert.ok(!takes(h), String(h))
})

test('records from NocoDB: compressed when asked for, the same words, with headers that fit', async () => {
  const path = data('api/v2/tables/classes/records?limit=300'), a = await raw(path), b = await raw(path, GZ)
  assert.equal(a.headers['content-encoding'], undefined); assert.equal(a.text(), RECORDS); assert.equal(a.headers.vary, 'accept-encoding'); assert.equal(a.headers.etag, '"abc"')
  assert.equal(b.headers['content-encoding'], 'gzip'); assert.equal(b.text(), RECORDS); assert.equal(b.headers.vary, 'accept-encoding'); assert.equal(b.headers['content-length'], undefined); assert.equal(b.headers.etag, 'W/"abc"')
  assert.ok(b.body.length * 4 < a.body.length, `${b.body.length} of ${a.body.length}`)
  const h = await raw(path, { ...GZ, method: 'HEAD' }); assert.equal(h.status, 200); assert.equal(h.body.length, 0); assert.equal(h.headers['content-encoding'], 'gzip')
})

test('small answers, pictures and errors go as they are; an answer NocoDB had packed itself arrives whole', async () => {
  const few = await raw(data('api/v2/tables/few/records'), GZ); assert.equal(few.headers['content-encoding'], undefined); assert.equal(few.headers['content-length'], '11')
  const pic = await raw(data('download/a.png'), GZ); assert.equal(pic.headers['content-encoding'], undefined); assert.equal(pic.headers['content-length'], '50000'); assert.equal(pic.headers['cache-control'], 'public, max-age=60'); assert.ok(pic.body.equals(PICTURE))
  const no = await raw(data('api/v2/meta/tables/nope'), GZ); assert.equal(no.status, 404); assert.equal(no.text(), '{"msg":"no such table"}')
  for (const o of [{}, GZ]) assert.equal((await raw(data('api/v2/tables/zipped/records'), o)).text(), RECORDS)
})

test('an answer that breaks off is an error in the browser, never a short answer, and the server lives on', async () => {
  for (const o of [{}, GZ]) await assert.rejects(raw(data('api/v2/tables/broken/records'), o))
  const was = dropped
  for (const o of [{}, GZ]) await new Promise((ok) => { const r = request(base + data('api/v2/tables/endless/records'), { headers: { cookie: admin, ...o.headers } }, (res) => res.once('data', () => { res.on('error', () => {}); r.destroy(); ok() })); r.on('error', () => {}); r.end() })
  for (let i = 0; i < 60 && dropped < was + 2; i++) await wait(50)
  assert.equal(dropped, was + 2, 'NocoDB is not left sending to nobody')
  assert.equal((await raw('/healthz')).status, 200)
})

test('the server’s own answers: big ones compressed, never kept, and a browser that leaves early does no harm', async () => {
  const pages = Array.from({ length: 200 }, (_, i) => ({ id: 'p' + i, name: 'Page ' + i, blocks: [] }))
  assert.equal((await raw('/api/apps', { method: 'PUT', body: { layout: { version: 2, name: 'Studio', pages } } })).status, 200)
  const a = await raw('/api/apps'), b = await raw('/api/apps', GZ)
  assert.equal(a.headers['content-encoding'], undefined); assert.equal(Number(a.headers['content-length']), a.body.length)
  assert.equal(b.headers['content-encoding'], 'gzip'); assert.equal(Number(b.headers['content-length']), b.body.length); assert.equal(b.text(), a.text())
  for (const r of [a, b]) { assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['content-type'], 'application/json'); assert.equal(r.headers.vary, 'accept-encoding'); assert.equal(r.headers['x-frame-options'], 'DENY') }
  for (let i = 0; i < 10; i++) { const r = request(base + '/api/apps', { headers: { cookie: admin, 'accept-encoding': 'gzip' } }); r.on('error', () => {}); r.end(); setTimeout(() => r.destroy(), i) }
  await wait(50); assert.equal((await raw('/healthz', GZ)).text(), '{"ok":true}')
})

test('what NocoDB says about a table: only what an app uses, asked once, for those who may read it', async () => {
  const path = data('api/v2/meta/tables/classes'), from = metaAsked
  metaSays = 503; const no = await raw(path); assert.equal(no.status, 503); assert.equal(no.text(), '{"msg":"not now"}'); metaSays = 200
  const at = metaAsked, all = await Promise.all(Array.from({ length: 8 }, () => raw(path, GZ)))
  assert.ok(at > from); assert.equal(metaAsked, at + 1, 'a failure is not kept, and eight at once are one question')
  const t = JSON.parse(all[7].text()); assert.deepEqual(Object.keys(t), ['id', 'title', 'columns']); assert.equal(all[0].headers['cache-control'], 'no-store')
  const h = await raw(path, { method: 'HEAD' }); assert.equal(h.status, 200); assert.equal(h.body.length, 0); assert.equal(h.headers['content-length'], String(all[7].body.length))
  assert.deepEqual(t.columns, [
    { id: 'c1', title: 'F c1', uidt: 'SingleLineText', pk: true, pv: false, system: false },
    { id: 'c2', title: 'F c2', uidt: 'SingleLineText', pk: false, pv: false, system: false, colOptions: { options: [{ id: 'o1', title: 'Open', color: '#abc' }] } },
    { id: 'c3', title: 'F c3', uidt: 'Links', pk: false, pv: false, system: false, colOptions: { fk_related_model_id: 'guests', type: 'hm' } }])
  assert.equal((await raw(path, { cookie: sue })).status, 403, 'kept or not, only for people who may read the table')
  assert.equal((await raw(path, { cookie: '' })).status, 401); assert.equal(metaAsked, at + 1)
  assert.equal((await raw(`/api/connections/${conn}`, { method: 'PUT', body: { name: 'Data 2' } })).status, 200)
  await raw(path); assert.equal(metaAsked, at + 2, 'asked again once the connection was changed')
})
