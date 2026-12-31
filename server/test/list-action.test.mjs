// The button of a related list ("Check in") and the times editor, on the real server with a pretend NocoDB.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENTRY = fileURLToPath(new URL('../index.mjs', import.meta.url)), NC = 18992, PORT = 18991, BASE = `http://127.0.0.1:${PORT}`
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const SOON = (() => { let n = 7; while (new Date(day(n) + 'T00:00:00Z').getUTCDay() !== 1) n++; return day(n) })()   // a Monday
const fresh = () => ({
  sessions: [{ Id: 1, Title: 'Wheel', Day: day(0) }, { Id: 2, Title: 'Glaze', Day: day(3) }],
  people: [{ Id: 10, Name: 'Ann', In: 'No', Code: 'A1', At: null }, { Id: 11, Name: 'Bo', In: null, Code: 'A2' }, { Id: 12, Name: 'Cy', In: 'No', Code: 'A3' }, { Id: 13, Name: 'Di', In: 'No', Code: '' }, { Id: 14, Name: 'Ed', In: 'No', Code: 'A1),(Id,gt,0' }, { Id: 20, Name: 'Zed', In: 'No', Code: 'A9' }],
  pieces: [{ Id: 100, Ticket: 'A1', Stage: 'In System', Used: null }, { Id: 101, Ticket: 'A2', Stage: 'Drying' }, { Id: 102, Ticket: 'A3', Stage: 'In System' }, { Id: 103, Ticket: 'A3', Stage: 'No Show' }, { Id: 109, Ticket: 'A9', Stage: 'In System' }],
  weekly: [{ Id: 1, Day: 'Monday', T: '10:00, 11:00', Active: 'yes' }, { Id: 2, Day: 'Monday', T: '15:00', Active: 'no' }], blocked: [{ Id: 1, Date: null, T: '', Why: '' }],
})
const LINKS = { 1: [10, 11, 12, 13, 14], 2: [20] }, TYPES = { Id: 'ID', In: 'SingleSelect', Stage: 'SingleSelect', Date: 'Date', At: 'DateTime', Used: 'DateTime', People: 'Links' }
let db = fresh(), refuse = '', hooks = 0, told, hookSays = 200, hookAfter = 0
const nocodb = createServer((req, res) => {
  const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
  const u = new URL(req.url, 'http://x')
  if (u.pathname.startsWith('/webhook/')) { hooks++; let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { told = JSON.parse(b); setTimeout(() => send({ ok: hookSays === 200 }, hookSays), hookAfter) }); return }
  const link = /links\/c_People\/records\/(\w+)/.exec(u.pathname)
  if (link) return send({ list: (LINKS[link[1]] ?? []).map((Id) => ({ Id })), pageInfo: { isLastPage: true } })
  const m = u.pathname.match(/^\/api\/v2\/(meta\/)?tables\/(\w+)(?:\/records(?:\/(\w+))?)?$/), t = m && db[m[2]]
  if (!t) return send({ msg: 'nope' }, 404)
  if (m[1]) return send({ title: m[2], columns: [...Object.keys(t[0]), ...(m[2] === 'sessions' ? ['People'] : [])].map((title) => ({ title, id: 'c_' + title, uidt: TYPES[title] ?? 'SingleLineText', pk: title === 'Id', ...(title === 'People' ? { colOptions: { type: 'mm', fk_related_model_id: 'people' } } : {}) })) })
  if (req.method === 'PATCH' || req.method === 'POST') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      if (refuse === m[2]) return send({ msg: 'refused' }, 422)
      const list = [].concat(JSON.parse(b))
      if (new Set(list.map((d) => d.Id)).size !== list.length && req.method === 'PATCH') return send({ msg: 'the same record twice' }, 422)
      for (const d of list) { if (req.method === 'POST') { d.Id = t.length + 1; t.push(d) } else Object.assign(t.find((r) => r.Id === Number(d.Id)), d) }
      send(list.map((d) => ({ Id: d.Id })))
    }); return
  }
  if (m[3]) { const r = t.find((x) => String(x.Id) === m[3]); return send(r ?? {}, r ? 200 : 404) }
  const w = [...(u.searchParams.get('where') ?? '').matchAll(/\((\w+),eq,([^()]*)\)/g)]
  send({ list: t.filter((r) => w.every(([, f, v]) => String(r[f] ?? '') === v)), pageInfo: { isLastPage: true } })
})
const list = (id, extra = {}, action = {}) => ({
  id, type: 'relatedlist', title: 'Today', span: 12, tableId: 'sessions', config: {
    editable: true, editRoles: ['floor'], ...extra,
    related: { paths: [[{ linkField: 'People', tableId: 'people' }]], fields: ['Name'], action: {
      label: 'Check in', doneWhen: { field: 'In', op: 'eq', value: 'Yes' }, set: { In: 'Yes' }, undo: { In: 'No' }, notBefore: 'Day',
      alsoUpdate: { tableId: 'pieces', match: { Ticket: '{Code}' }, onlyFrom: ['In System', 'No Show'], set: { Stage: 'Checked In' }, undo: { Stage: 'In System' } }, ...action } } } })
/** The same list with a smaller second button ("No show") that also moves the piece. */
const withSecond = (b) => { b.config.related.second = { label: 'No show', confirm: 'Mark {names} as a no show?', doneWhen: { field: 'In', op: 'eq', value: 'No Show' }, set: { In: 'No Show' }, undo: { In: 'No' }, notBefore: 'Day', alsoUpdate: { tableId: 'pieces', match: { Ticket: '{Code}' }, onlyFrom: ['In System'], set: { Stage: 'No Show' }, undo: { Stage: 'In System' } } }; return b }
let proc, dir, appId, floor, other
const client = () => { const jar = new Map(); return async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(body ? { body: JSON.stringify(body) } : {}) })
  for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split(/=(.*)/s); jar.set(k, v) }
  return { status: r.status, json: await r.json().catch(() => undefined) }
} }
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ab-list-')); await new Promise((r) => nocodb.listen(NC, '127.0.0.1', r))
  await new Promise((ok, no) => { let logs = ''; proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT), DATA_DIR: dir, EDITOR_PASSWORD: 'server-admin-pass', APP_DIST: join(dir, 'nodist'), SKIP_ENV_FILE: '1', NOCODB_URL: '', NOCODB_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) ok() }); proc.stderr.on('data', (d) => (logs += d)); proc.on('exit', (c) => no(new Error(c + logs))) })
  const ad = client(); await ad('POST', '/api/login', { password: 'server-admin-pass' })
  const c = (await ad('POST', '/api/connections', { type: 'nocodb', name: 'Fake', url: `http://127.0.0.1:${NC}`, secret: 'tok', baseId: 'b1', writable: true })).json.id
  await ad('POST', '/api/connections', { type: 'n8n', name: 'n8n', url: `http://127.0.0.1:${NC}`, headerName: 'x-key', secret: 'k' })
  const times = { weekly: { tableId: 'weekly', dayField: 'Day', timeField: 'T', filters: [{ field: 'Active', op: 'eq', value: 'yes' }] }, blocked: { tableId: 'blocked', shape: 'day', dateField: 'Date', timeField: 'T', reasonField: 'Why' }, webhook: '/webhook/rebuild', roles: ['floor'] }
  const blocks = [list('l'), list('ro', { editable: false }), list('pk', {}, { set: { Id: '5' } }), list('at', {}, { set: { In: 'Yes', At: 'now' }, alsoUpdate: { tableId: 'pieces', match: { Ticket: '{Code}' }, set: { Used: 'now', Stage: 'Checked In' }, undo: { Stage: 'In System', Used: '' } } }), withSecond(list('ns')), { id: 't', type: 'times', title: 'Times', span: 12, config: { times } }].map((b) => ({ ...b, connectionId: c }))
  Object.assign(times.weekly, { connectionId: c }); Object.assign(times.blocked, { connectionId: c })
  const saved = await ad('PUT', '/api/apps', { mode: 'publish', layout: { version: 2, name: 'Desk', pages: [{ id: 'p', name: 'Desk', blocks }] } }); assert.equal(saved.status, 200, JSON.stringify(saved.json)); appId = saved.json.rowId
  for (const [username, role] of [['flo', 'floor'], ['sue', 'supervisor']]) await ad('POST', '/api/users', { username, password: username + '-pass-1', role, apps: 'all' })
  floor = client(); await floor('POST', '/api/login', { username: 'flo', password: 'flo-pass-1' }); other = client(); await other('POST', '/api/login', { username: 'sue', password: 'sue-pass-1' })
})
after(async () => { proc.removeAllListeners('exit'); await new Promise((r) => { proc.on('exit', r); proc.kill('SIGTERM') }); nocodb.close(); rmSync(dir, { recursive: true, force: true }) })
const press = (keys, on = true, { go = floor, parent = 1, blockId = 'l', table = 'people', which } = {}) => go('POST', '/api/related/action', { appId, blockId, itemId: 'related', on, rows: keys.map((key) => ({ tableId: table, key, parentKey: parent })), ...(which ? { which } : {}) })
const person = (id) => db.people.find((x) => x.Id === id).In, stage = (id) => db.pieces.find((x) => x.Id === id).Stage

test('a group is checked in, with its pieces, and undone', async () => {
  db = fresh(); const r = await press([10, 11, 12, 13]); assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.deepEqual([10, 11, 12, 13].map(person), ['Yes', 'Yes', 'Yes', 'Yes']); assert.deepEqual(r.json.rows.map((x) => x.row.In), ['Yes', 'Yes', 'Yes', 'Yes'])
  assert.deepEqual([100, 101, 102, 103].map(stage), ['Checked In', 'Drying', 'In System', 'No Show'], 'further along, or two that fit: left alone')
  assert.match(r.json.notes.join(), /More than one record.*A3/)
  const u = await press([10, 11], false); assert.equal(u.status, 200); assert.deepEqual([person(10), person(11), stage(100), stage(101)], ['No', 'No', 'In System', 'Drying'], 'a piece that is further along is never changed')
  assert.match(u.json.notes.join(), /further along/); assert.match(readFileSync(join(dir, 'audit.log'), 'utf8'), /Undo: Check in/)
})
test('two people pressing at once write once each', async () => {
  db = fresh(); const r = await Promise.all([press([10]), press([10])]); assert.ok(r.every((x) => x.status === 200)); assert.equal(stage(100), 'Checked In'); assert.equal(person(10), 'Yes')
})
test('a code that would change the question is not looked up', async () => {
  db = fresh(); const r = await press([14]); assert.equal(r.status, 200); assert.match(r.json.notes.join(), /could not be looked up/); assert.deepEqual(db.pieces, fresh().pieces)
})
test('both tables or neither', async () => {
  db = fresh(); refuse = 'pieces'; const r = await press([10]); refuse = ''
  assert.equal(r.status, 502); assert.match(r.json.error, /Nothing was saved/); assert.equal(person(10), 'No'); assert.equal(stage(100), 'In System')
})
test('only its own rows, on the day, for the people allowed', async () => {
  db = fresh()
  assert.equal((await press([10, 20])).status, 403, 'someone of another session'); assert.equal((await press([20], true, { parent: 2 })).status, 409, 'a day still to come')
  assert.equal((await press([10], true, { go: other })).status, 403); assert.equal((await press([10], true, { go: client() })).status, 401); assert.equal((await press([10], true, { blockId: 'ro' })).status, 403)
  assert.equal((await press([100], true, { table: 'pieces' })).status, 403); assert.equal((await press([10], true, { blockId: 'pk' })).status, 400); assert.equal((await press([])).status, 400)
  assert.deepEqual(db, fresh())
})
test('times: blocked, opened again, and not over a colleague’s change', async () => {
  db = fresh(); hooks = 0; const save = (times, seen, go = floor) => go('POST', '/api/times', { appId, blockId: 't', days: [{ day: SOON, times, seen, reason: 'Kiln' }] })
  const r = await save(['10:00'], []); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(hooks, 1); assert.equal(db.blocked.length, 2); assert.equal(db.blocked[1].T, '10:00'); assert.equal(db.blocked[1].Why, 'Kiln')
  const late = await save(['11:00'], []); assert.equal(late.status, 409); assert.equal(late.json.code, 'moved'); assert.equal(db.blocked[1].T, '10:00')
  assert.equal((await save(['12:00'], ['10:00'])).status, 400, 'not a time of that day'); assert.equal((await save(['15:00'], ['10:00'])).status, 400, 'a time only on a row that is filtered out'); assert.equal((await save([], ['10:00'], other)).status, 403)
  assert.equal((await save([], ['10:00'])).status, 200); assert.equal(db.blocked[1].T, ''); assert.equal(db.blocked.length, 2)
})
test('times: a save does not wait for the website’s workflow, says how that went, and trying again only calls the workflow', async () => {
  db = fresh(); hooks = 0; hookSays = 500; hookAfter = 600
  const ask = (body, go = floor) => go('POST', '/api/times', { appId, blockId: 't', ...body })
  const from = Date.now(), r = await ask({ days: [{ day: SOON, times: ['10:00'], seen: [], reason: '' }], later: true }); assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.ok(Date.now() - from < 500, 'the save is not held up'); assert.equal(db.blocked[1].T, '10:00'); const { ticket } = r.json.website
  assert.equal((await ask({ ticket: 'made up' })).status, 404); assert.equal((await ask({ ticket }, other)).status, 403)
  assert.deepEqual((await ask({ ticket })).json.website, { ok: false, message: 'it answered 500' })
  hookSays = 200; hookAfter = 0; const was = structuredClone(db)
  assert.deepEqual((await ask({ rebuild: true, dates: [SOON, 'x', 5] })).json, { saved: 0, website: { ok: true } })
  assert.equal(hooks, 2); assert.deepEqual(told.days, [{ date: SOON, blocked: ['10:00'] }], 'the days as the table has them now'); assert.deepEqual(db, was, 'nothing is saved again')
  const log = readFileSync(join(dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'n8n'); assert.deepEqual(log.slice(-2).map((e) => e.status), [500, 200])
})
test('a button’s workflow that fails is an error for the page and stands in the activity log with the button', async () => {
  hookSays = 500; const r = await floor('POST', '/n8n/webhook/send', { button: { id: 'b', label: 'Send home' }, block: { title: 'Desk' }, record: { Id: 1 } }); hookSays = 200
  assert.equal(r.status, 500); await new Promise((ok) => setTimeout(ok, 50))
  const e = JSON.parse(readFileSync(join(dir, 'audit.log'), 'utf8').trim().split('\n').at(-1)); assert.deepEqual([e.kind, e.status, e.button, e.block, e.path], ['n8n', 500, 'Send home', 'Desk', '/webhook/send'])
})
test('a button that writes the time: undone in both tables, and a late second press keeps the first time', async () => {
  db = fresh(); assert.equal((await press([10], true, { blockId: 'at' })).status, 200)
  const at = db.people[0].At, used = db.pieces[0].Used; assert.ok(at && used); await new Promise((r) => setTimeout(r, 15))
  assert.equal((await press([10], true, { blockId: 'at' })).status, 200); assert.equal(db.people[0].At, at); assert.equal(db.pieces[0].Used, used)
  const u = await press([10], false, { blockId: 'at' }); assert.equal(u.status, 200, JSON.stringify(u.json)); assert.deepEqual([person(10), stage(100)], ['No', 'In System'])
})
test('one code for a whole booking: its record changes once, and goes back with the last person', async () => {
  db = fresh(); db.people[1].Code = 'A1'; const r = await press([10, 11]); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(stage(100), 'Checked In')
  const one = await press([10], false); assert.match(one.json.notes.join(), /still done/); assert.deepEqual([person(10), person(11), stage(100)], ['No', 'Yes', 'Checked In'])
  await press([11], false); assert.equal(stage(100), 'In System')
  await press([10, 11]); await press([10, 11], false); assert.deepEqual([person(10), person(11), stage(100)], ['No', 'No', 'In System'])
})
test('the second button ("No show") writes its own values, with its piece, and is undone; a list without one refuses it', async () => {
  db = fresh(); const r = await press([10], true, { blockId: 'ns', which: 'second' }); assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.deepEqual([person(10), stage(100)], ['No Show', 'No Show'])
  const late = await press([10], true, { blockId: 'ns' }); assert.equal(late.status, 200); assert.deepEqual([person(10), stage(100)], ['Yes', 'Checked In'], 'came late after all: checked in, and the piece moves on from No Show')
  await press([10], false, { blockId: 'ns' }); await press([10], true, { blockId: 'ns', which: 'second' }); const u = await press([10], false, { blockId: 'ns', which: 'second' }); assert.equal(u.status, 200)
  assert.deepEqual([person(10), stage(100)], ['No', 'In System']); assert.match(readFileSync(join(dir, 'audit.log'), 'utf8'), /Undo: No show/)
  assert.equal((await press([10], true, { which: 'second' })).status, 404, 'no second button on this list'); assert.equal((await press([20], true, { blockId: 'ns', which: 'second', parent: 2 })).status, 409, 'a day still to come')
  // someone else checked this person in while the question was on screen: their check-in stays; and an old Undo does nothing to it
  db = fresh(); await press([10], true, { blockId: 'ns' })
  assert.equal((await press([10], true, { blockId: 'ns', which: 'second' })).status, 409); assert.deepEqual([person(10), stage(100)], ['Yes', 'Checked In'])
  assert.equal((await press([10], false, { blockId: 'ns', which: 'second' })).status, 409); assert.deepEqual([person(10), stage(100)], ['Yes', 'Checked In'])
})
