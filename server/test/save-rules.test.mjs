// What the server accepts when something is saved, on the real server with a pretend NocoDB: fields with several choices, forms with
// fields that cannot work, an admin with a draft, links to one and to several records, and their Undo.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENTRY = fileURLToPath(new URL('../index.mjs', import.meta.url)), NC = 17962, PORT = 17961
const col = (id, title, uidt, more = {}) => ({ id, title, uidt, ...more }), key = col('id', 'Id', 'ID', { pk: true }), rel = (type, to, o) => ({ colOptions: { type, fk_related_model_id: to, ...o } })
const one = { fk_child_column_id: 'r_key', fk_parent_column_id: 'id' }, many = { fk_mm_model_id: 'j', fk_child_column_id: 'id', fk_parent_column_id: 'id' }
const COLS = {
  works: [key, col('w_t', 'Title', 'SingleLineText'), col('w_n', 'Seats', 'Number'), col('w_s', 'Stage', 'SingleSelect', { colOptions: { options: [{ title: 'New' }, { title: 'Ready' }] } }), col('w_m', 'Helpers', 'MultiSelect', { colOptions: { options: [{ title: 'Ann' }, { title: 'Bo' }] } }),
    col('w_u', 'Teacher', 'User'), col('w_room', 'Room', 'LinkToAnotherRecord', rel('oo', 'rooms', one)), col('w_top', 'Topics', 'Links', rel('mm', 'topics', many))],
  rooms: [key, col('r_n', 'Name', 'SingleLineText'), col('r_key', 'works_id', 'ForeignKey'), col('r_w', 'Work', 'LinkToAnotherRecord', rel('oo', 'works', one))], topics: [key, col('t_n', 'Name', 'SingleLineText')],
}
const db = { works: [{ Id: 1, Title: 'Wheel', Stage: 'New', Helpers: null }, { Id: 2, Title: 'Glaze' }], rooms: [{ Id: 5, Name: 'Blue', works_id: null }, { Id: 6, Name: 'Shed', works_id: null }], topics: [{ Id: 7 }, { Id: 8 }, { Id: 9 }] }
const joined = { 1: [], 2: [] }
let busy = 0 // how many times the next saves are refused
const nocodb = createServer((req, res) => {
  const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }, p = new URL(req.url, 'http://x').pathname
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = b ? [].concat(JSON.parse(b)) : [], link = /tables\/(\w+)\/links\/(\w+)\/records\/(\w+)/.exec(p)
    if (link) {
      const [, , f, k] = link
      if (f === 'w_top') {
        if (req.method === 'POST' && body.some((x) => Number(x.Id) === 99)) return send({ msg: 'Record 99 not found' }, 404)
        if (req.method === 'POST') joined[k].push(...body.map((x) => Number(x.Id))); else if (req.method === 'DELETE') joined[k] = joined[k].filter((x) => !body.some((y) => Number(y.Id) === x))
        return send(req.method === 'GET' ? { list: joined[k].map((Id) => ({ Id })), pageInfo: { isLastPage: true } } : true)
      }
      // the older one-to-one link: an object for a list, and a DELETE that changes nothing
      const held = f === 'w_room' ? db.rooms.find((r) => r.works_id === Number(k)) : db.works.find((w) => w.Id === db.rooms.find((r) => r.Id === Number(k)).works_id)
      if (req.method === 'POST') { for (const r of db.rooms) if (r.works_id === Number(k)) r.works_id = null; db.rooms.find((r) => r.Id === Number(body[0].Id)).works_id = Number(k) }
      return send(req.method === 'GET' ? { list: held ? { Id: held.Id } : {} } : true)
    }
    const m = p.match(/^\/api\/v2\/(meta\/)?tables\/(\w+)(?:\/records(?:\/(\w+))?)?$/), t = m && db[m[2]]
    if (!t) return send({ msg: 'nope' }, 404)
    if (m[1]) return send({ title: m[2], columns: COLS[m[2]] })
    if (m[3]) { const r = t.find((x) => String(x.Id) === m[3]); return Number.isNaN(Number(m[3])) ? send({ error: 'ERR_INVALID_PK_VALUE', message: 'x' }, 422) : send(r ?? {}, r ? 200 : 404) }
    if (req.method === 'POST') { for (const d of body) t.push(Object.assign(d, { Id: t.length + 1 })); return send(body[0]) }
    if (req.method === 'PATCH') { if (busy) { busy--; return send({ msg: 'busy' }, 503) } if (body[0].Seats > 1e15) return send({ error: 'ERR_INVALID_VALUE_FOR_FIELD', message: "Invalid value '1e+23' for type 'Number' on column 'Seats'" }, 422); for (const d of body) Object.assign(t.find((r) => r.Id === Number(d.Id)), { ...d, Id: Number(d.Id) }); return send(body) }
    send({ list: t, pageInfo: { isLastPage: true } })
  })
})
let proc, dir, app, cookie = ''
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), c = r.headers.getSetCookie().find((x) => x.startsWith('session='))
  if (c) cookie = c.split(';')[0]
  return { status: r.status, json: await r.json().catch(() => undefined) }
}
const layout = (fields, actions, form) => ({ version: 2, name: 'Studio', popupViews: [], pages: [{ id: 'p', name: 'P', blocks: [
  { id: 'g', type: 'grid', title: 'G', span: 12, tableId: 'works', config: { editable: true, editFields: fields, actions } }, { id: 'old', type: 'grid', title: 'Old', span: 12, tableId: 'works', config: { editable: true } }, { id: 'rooms', type: 'grid', title: 'Rooms', span: 12, tableId: 'rooms', config: { editable: true, editFields: ['Work'] } },
  { id: 'r', type: 'review', title: 'R', span: 12, config: { review: { sources: [{ id: 's', label: 'S', tableId: 'works', badges: [], editable: true, editFields: fields }] } } }, { id: 'f', type: 'form', title: 'F', span: 12, tableId: 'works', config: { form: { fields: form } } }] }] })
const FORM = [{ id: '1', field: 'Title' }, { id: '2', field: 'Teacher' }, { id: '3', field: 'Gone' }, { id: '4', field: 'Helpers' }], FIELDS = ['Title', 'Seats', 'Helpers', 'Room', 'Topics', 'Teacher']
const BUTTONS = [{ id: 'bad', kind: 'update', label: 'Finish', webhook: '', set: [{ field: 'Stage', value: 'Done' }] }, { id: 'top', kind: 'update', label: 'Topic', webhook: '', set: [{ field: 'Topics', value: '9' }] }]
const save = (changes, more = {}, headers) => call('PATCH', '/api/records', { appId: app, blockId: 'g', where: 'popup', key: 1, changes, ...more }, headers), undo = (r) => call('POST', '/api/records/undo', { undo: r.json.undo })
const publish = async (l, mode = 'publish') => { const r = await call('PUT', '/api/apps', { layout: l, mode, ...(app ? { rowId: app } : {}) }); assert.equal(r.status, 200, JSON.stringify(r.json)); app = r.json.rowId }
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ab-rules-')); await new Promise((r) => nocodb.listen(NC, '127.0.0.1', r))
  await new Promise((ok, no) => { let logs = ''; proc = spawn(process.execPath, [ENTRY], { env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', PORT: String(PORT), DATA_DIR: dir, EDITOR_PASSWORD: 'server-admin-pass', APP_DIST: join(dir, 'no'), SKIP_ENV_FILE: '1' } }); for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { logs += d; if (logs.includes('App server on')) ok() }); proc.on('exit', () => no(new Error(logs))) })
  await call('POST', '/api/login', { password: 'server-admin-pass' })
  const c = await call('POST', '/api/connections', { type: 'nocodb', name: 'N', url: `http://127.0.0.1:${NC}`, secret: 'tok', baseId: 'b', writable: true, pollSeconds: 0 }); assert.equal(c.status, 200)
  await publish(layout(FIELDS, BUTTONS, FORM))
})
after(() => { proc.removeAllListeners('exit'); proc.kill('SIGTERM'); nocodb.close(); nocodb.closeAllConnections(); rmSync(dir, { recursive: true, force: true }) })

test('a field with several choices is saved where it was ticked, and nowhere else', async () => {
  assert.equal((await save({ Helpers: 'Bo, Ann' })).json.row.Helpers, 'Bo,Ann')
  assert.equal((await save({ Helpers: ['Ann'] }, { blockId: 'r', sourceId: 's' })).json.row.Helpers, 'Ann')
  assert.match((await save({ Helpers: 'Ann,Zed' })).json.error, /“Zed” is not one of the choices/)
  assert.equal((await save({ Helpers: 'Bo' }, { blockId: 'old' })).status, 403) // an older app with no list of fields
  assert.equal((await save({ Teacher: 'x' })).status, 403)
})

test('a form leaves out fields that cannot work, unless it needs them', async () => {
  const add = (values) => call('POST', '/api/records', { appId: app, blockId: 'f', values })
  const r = await add({ Title: 'New one', Helpers: 'Ann,Bo' }); assert.equal(r.status, 200); assert.equal(r.json.row.Helpers, 'Ann,Bo'); assert.ok(!('Teacher' in r.json.row))
  assert.match((await add({ Title: 'x', Teacher: 'someone' })).json.error, /“Teacher” cannot be filled in from a form/) // never dropped without a word
  for (const more of [{ required: true }, { hidden: true, default: 'someone' }]) { await publish(layout(FIELDS, BUTTONS, [FORM[0], { ...FORM[1], ...more }])); assert.match((await add({ Title: 'x' })).json.error, /“Teacher” cannot be filled in from a form.*take it out/) }
  await publish(layout(FIELDS, BUTTONS, FORM))
})

test('an admin who has the published app on screen is not checked against the draft', async () => {
  await publish(layout(['Title'], [], FORM), 'draft')
  const press = (h) => call('POST', '/api/records/action', { appId: app, blockId: 'g', buttonId: 'bad', key: 1 }, h)
  assert.equal((await press({ 'x-app-draft': '1' })).status, 404); assert.equal((await save({ Topics: '7' }, { blockId: 'r', sourceId: 's' }, { 'x-app-draft': '1' })).status, 403)
  const r = await press({ 'x-app-draft': '0' }); assert.equal(r.status, 400); assert.match(r.json.error, /“Finish” sets “Stage” to “Done”.*not one of its choices/)
  assert.equal((await save({ Helpers: 'Bo' }, { blockId: 'r', sourceId: 's' }, { 'x-app-draft': '0' })).status, 200)
  await publish(layout(FIELDS, BUTTONS, FORM))
})

test('an older one-to-one link can be emptied from both sides, and put back', async () => {
  const room = () => db.rooms.find((r) => r.works_id === 1)?.Id
  await save({ Room: 5 }); let r = await save({ Room: 6 }); assert.equal(room(), 6); assert.equal((await undo(r)).status, 200); assert.equal(room(), 5)
  r = await save({ Room: null }); assert.equal(room(), undefined); assert.equal((await undo(r)).status, 200); assert.equal(room(), 5)
  r = await save({ Work: null }, { blockId: 'rooms', key: 5 }); assert.equal(r.status, 200); assert.equal(room(), undefined)
  await save({ Room: 5 }); r = await save({ Room: 5 }, { key: 2 }); assert.equal(r.status, 200); assert.equal(r.json.undo, undefined) // it was another record's: no Undo that would not give it back
})

test('a link field with several records: others are never lost without a word', async () => {
  await save({ Topics: 7 }); await save({ Topics: 8 }); assert.deepEqual(joined[1], [8]) // one linked: the new one takes its place
  let r = await save({ Topics: { add: [7] } }); assert.deepEqual(joined[1], [8, 7])
  r = await call('POST', '/api/records/action', { appId: app, blockId: 'g', buttonId: 'top', key: 1 }); assert.deepEqual(joined[1], [8, 7, 9]); assert.equal((await undo(r)).status, 200); assert.deepEqual(joined[1], [8, 7])
  r = await save({ Topics: { add: [9], remove: [8] } }); assert.deepEqual(joined[1], [7, 9]); joined[1].push(8); assert.equal((await undo(r)).status, 409); assert.deepEqual(joined[1], [7, 9, 8])
  assert.equal((await save({ Room: { add: [5, 6] } })).status, 400)
})

test('what NocoDB refuses is said in plain words, with a 400 or a 404', async () => {
  const r = await save({ Seats: '99999999999999999999999' }); assert.equal(r.status, 400); assert.equal(r.json.error, '“Seats” did not take “1e+23”: it is not a number that fits.')
  assert.deepEqual(await save({ Title: 'x' }, { key: 'abc' }), { status: 404, json: { error: 'That record no longer exists.' } })
})

test('a change that is refused half-way leaves everything as it was', async () => {
  joined[1] = [7, 8]; db.works[0].Title = 'Wheel'
  const r = await save({ Title: 'Half', Topics: { add: [99], remove: [8] } }); assert.equal(r.status, 400, JSON.stringify(r.json))
  assert.deepEqual([joined[1], db.works[0].Title], [[7, 8], 'Wheel'])
  busy = 1; const b = await save({ Title: 'Half', Topics: { add: [9], remove: [8] } }); assert.ok(b.status >= 500, 'the values were refused: the links go back')
  assert.deepEqual([[...joined[1]].sort(), db.works[0].Title], [[7, 8], 'Wheel'])
})

test('"Try again" never writes over something newer; an Undo that met a busy database can be pressed again', async () => {
  db.works[0].Seats = 5
  const no = await save({ Seats: 6 }, { seen: { Seats: 3 } }); assert.equal(no.status, 409); assert.match(no.json.error, /changed meanwhile \(now “5”\)/); assert.equal(db.works[0].Seats, 5)
  assert.equal((await save({ Seats: 6 }, { seen: { Seats: 5 } })).status, 200)
  assert.equal((await save({ Seats: 6 }, { seen: { Seats: 5 } })).status, 200, 'it had been saved after all')
  const r = await save({ Seats: 7 }); busy = 1; assert.ok((await undo(r)).status >= 500); assert.equal(db.works[0].Seats, 7)
  assert.equal((await undo(r)).status, 200); assert.equal(db.works[0].Seats, 6); assert.equal((await undo(r)).status, 410)
})
