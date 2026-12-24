// Sign in with Google, then a PIN that says who it is. The real server, with a pretend Google on this machine.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkClaims, googleConfig, normEmail, safeNext } from '../google.mjs'
import { createPinGuard, waitWords } from '../pinguard.mjs'
import { createUsers } from '../users.mjs'

const ENTRY = fileURLToPath(new URL('../index.mjs', import.meta.url))
const PORT = 18961, G = 18962, BASE = `http://127.0.0.1:${PORT}`, ADMIN = 'server-admin-pass', BOSS = 'owner@example.com', SHARED = 'studio@example.com'
const token = (c) => ['e30', Buffer.from(JSON.stringify(c)).toString('base64url'), 'sig'].join('.')

// ---- the small parts ----
test('settings: off unless set, complete or refused, and a way back in', () => {
  const full = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', PUBLIC_URL: 'https://apps.example.com', SUPER_ADMIN_EMAIL: 'Owner@Example.com', EDITOR_PASSWORD: 'x' }
  assert.equal(googleConfig({}), null); assert.equal(googleConfig({ PUBLIC_URL: 'https://a.example.com', SUPER_ADMIN_EMAIL: 'a@b.co' }), null)
  assert.deepEqual(googleConfig(full).superEmails, ['owner@example.com']); assert.equal(googleConfig(full).secure, true)
  for (const k of Object.keys(full)) assert.throws(() => googleConfig({ ...full, [k]: '' }), new RegExp(k), k)
  for (const u of ['apps.example.com', 'http://apps.example.com', 'https://apps.example.com/x', 'https://a:b@apps.example.com']) assert.throws(() => googleConfig({ ...full, PUBLIC_URL: u }), /PUBLIC_URL/, u)
  assert.equal(googleConfig({ ...full, GOOGLE_LOGIN: 'off' }), null)
  assert.equal(googleConfig({ ...full, NODE_ENV: 'production', GOOGLE_TEST_URL: 'http://127.0.0.1:9' }).auth, 'https://accounts.google.com/o/oauth2/v2/auth', 'the pretend Google never counts in production')
})
test('after signing in people only ever land on a page of this app', () => {
  for (const ok of ['/', '/app/3', '/app/3/x?range=last7', '/settings#people']) assert.equal(safeNext(ok), ok)
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/auth/google/start', '/api/logout', '/./api/logout', '/.//evil.example/login', '/x/..//evil.example', '/x/../\\evil.example', '/API/logout', '/portal/1/x', '', null, '/a\nb', '/ x']) assert.equal(safeNext(bad), '/', String(bad))
})
test('what Google says is checked', () => {
  const o = { clientId: 'me', issuers: ['https://accounts.google.com'], nonce: 'n' }, good = { iss: 'https://accounts.google.com', aud: 'me', exp: Date.now() / 1000 + 60, nonce: 'n', email: 'A@B.co', email_verified: true, sub: '1' }
  assert.deepEqual(checkClaims(token(good), o), { email: 'a@b.co', sub: '1' })
  for (const bad of [{ iss: 'https://evil.example' }, { aud: 'other' }, { aud: ['me'] }, { exp: 1 }, { exp: undefined }, { nonce: 'x' }, { nonce: undefined }, { email: undefined }, { email_verified: false }, { email_verified: undefined }, { sub: '' }]) assert.throws(() => checkClaims(token({ ...good, ...bad }), o), undefined, JSON.stringify(bad))
  assert.throws(() => checkClaims(token({ ...good, nonce: undefined }), { ...o, nonce: undefined })); assert.throws(() => checkClaims('rubbish', o))
  assert.equal(normEmail(' A@B.co '), 'a@b.co'); assert.equal(normEmail('a@b'), ''); assert.equal(normEmail({}), '')
})
test('wrong PINs: 5 in 15 minutes and 20 in a day, kept over a restart, one looked at after the other', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-guard-')), g = createPinGuard({ dataDir: dir }), MIN = 60000, t = 1e12
  const wrong = (g, k, at) => g.run(k, () => undefined, () => at), right = (g, k, at) => g.run(k, () => ({ u: 1 }), () => at)
  for (let i = 0; i < 5; i++) assert.deepEqual(await wrong(g, 'a', t + i), { found: undefined })
  assert.deepEqual(await right(g, 'a', t + 9), { wait: true }); assert.ok((await right(g, 'b', t + 9)).found, 'another account is not affected')
  assert.deepEqual(await right(createPinGuard({ dataDir: dir }), 'a', t + 9), { wait: true }); assert.ok((await right(g, 'a', t + 16 * MIN)).found)
  const c = createPinGuard({ dataDir: join(dir, 'c') }); let n = 0
  for (let i = 0; i < 200; i++) if (!(await wrong(c, 'a', t + i * 5 * MIN)).wait) n++
  assert.equal(n, 20, 'no more than 20 guesses in 16 hours, however slowly')
  const d = createPinGuard({ dataDir: join(dir, 'd') }); let looked = 0
  const slow = (ok) => d.run('a', async () => { looked++; await new Promise((r) => setTimeout(r, 1)); return ok ? { u: 1 } : undefined }, () => t)
  assert.ok((await Promise.all(Array.from({ length: 40 }, () => slow(true)))).every((r) => r.found), 'right PINs at the same moment all work')
  looked = 0; await Promise.all(Array.from({ length: 50 }, () => slow(false))); assert.equal(looked, 5, 'of fifty wrong ones at once only five are looked at')
  assert.equal((await Promise.all(Array.from({ length: 80 }, () => d.run('q', () => ({ u: 1 }))))).filter((r) => r.busy).length, 20)
  await assert.rejects(d.run('z', () => { throw new Error('disk') })); assert.ok((await d.run('z', () => ({ u: 1 }))).found, 'one failure does not block the next')
  g.clear('a'); assert.equal(g.wait('a', t + 17 * MIN), 0)
  assert.equal(waitWords(30000), 'a minute'); assert.equal(waitWords(15 * MIN), '15 minutes'); assert.equal(waitWords(120 * MIN), '2 hours')
  rmSync(dir, { recursive: true, force: true })
})
test('people on one Google account: no two with the same PIN, and moving someone needs a new one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-gusers-')), u = createUsers({ dataDir: dir, google: true })
  const sam = u.create({ displayName: 'Sam Byrne', role: 'floor', email: ' Studio@Example.com ', pin: '2580' }); assert.equal(sam.username, 'sam.byrne'); assert.equal(sam.email, SHARED)
  assert.throws(() => u.create({ displayName: 'Sam Byrne', role: 'supervisor', email: SHARED, pin: '2580' }), /already has that PIN/)
  assert.equal(u.create({ displayName: 'Sam Byrne', role: 'supervisor', email: SHARED, pin: '1357' }).username, 'sam.byrne.2')
  u.create({ displayName: 'Ann', role: 'admin', email: 'ann@example.com', pin: '2580' })   // the same PIN on another account is fine
  assert.equal((await u.byEmailPin(SHARED, '2580')).username, 'sam.byrne'); assert.equal((await u.byEmailPin(SHARED, '1357')).role, 'supervisor')
  assert.equal(await u.byEmailPin(SHARED, '9073'), undefined); assert.equal(await u.byEmailPin('nobody@example.com', '2580'), undefined); assert.equal(await u.byEmailPin(SHARED, undefined), undefined)
  assert.throws(() => u.update('ann', { email: SHARED }), /new PIN/); assert.throws(() => u.update('ann', { email: SHARED, pin: '1357' }), /already has that PIN/)
  assert.equal(u.get('ann').email, 'ann@example.com', 'a refused change changes nothing')
  assert.throws(() => u.update('ann', { pin: null }), /needs a PIN/); assert.throws(() => u.create({ displayName: 'X', email: SHARED }), /and a PIN/); assert.throws(() => u.update('ann', { password: 'long-password' }), /not used/)
  u.update('sam.byrne', { disabled: true }); assert.equal(await u.byEmailPin(SHARED, '2580'), undefined)
  assert.equal(u.tieGoogle('ann@example.com', '1'), true); assert.equal(u.tieGoogle('ann@example.com', '2'), false); u.update('ann', { resetGoogle: true }); assert.equal(u.tieGoogle('ann@example.com', '2'), true)
  assert.doesNotMatch(JSON.stringify(u.list()), /pinHash|pinSalt|"hash"|"pv"/)
  const nameless = createUsers({ dataDir: join(dir, 'x'), google: true }); assert.equal(nameless.create({ displayName: '李', email: SHARED, pin: '2580' }).username, 'person'); assert.throws(() => nameless.create({ email: SHARED, pin: '1357' }), /name/)
  rmSync(dir, { recursive: true, force: true })
})

// ---- the whole thing ----
let proc, dir, next = {}
const seen = []
const fake = createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const f = Object.fromEntries(new URLSearchParams(b)), want = next[f.code]; seen.push(f); delete next[f.code]
    res.setHeader('content-type', 'application/json')
    if (!want || f.client_secret !== 'g-secret' || createHash('sha256').update(f.code_verifier).digest('base64url') !== want.challenge) { res.statusCode = 400; return res.end('{"error":"invalid_grant"}') }
    res.end(JSON.stringify({ id_token: token({ iss: `http://127.0.0.1:${G}`, aud: 'g-id', exp: Date.now() / 1000 + 600, nonce: want.nonce, email: want.email, email_verified: true, sub: want.sub ?? 'sub-' + want.email.toLowerCase(), ...want.claims }) }))
  })
})
const start = (extra = {}) => new Promise((ok, no) => {
  let logs = ''
  proc = spawn(process.execPath, [ENTRY], { env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT), DATA_DIR: dir, EDITOR_PASSWORD: ADMIN, APP_DIST: join(dir, 'nodist'), SKIP_ENV_FILE: '1', GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret', PUBLIC_URL: BASE, SUPER_ADMIN_EMAIL: BOSS, GOOGLE_TEST_URL: `http://127.0.0.1:${G}`, TRUST_PROXY: '1', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.on('data', (d) => { logs += d; if (String(d).includes('App server on')) ok() }); proc.stderr.on('data', (d) => (logs += d)); proc.on('exit', (c) => no(Object.assign(new Error(logs), { code: c })))
})
const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM') })
function browser(ip = '198.51.100.7') {
  const jar = new Map()
  const go = async (method, path, body, headers = {}) => {
    const r = await fetch(BASE + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split(/=(.*)/s); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v) }
    const text = await r.text(); let json; try { json = JSON.parse(text) } catch { /* a page */ }
    return { status: r.status, json, to: r.headers.get('location'), cookies: r.headers.getSetCookie() }
  }
  go.jar = jar
  /** Goes to Google, picks an account, and comes back. */
  go.google = async (email, { sub, claims, path = '/', state } = {}) => {
    const q = new URL((await go('GET', '/auth/google/start?next=' + encodeURIComponent(path))).to).searchParams, code = 'c' + Math.random()
    next[code] = { email, sub, claims, nonce: q.get('nonce'), challenge: q.get('code_challenge') }
    return go('GET', `/auth/google/callback?code=${code}&state=${state ?? q.get('state')}`)
  }
  go.pin = (pin) => go('POST', '/api/google/pin', { pin })
  return go
}
const log = () => readFileSync(join(dir, 'audit.log'), 'utf8')
before(async () => { dir = mkdtempSync(join(tmpdir(), 'ab-google-')); await new Promise((r) => fake.listen(G, '127.0.0.1', r)); await start() })
after(async () => { await stop(); fake.close(); rmSync(dir, { recursive: true, force: true }) })
const boss = browser(), tablet = browser()

test('nothing works without Google: no password, passkey or name-and-PIN sign-in', async () => {
  const x = browser()
  for (const [p, b] of [['/api/login', { password: ADMIN }], ['/api/passkey/options', {}], ['/api/passkey/login', {}], ['/api/pin-login', { username: 'x', pin: '2580' }]]) assert.equal((await x('POST', p, b)).status, 403, p)
  assert.equal((await x('GET', '/api/apps')).status, 401); assert.equal((await x.pin('2580')).status, 401)
  const s = (await x('GET', '/api/session')).json; assert.deepEqual([s.role, s.open, s.google], [null, false, { on: true }])
  const q = new URL((await x('GET', '/auth/google/start')).to).searchParams
  assert.deepEqual([q.get('scope'), q.get('prompt'), q.get('redirect_uri'), q.get('code_challenge_method')], ['openid email', 'select_account', BASE + '/auth/google/callback', 'S256'])
})
test('the first super admin needs the Google account and the server password', async () => {
  const back = await boss.google('Owner@Example.com', { path: '/app/3' }); assert.equal(back.to, '/app/3')
  for (const c of back.cookies) assert.match(c, /HttpOnly; SameSite=Lax/)
  assert.deepEqual((await boss('GET', '/api/session')).json.google, { on: true, email: BOSS, setup: true, owner: true })
  assert.equal((await boss('GET', '/api/apps')).status, 401, 'Google alone opens nothing')
  assert.equal((await boss('POST', '/api/google/setup', { name: 'Pat', pin: '4826', password: 'guess' })).status, 401)
  assert.equal((await boss('POST', '/api/google/setup', { name: 'Pat', pin: '1234', password: ADMIN })).status, 400)
  assert.equal((await boss('POST', '/api/google/setup', { name: 'Pat', pin: '4826', password: ADMIN })).status, 200)
  const s = (await boss('GET', '/api/session')).json; assert.deepEqual([s.role, s.displayName, s.google.superAdmin, s.lock.method], ['editor', 'Pat', true, 'pin'])
  assert.equal((await boss('POST', '/api/google/setup', { name: 'Eve', pin: '7391', password: ADMIN })).status, 403, 'only once')
})
test('several people share one Google account: the PIN decides who, and their role', async () => {
  const add = (b) => boss('POST', '/api/users', b)
  assert.equal((await add({ displayName: 'Flo', role: 'floor', email: SHARED, pin: '2580', apps: [] })).status, 200)
  assert.equal((await add({ displayName: 'Sue', role: 'supervisor', email: SHARED, pin: '1357', apps: 'all' })).status, 200)
  assert.equal((await add({ displayName: 'Al', role: 'admin', email: SHARED, pin: '9073' })).status, 200)
  assert.equal((await add({ displayName: 'Fin', role: 'floor', email: BOSS, pin: '3691', apps: [] })).status, 200)
  assert.equal((await add({ displayName: 'Dup', role: 'floor', email: SHARED, pin: '9073' })).status, 409)
  await tablet.google(SHARED)
  for (const [pin, role, name] of [['2580', 'floor', 'flo'], ['1357', 'supervisor', 'sue'], ['9073', 'editor', 'al']]) {
    assert.deepEqual((await tablet.pin(pin)).json, { role, user: name })
    const s = (await tablet('GET', '/api/session')).json; assert.deepEqual([s.role, s.user, s.google.superAdmin], [role, name, undefined])
    assert.equal((await tablet('GET', '/api/users')).status, role === 'editor' ? 200 : 403)
    await tablet('POST', '/api/logout', { switch: true })
  }
  const s = (await tablet('GET', '/api/session')).json; assert.deepEqual([s.role, s.google], [null, { on: true, email: SHARED }])
  // floor staff on the super admin's own Google account are still floor staff
  const fin = browser(); await fin.google(BOSS); assert.equal((await fin.pin('3691')).json.role, 'floor'); assert.equal((await fin('GET', '/api/users')).status, 403); assert.equal((await fin('GET', '/api/session')).json.google.superAdmin, undefined)
})
test('a PIN from another Google account is refused with advice, the same as any wrong PIN', async () => {
  const other = await tablet.pin('4826'), wrong = await tablet.pin('8642')
  assert.equal(other.status, 401); assert.match(other.json.error, /doesn’t belong to anyone using studio@example\.com.*log out and choose that one/); assert.deepEqual(other.json, wrong.json, 'it never says whose PIN it is')
  await boss('PUT', '/api/users/flo', { clearPinTries: true })
})
test('only the super admin changes names, PINs, roles and security', async () => {
  await tablet.pin('9073')   // Al, an ordinary admin
  for (const [m, p, b] of [['PUT', '/api/users/pat', { pin: '7391' }], ['PUT', '/api/users/al', { role: 'admin', email: BOSS, pin: '7391' }], ['POST', '/api/users', { displayName: 'E', email: BOSS, role: 'admin', pin: '7391' }], ['DELETE', '/api/users/pat'], ['PUT', '/api/me', { displayName: 'Boss' }], ['POST', '/api/me/pin', { currentPin: '9073', pin: '7391' }], ['PUT', '/api/security', { lockMinutes: { floor: 0 } }]]) assert.equal((await tablet(m, p, b)).status, 403, `${m} ${p}`)
  for (const p of ['/api/me/password', '/api/me/passkeys/options']) assert.equal((await tablet('POST', p, {})).status, 404, p)
  assert.equal((await tablet('GET', '/api/users')).status, 200); assert.equal((await tablet('GET', '/api/connections')).status, 200, 'but still builds apps')
  assert.equal((await boss('PUT', '/api/users/al', { displayName: 'Alex' })).json.user.displayName, 'Alex')
  assert.equal((await tablet('GET', '/api/session')).json.role, 'editor', 'a new name signs nobody out')
  assert.equal((await boss('PUT', '/api/users/al', { pin: '6420' })).status, 200)
  assert.equal((await tablet('GET', '/api/apps')).status, 401, 'a new PIN does'); assert.equal((await tablet.pin('9073')).status, 401); assert.equal((await tablet.pin('6420')).status, 200)
  for (const b of [{ role: 'floor' }, { disabled: true }, { email: SHARED, pin: '7391' }]) assert.equal((await boss('PUT', '/api/users/pat', b)).status, 400, JSON.stringify(b))
  assert.equal((await boss('PUT', '/api/users/pat', { pin: '7391' })).status, 200); assert.equal((await boss('GET', '/api/users')).status, 200, 'and stays signed in after a new PIN of their own')
  const renamed = (await boss('PUT', '/api/me', { displayName: 'Pat' })).json; assert.deepEqual([renamed.canChangePin, renamed.canChangeName], [true, true])
  assert.equal((await boss('POST', '/api/me/pin', { currentPin: '0000', pin: '4826' })).status, 400); assert.equal((await boss('POST', '/api/me/pin', { currentPin: '7391', pin: '4826' })).status, 200); assert.equal((await boss('GET', '/api/users')).status, 200)
})
test('a locked screen opens with a PIN; someone else’s PIN hands it over', async () => {
  await tablet('POST', '/api/lock'); assert.equal((await tablet('GET', '/api/apps')).status, 423)
  assert.equal((await tablet('POST', '/api/unlock', { password: ADMIN })).status, 400)
  assert.deepEqual((await tablet('POST', '/api/unlock', { pin: '6420' })).json, { ok: true, user: 'al' }, 'says who, so another tab still showing someone else starts afresh'); assert.equal((await tablet('GET', '/api/session')).json.user, 'al')
  const typo = await tablet('POST', '/api/lock').then(() => tablet('POST', '/api/unlock', { pin: '1234' })); assert.equal(typo.status, 401); assert.equal(typo.json.attemptsLeft, 5, 'an impossible PIN is just a wrong try, not "signed out"')
  assert.equal((await tablet('POST', '/api/unlock', { pin: '6420' })).status, 200)
  // a PIN still being checked when someone signs out lets nobody in
  const late = browser(); await late.google(SHARED); await late.pin('6420'); await late('POST', '/api/lock')
  const jar = new Map(late.jar), waiting = Array.from({ length: 4 }, () => fetch(BASE + '/api/unlock', { method: 'POST', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: '{"pin":"1357"}' }))
  await late('POST', '/api/logout'); for (const r of await Promise.all(waiting)) if (r.status === 200) assert.equal((await fetch(BASE + '/api/apps', { headers: { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') } })).status, 200, 'only one that finished before the sign-out')
  const old = tablet.jar.get('session'); await tablet('POST', '/api/lock')
  assert.deepEqual((await tablet('POST', '/api/unlock', { pin: '2580' })).json, { role: 'floor', user: 'flo', ok: true, switched: true })
  assert.equal((await tablet('GET', '/api/users')).status, 403, 'floor staff now'); assert.equal((await fetch(BASE + '/api/users', { headers: { cookie: 'session=' + old } })).status, 401, 'the admin’s session is over')
})
test('guessing PINs stops after 5, wherever they are typed, and signing in yourself does not start it again', async () => {
  await boss('PUT', '/api/users/flo', { clearPinTries: true }); await tablet('POST', '/api/lock')
  for (const pin of ['0011', '0022']) assert.equal((await tablet('POST', '/api/unlock', { pin })).status, 401)
  assert.equal((await tablet('POST', '/api/unlock', { pin: '2580' })).status, 200); await tablet('POST', '/api/logout', { switch: true })
  for (const pin of ['0033', '0044', '0055']) assert.equal((await tablet.pin(pin)).status, 401)
  const no = await tablet.pin('2580'); assert.equal(no.status, 429); assert.match(no.json.error, /Try again in 15 minutes/)
  const elsewhere = browser('203.0.113.9'); await elsewhere.google(SHARED); assert.equal((await elsewhere.pin('2580')).status, 429, 'from any address')
  assert.equal((await boss('GET', '/api/users')).json.find((u) => u.username === 'flo').pinLocked, true)
  await boss('PUT', '/api/users/flo', { clearPinTries: true })
  for (let i = 0; i < 20; i++) assert.equal((await tablet.pin(['1111', '1234', '0000'][i % 3])).status, 401, 'a key held down is never a PIN, and uses up no tries')
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => elsewhere.pin(String(5000 + i)))); assert.ok(all.filter((r) => r.status === 401).length <= 5, 'all at once is no way round it')
  await boss('PUT', '/api/users/flo', { clearPinTries: true }); assert.equal((await tablet.pin('2580')).status, 200)
})
test('someone else’s wrong PINs can’t keep the super admin out, and repeating them can’t flood the log', async () => {
  const fin = browser('203.0.113.40'); await fin.google(BOSS); await boss('PUT', '/api/users/pat', { clearPinTries: true })
  for (const pin of ['0011', '0022', '0033', '0044', '0055']) assert.equal((await fin.pin(pin)).status, 401)
  const before = log().split('\n').length
  for (let i = 0; i < 30; i++) assert.equal((await fin.pin('3691')).status, 429)
  assert.equal(log().split('\n').length, before + 1, 'the wait is noted once, not thirty times')
  const own = browser('203.0.113.41'); await own.google(BOSS); assert.equal((await own('GET', '/api/session')).json.google.owner, true)
  assert.equal((await own.pin('4826')).status, 429)
  assert.equal((await own('POST', '/api/google/unblock', { password: 'guess' })).status, 401); assert.equal((await own.pin('4826')).status, 429)
  assert.equal((await tablet('POST', '/api/google/unblock', { password: ADMIN })).status, 403, 'only on the super admin’s Google account')
  for (let i = 0; i < 12; i++) await fin('POST', '/api/google/unblock', { password: 'x' }); assert.equal((await fin('POST', '/api/google/unblock', { password: ADMIN })).status, 429)
  assert.equal((await own('POST', '/api/google/unblock', { password: ADMIN })).status, 200, 'wrong passwords from somewhere else do not shut the way out'); assert.equal((await own.pin('4826')).status, 200)
})
test('resetting an address signs out whoever held it before', async () => {
  await boss('POST', '/api/users', { displayName: 'Old', role: 'floor', email: 'old@example.com', pin: '2580', apps: [] })
  const old = browser(), fresh = browser(); await old.google('old@example.com'); assert.equal((await old.pin('2580')).status, 200)
  assert.equal((await fresh.google('old@example.com', { sub: 'new-holder' })).to, '/?signin=changed')
  await boss('PUT', '/api/users/old', { resetGoogle: true }); assert.equal((await old('GET', '/api/apps')).status, 401); assert.equal((await old.pin('2580')).status, 401)
  assert.equal((await fresh.google('old@example.com', { sub: 'new-holder' })).to, '/'); assert.equal((await fresh.pin('2580')).status, 200)
  assert.equal((await old.google('old@example.com')).to, '/?signin=changed'); await boss('DELETE', '/api/users/old')
})
test('what a database sends back can never run as part of the app', async (t0) => {
  const kinds = { 'evil.html': 'text/html', 'evil.js': 'text/javascript', 'evil.svg': 'image/svg+xml', 'doc.pdf': 'application/pdf', 'song': 'audio/wav', 'trick1': 'application/pdf;, text/html', 'trick2': 'text/plain;, text/javascript', 'trick3': 'video/mp4, text/html', 'trick4': 'application/pdf; a=",", text/html', 'ok.txt': 'text/plain; charset=utf-8', 'list.json': 'application/json', 'none': '' }
  const db = createServer((q, r) => { const t = kinds[q.url.split('/').pop()]; r.writeHead(200, t ? { 'content-type': t } : {}); r.end('<script src="evil.js"></script>') }); await new Promise((r) => db.listen(G + 1, '127.0.0.1', r))
  t0.after(() => { db.close(); db.closeAllConnections() })
  const c = (await boss('POST', '/api/connections', { type: 'nocodb', name: 'x', url: `http://127.0.0.1:${G + 1}`, secret: 't', baseId: 'p1' })).json, id = c.id ?? c.connection?.id; assert.ok(id, JSON.stringify(c))
  const cookie = [...boss.jar].map(([k, v]) => `${k}=${v}`).join('; ')
  for (const [f, t] of Object.entries(kinds)) {
    const r = await fetch(`${BASE}/nocodb/@${id}/${f}`, { headers: { cookie } }); await r.text(); assert.equal(r.status, 200, f)
    if (/^trick/.test(f)) { assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8', f); assert.match(r.headers.get('content-security-policy'), /^sandbox/, f); continue }
    if (!/pdf|audio/.test(t)) assert.match(r.headers.get('content-security-policy'), /^sandbox; default-src 'none'/, f)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.doesNotMatch(r.headers.get('content-type'), /script/); if (t && !/script/.test(t)) assert.equal(r.headers.get('content-type'), t)
  }
  await boss('DELETE', '/api/connections/' + id)
})
test('strange, forged, reused and swapped sign-ins are refused', async () => {
  const x = browser('203.0.113.20')
  assert.equal((await x.google('stranger@example.com')).to, '/?signin=unknown'); assert.equal((await x('GET', '/api/session')).json.google.email, undefined)
  assert.equal((await x.google(SHARED, { sub: 'someone-new' })).to, '/?signin=changed', 'the address belongs to another Google account now')
  assert.equal((await x.google('stranger@example.com', { path: '/app/3?range=last7' })).to, '/app/3?range=last7&signin=unknown', 'the page they wanted is kept for the next try')
  assert.equal((await x.google(SHARED, { state: 'forged' })).to, '/?signin=expired')
  assert.equal((await x.google(SHARED, { claims: { email_verified: false } })).to, '/?signin=unverified')
  for (const claims of [{ aud: 'other-app' }, { nonce: 'old' }, { iss: 'https://evil.example' }]) assert.equal((await x.google(SHARED, { claims })).to, '/?signin=failed')
  assert.equal((await x('GET', '/auth/google/callback?code=a&state=')).to, '/?signin=expired'); assert.equal((await x('GET', '/auth/google/callback?error=access_denied')).to, '/?signin=expired')
  // our cookies can't stand in for each other
  await x.google(SHARED); const step = x.jar.get('gstep')
  assert.equal((await fetch(BASE + '/api/apps', { headers: { cookie: 'session=' + step } })).status, 401)
  assert.equal((await fetch(BASE + '/api/google/pin', { method: 'POST', headers: { cookie: 'gstep=' + tablet.jar.get('session') }, body: '{"pin":"2580"}' })).status, 401)
  assert.equal((await x('POST', '/api/google/pin', { pin: '2580' }, { origin: 'https://evil.example' })).status, 403)
  // logging out ends the Google half too, also for a copy of the cookie
  await x('POST', '/api/logout'); assert.equal((await x('GET', '/api/session')).json.google.email, undefined)
  assert.equal((await fetch(BASE + '/api/google/pin', { method: 'POST', headers: { cookie: 'gstep=' + step }, body: '{"pin":"2580"}' })).status, 401)
})
test('moving someone to another Google account signs them out and ends their old PIN', async () => {
  assert.equal((await tablet('GET', '/api/session')).json.user, 'flo')
  assert.equal((await boss('PUT', '/api/users/flo', { email: 'flo@example.com' })).status, 400); assert.equal((await boss('PUT', '/api/users/flo', { email: 'flo@example.com', pin: '2580' })).status, 200)
  assert.equal((await tablet('GET', '/api/session')).json.role, null); assert.equal((await tablet.pin('2580')).status, 401)
  const own = browser(); await own.google('flo@example.com'); assert.equal((await own.pin('2580')).status, 200)
  assert.equal((await own('GET', '/api/me')).json.canChangePin, true); assert.equal((await own('POST', '/api/me/pin', { currentPin: '2580', pin: '7135' })).status, 200, 'alone on the account: may choose their own'); assert.equal((await own('GET', '/api/apps')).status, 200)
  await boss('DELETE', '/api/users/flo'); assert.equal((await own('GET', '/api/apps')).status, 401); assert.equal((await own('GET', '/api/session')).json.google.email, undefined)
})
test('the log says who and why, and holds no PINs', () => {
  const t = log(); assert.match(t, /"method":"google and PIN"/); assert.match(t, /stranger@example\.com is not set up/)
  for (const pin of ['2580', '4826', '9073', '6420']) assert.doesNotMatch(t, new RegExp(`"${pin}"`))
  assert.doesNotMatch(t, new RegExp(ADMIN)); assert.doesNotMatch(readFileSync(join(dir, 'users.json'), 'utf8'), /"(2580|4826|9073)"/)
})
test('a restart keeps people signed in (locked), half a setup will not start, and the server owner can switch Google off', async () => {
  await stop(); await start(); assert.equal((await boss('GET', '/api/apps')).status, 423); assert.equal((await boss('POST', '/api/unlock', { pin: '4826' })).status, 200)
  await stop(); await assert.rejects(start({ GOOGLE_CLIENT_SECRET: '' }), /half set up. Add GOOGLE_CLIENT_SECRET/)
  await start({ GOOGLE_LOGIN: 'off' }); const x = browser(); assert.equal((await x('POST', '/api/login', { password: ADMIN })).status, 200); assert.equal((await x('PUT', '/api/users/pat', { displayName: 'Patricia' })).status, 200)
  assert.equal((await x('GET', '/auth/google/start')).status, 404)
  // while it is off, two people on one Google account still can't be given the same PIN
  await x('POST', '/api/users', { username: 'gil', password: 'some-long-pass', role: 'floor', email: SHARED, pin: '7135', apps: [] }); assert.equal((await x('PUT', '/api/users/gil', { pin: '1357' })).status, 409); assert.equal((await x('PUT', '/api/users/gil', { email: BOSS })).status, 400)
  const y = browser(); assert.equal((await y('POST', '/api/login', { username: 'sue', password: '' })).status, 401)
  await stop(); await start(); assert.equal((await x('GET', '/api/users')).status, 401, 'a password session ends when Google is back on')
  await boss.google(BOSS); assert.equal((await boss.pin('4826')).status, 200, 'and the PINs are still there')
})
