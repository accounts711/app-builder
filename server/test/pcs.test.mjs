// A PC several people use: anyone's PIN opens its lock screen as them, three tries, and locked pages ask for a password there.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPcs } from '../pcs.mjs'

const ENTRY = fileURLToPath(new URL('../index.mjs', import.meta.url)), DAY = 86400000

test('who used a PC: 31 days, signing out, resets, and whose own it is', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-pcs-')); let t = 1e12
  const make = () => createPcs({ dataDir: dir, now: () => t }), p = make(), names = (x = p) => x.here('a').map((e) => e.name)
  assert.deepEqual(names(), []); assert.equal(p.ownOf('a', 'ann'), false, 'a PC never seen is nobody’s own')
  p.note('a', 'ann', { pv: '1' }); assert.equal(p.ownOf('a', 'ann'), false, 'a PIN alone does not make it theirs')
  p.note('a', 'ann', { pv: '1', proved: true }); assert.equal(p.ownOf('a', 'ann'), true)
  p.note('a', 'ann', { pv: '1' }); assert.equal(p.ownOf('a', 'ann'), true, 'stays proved')
  t += 1000; p.note('a', 'bob', { pv: '2' }); assert.deepEqual(names(), ['bob', 'ann']); assert.equal(p.ownOf('a', 'ann'), false)
  p.out('a', 'bob'); assert.deepEqual(p.here('a').map((x) => [x.name, !!x.out]).sort(), [['ann', false], ['bob', true]]); assert.equal(p.ownOf('a', 'ann'), false, 'signed out, but the PC is still shared')
  assert.deepEqual(make().here('a'), p.here('a'), 'kept over a restart')
  t += 20 * DAY; p.note('a', 'ann', { pv: '1', use: false }); t += 12 * DAY; assert.deepEqual(names(), [], 'looking at a locked screen is not use')
  p.note('a', 'ann', { pv: '9' }); assert.equal(p.here('a')[0].pv, '9'); assert.equal(p.ownOf('a', 'ann'), false, 'a reset has to be proved again')
  t += 32 * DAY; p.sweep(); assert.equal(p.size, 0)
  p.note('__proto__', 'x', {}); p.note('a', '__proto__', { pv: '1' }); assert.deepEqual(names(), ['__proto__']); assert.equal({}.people, undefined)
  rmSync(dir, { recursive: true, force: true })
})

const next = {}, G = 18753
const google = createServer((req, res) => { let x = ''; req.on('data', (d) => (x += d)); req.on('end', () => {
  const w = next[new URLSearchParams(x).get('code')]
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id_token: ['e30', Buffer.from(JSON.stringify({ iss: `http://127.0.0.1:${G}`, aud: 'g-id', exp: Date.now() / 1000 + 600, nonce: w.nonce, email: w.email, email_verified: true, sub: 'sub-' + w.email })).toString('base64url'), 'sig'].join('.') }))
}) })
function server(port, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ab-pc-')), base = `http://127.0.0.1:${port}`
  let proc
  const start = () => new Promise((ok, no) => {
    let logs = ''
    proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DATA_DIR: dir, EDITOR_PASSWORD: 'server-admin-pass', APP_DIST: join(dir, 'nodist'), SKIP_ENV_FILE: '1', TRUST_PROXY: '1', NOCODB_URL: '', NOCODB_TOKEN: '', ...extra } })
    proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) ok() }); proc.stderr.on('data', (d) => (logs += d)); proc.on('exit', (c) => no(new Error(c + logs)))
  })
  const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM') })
  const client = () => {
    const jar = new Map()
    const go = async (method, path, body) => {
      const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split(/=(.*)/s); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v) }
      const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* a page */ }
      return { status: r.status, json, to: r.headers.get('location') }
    }
    go.jar = jar
    go.login = (username, password) => go('POST', '/api/login', { username, password })
    go.lock = () => go('POST', '/api/lock', {})
    go.quick = (pin, as) => go('POST', '/api/unlock', { pin, quick: true, ...(as ? { as } : {}) })
    go.me = async () => (await go('GET', '/api/session')).json
    go.open = (secret) => go('POST', '/api/sensitive/open', { appId: 1, pageId: 'pay', ...secret })
    go.google = async (email, pin) => {
      const q = new URL((await go('GET', '/auth/google/start?next=%2F')).to).searchParams, code = 'c' + Math.random()
      next[code] = { email, nonce: q.get('nonce') }
      await go('GET', `/auth/google/callback?code=${code}&state=${q.get('state')}`)
      return pin && go('POST', '/api/google/pin', { pin })
    }
    return go
  }
  return { dir, base, start, stop, client, log: () => readFileSync(join(dir, 'audit.log'), 'utf8') }
}
const layout = { version: 2, name: 'Studio', pages: [{ id: 'open', name: 'Orders', blocks: [] }, { id: 'pay', name: 'Wages', sensitive: true, blocks: [] }] }
const a = server(18751), b = server(18752, { GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret', PUBLIC_URL: 'http://127.0.0.1:18752', SUPER_ADMIN_EMAIL: 'owner@example.com', GOOGLE_TEST_URL: `http://127.0.0.1:${G}` })
const ad = a.client(), boss = b.client()
before(async () => {
  await new Promise((r) => google.listen(G, '127.0.0.1', r)); await Promise.all([a.start(), b.start()])
  await ad('POST', '/api/login', { password: 'server-admin-pass' })
  assert.equal((await ad('PUT', '/api/apps', { mode: 'publish', layout })).status, 200)
  for (const [username, role, pin] of [['ann', 'floor', '2580'], ['bob', 'floor', '1470'], ['cat', 'floor', '3690'], ['sue', 'supervisor']]) assert.equal((await ad('POST', '/api/users', { username, displayName: username.toUpperCase(), role, password: `${username}-password`, apps: 'all', ...(pin ? { pin } : {}) })).status, 200)
  await boss.google('owner@example.com'); await boss('POST', '/api/google/setup', { name: 'Pat', pin: '4826', password: 'server-admin-pass' })
  assert.equal((await boss('PUT', '/api/apps', { mode: 'publish', layout })).status, 200)
  for (const [displayName, role, email, pin] of [['Flo', 'floor', 'shop@example.com', '2580'], ['Gus', 'floor', 'shop@example.com', '1470'], ['Max', 'supervisor', 'max@example.com', '3690']]) assert.equal((await boss('POST', '/api/users', { displayName, role, email, pin, apps: 'all' })).status, 200)
})
after(async () => { await Promise.all([a.stop(), b.stop()]); google.close(); for (const s of [a, b]) rmSync(s.dir, { recursive: true, force: true }) })
/** A PC where these people signed in one after the other; the last one is signed in. */
const shared = async (...who) => { const pc = a.client(); for (const n of who) assert.equal((await pc.login(n, `${n}-password`)).status, 200); return pc }

test('someone else’s PIN on a locked PC signs them in, and the row names who used it', async () => {
  const pc = await shared('ann', 'sue', 'bob'), was = pc.jar.get('session')
  let s = await pc.me(); assert.deepEqual(s.pc.people.map((x) => x.name).sort(), ['ANN', 'BOB', 'SUE']); assert.equal(s.pc.password, true); assert.ok(s.saved)
  await pc.lock(); s = await pc.me(); assert.equal(s.saved, undefined, 'no key while locked'); assert.equal(s.lock.locked, true)
  const r = await pc.quick('2580'); assert.deepEqual([r.status, r.json.switched, r.json.user], [200, true, 'ann'])
  s = await pc.me(); assert.deepEqual([s.user, s.lock.locked], ['ann', false])
  const old = a.client(); old.jar.set('session', was); assert.equal((await old('GET', '/api/apps')).status, 401, 'the last person’s sign-in is over')
  await pc.lock(); assert.deepEqual((await pc.quick('2580')).json.switched, undefined); assert.equal((await pc.me()).user, 'ann')
})
test('a PIN of someone who never used this PC does nothing; signing out to let the next person in keeps them on it', async () => {
  const pc = await shared('ann', 'bob')
  await pc.lock(); assert.equal((await pc.quick('3690')).status, 401); assert.equal((await pc.quick('1470')).status, 200)
  await pc('POST', '/api/logout'); await pc.login('ann', 'ann-password')
  let s = await pc.me(); assert.deepEqual(s.pc.people.map((x) => x.username).sort(), ['ann', 'bob']); assert.equal(s.pc.password, true)
  await pc.lock(); assert.equal((await pc.quick('1470')).json.user, 'bob')
  // reset, or disabled: off the list as well
  const two = await shared('cat', 'ann'); await ad('PUT', '/api/users/cat', { signOutEverywhere: true })
  await two.lock(); assert.equal((await two.quick('3690')).status, 401); assert.deepEqual((await two.me()).pc.people.map((x) => x.username), ['ann'])
})
test('three tries: the last one is for the person they name, then it is the normal sign-in', async () => {
  const pc = await shared('ann', 'bob'); await pc.lock()
  assert.deepEqual((({ attemptsLeft, lastTry }) => [attemptsLeft, lastTry])((await pc.quick('9073')).json), [2, undefined])
  assert.equal((await pc.quick('1111')).json.attemptsLeft, 2, 'a key held down is not a try')
  assert.deepEqual((({ attemptsLeft, lastTry }) => [attemptsLeft, lastTry])((await pc.quick('9073')).json), [1, true]); assert.equal((await pc.me()).lock.lastTry, true)
  assert.equal((await pc.quick('1470')).status, 400, 'even the right PIN: say who first'); assert.equal((await pc.me()).lock.locked, true)
  const end = await pc.quick('1470', 'ann'); assert.deepEqual([end.status, end.json.signedOut], [401, true], 'bob’s PIN is not ann’s')
  assert.equal((await pc.me()).role, null)
  const two = await shared('ann', 'bob'); await two.lock(); await two.quick('9073'); await two.quick('9073')
  assert.equal((await two.quick('2580', 'ann')).json.switched, true); await two.lock()
  assert.equal((await two.quick('9073')).json.attemptsLeft, 2, 'the count starts again')
})
test('guessing between one’s own right PINs is stopped, and one’s own keeps working', async () => {
  const pc = await shared('ann', 'bob'); let looked = 0
  for (let i = 0; i < 6; i++) { await pc.lock(); for (const p of ['9072', '9073']) { await pc.quick(p); looked++ } assert.equal((await pc.quick('1470', 'bob')).status, 200, 'own') }
  await pc.lock(); assert.equal((await pc.quick('2580')).status, 401, 'after that many wrong ones a colleague’s right PIN is not taken for a while'); assert.ok(looked > 5)
  assert.match(a.log(), /too many wrong PINs on this PC/)
})
test('two people can’t have the same PIN', async () => {
  assert.equal((await ad('PUT', '/api/users/cat', { pin: '2580' })).status, 409); assert.equal((await ad('POST', '/api/users', { username: 'dup', role: 'floor', password: 'dup-password', pin: '1470', apps: 'all' })).status, 409)
  assert.equal((await ad('PUT', '/api/users/ann', { pin: '2580' })).status, 200, 'their own again is fine')
  const pc = await shared('cat'); const set = (pin) => pc('POST', '/api/me/pin', { currentPassword: 'cat-password', pin })
  for (let i = 0; i < 3; i++) assert.equal((await set('1470')).status, 409); assert.equal((await set('7391')).status, 429, 'not a way to look for colleagues’ PINs')
})
test('locked pages: a password on a shared PC, the PIN on one’s own', async () => {
  const pc = await shared('ann', 'bob')
  const no = await pc.open({ pin: '1470' }); assert.deepEqual([no.status, no.json.code], [400, 'password'])
  assert.equal((await pc.open({ password: 'ann-password' })).status, 401); assert.ok((await pc.open({ password: 'bob-password' })).json.visit)
  const own = await shared('bob'); assert.equal((await own.me()).pc.password, false); assert.ok((await own.open({ pin: '1470' })).json.visit)
  // a browser that forgot everything (or a private window) is not known to be theirs
  own.jar.delete('pc'); assert.equal((await own.open({ pin: '1470' })).json.code, 'password'); assert.ok((await own.open({ password: 'bob-password' })).json.visit)
})
test('screens loaded before the update: the old answers, and nobody is switched under them', async () => {
  const pc = await shared('ann', 'bob'); await pc.lock()
  const r = await pc('POST', '/api/unlock', { pin: '2580' }); assert.deepEqual([r.status, r.json.attemptsLeft], [401, 4]); assert.equal((await pc.me()).user, 'bob')
  assert.equal((await pc('POST', '/api/unlock', { pin: '1470' })).status, 200)
  // signed in before the update: no cookie for the PC yet; it gets one, and still opens
  pc.jar.delete('pc'); const s = await pc.me(); assert.deepEqual(s.pc.people.map((x) => x.username), ['bob']); assert.ok(pc.jar.get('pc'))
})
test('older PINs (longer than 4) still work: the ✓ stays until everybody here is known to have 4', async () => {
  const f = join(a.dir, 'users.json'), d = JSON.parse(readFileSync(f, 'utf8')); for (const u of d.users) delete u.pinShort; writeFileSync(f, JSON.stringify(d))
  const pc = await shared('ann', 'bob'); assert.equal((await pc.me()).pc.quick, false)
  await pc.lock(); await pc.quick('1470'); await pc.lock(); await pc.quick('2580'); assert.equal((await pc.me()).pc.quick, true)
})
test('the key for saved data: one person’s only, and new when what they may see changes', async () => {
  const x = await shared('ann'), y = await shared('ann'), z = await shared('bob'), k = (await x.me()).saved
  assert.equal((await y.me()).saved, k); assert.notEqual((await z.me()).saved, k); assert.equal((await ad.me()).saved, undefined, 'none for the shared password')
  await ad('PUT', '/api/users/ann', { apps: [] }); assert.notEqual((await x.me()).saved, k); await ad('PUT', '/api/users/ann', { apps: 'all' }); assert.equal((await x.me()).saved, k)
})

test('with Google: a PIN takes over whichever account they used here, until they sign out', async () => {
  const pc = b.client(); await pc.google('max@example.com', '3690'); await pc.google('shop@example.com', '2580')
  await pc.lock(); let r = await pc.quick('3690'); assert.deepEqual([r.status, r.json.user], [200, 'max'])
  assert.equal((await pc('GET', '/api/apps')).status, 200); assert.equal((await pc.me()).google.email, 'max@example.com')
  await pc.lock(); assert.equal((await pc.quick('1470')).status, 401, 'gus never used this PC, and it is another Google account'); assert.equal((await pc.quick('2580')).json.user, 'flo')
  await pc.lock(); assert.equal((await pc.quick('1470')).json.user, 'gus', 'the same Google account: as before')
  await pc.lock(); await pc.quick('3690'); await pc('POST', '/api/logout'); await pc.google('shop@example.com', '2580'); await pc.lock()
  assert.equal((await pc.quick('3690')).status, 401, 'a supervisor who signed out: Google again'); assert.deepEqual((await pc.me()).pc.people.find((x) => x.username === 'max'), { username: 'max', name: 'Max', pin: false }, 'still shown')
  await pc.quick('2580'); await boss('PUT', '/api/users/flo', { resetGoogle: true })
  assert.equal((await pc.me()).role, null, 'a reset Google account ends it everywhere')
})
test('with Google: a password for locked pages, chosen once with the PIN; without one the PIN goes on working', async () => {
  const pc = b.client(); await pc.google('max@example.com', '3690'); assert.equal((await pc.me()).pc.password, false)
  await pc.google('shop@example.com', '1470'); assert.ok((await pc.open({ pin: '1470' })).json.visit, 'no password yet: nobody is shut out')
  const set = (body) => pc('POST', '/api/me/lock-password', body)
  assert.equal((await set({ current: '2580', password: 'gus-secret' })).status, 400); assert.equal((await set({ current: '1470', password: 'abc' })).status, 400)
  const ok = await set({ current: '1470', password: 'gus-secret' }); assert.deepEqual([ok.status, ok.json.hasLockPassword], [200, true])
  assert.equal((await pc.me()).pc.password, true); assert.equal((await pc.open({ pin: '1470' })).json.code, 'password'); assert.ok((await pc.open({ password: 'gus-secret' })).json.visit)
  assert.equal((await set({ current: '1470', password: 'another-one' })).status, 400, 'a new one needs the old one, not the PIN')
  for (let i = 0; i < 12; i++) { await pc.open({ password: 'guess' + i }); if (i % 3 === 2) { await pc.lock(); await pc.quick('1470') } }
  assert.equal((await pc.open({ password: 'gus-secret' })).status, 429, 'guesses count on over an unlock')
  assert.doesNotMatch(JSON.stringify((await boss('GET', '/api/users')).json), /lockHash|lockSalt/); assert.doesNotMatch(b.log(), /gus-secret/)
  assert.equal((await boss('PUT', '/api/users/gus', { resetLockPassword: true })).json.user.hasLockPassword, false); assert.ok((await pc.open({ pin: '1470' })).json.visit)
})
test('hundreds of PINs at the same moment get three tries like anyone, and the right one among them opens nothing', async () => {
  const pc = await shared('cat', 'ann'); await pc.lock()
  const pins = Array.from({ length: 200 }, (_, i) => String(5000 + i * 7)); pins[150] = '2580'
  const got = await Promise.all(pins.map((p) => pc.quick(p, 'ann')))
  assert.equal(got.filter((r) => r.status === 200).length, 0); assert.ok(got.filter((r) => r.status === 429).length > 150, 'refused without looking')
  assert.equal((await pc.me()).role, null, 'and the screen is signed out')
})
test('the row says who has no PIN, so nobody is sent to a keypad that can’t let them in', async () => {
  const pc = await shared('sue', 'bob'), p = (await pc.me()).pc.people
  assert.deepEqual(p.map((x) => [x.username, x.pin]).sort(), [['bob', undefined], ['sue', false]])
})

test('new people taking turns the ordinary way: sign in, sign out, the next one; all of them are in the row and any PIN works', async () => {
  for (const [i, out] of [{}, { keep: true }, undefined].entries()) {
    const names = ['dee', 'eli', 'fay'].map((n) => n + i), pins = ['2461', '7315', '8206'], pc = a.client()
    for (const [k, n] of names.entries()) {
      assert.equal((await ad('POST', '/api/users', { username: n, displayName: n, role: 'floor', password: `${n}-password`, pin: String(+pins[k] + i), apps: 'all' })).status, 200)
      if (k) await pc('POST', '/api/logout', out)
      assert.equal((await pc.login(n, `${n}-password`)).status, 200)
    }
    await pc.lock(); assert.deepEqual((await pc.me()).pc.people.map((x) => x.username).sort(), names); assert.equal((await pc.quick(String(+pins[0] + i))).json.user, names[0])
  }
})
test('someone who chose a new PIN and signed out at once is still one of this PC’s people', async () => {
  await ad('POST', '/api/users', { username: 'gil', displayName: 'Gil', role: 'floor', password: 'gil-password', apps: 'all' })
  const pc = a.client(); await pc.login('gil', 'gil-password'); const r = await pc('POST', '/api/me/pin', { currentPassword: 'gil-password', pin: '6284' }); assert.equal(r.status, 200, JSON.stringify(r.json))
  await pc('POST', '/api/logout'); await pc.login('ann', 'ann-password'); await pc.lock(); assert.equal((await pc.quick('6284')).json.user, 'gil')
})
test('a copy of a signed-out cookie does not put anyone back on a PC', async () => {
  const x = b.client(); await x.google('max@example.com', '3690'); const dead = x.jar.get('session'); await x('POST', '/api/logout')
  const pc = b.client(); await pc.google('shop@example.com', '2580'); const live = pc.jar.get('session')
  pc.jar.set('session', dead); assert.equal((await pc('POST', '/api/logout', { keep: true })).status, 200); pc.jar.set('session', live)
  await pc.lock(); assert.equal((await pc.quick('3690')).status, 401)
})
test('a named admin who changes their own password at this PC stays in the row', async () => {
  await ad('POST', '/api/users', { username: 'hal', displayName: 'Hal', role: 'admin', password: 'hal-long-password' })
  const pc = await shared('ann'); await pc('POST', '/api/logout'); await pc.login('hal', 'hal-long-password')
  const r = await pc('PUT', '/api/users/hal', { password: 'hal-other-password' }); assert.equal(r.status, 200, JSON.stringify(r.json))
  await pc.lock(); assert.ok((await pc.me()).pc.people.some((x) => x.username === 'hal'))
  await pc.quick('2580'); assert.ok((await pc.me()).pc.people.some((x) => x.username === 'hal'), 'also after someone took over')
})
test('a screen the admin or a supervisor locked opens with floor staff’s PINs', async () => {
  for (const who of [['sue', 'sue-password'], [undefined, 'server-admin-pass']]) {
    const pc = await shared('bob'); await pc('POST', '/api/logout'); assert.equal((await pc('POST', '/api/login', { ...(who[0] ? { username: who[0] } : {}), password: who[1] })).status, 200)
    await pc.lock(); const s = await pc.me(); assert.equal(s.pc.pins, true); assert.ok(s.pc.people.some((x) => x.username === 'bob')); assert.equal((await pc.quick('1470')).json.user, 'bob')
  }
})
