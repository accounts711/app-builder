// App server: serves the React app, keeps NocoDB / n8n secrets server-side, stores app layouts, and does login.
// Zero dependencies. Needs Node 20.12+.
import { layoutIssues } from './layout-check.mjs'
import { createServer } from 'node:http'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync, copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, accessSync, constants } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { extname, join, normalize, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable, pipeline } from 'node:stream'
import { createStore, idsUsed, pollSecondsOf } from './connections.mjs'
import { appAsks, createVisits, hookKey, lockLayout, namesHook, pageAsks, sectionKey, viewsUsed } from './visits.mjs'
import { createUndos, landed, sameValue, tooLong } from './undo.mjs'
import { canChange, chosenFields, mayEdit } from './editrule.mjs'
import { plainRefusal } from './refusals.mjs'
import { askedFields, createQueue, movedOn, promptProblems, promptsOf } from './prompts.mjs'
import { blockedOf, dayOf, joinerOf, patternOf, planDay, sameTimes, splitTimes, timeKey, weekdayOf, filterFields, passes } from './times.mjs'
import { createLive, createNocoSignature } from './live.mjs'
import { remember } from './memo.mjs'
import { sendText, squeezed } from './squeeze.mjs'
import { createPcs, REMEMBER_DAYS } from './pcs.mjs'
import { belongsTo, findRelatedItem, membersOf, pageList, linkPath, namesOnly, relatedTables } from './related.mjs'
import * as pgdb from './pgdb.mjs'
import { createPictures } from './pictures.mjs'
import { bareFile, readRemove, sameFiles, takeOff } from './attachments.mjs'
import { createReads, reasonOf } from './reads.mjs'
import { createNames, locate, readiness, readNames, wrongDatabase } from './names.mjs'
import { difference } from './nocometa.mjs'
import { callAllowed, identityHeaders, injectShim, messagePage, normPath, portalCsp, scanHtml } from './portal.mjs'
import { createUsers, pinProblem } from './users.mjs'
import { createSecurity } from './security.mjs'
import { CALLBACK, createGoogle, googleConfig, safeNext } from './google.mjs'
import { createPinGuard, waitWords } from './pinguard.mjs'
import { createSessions } from './sessions.mjs'
import { createChallenges, originOf, verifyAssertion, verifyRegistration } from './webauthn.mjs'
import { appOpens, forget, listAllows, pageAllows, scrubFor, tidyAccess } from './access.mjs'
import { createAudit, KIND_GROUPS, toCsv } from './audit.mjs'
import { columnFits, dayTargets, moneyFields, nocoCopies, nocoDays, readConnect, readCopies, readDays, readKeep, readSetup, safeZone } from './duplicate.mjs'
import { fetchNocoHistory, mergeHistory } from './nocoaudit.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
for (const f of process.env.SKIP_ENV_FILE === '1' ? [] : ['.env.local', '.env']) { // SKIP_ENV_FILE is for the tests
  const p = join(root, f)
  if (existsSync(p)) { try { process.loadEnvFile(p) } catch (e) { console.warn('Could not read', p, e.message) } }
}

const env = process.env
const PORT = Number(env.PORT || 8787)
const EDITOR_PASSWORD = env.EDITOR_PASSWORD || ''
const VIEWER_PASSWORD = env.VIEWER_PASSWORD || ''
const DIST = resolve(env.APP_DIST || join(root, 'builder', 'dist'))
const DATA_DIR = resolve(env.DATA_DIR || join(root, 'data'))
const LAYOUT_TABLE = 'app_builder_layouts'
const SESSION_DAYS = 14
const TRUST_PROXY = env.TRUST_PROXY === '1' // behind Caddy / Nginx / a load balancer: believe X-Forwarded-* headers
const PROD = env.NODE_ENV === 'production'

// Session signing key: SESSION_SECRET if given, otherwise one generated once and kept in the data folder, so logins survive restarts.
function loadSecret() {
  if (env.SESSION_SECRET) return env.SESSION_SECRET
  const f = join(DATA_DIR, '.session-secret')
  try {
    if (existsSync(f)) return readFileSync(f, 'utf8').trim()
    mkdirSync(DATA_DIR, { recursive: true })
    const v = randomBytes(32).toString('hex')
    writeFileSync(f, v, { mode: 0o600 })
    return v
  } catch { return randomBytes(32).toString('hex') }
}
const SECRET = loadSecret()

const log = (level, msg, extra = {}) => console[level === 'error' ? 'error' : 'log'](JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }))

// Connections (NocoDB databases, n8n instances) are managed in the Settings screen; .env values appear as built-in ones.
// (names: what NocoDB calls everything, for a NocoDB connection whose data is read straight from Postgres)
const names = createNames({ dataDir: DATA_DIR })
const store = createStore({ dataDir: DATA_DIR, keyMaterial: env.SETTINGS_KEY || env.SESSION_SECRET || '', env, names })
// People (supervisors, floor staff) with usernames and passwords set by an admin in Settings.
// Sign-in with Google, then a PIN (see google.mjs). Off (null) until its settings are in .env.local.
let googleSettings
try { googleSettings = googleConfig({ ...env, EDITOR_PASSWORD }) } catch (e) { console.error(`Refusing to start: ${e.message}`); process.exit(1) }
const google = googleSettings && createGoogle(googleSettings)
const pinGuard = createPinGuard({ dataDir: DATA_DIR })
if (!google) pinGuard.clearAll() // switching Google sign-in off on the server is the way back in: it starts clean when it is on again
const users = createUsers({ dataDir: DATA_DIR, google: !!google })
// Who uses each PC: whose PIN opens its lock screen, and whether locked pages ask for a password there (pcs.mjs).
const pcs = createPcs({ dataDir: DATA_DIR })
// Sign-in security (Settings > Security): the studio network, who may sign in from where, when screens lock, passkeys on/off.
const security = createSecurity({ dataDir: DATA_DIR })
// Which signed-in screens are in use and which are locked (memory only; after a restart every screen starts locked).
const ENDED_FILE = join(DATA_DIR, 'ended-sessions.json')
const sessions = createSessions({
  maxAgeMs: SESSION_DAYS * 86400000,
  ended: (() => { try { return JSON.parse(readFileSync(ENDED_FILE, 'utf8')) } catch { return [] } })(),
  // signed out (or too many wrong tries): remembered on disk, so a kept copy of that cookie stays dead after a restart
  onEnded: (list) => {
    try { mkdirSync(DATA_DIR, { recursive: true }); const tmp = ENDED_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 }); renameSync(tmp, ENDED_FILE) }
    catch (e) { log('error', 'could not save signed-out sessions', { error: e.message }) }
  },
})
// Passkey challenges: random, single use, 5 minutes.
const challenges = createChallenges()
setInterval(() => { sessions.sweep(); challenges.sweep(); pinGuard.sweep(); pcs.sweep() }, 10 * 60000).unref()
/** No login at all: only when no passwords are set and nobody has been added. Fine on your own machine. */
const isOpen = () => !google && !EDITOR_PASSWORD && !VIEWER_PASSWORD && users.count() === 0

if (!EDITOR_PASSWORD && env.NODE_ENV === 'production' && env.ALLOW_OPEN !== '1') {
  console.error('Refusing to start in production without EDITOR_PASSWORD (set it, or ALLOW_OPEN=1 to run with no login).')
  process.exit(1)
}

// ---------- helpers ----------
const json = (res, status, body, headers = {}) => {
  sendText(res, status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }, JSON.stringify(body) ?? '')
}
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}
const sign = (v) => createHmac('sha256', SECRET).update(v).digest('base64url')

/** A signed session cookie. Each sign-in gets its own random sid, which the lock registry (sessions.mjs) knows it by. */
function makeSession(id) {
  const body = Buffer.from(JSON.stringify({ ...id, sid: id.sid ?? randomBytes(16).toString('base64url'), exp: Date.now() + SESSION_DAYS * 86400000 })).toString('base64url')
  return `${body}.${sign(body)}`
}
/** A fresh sign-in: a new sid, counted as "in use" from now, and the cookie that carries it. */
function startSession(req, id) {
  const sid = randomBytes(16).toString('base64url')
  sessions.touch(sid)
  return cookieHeader(req, makeSession({ ...id, sid }), SESSION_DAYS * 86400)
}
function cookies(req) {
  const out = {}
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}
/**
 * Who is making this request, or null.
 *   { role: 'editor', kind: 'shared', sid }                 the shared admin password
 *   { role: 'viewer', kind: 'viewer', sid }                 the older shared viewing password
 *   { role: 'editor', kind: 'user', account: u, sid }       a named admin account: everything the shared admin password does
 *   { role: 'supervisor'|'floor', kind: 'user', user: u, account: u, sid }
 * `who.user` means "a person whose apps and tables are limited" everywhere below, so admin accounts deliberately have none.
 * `who.account` is the person, whatever their role. Open mode (no passwords at all) is { role: 'editor', kind: 'open' }.
 */
function identity(req) {
  if (isOpen()) return { role: 'editor', kind: 'open' }
  const c = cookies(req).session
  if (!c) return null
  const [body, mac] = c.split('.')
  if (!body || !mac || !same(mac, sign(body))) return null
  let d
  try { d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return null }
  if (!d.exp || d.exp < Date.now()) return null
  const sid = typeof d.sid === 'string' && d.sid ? d.sid : createHash('sha256').update(body).digest('base64url') // cookies from before sids
  if (google && d.k !== 'user') return null // with Google sign-in nobody gets in with a shared password
  if (d.k === 'editor') return { role: 'editor', kind: 'shared', sid }
  if (d.k === 'viewer') return { role: 'viewer', kind: 'viewer', sid }
  if (d.k === 'user') {
    const u = users.get(d.u)
    if (!u || u.disabled || u.pv !== d.pv) return null // removed, disabled, or password changed: signed out
    // signed in some other way, since moved to another Google account, or that address now belongs to someone else's Google account
    if (google && (!u.email || d.g !== u.email || !d.gs || d.gs !== users.googleSub(u.email))) return null
    if (u.role === 'admin') return { role: 'editor', kind: 'user', account: u, sid }
    return { role: u.role, kind: 'user', user: u, account: u, sid }
  }
  return null
}

// ---------- sign in with Google ----------
const GOOGLE_STEP_HOURS = 12
const FLOW_COOKIE = 'signin', STEP_COOKIE = 'gstep'
/** Any signed cookie of ours: what it is for (k) is part of what is signed, so one can never be used as another. */
const sealed = (k, data, ms) => { const body = Buffer.from(JSON.stringify({ ...data, k, exp: Date.now() + ms })).toString('base64url'); return `${body}.${sign(body)}` }
function unsealed(req, name, k) {
  const [body, mac] = String(cookies(req)[name] ?? '').split('.')
  if (!body || !mac || !same(mac, sign(body))) return null
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return d.k === k && d.exp > Date.now() ? d : null } catch { return null }
}
const setCookie = (req, name, value, maxAge, path = '/') => `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie(req) ? '; Secure' : ''}`
/** The Google account this browser has shown us in the last hours (the first half of signing in; it opens nothing by itself), or null. */
function googleStep(req) {
  if (!google) return null
  const d = unsealed(req, STEP_COOKIE, 'google')
  return d && typeof d.sid === 'string' && !sessions.isEnded(d.sid) && d.gs && d.gs === users.googleSub(d.g) && (users.emailKnown(d.g) || google.isSuper(d.g)) ? d : null
}
/** The super admin: an Admin who signs in with the SUPER_ADMIN_EMAIL account. Without Google sign-in there is none, and every admin manages people. */
const isSuperAdmin = (who) => !!google && who?.account?.role === 'admin' && google.isSuper(who.account.email)
const managesPeople = (who) => who?.role === 'editor' && (!google || isSuperAdmin(who))
const SUPER_ONLY = { error: 'Only the super admin can do this.' }
/** Before there is a super admin: whoever holds that Google account AND the server's admin password makes the first one. */
const needsSetup = (email) => google.isSuper(email) && !users.hasAdminOn(google.isSuper)
const googleAsks = new Map()
const wrongPin = (email) => `That PIN doesn’t belong to anyone using ${email}. Check it and try again. If you normally sign in with a different Google account, log out and choose that one.`
const tooManyPins = (res, email) => json(res, 429, { error: `Too many wrong PINs for ${email}. Try again in ${waitWords(pinGuard.wait(email))}, or ${google.isSuper(email) ? 'log out and sign in again to use the admin password (super admin only)' : 'ask the super admin'}.`, code: 'pin-wait' })

/** GET /auth/google/start and /auth/google/callback: plain page visits, so every answer is a redirect back into the app. */
async function googleRoutes(req, res, p, url) {
  const ip = clientIp(req)
  const back = (to, cookies = []) => { res.writeHead(302, { location: to, 'cache-control': 'no-store', 'set-cookie': cookies }); res.end() }
  const clearFlow = setCookie(req, FLOW_COOKIE, '', 0, '/auth/google')
  let page = '/' // the page they were on their way to, once we know it
  const no = (code, reason) => { if (reason) { audit({ kind: 'login-failed', ip, method: 'google', reason }); log('warn', 'google sign-in failed', { ip, reason }) } const u = new URL(page, 'http://x'); u.searchParams.set('signin', code); return back(u.pathname + u.search + u.hash, [clearFlow]) }
  if (!google || req.method !== 'GET') { res.writeHead(404); return res.end() }
  if (!rateOk(googleAsks, ip, 100, 300000)) return no('busy')
  if (p === '/auth/google/start') {
    const { url: to, flow } = google.start(url.searchParams.get('next') ?? '/')
    return back(to, [setCookie(req, FLOW_COOKIE, sealed('flow', flow, 600000), 600, '/auth/google')])
  }
  if (p !== CALLBACK) { res.writeHead(404); return res.end() }
  const flow = unsealed(req, FLOW_COOKIE, 'flow')
  if (!flow || !same(url.searchParams.get('state') ?? '', flow.state)) return no('expired')
  page = safeNext(flow.next)
  if (url.searchParams.get('error')) return no(url.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed', url.searchParams.get('error') === 'access_denied' ? '' : 'Google answered with an error')
  let who
  try { who = await google.finish(url.searchParams.get('code') ?? '', flow) } catch (e) { return no(['unverified', 'unreachable', 'expired'].includes(e.code) ? e.code : 'failed', e.message) }
  if (!users.emailKnown(who.email) && !google.isSuper(who.email)) { audit({ kind: 'login-blocked', ip, method: 'google', reason: `${who.email} is not set up for anyone` }); return no('unknown') }
  if (!users.tieGoogle(who.email, who.sub)) { audit({ kind: 'login-blocked', ip, method: 'google', reason: `${who.email} is now a different Google account than before` }); return no('changed') }
  // whoever was signed in on this browser is signed out: the next PIN decides who it is
  const was = identity(req), before = googleStep(req)
  if (was) sessions.end(was.sid)
  if (before) sessions.end(before.sid)
  const step = sealed('google', { g: who.email, gs: who.sub, sid: randomBytes(16).toString('base64url') }, GOOGLE_STEP_HOURS * 3600000)
  return back(flow.next, [clearFlow, cookieHeader(req, '', 0), setCookie(req, STEP_COOKIE, step, GOOGLE_STEP_HOURS * 3600)])
}

/** What a session remembers of the Google account: its address and Google's own id for it. */
const googleClaims = (u) => ({ g: u.email, gs: users.googleSub(u.email) })
/** The person signed in by their PIN on this Google account. */
const personSession = (u) => ({ sess: { k: 'user', u: u.username, pv: u.pv, ...googleClaims(u) }, role: u.role === 'admin' ? 'editor' : u.role, account: u, method: 'google and PIN' })

/** Notes something in the log at most once a minute per key, so that nobody can push older entries out by repeating it. */
function noteOnce(key, entry) {
  if (blockedNoted.get(key) > Date.now() - 60000) return
  blockedNoted.set(key, Date.now()); audit(entry)
}
/** Looks for whose PIN this is on a Google account, and answers the request itself (429) when it may not be tried now: then undefined. */
async function tryPin(req, res, email, pin, { check, who, role } = {}) {
  const ip = clientIp(req)
  const r = rateOk(googleAsks, `pin ${ip} ${email}`, 200, 300000) ? await pinGuard.run(email, check ?? (() => users.byEmailPin(email, pin))) : { busy: true }
  if (r.busy) { noteOnce('busy ' + email, { kind: 'login-blocked', ip, who, role, method: 'google and PIN', reason: `very many PINs tried at once for ${email}` }); json(res, 429, { error: 'Busy. Try again in a moment.' }); return undefined }
  if (r.wait) { noteOnce('pin ' + email, { kind: 'login-blocked', ip, who, role, method: 'google and PIN', reason: `too many wrong PINs for ${email}` }); tooManyPins(res, email); return undefined }
  return { u: r.found }
}

/** POST /api/google/pin { pin }: the second half of signing in. */
async function googlePin(req, res) {
  const ip = clientIp(req), step = googleStep(req)
  if (!step) return json(res, 401, { error: 'Sign in with Google first.', code: 'google' })
  const pin = String((await readObj(req)).pin ?? '')
  if (!/^\d{4}$/.test(pin)) return json(res, 400, { error: 'A PIN is 4 numbers.' })
  if (pinProblem(pin)) return json(res, 401, { error: wrongPin(step.g), code: 'pin' }) // 1111 and the like are nobody's: a key held down must not use up everyone's tries
  const r = await tryPin(req, res, step.g, pin)
  if (!r) return
  if (!r.u) {
    audit({ kind: 'login-failed', ip, method: 'google and PIN', reason: `wrong PIN for ${step.g}` })
    return json(res, 401, { error: wrongPin(step.g), code: 'pin' })
  }
  if (!googleStep(req)) return json(res, 401, { error: 'Sign in with Google first.', code: 'google' }) // logged out, or the account was reset, meanwhile
  return signIn(req, res, { ...personSession(r.u), ip })
}

/**
 * POST /api/google/unblock { password }: too many wrong PINs on the super admin's own Google account (perhaps typed by someone else
 * who uses it) must not keep the super admin out, so the server's admin password lets that account try again.
 */
async function googleUnblock(req, res) {
  const ip = clientIp(req), step = googleStep(req)
  if (!step || !google.isSuper(step.g)) return json(res, 403, SUPER_ONLY)
  const b = await readObj(req)
  if (throttled(ip)) return tooMany(ip, res)
  if (!same(b.password ?? '', EDITOR_PASSWORD)) {
    failed(ip) // per address only: whoever caused the wait must not be able to shut this door as well
    audit({ kind: 'login-failed', ip, method: 'google', reason: 'wrong admin password while lifting the wait for wrong PINs' })
    return json(res, 401, { error: 'That is not the admin password.' })
  }
  pinGuard.clear(step.g)
  audit({ kind: 'user', action: 'let everyone on this Google account try their PIN again', who: 'admin', role: 'editor', ip, target: step.g })
  return json(res, 200, { ok: true })
}

/** POST /api/google/setup { name, pin, password }: the first super admin. */
async function googleSetup(req, res) {
  const ip = clientIp(req), step = googleStep(req)
  if (!step || !needsSetup(step.g)) return json(res, 403, { error: 'This is already set up.' })
  const b = await readObj(req)
  if (throttled(ip) || throttled('setup')) return tooMany(ip, res)
  if (!same(b.password ?? '', EDITOR_PASSWORD)) {
    failed(ip); failed('setup')
    audit({ kind: 'login-failed', ip, method: 'google', reason: 'wrong admin password while setting up the super admin' })
    return json(res, 401, { error: 'That is not the admin password.' })
  }
  if (!needsSetup(step.g)) return json(res, 403, { error: 'This is already set up.' }) // someone else was quicker
  const made = users.create({ displayName: b.name, email: step.g, pin: b.pin, role: 'admin', apps: 'all', anywhere: true })
  audit({ kind: 'user', action: 'set up the super admin', who: made.username, role: 'editor', target: made.username, detail: { email: made.email } })
  return signIn(req, res, { ...personSession(users.get(made.username)), ip })
}

// ---------- studio network and screen lock ----------
/** Which row of Settings > Security applies: admins (named or shared password) 'admin', the viewing password 'floor'. */
const policyRole = (who) => (who.account ? who.account.role : who.role === 'viewer' ? 'floor' : 'admin')
const lockMinutesOf = (who) => (who.kind === 'open' ? 0 : security.get().lockMinutes[policyRole(who)] ?? 0)
/** May this person use the app from this address? The shared admin password always may (the way back in). */
const allowedHere = (who, ip) => who.kind === 'open' || security.allowedFrom({ policyRole: policyRole(who), account: who.account, shared: who.kind === 'shared' }, ip)
/** 'ok' | 'locked' | 'ended' for this screen. Looking does not count as using it (only sign-in, unlock and /api/activity do). */
const lockState = (who) => (who.kind === 'open' ? 'ok' : sessions.state(who.sid, lockMinutesOf(who)))
const NETWORK_ERROR = { error: 'This account can only be used on the studio network.', code: 'network' }
/** The checks every signed-in request goes through, in order: the studio network, then the lock. null when all is well. */
function gate(req, who, { lockedOk = false } = {}) {
  if (!allowedHere(who, clientIp(req))) return { status: 403, body: NETWORK_ERROR }
  const st = lockState(who)
  if (st === 'ended') return { status: 401, body: { error: 'Sign in required' }, clear: true }
  if (st === 'locked' && !lockedOk) return { status: 423, body: { error: 'Locked', locked: true } }
  return null
}
const roleOf = (req) => identity(req)?.role ?? null
const secureCookie = (req) => googleSettings?.secure || env.SECURE_COOKIES === '1' || req.headers['x-forwarded-proto'] === 'https'
const cookieHeader = (req, value, maxAge) =>
  `session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie(req) ? '; Secure' : ''}`

async function readBody(req, limit = 20 * 1024 * 1024) {
  const chunks = []
  let n = 0
  for await (const c of req) {
    n += c.length
    if (n > limit) throw Object.assign(new Error('Request too large'), { status: 413 })
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}
async function readJson(req) {
  const b = await readBody(req)
  try { return b.length ? JSON.parse(b.toString('utf8')) : {} } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }) }
}
/** A JSON body that must be an object ({} for anything else, so `null` or a list can never crash a route). */
const readObj = async (req) => { const b = await readJson(req); return b && typeof b === 'object' && !Array.isArray(b) ? b : {} }

// Browsers cannot send cross-site JSON without a preflight, but check Origin as well for state-changing calls.
const hostOf = (req) => (TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host
function sameOrigin(req) {
  const o = req.headers.origin
  if (!o) return true
  try { return new URL(o).host === String(hostOf(req)).split(',')[0].trim() } catch { return false }
}
/**
 * The visitor's address. Behind our own proxy (TRUST_PROXY) it is the RIGHTMOST X-Forwarded-For entry: the one the proxy added.
 * Entries to the left of it came from the visitor and can say anything.
 */
function clientIp(req) {
  if (TRUST_PROXY) { const f = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).pop(); if (f) return f.replace(/^::ffff:/, '') }
  return (req.socket.remoteAddress || '?').replace(/^::ffff:/, '') // an IPv4 address that arrives in IPv6 clothes
}

// login throttle: 10 tries / 5 min / IP
const tries = new Map()
function throttled(ip, max = 10) {
  const now = Date.now()
  const rec = (tries.get(ip) || []).filter((t) => now - t < 300000)
  if (rec.length) tries.set(ip, rec); else tries.delete(ip)
  return rec.length >= max
}
const blockedNoted = new Map()
const failed = (key) => { const a = tries.get(key) || []; a.push(Date.now()); tries.set(key, a) }
setInterval(() => { const now = Date.now(); for (const [k, v] of tries) if (!v.some((t) => now - t < 300000)) tries.delete(k); for (const [k, t] of blockedNoted) if (now - t > 60000) blockedNoted.delete(k) }, 60000).unref()
/** The 429 for too many wrong tries, noted in the log once a minute per address so an attack cannot flood it. */
function tooMany(ip, res) {
  if (!(blockedNoted.get(ip) > Date.now() - 60000)) { blockedNoted.set(ip, Date.now()); audit({ kind: 'login-blocked', ip, reason: 'too many wrong passwords' }) }
  return json(res, 429, { error: 'Too many attempts. Try again in a few minutes.' })
}
/** A simple "at most `max` in `windowMs`" counter per key (asking for passkey challenges needs no password, so it gets its own). */
const passkeyAsks = new Map()
function rateOk(map, key, max, windowMs) {
  const now = Date.now(), rec = (map.get(key) || []).filter((t) => now - t < windowMs)
  if (rec.length >= max) { map.set(key, rec); return false }
  rec.push(now); map.set(key, rec)
  return true
}
setInterval(() => { const now = Date.now(); for (const m of [passkeyAsks, googleAsks]) for (const [k, v] of m) if (!v.some((t) => now - t < 300000)) m.delete(k) }, 60000).unref()

/** Where passkeys are made and used: our origin as the browser sees it, and the host name ("relying party id"). */
const rpOf = (req) => originOf({ proto: TRUST_PROXY && req.headers['x-forwarded-proto'] ? req.headers['x-forwarded-proto'] : env.SECURE_COOKIES === '1' ? 'https' : 'http', host: hostOf(req) })

/**
 * The end of every sign-in (password or passkey): the studio network rule, the activity log, and a new session.
 * `account` is the person (absent for the shared passwords).
 */
function signIn(req, res, { sess, role, account, ip, method, extra, quick = false }) {
  const who = account ? { role, kind: 'user', account } : { role, kind: role === 'editor' ? 'shared' : 'viewer' }
  const name = whoName(who)
  if (!allowedHere(who, ip)) {
    audit({ kind: 'login-blocked', who: name, role, ip, method, reason: 'not on the studio network' })
    return json(res, 403, NETWORK_ERROR)
  }
  if (account) { users.touchLogin(account.username, ip); tries.delete('u:' + account.username); tries.delete('pinu:' + account.username) } // signed in: earlier wrong tries are forgiven
  audit({ kind: 'login', who: name, role, ip, method })
  const pc = pcOf(req)
  // taking over a locked screen with a PIN proves nothing new; a Google account several people share proves little either
  notePc(pc.id, who, { proved: !quick && (method === 'password' || method === 'passkey' || (!!google && users.sharingCount(account?.email) === 1)) })
  return json(res, 200, { role, user: account?.username, ...extra }, { 'set-cookie': [startSession(req, sess), pc.cookie] })
}

// ---------- who uses this PC ----------
const PC_COOKIE = 'pc', PC_DAYS = 400
/** This browser's id, and the cookie that keeps it (a new one when it has none). It opens nothing by itself. */
function pcOf(req) {
  const d = unsealed(req, PC_COOKIE, 'pc'), id = typeof d?.id === 'string' && d.id ? d.id : pcs.newId()
  return { id, fresh: !d || d.exp - Date.now() < (PC_DAYS - 30) * 86400000, cookie: setCookie(req, PC_COOKIE, sealed('pc', { id }, PC_DAYS * 86400000), PC_DAYS * 86400) }
}
const pcId = (req) => { const d = unsealed(req, PC_COOKIE, 'pc'); return typeof d?.id === 'string' ? d.id : '' }
/** Names in the list of a PC's people: a person's username, or a word no username can be for the shared passwords. */
const pcName = (who) => who.account?.username ?? (who.kind === 'shared' ? ':admin' : who.kind === 'viewer' ? ':viewer' : '')
/** What has to stay the same for their PIN to go on opening this PC: their sign-in version, and with Google the very Google account. */
const pcStamp = (u) => (u ? u.pv + (google ? '~' + (users.googleSub(u.email) ?? '') : '') : undefined)
const notePc = (id, who, o = {}) => pcs.note(id, pcName(who), { pv: pcStamp(who.account), ...o })
/**
 * This PC's people: used it in the last month, account still on, and allowed to use the app from here. `pin`: their PIN opens its lock
 * screen. Floor staff take turns by signing out and in, so signing out changes nothing for them; a supervisor or admin who signed
 * out has to sign in the normal way again. (Someone whose password or PIN was reset, or who was signed out everywhere, is off the list.)
 */
function pcPeople(id, ip) {
  return pcs.here(id).map(({ name, pv, out }) => ({ at: pv, out, u: users.get(name) })).map(({ at, out, u }) => ({ at, u, p: u && { name: u.username, pv: u.pv }, pin: !!u?.pinHash && (u.role === 'floor' || (!!google && !out)) }))
    .filter(({ at, u }) => u && !u.disabled && pcStamp(u) === at && (!google || users.googleSub(u.email)) && allowedHere({ role: u.role === 'admin' ? 'editor' : u.role, kind: 'user', account: u }, ip))
}
/** Must this person type a password (not their PIN) for a locked page here? When others use this PC too, or it is not known to be theirs, and they have a password. */
const wantsPassword = (who, id) => !!who.account && (google ? !!who.account.lockHash : true) && !pcs.ownOf(id, who.account.username)
/**
 * The key a person's screen keeps its saved copy of their data under (scrambled on the device; see builder/src/saved.ts). It comes
 * only once they are signed in and unlocked, and changes with everything that decides what they may see, so an old copy can't be
 * read by anyone else, or by them once their access changed.
 */
const seenStamp = new WeakMap()
function savedKey(who, apps) {
  if (!who?.account) return undefined
  const a = who.account
  let sees = seenStamp.get(apps)
  if (!sees) { sees = createHash('sha256').update(JSON.stringify(apps.map((x) => [x.rowId, x.published !== false, x.layout]))).digest('base64url'); seenStamp.set(apps, sees) }
  return createHmac('sha256', SECRET).update(JSON.stringify(['saved', a.username, pcStamp(a), a.role, a.apps, sees])).digest('base64url')
}
/** GET /api/session, with this PC noted: { body, headers }. */
async function sessionAnswer(req) {
  const who = identity(req), ip = clientIp(req), body = sessionInfo(req, who, ip)
  if (!who || who.kind === 'open' || !body.role) return { body, headers: {} }
  const pc = pcOf(req), locked = body.lock.locked
  notePc(pc.id, who, { use: !locked })   // also people who signed in before this was kept
  // (with Google, anyone on the account that is signed in here now can type their PIN, as at sign-in)
  const all = pcPeople(pc.id, ip).map((x) => (google && x.u.pinHash && x.u.email === who.account?.email ? { ...x, pin: true } : x))
  body.pc = {
    people: all.map(({ u, pin }) => ({ username: u.username, name: u.displayName || u.username, ...(pin ? {} : { pin: false }) })),   // pin: false = signs in the normal way
    pins: all.some((x) => x.pin),                                    // somebody here can open it with a PIN
    quick: !!google || all.every(({ u }) => !u.pinHash || u.role !== 'floor' || u.pinShort),                    // every PIN here is 4 numbers: no ✓ needed
    password: wantsPassword(who, pc.id), days: REMEMBER_DAYS,
  }
  if (sessions.quickFails(who.sid) >= QUICK_TRIES - 1) body.lock.lastTry = true
  if (!locked) { const key = await freshKey(who); if (key) body.saved = key }
  return { body, headers: pc.fresh ? { 'set-cookie': pc.cookie } : {} }
}

/** Name-and-PIN sign-in (floor staff) only works from an address on the studio network, once one is set. */
const pinSignInHere = (ip) => !google && security.get().networks.length > 0 && security.onStudioNetwork(ip)

/** GET /api/session: who is signed in here, whether the screen is locked, and how to unlock it. */
function sessionInfo(req, who, ip) {
  const db = store.resolve('database')
  const base = { open: isOpen(), configured: { nocodb: !!db, baseId: !!db?.baseId, n8n: !!store.resolve('n8n') }, passkeysEnabled: !google && security.get().passkeys, pinSignIn: pinSignInHere(ip) }
  if (google) {
    const email = who?.account?.email ?? googleStep(req)?.g
    base.google = { on: true, ...(email ? { email } : {}), ...(!who && email && needsSetup(email) ? { setup: true } : {}), ...(!who && email && google.isSuper(email) ? { owner: true } : {}), ...(isSuperAdmin(who) ? { superAdmin: true } : {}) }
  }
  const none = { role: null, account: { kind: 'none', hasPin: false, passkeys: 0 }, lock: { minutes: 0, locked: false, method: 'password' } }
  if (!who) return { ...none, ...base }
  if (!allowedHere(who, ip)) return { ...none, ...base, blocked: 'network' }
  const st = lockState(who)
  if (st === 'ended') return { ...none, ...base }
  const a = who.account
  return {
    role: who.role, user: a?.username, displayName: a?.displayName || undefined, ...base,
    account: a ? { kind: 'user', hasPin: !!a.pinHash, passkeys: (a.passkeys ?? []).length } : { kind: who.kind === 'open' ? 'none' : 'shared', hasPin: false, passkeys: 0 },
    lock: { minutes: lockMinutesOf(who), locked: st === 'locked', method: google || (a?.pinHash && a.role === 'floor') ? 'pin' : 'password' }, // without Google, PINs are floor staff's only
  }
}

// ---------- NocoDB ----------
const fail = (status, message) => Object.assign(new Error(message), { status })
/**
 * A table an app uses that the database does not have (never made here, or deleted): plain words for staff, and for an admin which
 * table it is. Undefined when the message is about something else.
 */
const TABLE_GONE = /TABLE_NOT_FOUND|\bTable '[^']*' not found|\btable “[^”]*” was not found/i
function tableGone(message, role, conn) {
  if (!TABLE_GONE.test(message)) return undefined
  const id = /\btable [‘'“"]([^'’”"]+)/i.exec(message)?.[1]
  return 'This part of the page is not set up here yet.' + (role !== 'editor' ? '' : ` (For admins: the table${id ? ` “${id}”` : ''} was not found${conn?.name ? ` in “${conn.name}”` : ''}. Create it there, or choose the table again in the builder.)`)
}

async function nc(conn, path, init = {}) {
  if (!conn) throw fail(503, 'No NocoDB connection yet. An editor can add one in Settings.')
  const r = await fetch(conn.url + path, {
    ...init,
    headers: { 'content-type': 'application/json', 'xc-token': conn.secret, ...(init.headers || {}) },
  }).catch(() => { throw fail(502, init.method && init.method !== 'GET' ? 'NocoDB did not answer. Check whether your change was saved before trying again.' : 'NocoDB did not answer. Try again in a moment.') })
  if (!r.ok) { const said = await r.text(); throw Object.assign(fail(502, `NocoDB ${r.status}: ${said.slice(0, 300)}`), { noco: { status: r.status, said } }) }
  const t = await r.text()
  return t ? JSON.parse(t) : {}
}

/**
 * Where apps are saved: 'file' (a file in the data folder, the default: it works even if your database is down, and
 * needs no write access to it) or 'database' (the default database connection).
 */
const storageMode = () => store.getSetting('storage') || 'file'

/** The default database connection (NocoDB or Postgres), for saving apps: NocoDB itself even when its data is read straight from Postgres. */
function primary() {
  const conn = store.real('database')
  if (!conn) throw fail(503, 'No database connection yet. An editor can add one in Settings.')
  if (conn.type === 'nocodb' && !conn.baseId) throw fail(503, 'The NocoDB connection has no base (project) ID. Edit it in Settings.')
  return conn
}

const layoutTableIds = new Map()
async function layoutTable(conn) {
  const k = `${conn.id}|${conn.url}|${conn.baseId}`
  if (layoutTableIds.has(k)) return layoutTableIds.get(k)
  const tables = await nc(conn, `/api/v2/meta/bases/${conn.baseId}/tables`)
  let id = tables.list.find((t) => t.title === LAYOUT_TABLE)?.id
  if (!id) {
    const created = await nc(conn, `/api/v2/meta/bases/${conn.baseId}/tables`, {
      method: 'POST',
      body: JSON.stringify({
        table_name: LAYOUT_TABLE,
        title: LAYOUT_TABLE,
        columns: [
          { column_name: 'id', title: 'Id', uidt: 'ID' },
          { column_name: 'name', title: 'name', uidt: 'SingleLineText' },
          { column_name: 'layout', title: 'layout', uidt: 'LongText' },
        ],
      }),
    })
    id = created.id
  }
  layoutTableIds.set(k, id)
  return id
}

/** Before every save, keep a copy of the previous apps file (at most one per minute, newest 50 kept) in data/backups. */
let lastBackup = 0
function backupApps(file) {
  try {
    if (!existsSync(file) || Date.now() - lastBackup < 60000) return
    lastBackup = Date.now()
    const dir = join(DATA_DIR, 'backups')
    mkdirSync(dir, { recursive: true })
    copyFileSync(file, join(dir, `apps-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))
    const all = readdirSync(dir).filter((x) => x.startsWith('apps-')).sort()
    for (const old of all.slice(0, Math.max(0, all.length - 50))) unlinkSync(join(dir, old))
  } catch (e) { log('warn', 'backup failed', { error: e.message }) }
}

// Three places apps can live. Each offers: list() -> [{Id, layout}], insert(name, text) -> id, update(id, name, text), remove(id).
const fileBackend = {
  file: join(DATA_DIR, 'apps.json'),
  read() { try { return JSON.parse(readFileSync(this.file, 'utf8')) } catch { return { next: 1, rows: [] } } },
  write(d) {
    mkdirSync(DATA_DIR, { recursive: true })
    backupApps(this.file)
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(d, null, 2))
    renameSync(tmp, this.file)
  },
  async list() { return this.read().rows },
  async insert(name, layout) { const d = this.read(); const id = d.next++; d.rows.push({ Id: id, name, layout }); this.write(d); return id },
  async update(id, name, layout) { const d = this.read(); const r = d.rows.find((x) => x.Id === id); if (r) { r.name = name; r.layout = layout; this.write(d) } },
  async remove(id) { const d = this.read(); d.rows = d.rows.filter((x) => x.Id !== id); this.write(d) },
}
const nocoBackend = (conn) => ({
  async list() {
    const id = await layoutTable(conn)
    const out = []
    for (let offset = 0; ; offset += 100) {
      const res = await nc(conn, `/api/v2/tables/${id}/records?limit=100&offset=${offset}`)
      out.push(...res.list)
      if (res.pageInfo?.isLastPage || res.list.length < 100) break
    }
    return out
  },
  async insert(name, layout) { const id = await layoutTable(conn); return (await nc(conn, `/api/v2/tables/${id}/records`, { method: 'POST', body: JSON.stringify({ name, layout }) })).Id },
  async update(rowId, name, layout) { const id = await layoutTable(conn); await nc(conn, `/api/v2/tables/${id}/records`, { method: 'PATCH', body: JSON.stringify({ Id: rowId, name, layout }) }) },
  async remove(rowId) { const id = await layoutTable(conn); await nc(conn, `/api/v2/tables/${id}/records`, { method: 'DELETE', body: JSON.stringify({ Id: rowId }) }) },
})
async function backend(mode = storageMode()) {
  if (mode === 'file') return fileBackend
  const conn = primary()
  return conn.type === 'postgres' ? pgdb.layouts(conn) : nocoBackend(conn)
}

/**
 * An app's row stores the PUBLISHED layout as JSON. A saved-but-unpublished draft lives inside it as `draft`,
 * and `unpublished: true` marks an app that has never been published (only admins can see it).
 */
const stripMeta = ({ draft, unpublished, ...layout }) => layout

async function listApps() {
  const out = []
  for (const r of await (await backend()).list()) {
    try {
      const parsed = JSON.parse(String(r.layout))
      out.push({ rowId: r.Id, layout: stripMeta(parsed), draft: parsed.draft, published: !parsed.unpublished })
    } catch { /* skip unparsable rows */ }
  }
  return out
}

/** mode: 'publish' (go live, clear the draft) | 'draft' (save changes without going live) | 'discard' (drop the draft). */
async function saveApp({ rowId, layout, mode = 'publish' }) {
  if (!['publish', 'draft', 'discard'].includes(mode)) throw fail(400, 'Invalid mode')
  const b = await backend()
  const cur = rowId != null ? (await allApps(true)).find((a) => a.rowId === rowId) : undefined
  if (mode !== 'discard' && (!layout || typeof layout !== 'object' || !Array.isArray(layout.pages))) throw fail(400, 'Invalid layout')
  if (mode !== 'discard') {
    // settings of the wrong kind are refused with the element and setting named; ones the stored app already has never block a
    // save (also not after its page or element was renamed or moved: they are told apart by id, not by the sentence)
    const known = new Set(cur ? layoutIssues(cur.draft ?? cur.layout).map((p) => p.key) : []), bad = layoutIssues(layout).filter((p) => !known.has(p.key)).map((p) => p.text)
    if (bad.length) throw fail(400, `Not saved. ${bad.slice(0, 5).join(' ')}${bad.length > 5 ? ` (and ${bad.length - 5} more)` : ''}`)
    tidyAccess(layout)
  }

  let stored
  if (mode === 'publish') stored = stripMeta(layout)
  else if (mode === 'discard') {
    if (!cur) throw fail(404, 'App not found')
    stored = { ...cur.layout, ...(cur.published ? {} : { unpublished: true }) }
  } else if (!cur || !cur.published) stored = { ...stripMeta(layout), unpublished: true } // never published: the draft is the app
  else stored = { ...cur.layout, draft: stripMeta(layout) }

  const name = String(stored.name || 'App'), text = JSON.stringify(stored)
  let newId = rowId
  if (cur) await b.update(rowId, name, text)
  else newId = await b.insert(name, text)
  dropAppsCache()
  return { rowId: newId, layout: stripMeta(stored), draft: stored.draft, published: !stored.unpublished }
}
async function deleteApp(rowId) { await (await backend()).remove(rowId) }

// ---------- who may see what ----------
let appsCache = { at: 0, list: null }
const dropAppsCache = () => { appsCache = { at: 0, list: null } }
async function allApps(fresh = false) {
  if (!fresh && appsCache.list && Date.now() - appsCache.at < 5000) return appsCache.list
  const list = await listApps()
  appsCache = { at: Date.now(), list }
  return list
}
/** Takes a removed person's name off every list in every app (published and draft). Returns how many apps changed. Never stops the removal itself. */
async function forgetPerson(username) {
  let n = 0
  try {
    const b = await backend()
    for (const a of await allApps(true)) {
      const live = forget(a.layout, username), draft = a.draft ? forget(a.draft, username) : undefined
      if (!live.changed && !draft?.changed) continue
      const stored = { ...live.value, ...(draft ? { draft: draft.value } : {}), ...(a.published ? {} : { unpublished: true }) }
      await b.update(a.rowId, String(stored.name || 'App'), JSON.stringify(stored))
      n++
    }
    if (n) dropAppsCache()
  } catch (e) { console.error('Could not take a removed person off the access lists:', e.message) }
  return n
}

/** What everyone except admins can see: published apps only, never drafts. */
const publishedOnly = (apps) => apps.filter((a) => a.published).map(({ rowId, layout }) => ({ rowId, layout, published: true }))

/** Apps (and only the pages) this supervisor / floor-staff user may open. */
function visibleTo(user, apps) {
  const out = []
  for (const a of apps) {
    if (!appOpens(user, a)) continue                       // the app's own list of people, or the apps given in Settings -> People
    const pages = a.layout.pages.filter((pg) => pageAllows(pg, user)) // a page's list can name roles and people
    if (!pages.length) continue
    const layout = { ...a.layout, pages }
    if (pages.length < a.layout.pages.length && Array.isArray(layout.popupViews)) { // popup layouts of the pages they do not have say what is there
      const used = viewsUsed(pages, layout.popupViews)
      layout.popupViews = layout.popupViews.filter((v) => v && used.has(v.id))
    }
    if (Array.isArray(layout.sensitiveSections)) { // nor the name of a section they have no page in (a damaged list stays: it closes everything)
      const named = new Set(pages.map((pg) => sectionKey(pg.group)))
      layout.sensitiveSections = layout.sensitiveSections.filter((s) => named.has(sectionKey(s)))
    }
    out.push({ ...a, layout })
  }
  return out
}
const visits = createVisits()
/** Sensitive parts as this request may see them: closed, except on the page it is visiting (`who.visit`, set once their PIN was right). */
const lockApps = (who, apps) => apps.map((a) => ({ ...a, layout: lockLayout(a.layout, who.visit?.appId === a.rowId ? who.visit.pageId : undefined) }))
/** Everything someone who is not an admin sees. Every rule about what they may read, change or press starts from this. */
const seenBy = (who, apps) => lockApps(who, who.user ? visibleTo(who.user, publishedOnly(apps)) : publishedOnly(apps))
/** Is their reading held to the tables of those pages? People: always. The older shared viewing password: once any app has a sensitive part. */
const heldToPages = (who, apps) => !!who.user || (who.role !== 'editor' && publishedOnly(apps).some((a) => appAsks(a.layout)))
/** The layout to send someone: no other people's names, and only the field map their charts need. */
const forScreen = (who, layout) => (who.user ? scrubFor(trimFieldMap(layout), who.user) : trimFieldMap(layout))
/** The token of a visit travels in a header, or in the address where a header can't be set (live updates, portal pages). */
const visitToken = (req, url) => { const h = req.headers['x-visit'] ?? url?.searchParams.get('visit'); return typeof h === 'string' && h ? h.slice(0, 100) : undefined }
const VISIT_OVER = { error: 'Enter your PIN again to see this page.', code: 'sensitive' }
/** A workflow that only a sensitive part uses runs only during a visit to it. (One that no app names is as before: any staff member may call it.) */
function hookClosed(who, apps, address) {
  const key = hookKey(address), all = publishedOnly(apps)
  return all.some((a) => appAsks(a.layout) && namesHook(a.layout, key) && !namesHook(lockLayout(a.layout), key)) && !seenBy(who, apps).some((a) => namesHook(a.layout, key))
}

/** NocoDB tables used by the visible pages: the only data these users may read through the proxy. */
function tablesOf(apps) {
  const set = new Set()
  const def = store.defaultId('database')
  for (const a of apps) for (const pg of a.layout.pages) for (const b of pg.blocks ?? []) {
    if (b.tableId) set.add(`${b.connectionId || def}|${b.tableId}`)
    for (const s of b.config?.calendar?.sources ?? []) if (s?.tableId) set.add(`${s.connectionId || def}|${s.tableId}`) // calendar blocks read several tables
    for (const f of b.config?.supersum?.figures ?? []) if (f?.tableId) set.add(`${f.connectionId || def}|${f.tableId}`) // super sum blocks read several tables
    for (const s of b.config?.review?.sources ?? []) if (s?.tableId) set.add(`${s.connectionId || def}|${s.tableId}`) // record review blocks read several tables
    for (const t of [b.config?.calendar?.heat, b.config?.drill, ...(Array.isArray(b.config?.summary?.figures) ? b.config.summary.figures : []), ...(b.type === 'alert' && Array.isArray(b.config?.alert?.figures) ? b.config.alert.figures : []), ...(b.type === 'times' ? [b.config?.times?.weekly, b.config?.times?.blocked] : [])]) if (t?.tableId) set.add(`${t.connectionId || def}|${t.tableId}`) // a heat calendar, the rows behind a number, a summary in words, an alert, the times editor
    for (const k of timechartTables(b, def)) set.add(k) // chart over time blocks read several tables (never the app's field map on its own)
  }
  for (const a of apps) for (const k of relatedTables(a.layout, def)) set.add(k) // tables a popup's "Related records" list reads
  return store.keysHere(set)
}

/** The tables a "Chart over time" block reads: its own sources only. */
function timechartTables(b, def) {
  const out = []
  if (b?.type !== 'timechart') return out
  const sources = b.config?.timechart?.sources
  for (const s of Array.isArray(sources) ? sources : []) if (s?.tableId) out.push(`${s.connectionId || def}|${s.tableId}`)
  return out
}

/** The chart's own starter common fields (timechart-core DEFAULT_COMMON): always passed on, they say nothing about a table. */
const BUILT_IN_COMMON = new Set(['date', 'money', 'tickets', 'channel', 'department'])
/**
 * The app's field map (how each table's fields match the charts' common fields), cut down to the tables that the charts on
 * these pages read, so a viewer never learns the names or fields of tables on pages they cannot see. Admins get it whole.
 */
function trimFieldMap(whole) {
  // the names of departments go only to people who can see a chart split into lines (one behind the PIN has no tables yet)
  const { departmentColours, ...bare } = whole ?? {}
  const layout = departmentColours && !(Array.isArray(whole.pages) ? whole.pages : []).some((pg) => (Array.isArray(pg?.blocks) ? pg.blocks : []).some((b) => timechartTables(b, store.defaultId('database')).length && (b.config.timechart.splitBy ?? 'none') !== 'none')) ? bare : whole
  if (!layout || !('fieldMap' in layout)) return layout
  const { fieldMap, ...rest } = layout
  if (!fieldMap || typeof fieldMap !== 'object' || Array.isArray(fieldMap)) return rest
  const def = store.defaultId('database')
  const used = new Set()
  for (const pg of Array.isArray(layout.pages) ? layout.pages : []) for (const b of pg?.blocks ?? []) for (const k of timechartTables(b, def)) used.add(k)
  if (!used.size) return rest        // no chart on these pages: no field map at all
  const tables = Array.isArray(fieldMap.tables) ? fieldMap.tables.filter((t) => t?.tableId && used.has(`${t.connectionId || def}|${t.tableId}`)) : []
  // common fields: the built-in ones, and added ones that a kept table matches or a chart here measures or splits by (an added
  // field such as "Staff wages" would say what a hidden table holds); nothing else of the map is passed on
  const keep = new Set()
  for (const t of tables) for (const k of Object.keys(t?.cells && typeof t.cells === 'object' ? t.cells : {})) keep.add(k)
  for (const pg of Array.isArray(layout.pages) ? layout.pages : []) for (const b of pg?.blocks ?? []) {
    if (b?.type !== 'timechart') continue
    const c = b.config?.timechart
    if (typeof c?.measure?.common === 'string') keep.add(c.measure.common)
    if (typeof c?.splitBy === 'string') keep.add(c.splitBy)
    for (const m of Array.isArray(c?.measures) ? c.measures : []) if (typeof m?.common === 'string') keep.add(m.common)
  }
  const common = Array.isArray(fieldMap.common) ? fieldMap.common.filter((c) => c && typeof c === 'object' && (c.builtIn === true || BUILT_IN_COMMON.has(c.key) || keep.has(c.key))) : []
  return { ...rest, fieldMap: { common, tables } }
}

/** Tables whose changes a person's screen may be told about: those it reads, plus main tables a calendar shows details from. */
function watchableBy(apps) {
  const set = tablesOf(apps)
  const def = store.defaultId('database')
  for (const a of apps) for (const pg of a.layout.pages) for (const b of pg.blocks ?? [])
    for (const s of b.config?.calendar?.sources ?? []) if (s?.linked?.tableId) set.add(`${s.connectionId || def}|${s.linked.tableId}`)
  return store.keysHere(set)
}

// ---------- a NocoDB connection read straight from Postgres (names.mjs) ----------
/**
 * What everything is called in NocoDB, found in the Postgres connection `pgId`. Reads only. NocoDB's own settings tables say it at once when
 * they are there (nocometa.mjs) and its API gave the same list before (`how.same`); otherwise, or to `check` that, NocoDB is asked.
 */
async function learnNames(id, pgId, check) {
  const noco = store.real('database', id), pg = store.real('database', pgId)
  if (noco?.type !== 'nocodb') throw fail(400, 'Choose a NocoDB connection.')
  if (!pgId || pg?.type !== 'postgres') throw fail(400, 'Choose the Postgres connection that holds this NocoDB’s data.')
  const ask = (path) => nc(noco, path, { signal: AbortSignal.timeout(20000) }).catch((e) => { throw e.status ? e : fail(502, 'NocoDB did not answer, so its names could not be read. Try again in a moment.') })
  const bases = basesIn(noco), was = names.get(id)?.pg === pgId ? names.get(id).how : undefined
  const mine = () => pgdb.nocoSettings(pg, bases).then((s) => s && readNames(s.ask, bases)).catch((e) => { log('info', 'NocoDB’s settings could not be read from Postgres', { connection: id, reason: String(e.message).slice(0, 200) }) })
  let print = await pgdb.namesPrint(pg) // (taken first: a change made while the names are read is noticed the next time)
  let [tables, found] = await Promise.all([print && mine(), pgdb.everyTable(pg)]), how = was
  const asked = !tables || check || !was?.same || was.form !== print.form
  if (asked) {
    let said, other
    for (let i = 0; i < 2; i++) {
      said = await readNames(ask, bases); other = tables ? difference(said, tables) : 'not there'
      if (!other || !tables) break
      const now = await pgdb.namesPrint(pg)
      if (now?.all === print.all) break
      print = now; tables = now && await mine() // (changed in between: once more)
    }
    if (other && other !== was?.other) log('info', 'the names of a NocoDB connection are asked of NocoDB, not read from Postgres', { connection: id, reason: other.slice(0, 300) })
    how = { same: !other, form: print?.form, access: print?.access, other }
    if (other) tables = said
  }
  if (!tables.length) throw fail(502, 'NocoDB listed no tables for this connection.')
  return { noco, pg, print: print?.all, how, asked, list: locate(tables, found, pg.schema) }
}
const basesIn = (noco) => [...new Set([noco.baseId, ...(noco.bases ?? []).map((b) => b.id)].filter(Boolean))]
/** What the saved apps need, and what would not work. */
async function directReport(id, { noco, pg, list }) {
  const byId = new Map(list.map((t) => [t.id, t])), counts = [], can = new Set()
  const seen = { ...pg, names: { at: Date.now(), byId } }
  for (const t of list) if (t.at && !t.between) for (const c of t.columns) if (!c.column && !c.system && await pgdb.canWorkOut(seen, t.id, c.id)) can.add(c.id)
  const asked = new Map()
  for (const t of list) if (t.at && !t.between) for (const v of t.views) asked.set(v.id, await pgdb.readyView(seen, t.id, v.id))
  const { used, problems } = readiness(await allApps(true), id, store.defaultId('database'), list, (t, v) => pgdb.viewProblem(t, v, asked.get(v.id)), (t, c) => can.has(c.id), store.idHere()), counted = []
  for (const t of used.map((x) => byId.get(x)).filter((t) => t?.at)) {
    const both = () => Promise.all([nc(noco, `/api/v2/tables/${encodeURIComponent(t.id)}/records/count`).then((r) => r.count, () => undefined), pgdb.howMany(seen, t.id).catch(() => undefined)])
    let [a, b] = await both()
    if (a !== b) [a, b] = await both() // (somebody may have added a record between the two)
    counted.push([a, b])
    if (a !== b) counts.push({ table: t.title, nocodb: a ?? null, postgres: b ?? null })
  }
  const missing = list.filter((t) => !t.at && !t.between && t.title !== LAYOUT_TABLE), matched = list.filter((t) => t.at && !t.between).length
  return { checked: Date.now(), ok: !counts.length && used.every((x) => byId.get(x)?.at), wrong: wrongDatabase(matched, counted), tables: { matched, missing: missing.map((t) => t.title) }, problems, counts, lost: used.filter((x) => !byId.get(x)?.at).map((x) => byId.get(x)?.title ?? x) }
}
/** `keep`: names found in what is clearly another database are not taken. (A table that is missing is fine: NocoDB answers for it.) */
async function checkDirect(id, pgId, keep) {
  const known = await learnNames(id, pgId, true), report = await directReport(id, known)
  if (!keep || !report.wrong) names.set(id, pgId, known.list, report, known.print, known.how)
  return report
}
const forgetTables = () => { stillMissing.clear(); columnMemo.clear(); metaMemo.clear(); layoutTableIds.clear(); dropAppsCache() }
/** Keeps the names up to date while they are in use: now and then, or (`hurry`) because something was not in them. */
const renewNames = (conn, hurry) => names.renew(conn.id, async () => {
  const k = await learnNames(conn.id, conn.poolId).catch((e) => { if (/^NocoDB 40[13]/.test(e.message)) shutOut.add(conn.id); throw e }), d = store.direct(conn.id)
  if (k.asked) shutOut.delete(conn.id) // (only NocoDB itself knows whether it takes the token)
  if (d.on && d.pg === conn.poolId) { names.set(conn.id, conn.poolId, k.list, undefined, k.print, k.how); columnMemo.clear() } // (not when it was switched meanwhile)
}, hurry)
const shutOut = new Set() // connections whose NocoDB token is no longer accepted: nothing is read behind NocoDB's back
/**
 * The connection with names that are up to date. After a change in NocoDB they are read again first when Postgres has them (requests
 * wait for the same reading); when only NocoDB's API has, this throws, so that NocoDB answers, and they are read behind the scenes.
 */
async function upToDate(conn) {
  renewNames(conn); watchToken(conn)
  if (shutOut.has(conn.id)) throw fail(400, 'NocoDB does not accept its token any more.')
  let now
  for (let i = 0; i < 3; i++) {
    now = await pgdb.namesPrint(conn)
    if (now ? now.all === conn.names.print : Date.now() - conn.names.at < 6 * 60000 || !(await nocoAwake(conn.noco))) return conn
    if (!now || !conn.names.how?.same || !(await Promise.race([renewNames(conn, 'now'), new Promise((r) => setTimeout(r, 3000, false).unref())]))) break
    conn = store.resolve('database', conn.id)
    if (!conn?.noco) throw fail(400, 'This connection was just changed.')
  }
  renewNames(conn, true)
  throw fail(400, now ? 'Names or views have just been changed in NocoDB.' : 'The list of names is old.')
}
/**
 * Names and records can both be read without NocoDB, so whether it still takes the connection's token for these bases is asked behind the
 * scenes: every 5 minutes, and soon after somebody's rights changed. A NocoDB that is down says nothing about the token.
 */
const watched = new Map() // connection id -> when
function watchToken(conn) {
  const how = conn.names.how, rights = async () => how?.same && (await pgdb.namesPrint(conn))?.access !== how.access
  const since = Date.now() - (watched.get(conn.id) ?? 0)
  if (since < 10000) return
  if (since < (shutOut.has(conn.id) ? 30000 : 5 * 60000)) return void rights().then((yes) => { if (yes) look() })
  look()
  function look() {
    watched.set(conn.id, Date.now())
    const ask = () => Promise.all(basesIn(conn.noco).map((b) => nc(conn.noco, `/api/v2/meta/bases/${encodeURIComponent(b)}/tables`, { signal: AbortSignal.timeout(20000) }))).catch((e) => ({ no: String(e.message) }))
    const refused = (r) => /^NocoDB 40[13]:|^NocoDB 4\d\d: .*"ERR_/s.test(r.no ?? '') && !/^NocoDB 4(08|29)/.test(r.no)
    ;(async () => {
      let r = await ask()
      if (refused(r)) { await new Promise((x) => setTimeout(x, 1000).unref()); r = await ask() } // (a busy NocoDB may refuse once)
      if (refused(r)) { if (!shutOut.has(conn.id)) log('error', 'NocoDB does not accept its token any more; nothing is read from Postgres for it', { connection: conn.id }); return void shutOut.add(conn.id) }
      if (r.no) return
      shutOut.delete(conn.id)
      // a table the token may no longer see, or other rights: are the names still what NocoDB would say?
      const ids = r.flatMap((x) => (x.list ?? []).map((t) => t.id)).sort().join(), known = names.get(conn.id)
      if (known?.how?.same && ((await rights()) || ids !== known.list.filter((t) => !t.between).map((t) => t.id).sort().join())) await recheck(conn)
    })().catch(() => {})
  }
}
/** Compares the names with NocoDB's own answer again, while those there are stay in use. */
async function recheck(conn) {
  const k = await learnNames(conn.id, conn.poolId, true), d = store.direct(conn.id)
  if (d.on && d.pg === conn.poolId) { names.set(conn.id, conn.poolId, k.list, undefined, k.print, k.how); columnMemo.clear() }
}
/** Does NocoDB answer? (Asked at most every 10 seconds.) */
const awake = new Map()
function nocoAwake(noco) {
  const hit = awake.get(noco.id)
  if (hit && Date.now() - hit.at < 10000) return hit.yes
  const yes = fetch(noco.url + '/api/v1/health', { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)
  awake.set(noco.id, { at: Date.now(), yes }); return yes
}
/** Fills in the links to the small versions of pictures, which only NocoDB can give, without keeping a list waiting (pictures.mjs). */
const signPictures = createPictures({ ask: (noco, path) => nc(noco, path, { signal: AbortSignal.timeout(20000) }) })
/**
 * Something was not in the list of names: it is read again, once for each such thing. What is still missing then stays with
 * NocoDB, and is found when the list is next read in the ordinary way. True once there is a new list.
 */
const stillMissing = new Set()
async function askAgain(conn, e) {
  const k = `${conn.id}|${e.what ?? ''}|${e.message}`
  if (stillMissing.has(k)) return false
  if (stillMissing.size > 2000) stillMissing.clear()
  stillMissing.add(k)
  const done = await renewNames(conn, true)
  if (!done) stillMissing.delete(k)
  return done
}
/** `read(conn)` with the names there are; when something is not in them, once more with new ones. */
async function withNames(conn, read) {
  if (!conn.names) return read(conn)
  conn = await upToDate(conn).catch((e) => { if (shutOut.has(conn.id)) throw e; return conn })
  try { return await read(conn) } catch (e) {
    if (!e.stale) throw e
    const renewed = await Promise.race([askAgain(conn, e), new Promise((r) => setTimeout(r, 6000, false).unref())]) // (nobody waits long for a slow NocoDB)
    if (!renewed) throw e
    return read(store.resolve('database', conn.id))
  }
}
/** Notes (once an hour for each reason) that NocoDB answered something itself on a connection read from Postgres. */
const passedOn = new Map()
/** How many reads Postgres answered and how many NocoDB, since the server started (reads.mjs). */
const reads = createReads()
const knownName = (conn) => (x) => !!conn.names?.list?.some((t) => t.title === x || t.columns.some((c) => c.title === x || c.uidt === x) || t.views.some((v) => v.title === x))
function viaNoco(conn, e, quiet) { // `quiet`: a look behind the scenes, not a read of records
  if (!quiet) reads.nocodb(conn.id, reasonOf(e, knownName(conn)))
  const k = `${conn.id}|${e.message}`
  if (Date.now() - (passedOn.get(k) ?? 0) < 3600000) return
  if (passedOn.size > 500) passedOn.clear()
  passedOn.set(k, Date.now()); log(e.status ? 'info' : 'error', 'asked NocoDB instead of Postgres', { connection: conn.id, reason: String(e.message).slice(0, 200) })
}
/** Says on an answer that NocoDB gave it (and why: that names fields, so for admins only). */
function passed(res, who, e) {
  res.setHeader('x-read-from', 'nocodb')
  if (who.role === 'editor') res.setHeader('x-read-why', encodeURIComponent(String(e.message).slice(0, 200).toWellFormed()))
}
/** `read(conn)` from Postgres, or `other(noco)` from NocoDB when that does not work. */
const eitherWay = (conn, read, other, quiet) => (conn.noco ? withNames(conn, read).then((r) => { if (!quiet) reads.postgres(conn.id); return r }, (e) => { viaNoco(conn, e, quiet); return other(conn.noco) }) : read(conn))
/** A list the server reads for itself, by its NocoDB address: straight from Postgres where that gives NocoDB's answer, as for the apps. */
const readList = (conn, path, q) => (conn.type !== 'postgres' ? nc(conn, `/${path}?${q}`)
  : eitherWay(conn, async (c) => { if (c.noco) await upToDate(c); return pgdb.handleApi(c, path, q) }, (noco) => nc(noco, `/${path}?${q}`)))
/** Switched on but not in use (the list of names is gone, or was damaged): read it again. */
async function repairDirect(id) {
  const d = store.direct(id), conn = store.resolve('database', id)
  if (d.on && conn?.noco && !conn.names.how) return void renewNames(conn, true) // (a list made by an earlier version: read again before anybody asks)
  if (!d.on || !conn || conn.noco) return
  if (!store.real('database', d.pg)) return log('error', 'a NocoDB connection should be read from Postgres, but that connection is gone; using NocoDB', { connection: id })
  await renewNames({ id, poolId: d.pg }, true)
}
for (const c of store.all()) if (c.type === 'nocodb' && store.direct(c.id).on) repairDirect(c.id).catch(() => {})

/** Settings > "Test connection": checks the address and credentials, and lists NocoDB bases to choose from. */
async function probe(body) {
  const saved = body.id ? store.all().find((c) => c.id === body.id) : undefined
  const type = saved?.type ?? body.type
  if (type === 'postgres') {
    const f = {}
    for (const k of ['host', 'port', 'database', 'user', 'schema', 'ssl', 'sslMode', 'sslCa', 'friendlyNames']) f[k] = body[k] !== undefined && body[k] !== '' ? body[k] : saved?.[k]
    const mode = ['off', 'require', 'verify'].includes(f.sslMode) ? f.sslMode : f.ssl ? 'require' : 'off'
    const conn = { id: saved?.id ?? 'probe', type, host: String(f.host ?? '').trim(), port: Number(f.port || 5432), database: String(f.database ?? '').trim(), user: String(f.user ?? '').trim(), schema: String(f.schema || 'public').trim(), sslMode: mode, ssl: mode !== 'off', sslCa: String(f.sslCa ?? ''), friendlyNames: !!f.friendlyNames, secret: body.secret || saved?.secret || '' }
    if (!conn.host || !conn.database || !conn.user) return { ok: false, message: 'Fill in the host, database and user first.' }
    if (!conn.secret) return { ok: false, message: 'Enter the database password first.' }
    if (!/^[A-Za-z_][\w$]*$/.test(conn.schema)) return { ok: false, message: 'The schema name can only contain letters, numbers and underscores.' }
    const r = await pgdb.test(conn)
    if (conn.id === 'probe') pgdb.dropPools('probe')
    return r
  }
  const url = store.clean(body.url || saved?.url)
  try { store.checkUrl(url) } catch (e) { return { ok: false, message: e.message } }
  const secret = body.secret || saved?.secret || ''
  const get = (path, headers) => fetch(url + path, { headers, signal: AbortSignal.timeout(8000), redirect: 'manual' })
  try {
    if (type === 'nocodb') {
      if (!secret) return { ok: false, message: 'Enter the API token first.' }
      const r = await get('/api/v2/meta/bases', { 'xc-token': secret })
      if (r.status === 401 || r.status === 403) return { ok: false, message: 'NocoDB rejected the token. Check it and try again.' }
      if (!r.ok) return { ok: false, message: `NocoDB answered ${r.status}. Check the address.` }
      const bases = ((await r.json()).list ?? []).map((b) => ({ id: b.id, title: b.title }))
      const chosen = [...new Set([body.baseId || saved?.baseId, ...(Array.isArray(body.bases) ? body.bases : saved?.bases ?? []).map((b) => b?.id)].filter(Boolean))]
      if (chosen.length) {
        const counts = []
        for (const baseId of chosen) {
          const t = await get(`/api/v2/meta/bases/${encodeURIComponent(baseId)}/tables`, { 'xc-token': secret })
          if (!t.ok) return { ok: false, message: `Connected, but the base “${baseId}” was not found (${t.status}).`, bases }
          counts.push(((await t.json()).list ?? []).length)
        }
        const n = counts.reduce((a, b) => a + b, 0)
        return { ok: true, message: chosen.length === 1 ? `Connected. The base has ${n} table${n === 1 ? '' : 's'}.` : `Connected. The ${chosen.length} bases have ${n} tables between them.`, bases }
      }
      return { ok: true, message: `Connected. Found ${bases.length} base${bases.length === 1 ? '' : 's'}. Pick one or more below.`, bases }
    }
    const headerName = body.headerName ?? saved?.headerName
    const r = await get('/healthz', headerName && secret ? { [headerName]: secret } : {})
    if (!r.ok) return { ok: false, message: `n8n answered ${r.status}. Check the address (no trailing /webhook).` }
    return { ok: true, message: 'Connected to n8n.' }
  } catch (e) {
    return { ok: false, message: `Could not reach ${url}: ${e.cause?.code || e.message}` }
  }
}

// ---------- editing records ----------
// Nothing is writable by default. A change needs ALL of: the block has editing on, the person's role is allowed for that
// block, the database connection has "Allow editing" on, and the field is an ordinary editable field.
const TEXTY = ['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber']
const NUMERIC = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year']
const EDITABLE_UIDT = new Set([...TEXTY, ...NUMERIC, 'Checkbox', 'Date', 'DateTime', 'Time', 'SingleSelect', 'MultiSelect'])
/** Link fields (NocoDB calls them LinkToAnotherRecord or Links): set through NocoDB's links API, one linked record at a time. */
const isLink = (col) => col.uidt === 'LinkToAnotherRecord' || col.uidt === 'Links'
/** A link field that can hold several records (the others hold one). */
const holdsMany = (col) => col.linkType === 'hm' || col.linkType === 'mm'

/** A table's columns, remembered for a minute (the proxy looks them up for link fields). */
const columnMemo = new Map()
const columnsFor = (conn, table) => remember(columnMemo, `${conn.id}|${conn.noco ? 'pg' : ''}|${table}`, 60000, () => tableColumns(conn, table))
/**
 * A table's name and fields for the browser, as NocoDB says it. NocoDB sends hundreds of kilobytes for a big table, of which an app uses
 * the few parts that are also given when reading straight from Postgres. Kept for half a minute; those who ask together share one question.
 */
const metaMemo = new Map()
const tableMeta = (noco, path) => remember(metaMemo, `${noco.id}|${noco.url}|${path}`, 30000, async () => {
  const t = await nc(noco, '/' + path)
  if (!Array.isArray(t.columns)) throw fail(502, 'NocoDB gave no fields for this table.')
  return { id: t.id, title: t.title, columns: t.columns.map((c) => ({ id: c.id, title: c.title, uidt: c.uidt, pk: !!c.pk, pv: !!c.pv, system: !!c.system,
    colOptions: c.colOptions && { options: c.colOptions.options?.map((o) => ({ id: o.id, title: o.title, color: o.color })), fk_related_model_id: c.colOptions.fk_related_model_id, type: c.colOptions.type } })) }
}, { max: 50 })

async function tableColumns(conn, table) {
  if (conn.type === 'postgres') return eitherWay(conn, (c) => pgdb.columns(c, table), (c) => tableColumns(c, table), true)
  const res = await nc(conn, `/api/v2/meta/tables/${encodeURIComponent(table)}`)
  return (res.columns ?? []).map((c) => ({
    name: c.title, uidt: c.uidt, pk: !!c.pk, id: c.id, options: c.colOptions?.options?.map((o) => o.title),
    linkTo: c.colOptions?.fk_related_model_id, linkType: c.colOptions?.type, pv: !!c.pv,
    linkVia: isLink(c) ? { child: c.colOptions?.fk_child_column_id, parent: c.colOptions?.fk_parent_column_id, mm: c.colOptions?.fk_mm_model_id } : undefined,
  }))
}

/** The studio's own time zone (STUDIO_TZ, such as Europe/Dublin), so "today" is right on a server that runs in UTC. Unset = the server's own. */
const dayText = (() => {
  const make = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  let f = make(undefined)
  if (process.env.STUDIO_TZ?.trim()) try { f = make(process.env.STUDIO_TZ.trim()) } catch { log('error', 'STUDIO_TZ is not a time zone (try Europe/Dublin); using the server’s own') }
  return (d) => { const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}` }
})()
/** "today" for a date field and "now" for a date-time field, as the studio's clock has them. */
const todayLocal = () => dayText(new Date())
const nowIso = () => new Date().toISOString()
/** The time of day on the studio's clock (13:05:00), for "now" on a field that holds only a time. */
const timeLocal = () => {
  const o = { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
  try { return new Intl.DateTimeFormat('en-GB', { ...o, timeZone: process.env.STUDIO_TZ?.trim() || undefined }).format(new Date()) } catch { return new Intl.DateTimeFormat('en-GB', o).format(new Date()) }
}
const relativeValue = (col, v) => {
  const s = String(v ?? '').trim().toLowerCase()
  // ("now" on a field that holds only a day is today: a button made for a date-time field must still work on a table where that
  //  field is a plain date)
  if (col.uidt === 'Date' && (s === 'today' || s === 'now')) return todayLocal()
  if (col.uidt === 'DateTime' && (s === 'now' || s === 'today')) return nowIso()
  if (col.uidt === 'Time' && s === 'now') return timeLocal()
  return v
}

/** A typed time of day as NocoDB stores it ("13:00:00"), or null when it is not one. */
function timeOfDay(v) {
  const s = String(v).trim().toLowerCase().replace(/\s+/g, '')
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::(\d{2})(?:\.\d+)?)?(am|pm|a|p)?$/.exec(s) || /^(\d{2})(\d{2})()(am|pm|a|p)?$/.exec(s)
  if (!m) return null
  let h = Number(m[1]); const min = Number(m[2] || 0), sec = Number(m[3] || 0), ap = m[4]
  if (ap) { if (h < 1 || h > 12) return null; if (ap[0] === 'p' && h < 12) h += 12; if (ap[0] === 'a' && h === 12) h = 0 }
  else if (!m[2] && !m[3]) return null // a bare number like "13" is too unclear to guess
  if (h > 23 || min > 59 || sec > 59) return null
  const p2 = (n) => String(n).padStart(2, '0')
  return `${p2(h)}:${p2(min)}:${p2(sec)}`
}

function coerce(col, v) {
  if (typeof v === 'string' && v.length > 20000) throw fail(400, 'That value is too long.')
  if (NUMERIC.includes(col.uidt)) {
    if (v === null || v === '') return null
    const n = Number(v)
    if (!Number.isFinite(n) || typeof v === 'object') throw fail(400, `“${v}” is not a number.`)
    // Postgres takes the digits as typed, so a number too long for JavaScript is not rounded on its way
    if (col.column !== undefined && typeof v === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(v) && v.replace(/\D/g, '').length > 15) return v.trim()
    return n
  }
  if (col.uidt === 'Checkbox') return v === true || v === 'true' || v === 1
  if (col.uidt === 'Date') {
    if (v === null || v === '') return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw fail(400, 'Use a date like 2026-11-09.')
    return String(v)
  }
  if (col.uidt === 'DateTime') {
    if (v === null || v === '') return null
    const s = String(v).trim()
    if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s) || Number.isNaN(Date.parse(s))) throw fail(400, 'Use a date and time like 2026-11-09 14:30.')
    // With a time zone (what the browser sends): the exact moment, as ISO. Without one: wall-clock time, as typed.
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return new Date(s).toISOString()
    const utc = col.time === 'timestamp' ? 'Z' : '' // (a Postgres column without a zone holds UTC: said here, so what comes back compares equal)
    return (s.length === 10 ? `${s} 00:00:00` : s.replace('T', ' ') + (s.length === 16 ? ':00' : '')) + utc
  }
  if (col.uidt === 'Time') { // a time of day, stored by NocoDB as 13:00:00. Takes 13:00, 13:00:00, 1pm, 1:30 pm, 1300, 13.00
    if (v === null || v === '') return null
    const t = timeOfDay(v)
    if (!t) throw fail(400, `“${v}” is not a time. Use a time like 13:00 or 1pm.`)
    return t
  }
  if (isLink(col)) { // the key of the one record to link (or nothing): checked and applied by setLink
    if (v === null || v === '') return null
    if (typeof v === 'object' && (v.add !== undefined || v.remove !== undefined)) { // a field with several links: which to add and which to take off
      const keys = (l) => { const out = l === undefined ? [] : l; if (!Array.isArray(out) || out.length > 100 || out.some((k) => !/^[\w-]{1,64}$/.test(String(k)))) throw fail(400, `“${col.name}” needs the records to link to.`); return [...new Set(out.map(String))] }
      const change = { add: keys(v.add), remove: keys(v.remove) }
      if (!holdsMany(col)) throw fail(400, `“${col.name}” holds one record, not several.`)
      if (!change.add.length && !change.remove.length) throw fail(400, 'Nothing to change.')
      return change
    }
    if (typeof v === 'object') v = v.Id ?? v.id ?? v.key ?? null
    if (v === null || !/^[\w-]{1,64}$/.test(String(v))) throw fail(400, `“${col.name}” needs the record to link to.`)
    return String(v)
  }
  if (col.uidt === 'SingleSelect') {
    if (v === null || v === '') return null
    if (col.options?.length && !col.options.includes(String(v))) throw fail(400, `“${v}” is not one of the choices.`)
    return String(v)
  }
  if (col.uidt === 'MultiSelect') { // several choices: NocoDB keeps them as "A,B"
    const list = [...new Set((Array.isArray(v) ? v : v === null ? [] : [v]).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean))]
    const no = col.options?.length ? list.find((x) => !col.options.includes(x)) : undefined
    if (no !== undefined) throw fail(400, `“${no}” is not one of the choices.`)
    return list.join(',') || null
  }
  if (v !== null && typeof v === 'object') throw fail(400, `“${col.name}” takes text, not a list or a file.`)
  return v === null ? '' : String(v)
}

/**
 * Finds the block a request claims to edit through, in the version of the app this person is allowed to see. An admin may have the
 * published app on screen while a draft waits: their browser says which of the two it shows (x-app-draft), and that one counts.
 */
async function findBlock(who, appId, blockId) {
  const rows = await allApps(true)
  const has = (l) => { for (const pg of l?.pages ?? []) for (const b of pg.blocks ?? []) if (b.id === blockId && !b.locked) return b }
  let layout
  if (who.role === 'editor') { const a = rows.find((x) => x.rowId === appId); layout = a && (who.draft === false ? a.layout : a.draft ?? a.layout) }
  else if (who.user) layout = seenBy(who, rows).find((x) => x.rowId === appId)?.layout
  const block = has(layout)
  if (block) return { block, app: layout.name, layout }
  if (who.user && has(visibleTo(who.user, publishedOnly(rows)).find((x) => x.rowId === appId)?.layout)) throw fail(403, VISIT_OVER.error)
  return undefined
}

/** The History element the record layout this block (or review table) uses places, if any. Saved popup layouts are looked up by id. */
function layoutHistoryItem(layout, holder) {
  const rec = holder?.recordViewId ? layout?.popupViews?.find((v) => v.id === holder.recordViewId)?.layout : holder?.record
  return rec?.items?.find((i) => i && i.kind === 'history')
}

// The activity log (see audit.mjs). AUDIT_MAX_MB is the size of each file, AUDIT_KEEP_FILES how many older files are kept.
const activity = createAudit({ dir: DATA_DIR, maxBytes: Math.max(1, Number(env.AUDIT_MAX_MB) || 10) * 1024 * 1024, keep: Math.max(1, Math.min(50, Number(env.AUDIT_KEEP_FILES) || 4)) })
const audit = (entry) => {
  activity.write(entry)
  if (entry.kind === 'record' && entry.table !== undefined) dropHistory(entry.connectionId, entry.table, entry.key) // a change made here shows in the history at once
}
// Live updates (see live.mjs): the server watches each table once and tells every open screen when it changes.
const nocoSignature = createNocoSignature((conn, path) => nc(conn, path))
const live = createLive({
  signature: (connId, table) => {
    const conn = store.resolve('database', connId)
    if (!conn) throw fail(503, 'That database connection no longer exists.')
    return conn.type === 'postgres' ? eitherWay(conn, (c) => pgdb.signature(c, table), (c) => nocoSignature(c, table), true) : nocoSignature(conn, table)
  },
  rateOf: (connId) => pollSecondsOf(store.resolve('database', connId)),
  onError: (w, e) => { if (w.errors === 1) log('warn', 'live check failed', { connection: w.conn, table: w.table, error: String(e?.message ?? e).slice(0, 200) }) },
})
const liveOpen = new Set() // the open event streams, so a restart can end them (they would keep the server from stopping)
const liveStreams = new Map() // client address -> open event streams (a limit, so nobody can open thousands)
/** One long-lived response that says "this table changed" as it happens. GET /api/live?w=<connection>|<table>&w=... */
async function openLive(req, res, who, url) {
  const ip = clientIp(req)
  if ((liveStreams.get(ip) ?? 0) >= 30) return json(res, 429, { error: 'Too many live connections from this address.' })
  const keys = [...new Set(url.searchParams.getAll('w'))].slice(0, 60)
  const apps = await allApps(), token = visitToken(req, url)
  const visible = heldToPages(who, apps) ? watchableBy(seenBy(who, apps)) : undefined // a signal only says "changed"
  const subs = []
  for (const k of keys) {
    const i = k.indexOf('|')
    if (i < 0) continue
    const conn = store.resolve('database', k.slice(0, i) || undefined), table = k.slice(i + 1)
    if (!conn || !table) continue
    if (visible && !visible.has(`${conn.id}|${table}`)) continue
    subs.push({ k, conn, table })
  }
  liveStreams.set(ip, (liveStreams.get(ip) ?? 0) + 1)
  liveOpen.add(res)
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
  res.write('retry: 3000\n\n')
  const send = (event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) } catch { /* the screen has gone */ } }
  const stops = subs.map(({ k, conn, table }) => live.subscribe(conn.id, table, () => send('change', { k })))
  send('hello', { watching: subs.length, rates: Object.fromEntries(subs.map((x) => [x.k, pollSecondsOf(x.conn)])) })
  let closed = false
  const finish = () => {
    if (closed) return
    closed = true
    clearInterval(beat); stops.forEach((f) => f()); liveOpen.delete(res)
    const n = (liveStreams.get(ip) ?? 1) - 1
    if (n > 0) liveStreams.set(ip, n); else liveStreams.delete(ip)
  }
  // Each heartbeat looks again: a screen that has locked, been signed out or left the studio network stops getting news.
  const beat = setInterval(() => {
    const now = identity(req)
    if (!now || gate(req, now) || (token && !visits.get(token, now.sid ?? '', { touch: false }))) { finish(); try { res.end() } catch { /* gone */ } return }
    try { res.write(': ping\n\n') } catch { /* gone */ }
  }, 20000)
  req.on('close', finish)
}

/** Who to name in the log: the person's username, or "admin" for the shared admin password. */
const whoName = (who) => (who?.account ?? who?.user)?.username ?? (who?.role === 'editor' ? 'admin' : who?.role ?? 'unknown')

/**
 * What may be edited through a block, and by whom. A grid / kanban / gallery block has one table and its own rules. A record
 * review block holds several tables: the edit names the table (sourceId) and that table's own rules apply (its record panel only).
 * A calendar's entries open the same popup, so its sources can be edited too (same fields and roles as a grid block would have).
 */
function editRuleFor(block, body, where) {
  const cfg = block.config ?? {}
  if (body.sourceId !== undefined && body.sourceId !== null) {
    const src = ((block.type === 'review' ? cfg.review?.sources : block.type === 'calendar' ? cfg.calendar?.sources : undefined) ?? []).find((s) => s && s.id === String(body.sourceId))
    if (!src) throw fail(404, 'That table was not found in this block (it may have been changed or removed).')
    if (!src.tableId) throw fail(400, 'That table has not been chosen yet.')
    return { editable: !!src.editable, roles: src.editRoles ?? [], chosen: Array.isArray(src.editFields) ? src.editFields : [], legacyLocked: new Set(), tableId: src.tableId, connectionId: src.connectionId, label: `${block.title} · ${src.label ?? ''}`.trim(), where: 'record' }
  }
  // a related list changes only its linked rows (relatedRule), never the rows they sit under
  const chosen = block.type === 'relatedlist' ? [] : chosenFields(cfg, where)
  return { editable: !!cfg.editable, roles: cfg.editRoles ?? [], chosen, legacyLocked: new Set((cfg.columns ?? []).filter((c) => c.readOnly).map((c) => c.field)), tableId: block.tableId, connectionId: block.connectionId, label: block.title, where }
}

/** How the related-list checks follow link fields on a NocoDB connection. */
const linkDeps = (conn) => ({
  columns: (t) => columnsFor(conn, t),
  linkedKeys: async (t, colId, k, pk) => {
    const out = []
    for (let offset = 0; out.length < 1000; offset += 100) {
      const res = await nc(conn, `/api/v2/tables/${encodeURIComponent(t)}/links/${encodeURIComponent(colId)}/records/${encodeURIComponent(String(k))}?limit=100&offset=${offset}&fields=${encodeURIComponent(pk)}`)
      const list = Array.isArray(res?.list) ? res.list : res && typeof res === 'object' && res[pk] !== undefined ? [res] : []
      out.push(...list.map((x) => x?.[pk]))
      if (!Array.isArray(res?.list) || res.pageInfo?.isLastPage || list.length < 100) break
    }
    return out
  },
})

/**
 * An edit made in a popup's "Related records" list (e.g. ticking Checked In on an attendee). The people who may edit the popup
 * may change the fields the list allows, on records the list really shows: the server follows the list's link fields from the
 * open record and checks the record is among them.
 */
async function relatedRule(found, body, rule, conn, key) {
  const { block, layout } = found
  if (conn.type === 'postgres') throw fail(400, 'Related records lists need a NocoDB connection.')
  const r = body.related
  if (!r || typeof r !== 'object' || r.parentKey === undefined || r.parentKey === null || r.parentKey === '' || typeof r.tableId !== 'string' || !r.tableId) throw fail(400, 'Missing record.')
  const item = listOf(block, layout, body.sourceId, r.itemId)
  if (!item) throw fail(404, 'That list was not found in this popup (it may have been changed or removed).')
  const chosen = Array.isArray(item.related.editFields) ? item.related.editFields.filter((f) => typeof f === 'string') : []
  if (!chosen.length) throw fail(403, 'Nothing can be changed in that list.')
  if (!(await belongsTo(linkDeps(conn), rule.tableId, r.parentKey, item.related.paths, r.tableId, key))) throw fail(403, 'That record is not in this list.')
  return { ...rule, chosen, legacyLocked: new Set(), tableId: r.tableId, label: `${rule.label} · ${item.related.title || 'related records'}`, where: 'related' }
}

/** The related list a request means: the element's own, or one in the record layout its popup uses. */
function listOf(block, layout, sourceId, itemId) {
  const cfg = block.config ?? {}
  if (block.type === 'relatedlist') return itemId === 'related' ? pageList(block) : undefined
  const holder = sourceId !== undefined && sourceId !== null
    ? ((block.type === 'review' ? cfg.review?.sources : block.type === 'calendar' ? cfg.calendar?.sources : undefined) ?? []).find((s) => s && s.id === String(sourceId))
    : cfg
  return findRelatedItem(layout, holder, itemId)
}

/** A value a button writes by itself: when the table does not take it, the person is told which setting of the button is wrong. */
function buttonValue(col, v, label) {
  try { return coerce(col, relativeValue(col, v)) }
  catch (e) { throw e.status === 400 ? fail(400, `The button${label ? ` “${label}”` : ''} sets “${col.name}” to “${v}”, which that field does not take: ${/one of the choices/.test(e.message) ? 'it is not one of its choices' : e.message.replace(/\.$/, '')}. An admin can change this in the button’s settings.`) : e }
}
/** Values a list's button writes, checked against the table they go to. */
function fixedValues(cols, set, where, label) {
  const out = {}
  for (const [f, v] of Object.entries(set && typeof set === 'object' && !Array.isArray(set) ? set : {})) {
    const col = cols.find((c) => c.name === f)
    if (!col) throw fail(400, `The button changes “${f}”, which is not in ${where} any more.`)
    if (col.pk || !EDITABLE_UIDT.has(col.uidt)) throw fail(400, `“${f}” cannot be changed by a button.`)
    out[f] = buttonValue(col, typeof v === 'string' ? v.trim() : v ?? '', label)
  }
  return out
}
/** The fields a button sets to the moment it is pressed: another moment later they no longer compare, so only "is there one" counts. */
const momentFields = (set) => new Set(Object.entries(set && typeof set === 'object' ? set : {}).filter(([, v]) => typeof v === 'string' && ['now', 'today'].includes(v.trim().toLowerCase())).map(([f]) => f))
const holdsValues = (row, values, moments) => Object.entries(values).every(([f, v]) => (moments?.has(f) ? brief(row?.[f] ?? '') !== '' : landed(v, row?.[f]) || String(row?.[f] ?? '').toLowerCase() === String(v ?? '').toLowerCase()))
/** The day a date value is on, in the studio's time zone (a day by itself is that day). */
function dayHere(v) {
  const t = String(v ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const d = new Date(t.replace(' ', 'T'))
  return t && !Number.isNaN(+d) ? dayText(d) : undefined
}
async function manyRows(conn, table, keys) {
  const out = []
  for (let i = 0; i < keys.length; i += 6) out.push(...await Promise.all(keys.slice(i, i + 6).map((k) => nc(conn, `/api/v2/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(String(k))}`).catch(recordGone))))
  return out
}

/**
 * POST /api/related/action: the button of a related list ("Check in"), on one row or on a whole group, or its undo. The saved
 * list decides what is written; the page names only the rows, which must be rows the list reaches from the record they are under.
 * `alsoUpdate` changes one matching record of a second table with each row: both are saved, or neither. `which: 'second'` presses
 * the list's smaller second button ("No show") instead.
 */
async function runListAction(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot use this button.')
  const { appId, blockId, sourceId, itemId, rows, on } = body ?? {}
  if (typeof on !== 'boolean' || !Array.isArray(rows) || !rows.length || rows.length > 100) throw fail(400, 'Choose between 1 and 100 rows.')
  if (rows.some((r) => !r || typeof r.tableId !== 'string' || [r.key, r.parentKey].some((k) => k === undefined || k === null || k === '' || typeof k === 'object'))) throw fail(400, 'Missing record.')
  const table = rows[0].tableId
  if (rows.some((r) => r.tableId !== table)) throw fail(400, 'Those rows are in different tables.')
  const found = await findBlock(who, Number(appId), String(blockId))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const { block, layout } = found, rule = editRuleFor(block, body, 'popup')
  if (!rule.editable) throw fail(403, 'Editing is not turned on for this block.')
  if (who.role !== 'editor' && !listAllows(rule.roles, who)) throw fail(403, 'You are not allowed to use this button.')
  const conn = store.saving(rule.connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (conn.type === 'postgres') throw fail(400, 'Related records lists need a NocoDB connection.')
  if (!conn.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')
  const item = listOf(block, layout, sourceId, itemId), act = body.which === 'second' ? item?.related.second : item?.related.action
  if (!act || typeof act !== 'object') throw buttonGone(who)

  const parents = [...new Set(rows.map((r) => String(r.parentKey)))]
  for (const p of parents) {
    const mine = await membersOf(linkDeps(conn), rule.tableId, p, item.related.paths, table)
    if (rows.some((r) => String(r.parentKey) === p && !mine.has(String(r.key)))) throw fail(403, 'That record is not in this list.')
  }
  const cols = await tableColumns(conn, table), pk = cols.find((c) => c.pk)?.name
  if (!pk || cols.filter((c) => c.pk).length !== 1) throw fail(400, 'This table needs a single primary key column before its records can be changed.')
  const values = fixedValues(cols, on ? act.set : act.undo, 'the table', act.label)
  if (!Object.keys(values).length) throw fail(400, on ? 'This button does not change any field yet.' : 'This button has no undo.')
  if (act.notBefore) for (const p of await manyRows(conn, rule.tableId, parents)) { const day = dayHere(p?.[act.notBefore]); if (day && day > todayLocal()) throw fail(409, 'That can only be done on the day itself, or after.') }

  // the second table
  const also = act.alsoUpdate && typeof act.alsoUpdate === 'object' && act.alsoUpdate.tableId ? act.alsoUpdate : undefined
  const aCols = also ? await tableColumns(conn, also.tableId) : [], aPk = aCols.find((c) => c.pk)?.name
  const aSet = also ? fixedValues(aCols, also.set, 'the second table', act.label) : {}, aUndo = also ? fixedValues(aCols, also.undo, 'the second table', act.label) : {}
  const match = also ? Object.entries(also.match && typeof also.match === 'object' ? also.match : {}) : [], first = Object.keys(aSet)[0]
  if (also && (!aPk || !match.length || !first || match.some(([f]) => !aCols.some((c) => c.name === f)))) throw fail(400, 'The second table of this button is not set up yet.')
  const mine = momentFields(on ? act.set : act.undo), setM = momentFields(also?.set), undoM = momentFields(also?.undo), has = (r) => holdsValues(r, aSet, setM)
  const from = Array.isArray(also?.onlyFrom) && also.onlyFrom.length ? also.onlyFrom.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : undefined
  const starts = (r) => !from || from.includes(String(r[first] ?? '').toLowerCase())

  const keys = [...new Map(rows.map((r) => [String(r.key), r.key])).values()]
  return oneAtATime(`list|${conn.id}|${table}`, async () => {
    const before = await manyRows(conn, table, keys), notes = [], more = []
    const setValues = fixedValues(cols, act.set, 'the table'), setMoments = momentFields(act.set)
    // the second button never overwrites what someone else did meanwhile (checked in while the question was open, or since)
    if (body.which === 'second') {
      const main = item.related.action, mainSet = main?.set && typeof main.set === 'object' ? fixedValues(cols, main.set, 'the table') : {}
      const inNow = (r) => Object.keys(mainSet).length > 0 && holdsValues(r, mainSet, momentFields(main.set))
      if (on ? before.some(inNow) : before.some((r) => !holdsValues(r, setValues, setMoments))) throw fail(409, `This changed in the meantime${on ? ` (“${main.doneLabel || main.label}”)` : ''}, so it was left as it is.`)
    }
    const codes = [...new Set(match.flatMap(([, t]) => [...String(t).matchAll(/\{([^{}]+)\}/g)].map((m) => m[1].trim())))]
    /** Is another row, not being undone now, still done with the same code? */
    const shared = async (row) => {
      const q = new URLSearchParams({ limit: '100', where: codes.filter((f) => String(row[f] ?? '').trim()).map((f) => `(${f},eq,${String(row[f]).trim()})`).join('~and') })
      if (!q.get('where')) return false
      const list = (await nc(conn, `/api/v2/tables/${encodeURIComponent(table)}/records?${q}`))?.list ?? []
      return list.some((r) => !keys.some((k) => String(k) === String(r[pk])) && codes.every((f) => String(r[f] ?? '').trim() === String(row[f] ?? '').trim()) && holdsValues(r, setValues, setMoments))
    }
    if (also) for (const row of before) {
      const want = match.map(([f, t]) => [f, String(t).replace(/\{([^{}]+)\}/g, (_, n) => String(row[n.trim()] ?? '').trim()).trim()])
      if (want.some(([, v]) => !v)) continue // nothing to look for (no code on this row)
      const say = want.map(([, v]) => v).join(', ')
      // only plain codes are looked for: a value with brackets or commas would change what is asked
      if (want.some(([, v]) => !/^[\p{L}\p{N} _.:#+/@-]{1,120}$/u.test(v))) { notes.push(`“${say}” could not be looked up in the second table.`); continue }
      const q = new URLSearchParams({ limit: '25', where: want.map(([f, v]) => `(${f},eq,${v})`).join('~and') })
      const hits = ((await nc(conn, `/api/v2/tables/${encodeURIComponent(also.tableId)}/records?${q}`))?.list ?? []).filter((r) => want.every(([f, v]) => String(r[f] ?? '').trim() === v))
      const fit = hits.filter((r) => (on ? starts(r) && !has(r) : has(r)))
      if (fit.length > 1) { notes.push(`More than one record in the second table has “${say}”, so none of them was changed.`); continue }
      if (!hits.length) { if (on) notes.push(`Nothing in the second table has “${say}”.`); continue }
      if (fit.length) {
        // one record can stand for several rows (a code per booking): it is changed once, and taken back with the last of them
        if (more.some((x) => String(x.row[aPk]) === String(fit[0][aPk])) || (!on && !Object.keys(aUndo).length)) continue
        if (!on && await shared(row)) { notes.push(`“${say}” is also on a row that is still done, so its record in the second table stays as it is.`); continue }
        more.push({ row: fit[0], values: on ? aSet : aUndo })
      }
      else if (!on && !hits.some((r) => starts(r) || holdsValues(r, aUndo, undoM))) notes.push(`The record in the second table for “${say}” is further along (${brief(hits[0][first]) || 'empty'}), so it stays as it is.`)
    }
    const edits = before.filter((r) => !holdsValues(r, values, mine)), path = (t) => `/api/v2/tables/${encodeURIComponent(t)}/records`
    const pickOf = (row, vals) => Object.fromEntries(Object.keys(vals).map((f) => [f, row[f] ?? null]))
    if (edits.length) await nc(conn, path(table), { method: 'PATCH', body: JSON.stringify(edits.map((r) => ({ [pk]: r[pk], ...values }))) })
    if (more.length) {
      try { await nc(conn, path(also.tableId), { method: 'PATCH', body: JSON.stringify(more.map((x) => ({ [aPk]: x.row[aPk], ...x.values }))) }) }
      catch (e) {
        let back = true
        if (edits.length) await nc(conn, path(table), { method: 'PATCH', body: JSON.stringify(edits.map((r) => ({ [pk]: r[pk], ...pickOf(r, values) }))) }).catch(() => { back = false })
        live.bump(conn.id, table); live.bump(conn.id, also.tableId)
        throw fail(502, back ? `Nothing was saved: the second table did not take the change. ${plain(e).message}` : `Only the first table was saved: the second did not take the change, and putting the first back failed too. Look at the list again. ${plain(e).message}`)
      }
    }
    const log = (t, key, row, vals) => audit({ kind: 'record', action: 'edit', via: 'button', button: `${on ? '' : 'Undo: '}${act.label ?? ''}`, who: whoName(who), role: who.role, app: found.app, block: rule.label, connection: conn.name, connectionId: conn.id, table: t, key, changes: Object.fromEntries(Object.entries(vals).map(([f, v]) => [f, { from: brief(row[f]), to: brief(v) }])) })
    for (const r of edits) log(table, r[pk], r, values)
    for (const x of more) log(also.tableId, x.row[aPk], x.row, x.values)
    if (edits.length) live.bump(conn.id, table)
    if (more.length) live.bump(conn.id, also.tableId)
    // what the database holds now, not what was sent
    const after = edits.length ? await manyRows(conn, table, keys) : before
    return { rows: after.map((row) => ({ tableId: table, key: row[pk], row })), ...(notes.length ? { notes: [...new Set(notes)] } : {}) }
  })
}

/** A button the app does not have. An admin may be looking at changes that are not saved yet: the server only knows what was saved. */
const buttonGone = (who) => fail(404, `That button was not found (it may have been changed or removed).${who.role === 'editor' ? ' If you have just added it, save the app first.' : ''}`)

/** Values as the activity log keeps them: pictures and linked records by name, not as whole objects. */
const brief = (v) => (Array.isArray(v) ? v.map(brief) : v && typeof v === 'object' ? (v.title ?? v.Title ?? v.name ?? v.Id ?? JSON.stringify(v).slice(0, 80)) : v ?? null)

/** Who may change which record through a block: checked before every edit, and again before one is taken back. */
async function editTarget(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot edit records.')
  const { appId, blockId, key, changes } = body ?? {}
  const where = body?.where === 'popup' ? 'popup' : 'grid'
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) throw fail(400, 'Nothing to change.')
  if (key === undefined || key === null || key === '') throw fail(400, 'Missing record.')
  const found = await findBlock(who, Number(appId), String(blockId))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const { block } = found
  let rule = editRuleFor(block, body, where)
  if (!rule.editable) throw fail(403, 'Editing is not turned on for this block.')
  if (who.role !== 'editor' && !listAllows(rule.roles, who)) throw fail(403, 'You are not allowed to edit here.')
  const conn = store.saving(rule.connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (!conn.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')
  if (body.related) rule = await relatedRule(found, body, rule, conn, key)
  return { found, rule, conn }
}

/**
 * Which fields a block allows editing: the chosen list (popup falls back to the block's list), or for older apps every editable
 * field except columns marked read-only.
 */
const allowedField = (rule, col) => mayEdit(col.name, col, rule.chosen, rule.legacyLocked)
/** What a board also sets when a card is moved to another column: the saved design decides, the page only says that it was a move. */
const moveSets = (block, body) => (block.type === 'kanban' && body?.move === true && !body.related && Object.keys(body.changes ?? {}).join() === block.config?.groupBy && Array.isArray(block.config.moveSet)
  ? block.config.moveSet.filter((s) => s && typeof s.field === 'string' && s.field && s.field !== block.config.groupBy) : [])

async function editRecord(who, body) {
  const { found, rule, conn } = await editTarget(who, body)
  const { key, changes } = body
  const table = rule.tableId
  const cols = await tableColumns(conn, table)
  const pks = cols.filter((c) => c.pk)
  if (pks.length !== 1) throw fail(400, 'This table needs a single primary key column before its records can be edited.')
  const keyCol = pks[0].name

  const clean = {}, links = {}, pictures = {}
  for (const [field, value] of Object.entries(changes)) {
    const col = cols.find((c) => c.name === field)
    if (!col) throw fail(400, `Unknown field “${field}”.`)
    if (!allowedField(rule, col)) throw fail(403, `“${field}” cannot be edited${rule.where === 'popup' ? ' in the popup' : rule.where === 'record' ? ' in the record panel' : ' here'}.`)
    if (rule.where === 'related' && (isLink(col) || col.uidt === 'Attachment')) throw fail(403, `“${field}” cannot be changed in a related records list.`)
    if (isLink(col)) { if (conn.type === 'postgres') throw fail(400, 'Link fields can only be set on NocoDB connections.'); links[field] = coerce(col, value) }
    else if (col.uidt === 'Attachment') { if (conn.type === 'postgres') throw fail(400, 'Pictures and files can only be added on NocoDB connections.'); pictures[field] = readAttachmentChange(value) }
    else clean[field] = coerce(col, value)
  }
  for (const s of moveSets(found.block, body)) { // (the same rules as a button's fixed values)
    const col = cols.find((c) => c.name === s.field)
    if (!col) throw fail(400, `Moving a card also sets “${s.field}”, which is not in the table any more.`)
    if (!canChange(col) || col.uidt === 'Attachment') throw fail(400, `“${s.field}” cannot be set when a card is moved.`)
    const v = coerce(col, relativeValue(col, typeof s.value === 'string' ? s.value.trim() : s.value ?? ''))
    if (!isLink(col)) clean[s.field] = v
    else if (conn.type === 'postgres') throw fail(400, 'Link fields can only be set on NocoDB connections.')
    else links[s.field] = v
  }

  // ("Try again" of a change that was not saved: `seen` is what was there when it was made, and a newer value is never written over)
  const unmoved = (row) => {
    const newer = movedOn(Object.keys(clean).filter((f) => !landed(clean[f], row[f])).map((f) => ({ field: f })), body.seen, row)
    if (newer) throw fail(409, `This was changed meanwhile (${brief(row[newer]) === undefined || brief(row[newer]) === null || brief(row[newer]) === '' ? 'it is empty now' : `now “${brief(row[newer])}”`}), so it was left as it is. Enter it again if you still want to change it.`)
  }
  let before, after, sure = true
  const linked = {}
  if (conn.type === 'postgres') ({ before, after } = await pgdb.updateRecord(conn, table, keyCol, key, clean, unmoved))
  else await oneAtATime(`${conn.id}|${table}|${key}`, async () => { // (two people adding pictures to one record: each starts from what the other left)
    const rec = `/api/v2/tables/${encodeURIComponent(table)}/records`
    before = await nc(conn, `${rec}/${encodeURIComponent(String(key))}`).catch(recordGone)
    unmoved(before)
    for (const [f, change] of Object.entries(pictures)) clean[f] = applyAttachmentChange(before[f], change, table, f, String(key))
    ;({ after, sure } = await putRecord(conn, table, cols, keyCol, key, { before, clean, links, linked }))
  })
  const diff = {}
  for (const f of [...Object.keys(clean), ...Object.keys(links)]) diff[f] = { from: brief(before?.[f]), to: brief(after?.[f]) }
  audit({ kind: 'record', action: 'edit', who: whoName(who), role: who.role, app: found.app, block: rule.label, connection: conn.name, connectionId: conn.id, table, key, changes: diff })
  live.bump(conn.id, table) // everyone looking at this table sees it now
  const undo = !sure ? undefined : canUndo(who, { linked, connId: conn.id, table, keyCol, key, app: found.app, block: rule.label, sent: clean, files: Object.keys(pictures), before, after, again: async (w, fields) => { const t = await editTarget(w, body), also = moveSets(t.found.block, body).map((s) => s.field); return t.conn.id === conn.id && t.rule.tableId === table && fields.every((f) => also.includes(f) || allowedField(t.rule, cols.find((c) => c.name === f))) } })
  return { row: after, ...(undo ? { undo } : {}) }
}

/**
 * Undo: for two minutes, whoever made a change to ordinary values or pictures (`files`: those fields) may take it back, but not when
 * a workflow has already acted on it. A link only when putting it back takes nothing from another record (see setLink). `again` checks
 * once more that they may change those fields there.
 * (NocoDB keeps the file of a picture that was taken off, so its list can be put back as it was.)
 */
const undos = createUndos()
const sameIn = (files, f, a, b) => (files?.includes(f) ? sameFiles(a, b) : sameValue(a, b))
function canUndo(who, { sent, before, after, linked = {}, ...rest }) {
  const moved = Object.fromEntries(Object.entries(linked).filter(([, l]) => !l.safe || l.had.join() !== l.has.join()))
  if (!before || !after || Object.values(moved).some((l) => !l.safe)) return undefined
  const changed = Object.keys(sent).filter((f) => !sameIn(rest.files, f, before[f], after[f]))
  // not when the record already holds something else than was sent (a colleague was quicker), or the old value is not known exactly
  if ((!changed.length && !Object.keys(moved).length) || changed.some((f) => (rest.files?.includes(f) ? !sameFiles(sent[f], after[f]) : !landed(sent[f], after[f])) || tooLong(before[f]))) return undefined
  const pick = (row) => Object.fromEntries(changed.map((f) => [f, rest.files?.includes(f) && Array.isArray(row[f]) ? row[f].map(bareFile) : row[f] ?? null]))
  return undos.add({ ...rest, sid: who.sid ?? '', was: pick(before), now: pick(after), linked: moved })
}
async function undoRecord(who, body) {
  const had = undos.look(body?.undo, who.sid ?? '')
  try { return await undoNow(who, body) } catch (e) { if (had && (!e.status || e.status >= 500)) undos.giveBack(body.undo, had); throw e } // (the database was busy: it can be pressed again)
}
async function undoNow(who, body) {
  const late = () => fail(410, 'It is too late to undo that. Change the record by hand instead.')
  const asked = undos.look(body?.undo, who.sid ?? '')
  if (!asked) throw late()
  if (!(await asked.again(who, [...Object.keys(asked.was), ...Object.keys(asked.linked)]))) throw fail(403, 'Not undone: that can no longer be changed here.')
  const u = undos.take(body.undo, who.sid ?? '') // used up only now, so of two presses at once one goes on
  if (!u) throw late()
  const conn = store.saving(u.connId)
  if (!conn?.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')
  const guard = (row) => { if (Object.keys(u.now).some((f) => !sameIn(u.files, f, row?.[f], u.now[f]))) throw fail(409, 'Not undone: someone has changed it again since.') }
  let after
  if (conn.type === 'postgres') ({ after } = await pgdb.updateRecord(conn, u.table, u.keyCol, u.key, u.was, guard))
  else await oneAtATime(`${conn.id}|${u.table}|${u.key}`, async () => {
    const rec = `/api/v2/tables/${encodeURIComponent(u.table)}/records`, one = `${rec}/${encodeURIComponent(String(u.key))}`
    const before = await nc(conn, one).catch(recordGone), names = Object.keys(u.linked)
    guard(before)
    const cols = names.length ? await tableColumns(conn, u.table) : [], col = (f) => cols.find((c) => c.name === f)
    for (const f of names) if (!(await linksUnchanged(conn, u.table, col(f), u.key, u.linked[f]))) throw fail(409, 'Not undone: someone has changed it again since.')
    if (Object.keys(u.was).length) await nc(conn, rec, { method: 'PATCH', body: JSON.stringify({ [u.keyCol]: u.key, ...u.was }) })
    for (const f of names) {
      const { had, has } = u.linked[f], add = had.filter((k) => !has.includes(k)), remove = has.filter((k) => !had.includes(k))
      await setLink(conn, u.table, col(f), u.key, holdsMany(col(f)) ? { add, remove } : had[0] ?? null)
    }
    after = await nc(conn, one)
    for (const f of names) u.now[f] = before?.[f]
  })
  const diff = Object.fromEntries([...Object.keys(u.was), ...Object.keys(u.linked)].map((f) => [f, { from: brief(u.now[f]), to: brief(after?.[f]) }]))
  audit({ kind: 'record', action: 'edit', via: 'undo', who: whoName(who), role: who.role, app: u.app, block: u.block, connection: conn.name, connectionId: conn.id, table: u.table, key: u.key, changes: diff })
  live.bump(conn.id, u.table)
  return { row: after }
}

/**
 * Pictures and files. The browser never writes an attachment field itself: it uploads files through /api/records/upload (below),
 * gets an upload id, and names that id in the change ({ upload: id }); the server puts the files NocoDB gave back into the field.
 * { remove: [{ id, path, url, at }] } takes exactly those files off a record (attachments.mjs); null or '' clears the field.
 */
const uploads = new Map() // id -> { at, files, table, field }
const UPLOAD_TTL_MS = 60 * 60 * 1000
const MAX_UPLOAD_FILES = 10, MAX_UPLOAD_BYTES = 10 * 1024 * 1024
setInterval(() => { const cut = Date.now() - UPLOAD_TTL_MS; for (const [k, u] of uploads) if (u.at < cut) uploads.delete(k) }, 60000).unref()
/** `record`: whose they become. They stay known, so that saving once more after a failure works; another record does not get them. */
function takeUpload(id, table, field, record) {
  const u = typeof id === 'string' ? uploads.get(id) : undefined
  if (!u || u.at < Date.now() - UPLOAD_TTL_MS) throw fail(400, 'Those files were not uploaded (or the upload is more than an hour old). Choose them again.')
  if (u.table !== table || u.field !== field) throw fail(400, 'Those files were uploaded for a different field.')
  if (u.record !== undefined && u.record !== record) throw fail(409, 'Those files have been added to a record already. Choose them again to add them here too.')
  if (record !== undefined) u.record = record
  return u.files
}
function readAttachmentChange(value) {
  if (value === null || value === '') return { clear: true }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail(400, 'Pictures and files are changed by uploading them, not by typing a value.')
  const remove = readRemove(value.remove)
  if (value.upload === undefined && !remove.length) throw fail(400, 'Nothing to change.')
  return { upload: value.upload, remove }
}
function applyAttachmentChange(existing, change, table, field, key) {
  if (change.clear) return []
  const have = takeOff(existing, change.remove).map(bareFile) // (before the upload is used up: a refusal leaves it for another try)
  const there = (f) => have.some((h) => (f.path ? h.path === f.path : f.url && h.url === f.url)) // (sent once more, after it was saved all the same)
  return change.upload !== undefined ? [...have, ...takeUpload(change.upload, table, field, key).filter((f) => !there(f))] : have
}
/**
 * POST /api/records/upload: files for one attachment field of one block (a form, or a block whose popup / cells may edit that
 * field), checked with the same rules as a change to that field, then sent on to NocoDB's own file store. Answers with an upload
 * id to name in the record. Files arrive as base64 JSON (at most 10 files of 10 MB each).
 */
async function uploadFiles(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot upload files.')
  const { appId, blockId, field, files } = body ?? {}
  if (typeof field !== 'string' || !field) throw fail(400, 'Which field?')
  if (!Array.isArray(files) || !files.length) throw fail(400, 'No files.')
  if (files.length > MAX_UPLOAD_FILES) throw fail(400, `At most ${MAX_UPLOAD_FILES} files at a time.`)
  const found = await findBlock(who, Number(appId), String(blockId))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const { block } = found
  let tableId, connectionId
  if (block.type === 'form') {
    const form = block.config?.form
    const f = (form?.fields ?? []).find((x) => x && x.field === field)
    if (!f || f.hidden) throw fail(403, `“${field}” is not part of this form.`)
    if (who.role !== 'editor' && !listAllows(form.roles, who)) throw fail(403, 'You are not allowed to add records here.')
    tableId = block.tableId; connectionId = block.connectionId
  } else {
    const rule = editRuleFor(block, body, body.where === 'grid' ? 'grid' : 'popup')
    if (!rule.editable) throw fail(403, 'Editing is not turned on for this block.')
    if (who.role !== 'editor' && !listAllows(rule.roles, who)) throw fail(403, 'You are not allowed to edit here.')
    if (!allowedField(rule, { name: field, uidt: 'Attachment' })) throw fail(403, `“${field}” cannot be edited here.`)
    tableId = rule.tableId; connectionId = rule.connectionId
  }
  if (!tableId) throw fail(400, 'This element has no table yet.')
  const conn = store.saving(connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (!conn.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')
  if (conn.type !== 'nocodb') throw fail(400, 'Pictures and files can only be added on NocoDB connections.')
  const col = (await tableColumns(conn, tableId)).find((c) => c.name === field)
  if (!col) throw fail(400, `Unknown field “${field}”.`)
  if (col.uidt !== 'Attachment') throw fail(400, `“${field}” does not hold pictures or files.`)

  const form = new FormData()
  for (const f of files) {
    if (!f || typeof f.data !== 'string') throw fail(400, 'Each file needs its data.')
    const buf = Buffer.from(f.data.replace(/^data:[^,]*,/, ''), 'base64')
    if (!buf.length) throw fail(400, `${f.name || 'A file'} is empty.`)
    if (buf.length > MAX_UPLOAD_BYTES) throw fail(413, `${f.name || 'A file'} is over 10 MB.`)
    const name = String(f.name || 'file').replace(/[\\/\0]/g, '_').slice(0, 200)
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(String(f.type)) ? String(f.type) : 'application/octet-stream'
    form.append('file', new Blob([buf], { type }), name)
  }
  const r = await fetch(`${conn.url}/api/v2/storage/upload?path=${encodeURIComponent(`noco/${conn.baseId}/${tableId}/${col.id || field}`)}`, { method: 'POST', headers: { 'xc-token': conn.secret }, body: form })
  if (!r.ok) throw fail(502, `NocoDB did not take the files (${r.status}): ${(await r.text()).slice(0, 200)}`)
  const stored = await r.json()
  const list = (Array.isArray(stored) ? stored : [stored]).filter((a) => a && typeof a === 'object')
  if (!list.length) throw fail(502, 'NocoDB did not say where it kept the files.')
  const id = randomBytes(12).toString('base64url')
  uploads.set(id, { at: Date.now(), files: list, table: tableId, field })
  return { upload: id, files: list.map((a) => ({ title: a.title, mimetype: a.mimetype, size: a.size, url: a.url, path: a.path, signedUrl: a.signedUrl, signedPath: a.signedPath })) }
}

/** The keys one record is linked to through a link field. An older one-to-one link answers with the record itself, not a list. */
async function linkedKeys(conn, table, col, key) {
  const path = `/api/v2/tables/${encodeURIComponent(table)}/links/${encodeURIComponent(col.id)}/records/${encodeURIComponent(String(key))}`
  const pk = col.linkTo ? (await tableColumns(conn, col.linkTo)).find((c) => c.pk)?.name ?? 'Id' : 'Id'
  const got = await nc(conn, `${path}?limit=100`), one = got?.list && !Array.isArray(got.list) ? got.list : got
  const list = Array.isArray(got?.list) ? got.list : one && one[pk] !== undefined && one[pk] !== null ? [one] : []
  return { path, pk, keys: list.map((r) => String(r[pk])), all: !Array.isArray(got?.list) || got.pageInfo?.isLastPage !== false && list.length < 100 }
}
/** Is a record that is to be linked already linked to another one, which would then lose it? (Only links where it can have one owner.) */
async function takenElsewhere(conn, table, col, key, targets) {
  if (!targets.length || col.linkType === 'mm' || col.linkType === 'bt') return false
  const v = col.linkVia ?? {}
  const back = (await tableColumns(conn, col.linkTo)).find((c) => c.id !== col.id && c.linkTo === table && ['bt', 'oo'].includes(c.linkType) && (v.mm ? c.linkVia?.mm === v.mm : v.child && c.linkVia?.child === v.child && c.linkVia?.parent === v.parent))
  if (!back) return true // not known: treated as if it were
  for (const k of targets) if ((await linkedKeys(conn, col.linkTo, back, k)).keys.some((x) => x !== String(key))) return true
  return false
}
const sameKeys = (a, b) => a.length === b.length && a.every((k) => b.includes(k))
/** For Undo: does the record still have the links the change left it with, and are the ones to put back still free? */
async function linksUnchanged(conn, table, col, key, { had, has }) {
  if (!col) return false
  return sameKeys((await linkedKeys(conn, table, col, key)).keys, has) && !(await takenElsewhere(conn, table, col, key, had.filter((k) => !has.includes(k))))
}

/**
 * Link fields: NocoDB's links API, not the record itself. `target` is the key of the record in the other table, null for none, or
 * for a field that can hold several, { add: [keys], remove: [keys] }. One key takes the place of the one record that was linked; when
 * there are several it is added to them, so nobody loses links they could not see. Answers with the links before and after, and
 * whether the change can be taken back without taking a record away from another one.
 */
/**
 * Writes one record: its links first, so that a link that is refused leaves everything as it was, then the values (when those are refused the
 * links are put back). { after, sure }: `sure` is false when it was saved but could not be read back (it is then as good as known).
 */
async function putRecord(conn, table, cols, keyCol, key, { before, clean, links, linked }) {
  const rec = `/api/v2/tables/${encodeURIComponent(table)}/records`, of = (f) => cols.find((c) => c.name === f)
  try {
    for (const [f, target] of Object.entries(links)) linked[f] = await setLink(conn, table, of(f), key, target)
    if (Object.keys(clean).length) await nc(conn, rec, { method: 'PATCH', body: JSON.stringify({ [keyCol]: key, ...clean }) })
  } catch (e) {
    for (const [f, { had, has }] of Object.entries(linked)) if (had.join() !== has.join()) {
      await setLink(conn, table, of(f), key, holdsMany(of(f)) ? { add: had.filter((k) => !has.includes(k)), remove: has.filter((k) => !had.includes(k)) } : had[0] ?? null).catch(() => {})
    }
    throw e
  }
  const after = await nc(conn, `${rec}/${encodeURIComponent(String(key))}`).catch(() => undefined)
  return { after: after ?? { ...before, ...clean }, sure: !!after }
}
async function setLink(conn, table, col, key, target) {
  if (!col?.id) throw fail(400, `“${col?.name}” cannot be set (its column id is unknown).`)
  const read = await linkedKeys(conn, table, col, key).catch((e) => { if (e.noco && e.noco.status < 500) return undefined; throw e })
  const { path, pk } = read ?? { path: `/api/v2/tables/${encodeURIComponent(table)}/links/${encodeURIComponent(col.id)}/records/${encodeURIComponent(String(key))}`, pk: col.linkTo ? (await tableColumns(conn, col.linkTo)).find((c) => c.pk)?.name ?? 'Id' : 'Id' }
  const had = read?.keys ?? [], several = target !== null && typeof target === 'object'
  const add = (several ? target.add : target === null ? [] : [String(target)]).filter((k) => !had.includes(k))
  const drop = several ? target.remove.filter((k) => had.includes(k) || !read?.all) : target === null ? had : holdsMany(col) && had.length > 1 ? [] : had.filter((k) => k !== String(target))
  const safe = !!read?.all && !(await takenElsewhere(conn, table, col, key, add).catch(() => true))
  const plainOne = col.linkType === 'oo' && !col.linkVia?.mm // the older kind: a new record takes the place of the old by itself, and NocoDB ignores a request to unlink
  const send = (method, keys) => nc(conn, path, { method, body: JSON.stringify(keys.map((k) => ({ [pk]: k }))) })
  if (drop.length && !several && !(plainOne && add.length)) await send('DELETE', drop)
  if (plainOne && drop.length && !add.length) await clearPlainOne(conn, table, col, key)
  for (let more = target === null && read && !read.all; more;) { // more than one page of links to clear
    const next = await linkedKeys(conn, table, col, key)
    if (next.keys.length) await send('DELETE', next.keys)
    more = !next.all && next.keys.length > 0
  }
  if (add.length) {
    try { await send('POST', add) }
    catch (e) {
      if (drop.length && !several) await send('POST', drop).catch(() => {}) // the old link goes back rather than leaving none
      throw /^NocoDB (404|400|422)\b/.test(e.message) ? fail(400, add.length > 1 ? 'One of those records no longer exists.' : `No record “${add[0]}” to link to.`) : e
    }
  }
  if (several && drop.length) await send('DELETE', drop) // (only now: when one to add is refused, none has been taken off)
  return { had, has: [...had.filter((k) => !drop.includes(k)), ...add], safe }
}
/**
 * Empties an older one-to-one link. NocoDB says yes to unlinking it and keeps it, so the key it is kept in is emptied instead: in this
 * record, or in the linked one when the link was made from there.
 */
async function clearPlainOne(conn, table, col, key) {
  const now = await linkedKeys(conn, table, col, key)
  if (!now.keys.length) return
  const ids = [col.linkVia?.child, col.linkVia?.parent], holder = (cols) => cols.find((c) => c.uidt === 'ForeignKey' && ids.includes(c.id))
  const own = await tableColumns(conn, table), other = await tableColumns(conn, col.linkTo), mine = holder(own), theirs = holder(other)
  const empty = (t, cols, k, field) => nc(conn, `/api/v2/tables/${encodeURIComponent(t)}/records`, { method: 'PATCH', body: JSON.stringify({ [cols.find((c) => c.pk).name]: k, [field.name]: null }) })
  if (mine) await empty(table, own, key, mine)
  else if (theirs) await empty(col.linkTo, other, now.keys[0], theirs)
  if ((await linkedKeys(conn, table, col, key)).keys.length) throw fail(502, `NocoDB did not remove the link in “${col.name}”. Remove it in NocoDB itself.`)
}

/** Is there an "update" button here that asks for this field, and that this person may press? (buttonTarget looks in the same places.) */
function buttonAsks(found, body, field, who) {
  const { block, layout } = found, cfg = block.config ?? {}
  const holder = block.type === 'review' || block.type === 'calendar'
    ? ((block.type === 'review' ? cfg.review?.sources : cfg.calendar?.sources) ?? []).find((s) => s && s.id === String(body.sourceId)) : cfg
  const view = holder?.recordViewId ? layout?.popupViews?.find((v) => v.id === holder.recordViewId) : undefined
  const all = [...(holder?.actions ?? []), ...(view?.actions ?? [])].filter((a) => a && a.kind === 'update')
  return all.some((a) => askedFields(a).includes(field) && listAllows(a.roles, who) && all.find((x) => x.id === a.id) === a)   // the first one with that id is the one that would run
}

/**
 * GET /api/records/link-options: the records a link field may point at, for picking one. Only for a field this person may edit
 * through the block (admins: any link field of the block's table). Newest 50, narrowed by ?q= on the display field.
 */
async function linkOptions(who, q) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'Not allowed.')
  const field = q.get('field')
  if (!field) throw fail(400, 'Which field?')
  const found = await findBlock(who, Number(q.get('appId')), String(q.get('blockId')))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const body = { sourceId: q.get('sourceId') ?? undefined }
  let rule = editRuleFor(found.block, body, 'popup')
  if (found.block.type === 'form') { // whoever may add records with the form may choose what its link fields point at
    const form = found.block.config?.form, f = (form?.fields ?? []).find((x) => x && x.field === field)
    if (!f || f.hidden) throw fail(403, `“${field}” is not part of this form.`)
    rule = { editable: true, roles: form.roles, chosen: [field], legacyLocked: new Set(), tableId: found.block.tableId, connectionId: found.block.connectionId }
  }
  const inGrid = found.block.type !== 'form' && !body.sourceId ? editRuleFor(found.block, body, 'grid') : undefined   // a cell may allow fields the popup does not
  const cell = inGrid?.editable && listAllows(inGrid.roles, who) && allowedField(inGrid, { name: field, uidt: 'Links' })
  if (who.role !== 'editor' && !cell && !(found.block.type !== 'form' && buttonAsks(found, body, field, who))) {
    if (!rule.editable || !listAllows(rule.roles, who)) throw fail(403, 'You are not allowed to edit here.')
    if (!allowedField(rule, { name: field, uidt: 'Links' })) throw fail(403, `“${field}” cannot be edited here.`)
  }
  if (!rule.tableId) throw fail(400, 'That table has not been chosen yet.')
  const conn = store.saving(rule.connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (conn.type !== 'nocodb') throw fail(400, 'Link fields only exist on NocoDB connections.')
  const from = store.resolve('database', rule.connectionId) // (only a read: what is picked is saved through NocoDB)
  const col = (await tableColumns(from, rule.tableId)).find((c) => c.name === field) ?? (from.noco && (await tableColumns(conn, rule.tableId)).find((c) => c.name === field)) // (a field made just now is not in the list of names yet)
  if (!col || !isLink(col) || !col.linkTo) throw fail(400, `“${field}” is not a link field.`)
  const cols = await tableColumns(from, col.linkTo)
  const pk = cols.find((c) => c.pk)?.name ?? 'Id'
  const display = cols.find((c) => c.pv)?.name ?? cols.find((c) => !c.pk && TEXTY.includes(c.uidt))?.name ?? pk
  const needle = String(q.get('q') ?? '').trim().slice(0, 100)
  const ask = new URLSearchParams({ limit: '50', fields: `${pk},${display}`, sort: `-${pk}`, ...(needle ? { where: `(${display},like,${needle.replace(/[(),~%]/g, ' ')})` } : {}) })
  const r = await readList(from, `api/v2/tables/${encodeURIComponent(col.linkTo)}/records`, ask)
  const options = (r.list ?? []).map((row) => ({ key: String(row[pk]), title: String(row[display] ?? row[pk] ?? '') }))
  return { options, more: !!r.pageInfo && r.pageInfo.isLastPage === false, display }
}

/** Does the record meet a button's "only when" rule? (No rule: always.) */
const holds = (cond, row) => {
  if (!cond || !cond.field) return true
  const v = row?.[cond.field]
  const text = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  const want = String(cond.value ?? '')
  if (cond.op === 'empty') return text === ''
  if (cond.op === 'nempty') return text !== ''
  if (cond.op === 'isnt') return text.toLowerCase() !== want.toLowerCase()
  return text.toLowerCase() === want.toLowerCase()   // 'is'
}
/** Every rule of a button: its "only when" and any further conditions (all must hold). */
const buttonRules = (btn) => [btn.onlyWhen, ...(Array.isArray(btn.conditions) ? btn.conditions : [])].filter((c) => c && c.field)
const holdsAll = (btn, row) => buttonRules(btn).every((c) => holds(c, row))
const ruleText = (c) => `“${c.field}” ${c.op === 'isnt' ? 'is not' : c.op === 'empty' ? 'is empty' : c.op === 'nempty' ? 'is not empty' : 'is'}${c.op === 'empty' || c.op === 'nempty' ? '' : ` “${c.value ?? ''}”`}`

/**
 * What a record button needs before it may write: the button as the saved app really has it (never what the page says), the
 * person's right to press it, a connection that allows editing, and a table with one primary key. `kind` is 'update' or 'duplicate'.
 */
async function buttonTarget(who, body, kind) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot use this button.')
  const { appId, blockId, buttonId, key } = body ?? {}
  if (key === undefined || key === null || key === '') throw fail(400, 'Missing record.')
  const found = await findBlock(who, Number(appId), String(blockId))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const { block, layout } = found, cfg = block.config ?? {}
  let holder = cfg, tableId = block.tableId, connectionId = block.connectionId
  if (block.type === 'review' || block.type === 'calendar') {
    const src = ((block.type === 'review' ? cfg.review?.sources : cfg.calendar?.sources) ?? []).find((s) => s && s.id === String(body.sourceId))
    if (!src) throw fail(404, 'That table was not found in this block (it may have been changed or removed).')
    holder = src; tableId = src.tableId; connectionId = src.connectionId
  }
  // The button is one the block (or the saved record layout it uses) really has, and is of this kind. The block's own button
  // wins over the layout's copy, as on the page (RecordView resolveRecord).
  const view = holder.recordViewId ? layout?.popupViews?.find((v) => v.id === holder.recordViewId) : undefined
  const btn = [...(holder.actions ?? []), ...(view?.actions ?? [])].find((a) => a && a.id === String(buttonId) && a.kind === kind)
  if (!btn) throw buttonGone(who)
  if (who.role !== 'editor' && !listAllows(btn.roles, who)) throw fail(403, 'You are not allowed to use this button.')
  const sets = kind === 'update' || kind === 'copy' ? (Array.isArray(btn.set) ? btn.set : []).filter((s) => s && typeof s.field === 'string' && s.field) : []
  if (kind === 'update' && !sets.length && !askedFields(btn).length) throw fail(400, 'This button does not change any field yet.')
  if (!tableId) throw fail(400, 'That table has not been chosen yet.')
  const conn = store.saving(connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (!conn.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')

  const cols = await tableColumns(conn, tableId)
  const pks = cols.filter((c) => c.pk)
  if (pks.length !== 1) throw fail(400, 'This table needs a single primary key column before its records can be changed.')
  const rules = buttonRules(btn)
  const notAllowed = () => fail(409, rules.length ? `This button only works when ${rules.map(ruleText).join(' and ')}.` : 'This button cannot be used on this record.')
  const guard = (row) => { if (!holdsAll(btn, row)) throw notAllowed() }
  return { found, block, btn, sets, conn, tableId, cols, keyCol: pks[0].name, key, guard }
}

/** The columns a copy may carry over: ordinary values and pictures, never keys, system fields, formulas or links. */
const SYSTEM_UIDT = new Set(['ID', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'Formula', 'Rollup', 'Lookup', 'QrCode', 'Barcode', 'Button', 'Links', 'LinkToAnotherRecord', 'ForeignKey', 'SpecificDBType'])
const copyable = (col) => !col.pk && !SYSTEM_UIDT.has(col.uidt) && !isLink(col)

/**
 * A "copy" button: one new record made from the chosen fields of this one, then the button's own set values applied (so a copy
 * can start as "Pending" or be dated today). Same rules as the other record buttons; the page only names button and record.
 */
async function runCopy(who, body) {
  const { found, block, btn, sets, conn, tableId, cols, keyCol, key, guard } = await buttonTarget(who, body, 'copy')
  const fields = (Array.isArray(btn.copyFields) ? btn.copyFields : []).filter((f) => typeof f === 'string')
  const rec = `/api/v2/tables/${encodeURIComponent(tableId)}/records`
  let original
  if (conn.type === 'postgres') original = (await pgdb.byKeys(conn, tableId, keyCol, [String(key)]))[0]
  else original = await nc(conn, `${rec}/${encodeURIComponent(String(key))}`).catch(recordGone)
  if (!original) throw fail(404, 'That record no longer exists.')
  guard(original)
  const values = {}
  for (const f of fields) {
    const col = cols.find((c) => c.name === f)
    if (!col || !copyable(col) || original[f] === undefined || original[f] === null) continue
    values[f] = col.uidt === 'Attachment' && conn.type === 'postgres' && typeof original[f] === 'object' ? JSON.stringify(original[f]) : original[f]
  }
  for (const s of sets) {
    const col = cols.find((c) => c.name === s.field)
    if (!col) throw fail(400, `The button sets “${s.field}”, which is not in the table any more.`)
    if (col.pk || !EDITABLE_UIDT.has(col.uidt)) throw fail(400, `“${s.field}” cannot be set by a button.`)
    values[s.field] = buttonValue(col, typeof s.value === 'string' ? s.value.trim() : s.value ?? '', btn.label)
  }
  let row
  if (conn.type === 'postgres') row = await pgdb.insertRecord(conn, tableId, values)
  else {
    const made = await nc(conn, rec, { method: 'POST', body: JSON.stringify(values) })
    const newKey = made?.[keyCol]
    row = newKey !== undefined && newKey !== null ? await nc(conn, `${rec}/${encodeURIComponent(String(newKey))}`).catch(() => made) : made
  }
  const created = Object.fromEntries(Object.entries(values).map(([f, v]) => [f, brief(v)]))
  audit({ kind: 'record', action: 'create', via: 'copy', button: btn.label, copyOf: key, who: whoName(who), role: who.role, app: found.app, block: block.title, connection: conn.name, connectionId: conn.id, table: tableId, key: row?.[keyCol] ?? null, created })
  live.bump(conn.id, tableId)
  return { row }
}

/** What NocoDB said no to while saving, in plain words. Any other error stays as it is. */
const plain = (e) => { const p = e?.noco && !TABLE_GONE.test(e.message) /* (tableGone says that) */ && plainRefusal(e.noco.status, e.noco.said); return p ? fail(p.status, p.message) : e }
const recordGone = (e) => { throw /^NocoDB (404|400|422)\b/.test(e.message) ? fail(404, 'That record no longer exists.') : e }

/**
 * A button that changes the record itself ("Mark as paid"): no workflow, just fixed values written to fields.
 * The admin who made the button decided everything: which fields, which values, who may press it and when. The page sends only
 * which button and which record, so nothing it says can widen that. Needs the connection's "Allow editing", like any other write.
 */
const oneAtATime = createQueue()
async function runRecordAction(who, body) {
  const { found, block, btn, sets, conn, tableId, cols, keyCol, key, guard } = await buttonTarget(who, body, 'update')
  const clean = {}, links = {}
  const put = (col, v) => { if (isLink(col)) { if (conn.type === 'postgres') throw fail(400, 'Link fields can only be set on NocoDB connections.'); links[col.name] = coerce(col, v) } else clean[col.name] = coerce(col, v) }
  for (const s of sets) {
    const col = cols.find((c) => c.name === s.field)
    if (!col) throw fail(400, `The button changes “${s.field}”, which is not in the table any more.`)
    if (col.pk || !(EDITABLE_UIDT.has(col.uidt) || isLink(col))) throw fail(400, `“${s.field}” cannot be changed by a button.`)
    let v = s.value
    if (typeof v === 'string') v = v.trim()
    if (isLink(col)) put(col, v ?? ''); else clean[col.name] = buttonValue(col, v ?? '', btn.label)
  }
  // Several questions: only the fields the button asks about, each answer checked against the button's own rules (once the record
  // has been read, below) and written together with the button's fixed values.
  const prompts = promptsOf(btn), answers = {}
  if (prompts.length) {
    const given = body.input
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw fail(400, 'This button asks some questions first.')
    for (const [f, raw] of Object.entries(given)) {
      if (!prompts.some((p) => p.field === f)) throw fail(403, `This button does not ask for “${f}”.`)
      const col = cols.find((c) => c.name === f)
      if (!col) throw fail(400, `The button asks for “${f}”, which is not in the table any more.`)
      if (col.pk || !(EDITABLE_UIDT.has(col.uidt) || isLink(col))) throw fail(400, `“${f}” cannot be changed by a button.`)
      const v = typeof raw === 'string' ? raw.trim() : raw
      if (typeof v === 'object' && v !== null) throw fail(400, 'Type a value.')
      answers[f] = v ?? ''
      put(col, answers[f])
    }
  }
  const check = (row) => {
    // (first: somebody may have moved the record on, and the button's rules then no longer hold either)
    const moved = movedOn(prompts, body.seen, row)
    if (moved) throw Object.assign(fail(409, `Nothing was saved: someone else has changed “${moved}” since. It is now ${row?.[moved] === null || row?.[moved] === undefined || row?.[moved] === '' ? 'empty' : `“${brief(row[moved])}”`}.`), { row })
    guard(row)
    const wrong = Object.values(promptProblems(prompts, answers, row))[0]
    if (wrong) throw fail(400, wrong)
    if (!Object.keys(clean).length && !Object.keys(links).length) throw fail(400, 'Nothing was changed.')
  }
  // "Prompt for a value": the one value the person typed goes to the one field the button names, and nowhere else.
  if (!prompts.length && btn.prompt && typeof btn.prompt.field === 'string' && btn.prompt.field) {
    const col = cols.find((c) => c.name === btn.prompt.field)
    if (!col) throw fail(400, `The button asks for “${btn.prompt.field}”, which is not in the table any more.`)
    if (col.pk || !(EDITABLE_UIDT.has(col.uidt) || isLink(col))) throw fail(400, `“${btn.prompt.field}” cannot be changed by a button.`)
    if (body.input === undefined) throw fail(400, `This button asks for “${btn.prompt.label || btn.prompt.field}” first.`)
    let v = body.input
    if (typeof v === 'string') v = v.trim()
    if (typeof v === 'object' && v !== null && !isLink(col)) throw fail(400, 'Type a value.')
    put(col, v ?? '')
  }
  let before, after, sure = true
  const linked = {}
  if (conn.type === 'postgres') ({ before, after } = await pgdb.updateRecord(conn, tableId, keyCol, key, clean, check))
  else await oneAtATime(`${conn.id}|${tableId}|${key}`, async () => {
    const rec = `/api/v2/tables/${encodeURIComponent(tableId)}/records`
    before = await nc(conn, `${rec}/${encodeURIComponent(String(key))}`).catch(recordGone)
    check(before)
    ;({ after, sure } = await putRecord(conn, tableId, cols, keyCol, key, { before, clean, links, linked }))
  })
  const diff = {}
  for (const f of [...Object.keys(clean), ...Object.keys(links)]) {
    const from = brief(before?.[f]), to = brief(after?.[f])
    if (JSON.stringify(from ?? '') !== JSON.stringify(to ?? '')) diff[f] = { from, to }
  }
  if (Object.keys(diff).length) live.bump(conn.id, tableId)
  if (Object.keys(diff).length) audit({ kind: 'record', action: 'edit', via: 'button', button: btn.label, who: whoName(who), role: who.role, app: found.app, block: block.title, connection: conn.name, connectionId: conn.id, table: tableId, key, changes: diff })
  const undo = btn.webhook || !sure ? undefined // the button's workflow has the record by then
    : canUndo(who, { linked, connId: conn.id, table: tableId, keyCol, key, app: found.app, block: block.title, sent: clean, before, after, again: async (w, fields) => { const t = await buttonTarget(w, body, 'update'); return t.conn.id === conn.id && t.tableId === tableId && fields.every((f) => askedFields(t.btn).includes(f) || t.sets.some((s) => s.field === f)) } })
  return { row: after, changed: Object.keys(diff).length > 0, ...(undo ? { undo } : {}) }
}

/** The separate table of extra days a button fills, checked against the database as it is now. */
async function daysTable(btn, conn, tableId) {
  const d = btn.copy.days
  if (!d.tableId) throw fail(400, 'Choose the new table for the extra days in the builder.')
  if (d.connectionId && store.saving(d.connectionId)?.id !== conn.id) throw fail(400, 'The new table must be in the same database as this one.')
  if (d.tableId === tableId) throw fail(400, 'The extra days need a table of their own.')
  let cols, title = conn.names?.byId.get(d.tableId)?.title ?? d.tableId
  if (conn.type === 'postgres') cols = await tableColumns(conn, d.tableId)
  else {
    const meta = await nc(conn, `/api/v2/meta/tables/${encodeURIComponent(d.tableId)}`)
    cols = (meta.columns ?? []).map((c) => ({ name: c.title, uidt: c.uidt, pk: !!c.pk }))
    title = meta.title ?? title
  }
  if (!cols.length) throw fail(400, 'The new table for the extra days was not found.')
  return { tableId: d.tableId, title, cols, config: d, ...readDays(d, cols) }
}

/**
 * What the "duplicate" window needs before anything is made: the money fields to warn about and, for extra days, the columns
 * of the new table and which of this record's fields may fill each. Same permission as pressing the button.
 */
async function duplicatePlan(who, body) {
  const { btn, conn, tableId, cols } = await buttonTarget(who, body, 'duplicate')
  readSetup(btn, cols)
  const money = moneyFields(btn.copy, cols)
  if (!btn.copy.days) return { money }
  const days = await daysTable(btn, conn, tableId)
  const targets = dayTargets(days.config, days.cols).map((t) => {
    const options = cols.filter((f) => !f.pk && !money.includes(f.name) && columnFits(f, t)).map((f) => f.name)
    const from = days.config.connect?.[t.name]
    return { field: t.name, from: options.includes(from) ? from : '', options }
  })
  return { money, days: { table: days.title, link: days.link.name, name: days.name.name, date: days.date.name, targets, locked: !!days.config.locked } }
}

/**
 * A "duplicate" button, one entry per chosen day: either copies of the record (money fields left empty unless the person ticked
 * them), or rows in a separate table of extra days that point back to the record. The saved button says which fields are which;
 * the page sends a day and a name per entry, which listed money fields to keep, and (unless locked) how the new table's other
 * columns connect. Values always come from the original in the database. Same rules as other record buttons.
 */
async function runDuplicate(who, body) {
  const { found, block, btn, conn, tableId, cols, keyCol, key, guard } = await buttonTarget(who, body, 'duplicate')
  const setup = readSetup(btn, cols)
  const copies = readCopies(body.copies)
  const zone = safeZone(body.timeZone)
  const money = moneyFields(btn.copy, cols)
  const move = setup.move.map((c) => c.name)
  const rec = (t) => `/api/v2/tables/${encodeURIComponent(t)}/records`
  const post = async (table, records, pk) => {
    const res = await nc(conn, rec(table), { method: 'POST', body: JSON.stringify(records) }) // one request for all of them
    const list = Array.isArray(res) ? res : [res]
    return records.map((values, i) => ({ key: list[i]?.[pk] ?? list[i]?.Id ?? null, values }))
  }
  const readOriginal = async () => { const row = await nc(conn, `${rec(tableId)}/${encodeURIComponent(String(key))}`).catch(recordGone); guard(row); return row }

  let made, into = tableId, changed, kept = [] // the new rows: their key and what was written
  if (btn.copy.days) {
    const days = await daysTable(btn, conn, tableId)
    const connect = readConnect(days.config, cols, days.cols, money, body.connect)
    const dayKeyCol = days.cols.find((c) => c.pk)?.name ?? 'Id'
    into = days.tableId
    changed = [days.link.name, days.name.name, days.date.name, ...connect.map((c) => c.to.name)]
    if (conn.type === 'postgres') {
      const r = await pgdb.addDays(conn, { table: tableId, keyCol, date: setup.date.name, move }, key,
        { table: into, link: days.link.name, name: days.name.name, date: days.date.name, connect: connect.map((c) => ({ to: c.to.name, from: c.from.name })) }, copies, zone, guard)
      made = r.rows.map((row) => ({ key: row[dayKeyCol], values: row }))
    } else made = await post(into, nocoDays(setup, days, connect, await readOriginal(), key, copies, zone), dayKeyCol)
  } else {
    kept = readKeep(body.keepMoney, money)
    const leaveOut = money.filter((f) => !kept.includes(f))
    changed = [setup.name.name, setup.date.name, ...move, ...kept]
    if (conn.type === 'postgres') {
      const r = await pgdb.duplicateRecord(conn, tableId, keyCol, key, { name: setup.name.name, date: setup.date.name, move, leaveOut }, copies, zone, guard)
      made = r.rows.map((row) => ({ key: row[keyCol], values: row }))
    } else {
      const original = await readOriginal()
      const meta = await nc(conn, `/api/v2/meta/tables/${encodeURIComponent(tableId)}`)
      made = await post(tableId, nocoCopies(meta.columns ?? [], original, setup, copies, zone, leaveOut), keyCol)
    }
  }
  for (const m of made) {
    const created = JSON.parse(JSON.stringify(Object.fromEntries(changed.filter((f) => m.values[f] !== undefined).map((f) => [f, m.values[f]]))))
    audit({ kind: 'record', action: 'create', via: 'duplicate', button: btn.label, copyOf: key, ...(kept.length ? { moneyCopied: kept } : {}), who: whoName(who), role: who.role, app: found.app, block: block.title, connection: conn.name, connectionId: conn.id, table: into, key: m.key, created })
  }
  live.bump(conn.id, into)
  return { created: made.length, keys: made.map((m) => m.key) }
}

/**
 * Details a calendar shows from the main record its entries point to. The server reads the main table and hands back only the
 * fields the calendar's settings list, so people never need (or get) access to the main table, or its money, for this.
 */
async function linkedRecords(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'Not allowed.')
  const { appId, blockId, sourceId, keys } = body ?? {}
  if (!Array.isArray(keys) || keys.length > 1000) throw fail(400, 'Which records?')
  const found = await findBlock(who, Number(appId), String(blockId))
  const src = found?.block.type === 'calendar' ? (found.block.config?.calendar?.sources ?? []).find((s) => s && s.id === String(sourceId)) : undefined
  const l = src?.linked
  if (!l?.tableId || !l.linkField || !Array.isArray(l.fields)) throw fail(404, 'These calendar entries have no main record set up.')
  const conn = store.resolve('database', src.connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (l.connectionId && store.resolve('database', l.connectionId)?.id !== conn.id) throw fail(400, 'The main table must be in the same database as these entries.')
  const cols = await tableColumns(conn, l.tableId)
  const pk = cols.find((c) => c.pk)?.name
  if (!pk) throw fail(400, 'The main table has no primary key.')
  const fields = l.fields.filter((f) => cols.some((c) => c.name === f))
  const wanted = [...new Set(keys.map(String))].filter((k) => /^[\w-]{1,64}$/.test(k))
  let rows = []
  if (wanted.length && fields.length) {
    const ask = async (conn) => { const rows = []; for (let i = 0; i < wanted.length; i += 50) {
      const some = wanted.slice(i, i + 50)
      const r = await nc(conn, `/api/v2/tables/${encodeURIComponent(l.tableId)}/records?where=${encodeURIComponent(`(${pk},in,${some.join(',')})`)}&limit=${some.length}`)
      rows.push(...(r.list ?? []))
    } return rows }
    rows = conn.type === 'postgres' ? await eitherWay(conn, (c) => pgdb.byKeys(c, l.tableId, pk, wanted, fields), ask) : await ask(conn)
  }
  const asked = new Set(wanted)
  return { fields, records: Object.fromEntries(rows.filter((r) => asked.has(String(r[pk]))).map((r) => [String(r[pk]), Object.fromEntries(fields.map((f) => [f, r[f] ?? null]))])) }
}

/**
 * The edit history of one record, for the chat-style panel beside it: who changed what and when, oldest first.
 * It comes from the activity log, so it only holds changes made through this app, and only as far back as the log is kept.
 * It is off unless the element's "Show edit history" option is on, and only people who may see that element can read it.
 */
async function recordHistory(who, q) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot see record history.')
  const key = q.get('key')
  if (key === null || key === '') throw fail(400, 'Missing record.')
  const found = await findBlock(who, Number(q.get('appId')), String(q.get('blockId')))
  if (!found) throw fail(404, 'That block was not found (it may have been changed or removed).')
  const { block, layout } = found, cfg = block.config ?? {}
  // On when the block's own switch is on (the side panel of a record review) or its record layout has a History element.
  let tableId = block.tableId, connectionId = block.connectionId, holder = cfg
  if (block.type === 'review') {
    const src = (cfg.review?.sources ?? []).find((s) => s && s.id === String(q.get('sourceId')))
    if (!src) throw fail(404, 'That table was not found in this block (it may have been changed or removed).')
    tableId = src.tableId; connectionId = src.connectionId; holder = src
  }
  const item = layoutHistoryItem(layout, holder)
  if (!cfg.history && !item) throw fail(403, 'Edit history is not turned on for this block.')
  if (!tableId) throw fail(400, 'That table has not been chosen yet.')
  const conn = store.resolve('database', connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  const from = q.get('from')
  const wantNoco = from === 'panel' ? !!cfg.historyNocodb : from === 'layout' ? !!item?.nocodb : !!(cfg.historyNocodb || item?.nocodb)
  const before = q.get('before') && !Number.isNaN(Date.parse(q.get('before'))) ? new Date(q.get('before')).toISOString() : undefined
  return historyPage({ conn, tableId, key, wantNoco, before })
}

// Record history is read in pieces: the last month first, then older changes 50 at a time when someone asks. It is also
// remembered for a few seconds (and forgotten the moment a change is saved here), so a busy record is not looked up over and over.
const HISTORY_DAYS = 30, HISTORY_PAGE = 50, HISTORY_WINDOW_MAX = 300
const HISTORY_TTL_MS = (env.HISTORY_CACHE_SECONDS !== undefined && env.HISTORY_CACHE_SECONDS !== '' ? Math.max(0, Number(env.HISTORY_CACHE_SECONDS) || 0) : 15) * 1000 // HISTORY_CACHE_SECONDS=0 turns it off
const NOCO_TTL_MS = HISTORY_TTL_MS * 2
const historyCache = new Map(), nocoHistoryCache = new Map()
function dropHistory(connId, table, key) {
  const prefix = `${connId}|${table}|${key}|`
  for (const k of historyCache.keys()) if (k.startsWith(prefix)) historyCache.delete(k)
}

function historyPage({ conn, tableId, key, wantNoco, before }) {
  return remember(historyCache, `${conn.id}|${tableId}|${key}|${before ?? ''}|${wantNoco ? 'n' : ''}`, HISTORY_TTL_MS, async () => {
    const read = (o) => activity.read({
      kinds: ['record'], raw: [`"table":${JSON.stringify(tableId)}`],
      match: (e) => e.table === tableId && String(e.key) === key && (e.connectionId ? e.connectionId === conn.id : e.connection === conn.name),
      ...o,
    }).entries // newest first
    // Only what the panel shows: when, who, and what changed. (Not the address, role or which element made the change.)
    const shape = (e) => ({ at: e.at, who: e.who, action: e.action === 'create' ? 'create' : 'edit', changes: e.changes, created: e.created })

    let mine, older, windowStart
    if (!before) {
      windowStart = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString()
      const r = read({ limit: HISTORY_WINDOW_MAX + 1, since: windowStart })
      mine = r.slice(0, HISTORY_WINDOW_MAX)
      older = r.length > HISTORY_WINDOW_MAX || read({ limit: 1, before: windowStart }).length > 0
      if (r.length > HISTORY_WINDOW_MAX) windowStart = mine[mine.length - 1].at // a very busy month: start where what we kept starts
    } else {
      const r = read({ limit: HISTORY_PAGE + 1, before })
      older = r.length > HISTORY_PAGE
      mine = r.slice(0, HISTORY_PAGE)
    }
    let out = mine.map(shape).reverse()

    // NocoDB's own history for the record, only where the element's option asks for it (it shows NocoDB users' email addresses).
    let nocodb = { state: 'off' }
    if (wantNoco) {
      if (!conn.noco && conn.type !== 'nocodb') nocodb = { state: 'unsupported', message: 'This table is not in NocoDB, so there is no NocoDB history.' }
      else {
        const r = await remember(nocoHistoryCache, `${conn.id}|${tableId}|${key}`, NOCO_TTL_MS, () => fetchNocoHistory(conn.noco ?? conn, tableId, key))
        if (r.ok) {
          const theirs = r.entries.filter((e) => (before ? e.at < before : true)).sort((a, b) => (a.at < b.at ? 1 : -1)) // newest first
          if (!before) {
            out = mergeHistory(out, theirs.filter((e) => e.at >= windowStart))
            older = older || theirs.some((e) => e.at < windowStart)
          } else {
            const merged = mergeHistory(out, theirs)
            if (merged.length > HISTORY_PAGE) { older = true; out = merged.slice(-HISTORY_PAGE) } else out = merged
          }
          nocodb = { state: 'ok', count: r.entries.length }
        } else { log('warn', 'nocodb history', { status: r.status, message: r.message }); nocodb = { state: 'error', message: r.message } }
      }
    }
    return { entries: out, older, windowStart, since: activity.oldest(), nocodb }
  })
}

/**
 * Settings → "Test record history": asks NocoDB once for the history of one record of its first table, and says in plain words
 * whether that works for this connection (version and token permission). Reads only.
 */
async function testNocoHistory(id) {
  const conn = store.real('database', id)
  if (!conn || conn.type !== 'nocodb') return { ok: false, message: 'Only NocoDB connections have record history.' }
  let tableId
  try {
    const t = await nc(conn, `/api/v2/meta/bases/${encodeURIComponent(conn.baseId)}/tables`)
    tableId = t?.list?.[0]?.id
  } catch (e) { return { ok: false, message: `Could not read the tables: ${e.message}` } }
  if (!tableId) return { ok: false, message: 'That NocoDB base has no tables to try.' }
  const r = await fetchNocoHistory(conn, tableId, '1')
  return r.ok ? { ok: true, message: 'Works: NocoDB answered with record history.' } : { ok: false, message: r.message }
}

/** Is the first value later than the second? Only for two dates, two date-times or two times that can be compared. */
function startsAfter(a, from, b, to) {
  if (!a || !b || a.uidt !== b.uidt || !['Date', 'DateTime', 'Time'].includes(a.uidt) || !from || !to) return false
  if (a.uidt !== 'DateTime') return String(to) < String(from) // (2026-11-09 and 13:00:00 sort as they are)
  const zoned = (v) => /(Z|[+-]\d{2}:?\d{2})$/.test(String(v))
  return zoned(from) === zoned(to) && Date.parse(to) < Date.parse(from)
}

/**
 * Add one record from a form block. The form decides everything: which table, which fields people may fill in, which are
 * required, which are fixed (hidden fields always get their set value), and who may use it. Nothing the page sends can widen that.
 */
async function createRecord(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot add records.')
  const { appId, blockId, values } = body ?? {}
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw fail(400, 'Nothing to add.')
  if (Object.keys(values).length > 200) throw fail(400, 'Too many values.')
  const found = await findBlock(who, Number(appId), String(blockId))
  if (!found) throw fail(404, 'That form was not found (it may have been changed or removed).')
  const { block } = found
  const form = block.type === 'form' ? block.config?.form : undefined
  if (!form || !Array.isArray(form.fields)) throw fail(403, 'This element is not a form.')
  if (who.role !== 'editor' && !listAllows(form.roles, who)) throw fail(403, 'You are not allowed to add records here.')
  const conn = store.saving(block.connectionId)
  if (!conn) throw fail(503, 'That database connection no longer exists.')
  if (!conn.writable) throw fail(403, 'Adding records is switched off for this database connection. An admin can allow it in Settings.')
  const table = block.tableId
  if (!table) throw fail(400, 'This form has no table yet.')
  const cols = await tableColumns(conn, table)

  const fields = new Map(form.fields.filter((f) => f && f.field).map((f) => [f.field, f]))
  for (const k of Object.keys(values)) {
    const f = fields.get(k)
    if (!f || f.hidden) throw fail(403, `“${k}” is not part of this form.`)
  }
  const clean = {}, links = {}, used = []
  for (const f of fields.values()) {
    const col = cols.find((c) => c.name === f.field)
    if (!col || !canChange(col)) { // a field that cannot work here is left out, unless the form cannot do without it (form-core.ts skippedFields says so beforehand)
      const given = values[f.field], left = given === undefined || given === null || given === ''
      if (f.required || (f.hidden && String(f.default ?? '').trim()) || !left) throw fail(400, col ? `“${f.label || f.field}” cannot be filled in from a form.${f.required || f.hidden ? ' An admin can take it out of the form.' : ''}` : `The form uses “${f.field}”, which is not in the table any more.${f.required || f.hidden ? ' An admin can take it out of the form.' : ''}`)
      continue
    }
    let v = f.hidden ? relativeValue(col, f.default) : values[f.field]
    if (typeof v === 'string') { v = v.trim(); if (!f.hidden) v = relativeValue(col, v) }
    const empty = v === undefined || v === null || v === ''
    if (col.uidt === 'Checkbox') {
      const on = v === true || v === 'true' || v === 1
      if (f.required && !on) throw fail(400, `“${f.label || f.field}” must be ticked.`)
      clean[f.field] = on
      continue
    }
    if (empty) {
      if (f.required) throw fail(400, `“${f.label || f.field}” is required.`)
      continue // left empty: the database's own default applies
    }
    if (col.uidt === 'Attachment') {
      if (conn.type === 'postgres') throw fail(400, 'Pictures and files can only be added on NocoDB connections.')
      if (!v || typeof v !== 'object' || v.upload === undefined) throw fail(400, `“${f.label || f.field}”: pictures are added by uploading them.`)
      clean[f.field] = takeUpload(v.upload, table, f.field); used.push(uploads.get(v.upload))
    } else if (isLink(col)) {
      if (conn.type === 'postgres') throw fail(400, 'Link fields can only be set on NocoDB connections.')
      links[f.field] = coerce(col, v)
    } else clean[f.field] = coerce(col, v)
  }

  for (const f of fields.values()) {
    if (!f.notBefore || !startsAfter(cols.find((c) => c.name === f.notBefore), clean[f.notBefore], cols.find((c) => c.name === f.field), clean[f.field])) continue
    const name = f.label || f.field, from = fields.get(f.notBefore)?.label || f.notBefore
    // (two times of day with no date: the page has asked whether it ends the next day)
    if (cols.find((c) => c.name === f.field).uidt !== 'Time') throw fail(400, `“${name}” must not be before “${from}”.`)
    if (!(Array.isArray(body.nextDay) && body.nextDay.includes(f.field))) throw fail(400, `“${name}” is before “${from}”. If it ends the next day, say so when you save.`)
  }

  const keyCol = cols.filter((c) => c.pk).length === 1 ? cols.find((c) => c.pk).name : 'Id'
  let row
  const notes = []
  if (conn.type === 'postgres') row = await pgdb.insertRecord(conn, table, clean)
  else {
    const rec = `/api/v2/tables/${encodeURIComponent(table)}/records`
    for (const u of used) if (u.record !== undefined) throw fail(409, 'Those files have been added to a record already. Choose them again to add them here too.')
    for (const u of used) u.record = 'a new record'
    const made = await nc(conn, rec, { method: 'POST', body: JSON.stringify(clean) }).catch((e) => { for (const u of used) u.record = undefined; throw e })
    const key = made?.[keyCol]
    // (the record is there now: a link that is refused is told, but is no reason to say that nothing was added)
    if (key !== undefined && key !== null) for (const [f, target] of Object.entries(links)) await setLink(conn, table, cols.find((c) => c.name === f), key, target).catch((e) => { notes.push(`“${fields.get(f)?.label || f}” could not be linked: ${plain(e).message}`); delete links[f] })
    row = key !== undefined && key !== null ? await nc(conn, `${rec}/${encodeURIComponent(String(key))}`).catch(() => made) : made
  }
  const created = Object.fromEntries([...Object.entries(clean), ...Object.entries(links)].map(([f, v]) => [f, brief(v)]))
  audit({ kind: 'record', who: whoName(who), role: who.role, app: found.app, block: block.title, connection: conn.name, connectionId: conn.id, table, action: 'create', key: row?.[keyCol] ?? null, created })
  live.bump(conn.id, table)
  return { row, ...(notes.length ? { notes } : {}) }
}

// ---------- available times ----------
/** Every row of a small table, only the fields named. A table too big to read whole is refused: a day could then be missed. */
const TIMES_ROWS = 20000
async function wholeTable(conn, table, fields) {
  const out = []
  for (;;) {
    const q = new URLSearchParams({ limit: '1000', offset: String(out.length), fields: fields.join(',') }), path = `api/v2/tables/${encodeURIComponent(table)}/records`
    const page = await readList(conn, path, q)
    const list = page?.list ?? []
    out.push(...list)
    if (!list.length || (page?.pageInfo?.isLastPage ?? list.length < 1000)) return out
    if (out.length >= TIMES_ROWS) throw fail(400, 'The table of blocked times is too big for this element.')
  }
}
const STEP_WAIT = 10000   // how long a workflow gets to answer
/** Tells the workflow that keeps the website's own copy of the times. What was saved stays saved whatever it answers. */
async function rebuildTimes(who, cfg, block, days) {
  if (!String(cfg.webhook ?? '').trim()) return undefined
  let sub = String(cfg.webhook).trim(), status = 0
  try { const u = new URL(sub); sub = u.pathname + u.search } catch { if (!sub.startsWith('/')) sub = '/' + sub }
  const conn = store.resolve('n8n', cfg.webhookConnectionId)
  try {
    if (!conn) throw new Error('there is no n8n connection')
    if (!/^\/webhook(-test)?\//.test(sub)) throw new Error('its address is not an n8n webhook')
    const r = await fetch(conn.url + sub, {
      method: 'POST', signal: AbortSignal.timeout(STEP_WAIT),
      headers: { 'content-type': 'application/json', ...(conn.headerName && conn.secret ? { [conn.headerName]: conn.secret } : {}) },
      body: JSON.stringify({ source: 'nocodb-app-builder', block: { id: block.id, title: block.title, type: block.type }, tableId: cfg.blocked.tableId, days, triggeredAt: nowIso() }),
    })
    status = r.status
    await r.body?.cancel()
    if (!r.ok) throw new Error(`it answered ${r.status}`)
    return { ok: true }
  } catch (e) {
    return { ok: false, message: e.name === 'TimeoutError' ? `it did not answer within ${STEP_WAIT / 1000} seconds (it may still be running)` : e instanceof TypeError ? 'it could not be reached' : e.message }
  } finally { audit({ kind: 'n8n', who: whoName(who), role: who.role, connection: conn?.name, method: 'POST', path: sub, status, note: `after a change of times in ${block.title || 'the times'}` }) }
}
// A save does not wait for that workflow: it answers with a ticket, and the page asks with it how the workflow went.
const websites = new Map() // ticket -> { who, blockId, done }
function laterWebsite(who, blockId, done) {
  const ticket = randomBytes(18).toString('base64url')
  websites.set(ticket, { who: whoName(who), blockId, done })
  setTimeout(() => websites.delete(ticket), 120000).unref()
  return { ticket }
}
/**
 * POST /api/times: blocks and opens times on some days. The element's saved settings decide the tables and the fields; the page
 * sends only days, times and a reason. A time must be one the weekly table has for that weekday, or be blocked there already.
 * If somebody changed one of the days since it was read, nothing is saved.
 */
async function saveTimes(who, body) {
  if (!['editor', 'supervisor', 'floor'].includes(who.role)) throw fail(403, 'You cannot change the times.')
  const found = await findBlock(who, Number(body?.appId), String(body?.blockId))
  if (!found || found.block.type !== 'times') throw fail(404, 'That element was not found (it may have been changed or removed).')
  const { block } = found, cfg = block.config?.times ?? {}, w = cfg.weekly ?? {}, b = cfg.blocked ?? {}
  if (who.role !== 'editor' && !listAllows(cfg.roles, who)) throw fail(403, 'You are not allowed to change the times.')
  if (!w.tableId || !w.dayField || !w.timeField || !b.tableId || !b.dateField || !b.timeField) throw fail(400, 'This element is not set up yet.')
  const days = body.days
  if (body.ticket !== undefined) {
    const t = websites.get(String(body.ticket))
    if (!t || t.who !== whoName(who) || t.blockId !== block.id) throw fail(404, 'It is not known any more how that went.')
    return { saved: 0, website: await t.done }
  }
  if (body.rebuild === true && days === undefined) {
    // "Try again" after the workflow failed: nothing is saved, and what it is told about those days is read from the table as it is now
    const dates = Array.isArray(body.dates) ? [...new Set(body.dates)].filter((d) => typeof d === 'string' && dayOf(d) === d).slice(0, 100) : [], conn = dates.length ? store.saving(b.connectionId) : undefined
    const pk = conn && (await tableColumns(conn, b.tableId)).find((c) => c.pk)?.name
    return { saved: 0, website: await oneAtATime(`website|${conn?.id}|${b.tableId}`, async () => {
    const now = pk ? blockedOf(await wholeTable(conn, b.tableId, [pk, b.dateField, b.timeField, ...(b.reasonField ? [b.reasonField] : [])]), b, pk).days : new Map()
    return rebuildTimes(who, cfg, block, dates.map((date) => ({ date, blocked: now.get(date)?.times ?? [] })))
    }) }
  }
  if (!Array.isArray(days) || !days.length || days.length > 100) throw fail(400, 'Save between 1 and 100 days at a time.')
  const texts = (v) => Array.isArray(v) && v.length <= 300 && v.every((t) => typeof t === 'string' && t.length <= 60)
  const from = new Date(Date.now() - 36 * 3600000).toISOString().slice(0, 10), to = new Date(Date.now() + 800 * 86400000).toISOString().slice(0, 10)
  const changes = days.map((d) => {
    if (!d || dayOf(d.day) !== d.day || !texts(d.times) || !texts(d.seen) || (d.reason !== undefined && (typeof d.reason !== 'string' || d.reason.length > 500))) throw fail(400, 'That change is not complete.')
    if (d.day < from || d.day > to) throw fail(400, `${d.day} cannot be changed: it is over, or too far ahead.`)
    return { day: d.day, times: splitTimes(d.times), seen: d.seen, reason: (d.reason ?? '').trim() }
  })
  if (new Set(changes.map((c) => c.day)).size !== changes.length) throw fail(400, 'Each day can be sent once.')

  const conn = store.saving(b.connectionId), weekConn = store.resolve('database', w.connectionId) // (the weekly table is only read)
  if (!conn || !weekConn) throw fail(503, 'That database connection no longer exists.')
  if (!conn.writable) throw fail(403, 'Editing is switched off for this database connection. An admin can allow it in Settings.')
  const cols = await tableColumns(conn, b.tableId), pks = cols.filter((c) => c.pk), col = (f) => cols.find((c) => c.name === f)
  if (pks.length !== 1) throw fail(400, 'The table of blocked times needs a single primary key column.')
  const dateCol = col(b.dateField), timeCol = col(b.timeField), reasonCol = b.reasonField ? col(b.reasonField) : undefined, shape = b.shape === 'time' ? 'time' : 'day', pk = pks[0].name
  if (!dateCol || !timeCol || (b.reasonField && !reasonCol)) throw fail(400, 'A field this element uses is not in the table any more.')
  if (dateCol.pk || !['Date', 'SingleLineText'].includes(dateCol.uidt)) throw fail(400, `“${b.dateField}” must be a date field.`)
  if (timeCol.pk || !['SingleLineText', 'LongText', ...(shape === 'time' ? ['SingleSelect', 'Time'] : ['MultiSelect'])].includes(timeCol.uidt)) throw fail(400, `“${b.timeField}” cannot hold ${shape === 'time' ? 'a time' : 'a day’s times'}.`)
  if (reasonCol && (reasonCol.pk || !TEXTY.includes(reasonCol.uidt))) throw fail(400, `“${b.reasonField}” must be a text field.`)

  const weekly = await wholeTable(weekConn, w.tableId, [...new Set([w.dayField, w.timeField, ...filterFields(w.filters)])])
  const pattern = patternOf(weekly.filter((x) => passes(x, w.filters)), w.dayField, w.timeField)
  return oneAtATime(`times|${conn.id}|${b.tableId}`, async () => {
    const rows = await wholeTable(conn, b.tableId, [pk, b.dateField, b.timeField, ...(reasonCol ? [b.reasonField] : [])])
    const now = blockedOf(rows, b, pk).days, join = joinerOf(rows.map((r) => r[b.timeField])), plan = []
    for (const c of changes) {
      const d = now.get(c.day)
      if (!sameTimes(c.seen, d?.times ?? [])) throw Object.assign(fail(409, `Nothing was saved: someone else has changed ${c.day} since.`), { code: 'moved' })
      const known = new Map([...(d?.times ?? []), ...pattern[weekdayOf(c.day)]].map((t) => [timeKey(t), t]))
      const odd = c.times.find((t) => !known.has(timeKey(t)))
      if (odd !== undefined) throw fail(400, `${odd} is not one of the times on ${c.day}.`)
      plan.push(...planDay({ ...c, times: c.times.map((t) => known.get(timeKey(t))), reason: reasonCol ? c.reason : '' }, d, shape))
    }
    if (!plan.length) return { saved: 0 }
    const cell = (times) => {
      if (!times.length) return TEXTY.includes(timeCol.uidt) ? '' : null
      if (['MultiSelect', 'SingleSelect'].includes(timeCol.uidt) && timeCol.options?.length) { const no = times.find((t) => !timeCol.options.includes(t)); if (no !== undefined) throw fail(400, `“${no}” is not one of the choices of “${b.timeField}”.`) }
      if (timeCol.uidt === 'Time') { const k = Number(timeKey(times[0]).slice(1)); if (!Number.isFinite(k)) throw fail(400, `“${times[0]}” is not a time.`); return `${String(Math.floor(k / 60)).padStart(2, '0')}:${String(k % 60).padStart(2, '0')}:00` }
      return timeCol.uidt === 'MultiSelect' ? times.join(',') : join(times)
    }
    const values = (x) => ({ [b.timeField]: cell(x.times), ...(reasonCol ? { [b.reasonField]: x.reason } : {}) })
    const edits = plan.filter((x) => x.was).map((x) => ({ x, v: values(x) })), adds = plan.filter((x) => !x.was).map((x) => ({ x, v: { [b.dateField]: x.day, ...values(x) } }))
    const log = (e) => audit({ kind: 'record', via: 'times', who: whoName(who), role: who.role, app: found.app, block: block.title, connection: conn.name, connectionId: conn.id, table: b.tableId, ...e })
    const wrote = new Set()
    let failed
    try {
      const rec = `/api/v2/tables/${encodeURIComponent(b.tableId)}/records`
      for (let i = 0; i < edits.length; i += 50) {
        const some = edits.slice(i, i + 50)
        if (conn.type === 'postgres') for (const { x, v } of some) await pgdb.updateRecord(conn, b.tableId, pk, x.key, v)
        else await nc(conn, rec, { method: 'PATCH', body: JSON.stringify(some.map(({ x, v }) => ({ [pk]: x.key, ...v }))) })
        for (const { x, v } of some) {
          wrote.add(x.day)
          log({ action: 'edit', key: x.key, changes: { [b.timeField]: { from: x.was.times.join(', '), to: brief(v[b.timeField]) }, ...(reasonCol && x.was.reason !== x.reason ? { [b.reasonField]: { from: x.was.reason, to: x.reason } } : {}) } })
        }
      }
      for (let i = 0; i < adds.length; i += 50) {
        const some = adds.slice(i, i + 50)
        let made = []
        if (conn.type === 'postgres') for (const { v } of some) made.push(await pgdb.insertRecord(conn, b.tableId, v))
        else made = [].concat(await nc(conn, rec, { method: 'POST', body: JSON.stringify(some.map(({ v }) => v)) }))
        some.forEach(({ x, v }, n) => { wrote.add(x.day); log({ action: 'create', key: made[n]?.[pk] ?? null, created: v }) })
      }
    } catch (e) { failed = e }
    if (!wrote.size && failed) throw failed
    live.bump(conn.id, b.tableId)
    // (one after the other, so the website never ends with older times than the table; the save itself does not wait for it)
    const told = oneAtATime(`website|${conn.id}|${b.tableId}`, () => rebuildTimes(who, cfg, block, changes.filter((c) => wrote.has(c.day)).map((c) => ({ date: c.day, blocked: c.times }))))
    const website = body.later !== true ? await told : String(cfg.webhook ?? '').trim() ? laterWebsite(who, block.id, told) : undefined
    if (failed) { log({ action: 'edit', key: null, changes: {}, note: 'only some days were saved' }); throw fail(502, `Only some of the days were saved (${[...wrote].join(', ')}). Look at the calendar and save the rest again. ${failed.message}`) }
    return { saved: changes.length, ...(website ? { website } : {}) }
  })
}

// ---------- proxy ----------
const PASS_HEADERS = ['content-type', 'content-length', 'content-disposition', 'cache-control', 'etag', 'last-modified']
/**
 * What a database or n8n sends back is handed on from the app's own address, so a page or picture in it must not be able to run as part
 * of the app (an admin's connection can point anywhere, and whoever opens the link is signed in): it is shown in a sandbox with
 * nothing allowed, and scripts are not handed on as scripts. PDFs, sound and video keep the browser's own viewer, which has no access
 * to the app. A type that isn't written plainly is not trusted: browsers read "application/pdf;, text/html" as a web page.
 */
function outsideHeaders(r) {
  const out = {}
  for (const h of PASS_HEADERS) if (r.headers.get(h)) out[h] = r.headers.get(h)
  const type = String(out['content-type'] ?? '').trim().toLowerCase().match(/^([\w.+-]+\/[\w.+-]+)(?:\s*;\s*[\w-]+=(?:"[^",]*"|[^\s;,"]+))*\s*;?$/)?.[1] ?? ''
  if (!type || /script|wasm/.test(type)) out['content-type'] = 'text/plain; charset=utf-8'
  if (type === 'application/pdf' || /^(audio|video)\//.test(type)) out['content-type'] = type
  else out['content-security-policy'] = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"
  return out
}
/** Hands a body on as it comes in. When either side breaks off, the other is let go too. */
const passOn = (r, res, ...between) => pipeline(Readable.fromWeb(r.body), ...between, res, (e) => {
  if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') log('error', 'an answer broke off half-way', { error: String(e.cause?.message ?? e.message) })
})
/** For pictures only (never documents: see outsideHeaders): what the device has already is not sent again. */
const PICTURE = /\.(png|jpe?g|gif|webp|avif|heic)$/i
const unchanged = (req, path) => {
  const has = PICTURE.test(path) ? ['if-none-match', 'if-modified-since'].filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]) : []
  return has.length ? { ...Object.fromEntries(has), 'cache-control': 'max-age=0' } : {} // (or fetch says "no-cache" by itself, and all of it is sent again)
}
/** How many seconds a device may keep a picture: a signed link until it runs out, a plain one for an hour. */
const keepFor = (path) => { const ends = /^dltemp\/[^/]+\/(\d{13})\//.exec(path)?.[1]; return ends ? Math.max(0, Math.min(86400, Math.floor((ends - Date.now()) / 1000))) : 3600 }
/** `keep`: seconds a picture may stay on the device. `gone`: other words for a 404 (see tableGone), or undefined to hand it on. `squeeze`: JSON may be compressed on its way (not for n8n, which can send an answer word by word). */
async function forward(res, target, init, squeeze, keep = 0, gone) {
  let r
  try { r = await fetch(target, { ...init, redirect: 'manual' }) } catch (e) { return json(res, 502, { error: `Upstream unreachable: ${e.message}` }) }
  if (gone && r.status === 404) {
    const words = gone(await r.clone().text().catch(() => ''))
    if (words) { r.body?.cancel().catch(() => {}); return json(res, 404, { error: words, code: 'no-table' }) }
  }
  const out = outsideHeaders(r)
  if (r.status === 304) delete out['content-type'] // (the device keeps the type it was told with the picture itself)
  // NocoDB says "ask again each time", but what is behind such an address never changes
  if (keep && (r.status === 200 || r.status === 304) && /^(?!.*max-age=[1-9])/.test(out['cache-control'] ?? '')) out['cache-control'] = `private, max-age=${keep}`
  if (r.headers.get('content-encoding')) delete out['content-length'] // it has been unpacked here: that was the packed size
  if (res.getHeader('cache-control') === 'no-store') for (const h of ['cache-control', 'etag', 'last-modified']) delete out[h] // a sensitive page's data is kept nowhere
  const gz = squeeze && (r.body || init.method === 'HEAD') && squeezed(res, out)
  res.writeHead(r.status, out)
  if (!r.body) return res.end()
  passOn(r, res, ...(gz ? [gz] : []))
}

// ---------- portal pages (your own HTML in a sandbox; calls to n8n go through here) ----------
const PORTAL_TIMEOUT_MS = Number(env.PORTAL_TIMEOUT_MS || 115000)  // workflows can be slow (reports): a little under the request timeout
const PORTAL_MAX_BODY = Number(env.PORTAL_MAX_MB || 25) * 1024 * 1024
const who_ = (who) => ((who.account ?? who.user)?.username ?? (who.role === 'editor' ? 'admin' : who.role))

/** The layout this person may see for an app: admins get any app (or its draft), everyone else only published apps they have. */
async function portalLayout(who, appId, draft) {
  const a = (await allApps(who.role === 'editor')).find((x) => x.rowId === appId)
  if (!a) return null
  if (who.role === 'editor') return draft && a.draft ? a.draft : a.layout
  return seenBy(who, [a])[0]?.layout ?? null
}

/** Which button sent this to a workflow, and for which element, for the activity log (as the page says it). */
function pressedOf(body) {
  if (!body?.length || body.length > 1e6) return {}
  try {
    const j = JSON.parse(body.toString()), text = (v) => (typeof v === 'string' && v ? v.slice(0, 80) : undefined)
    return { button: text(j?.button?.label), block: text(j?.block?.title) }
  } catch { return {} }
}

const credentialHeaders = (conn) => (conn.headerName && conn.secret ? { [conn.headerName]: conn.secret } : {})

/** The HTML of a portal page: pasted into the page settings, or fetched from the n8n webhook that serves it. */
async function portalSource(portal, who) {
  if (portal.source === 'html') return String(portal.html ?? '')
  const conn = store.resolve('n8n', portal.connectionId)
  if (!conn) throw fail(503, 'No n8n credentials are set for this page yet. Choose or add them in the page settings.')
  const raw = String(portal.path ?? '').trim().replace(/^\/+/, '')
  const mode = raw.startsWith('webhook-test/') ? 'webhook-test' : 'webhook'
  const path = normPath(raw.replace(/^webhook-test\//, ''))
  if (!path) throw fail(400, 'The address of the page is not set (for example: portal-for-managers).')
  const headers = { accept: 'text/html', ...credentialHeaders(conn), ...(portal.sendUser === false ? {} : identityHeaders(conn.secret, who_(who), who.role)) }
  let r
  try { r = await fetch(`${conn.url}/${mode}/${path}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(25000) }) }
  catch (e) { throw fail(502, `n8n did not answer (${e.name === 'TimeoutError' ? 'it timed out' : e.message}).`) }
  if (!r.ok) throw fail(502, `n8n answered ${r.status}${r.status === 404 ? '. Is the workflow active, and is the address right?' : r.status === 401 || r.status === 403 ? '. Check the credentials.' : '.'}`)
  const type = r.headers.get('content-type') || ''
  if (!/text\/html|xhtml/i.test(type)) throw fail(502, `n8n sent ${type || 'something that is not a web page'}. The workflow should respond with HTML.`)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > 10 * 1024 * 1024) throw fail(502, 'That page is over 10 MB.')
  return buf.toString('utf8')
}

/** The app's own origin for frame-ancestors. The Host header is checked first, so it can never smuggle anything into the policy. */
const appOrigin = (req) => (/^[\w.\-]+(:\d+)?$/.test(String(hostOf(req) ?? '')) ? `${secureCookie(req) ? 'https' : 'http'}://${hostOf(req)}` : "'self'")

/** GET /portal/<app>/<page> (and /portal-draft/...): the sandboxed page. .../webhook/<path> finds another portal page of the same app. */
async function servePortal(req, res, { draft, appId, rest }) {
  const note = (status, title, detail) => {
    res.setHeader('content-security-policy', portalCsp({ scripts: [] }, appOrigin(req)))
    res.removeHeader('x-frame-options') // framing is controlled by the CSP's frame-ancestors; X-Frame-Options would reject a sandboxed frame
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : messagePage(title, detail))
  }
  const who = identity(req)
  if (!who) return note(401, 'Sign in required', 'Sign in to the app, then open this page again.')
  const g = gate(req, who)
  if (g?.status === 403) return note(403, 'Studio network only', g.body.error)
  if (g?.status === 401) return note(401, 'Sign in required', 'Sign in to the app, then open this page again.')
  if (g) return note(423, 'Locked', 'Unlock the app, then open this page again.')
  const url = new URL(req.url, 'http://x')
  who.visit = visits.get(visitToken(req, url), who.sid ?? '')
  const layout = await portalLayout(who, appId, draft)
  if (!layout) return note(404, 'Not found', 'That app is not available to you.')
  if (layout.pages.some((x) => x.locked && x.id === rest)) return note(403, 'Enter your PIN again', 'This page is sensitive. Open it from the menu and enter your PIN.')
  const sub = rest.match(/^(?:.*\/)?webhook(?:-test)?\/(.+)$/)
  const want = sub ? normPath(sub[1]) : null
  const page = sub
    ? layout.pages.find((x) => x.portal && want && normPath(String(x.portal.path ?? '').replace(/^webhook-test\//, '')) === want)
    : layout.pages.find((x) => x.id === rest && x.portal)
  if (!page) return note(404, 'This page is not in the app', sub ? `Nothing in this app is set up for “/webhook/${sub[1]}” yet.` : 'That page does not exist, or you cannot open it.')
  // Opened on its own (a new tab) rather than inside the app: send them to the page in the app, where it can work.
  if (req.headers['sec-fetch-dest'] === 'document') { res.writeHead(302, { location: `/app/${appId}/${page.id}`, 'cache-control': 'no-store' }); return res.end() }
  let html
  try { html = await portalSource(page.portal, who) } catch (e) { return note(e.status || 502, 'This page could not be loaded', e.message) }
  const suffix = draft ? '-draft' : ''
  res.setHeader('content-security-policy', portalCsp(page.portal, appOrigin(req)))
  res.removeHeader('x-frame-options') // framing is controlled by the CSP's frame-ancestors; X-Frame-Options would reject a sandboxed frame
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(req.method === 'HEAD' ? undefined : injectShim(html, { api: `/portal-api${suffix}/${appId}/${page.id}`, base: `/portal${suffix}/${appId}/`, page: page.name, user: { name: who_(who), role: who.role } }))
}

/** /portal-api/<app>/<page>/webhook/<path>: a call from a portal page to n8n, with the page's credentials. */
async function portalCall(req, res, who, url, { draft, appId, pageId, mode, rest }) {
  const layout = await portalLayout(who, appId, draft)
  const page = layout?.pages.find((x) => x.id === pageId && x.portal)
  if (!page) return json(res, 404, { error: 'Page not found' })
  const portal = page.portal
  const path = normPath(rest)
  if (!path) return json(res, 400, { error: 'That workflow address is not valid.' })
  if (!callAllowed(portal, mode, path)) {
    return json(res, 403, { error: `This page is not set up to call “${path}”${mode === 'webhook-test' ? ' on the test URL' : ''}. An admin can allow it in the page settings.`, blocked: path }, { 'x-portal-blocked': encodeURIComponent(path) })
  }
  const conn = store.resolve('n8n', portal.connectionId)
  if (!conn) return json(res, 503, { error: 'No n8n credentials are set for this page yet.' })
  const hasBody = !['GET', 'HEAD'].includes(req.method)
  const headers = { ...credentialHeaders(conn), ...(portal.sendUser === false ? {} : identityHeaders(conn.secret, who_(who), who.role)) }
  if (req.headers['content-type']) headers['content-type'] = req.headers['content-type']
  if (req.headers.accept) headers.accept = req.headers.accept
  const body = hasBody ? await readBody(req, PORTAL_MAX_BODY) : undefined
  let r
  try { r = await fetch(`${conn.url}/${mode}/${path}${url.search}`, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS) }) }
  catch (e) { return json(res, 502, { error: e.name === 'TimeoutError' ? 'n8n took too long to answer.' : `n8n did not answer: ${e.message}` }) }
  if (hasBody) audit({ kind: 'portal', who: who_(who), app: layout.name, page: page.name, method: req.method, path, status: r.status })
  const out = outsideHeaders(r)
  delete out['content-length'] // the body is streamed
  res.writeHead(r.status, out)
  if (!r.body) return res.end()
  passOn(r, res)
}

// ---------- static ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.map': 'application/json',
}
const gzCache = new Map()
function serveStatic(req, res, pathname) {
  if (!existsSync(DIST)) {
    res.writeHead(200, { 'content-type': 'text/plain' })
    return res.end('API is running. The web app is not built yet: run `npm run build` (or use `npm run dev` for development).')
  }
  let file = normalize(join(DIST, decodeURIComponent(pathname)))
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end() }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html') // SPA fallback
  const type = TYPES[extname(file)] || 'application/octet-stream'
  const headers = {
    'content-type': type,
    'cache-control': file.includes(`${join(DIST, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  }
  if (/^(text|application\/(json|javascript))|svg/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    const st = statSync(file)
    const hit = gzCache.get(file)
    let body
    if (hit && hit.mtime === st.mtimeMs) body = hit.body
    else { body = gzipSync(readFileSync(file)); gzCache.set(file, { mtime: st.mtimeMs, body }) }
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding', 'content-length': body.length })
    return res.end(body)
  }
  res.writeHead(200, headers)
  createReadStream(file).pipe(res)
}

// ---------- unlocking, and people's own account ----------
const MAX_UNLOCK_TRIES = 5
/** On the lock screen that takes anybody's PIN who uses the PC: two tries, then a last one for a person they name. */
const QUICK_TRIES = 3
/** Does this passkey answer belong to this person, and is it good? Returns the new counter, or undefined. */
function ownPasskey(req, account, challengeId, credential, requireUV = false) {
  const ch = challenges.take(challengeId, 'login') // used up whatever happens next
  const k = (account.passkeys ?? []).find((x) => x.id === credential?.id)
  if (!ch || !k || (credential.userHandle && credential.userHandle !== account.webauthnId)) return undefined
  try {
    const n = verifyAssertion(credential, { challenge: ch.challenge, ...rpOf(req), publicKey: k.publicKey, alg: k.alg, signCount: k.signCount, requireUV })
    users.touchPasskey(account.username, k.id, n)
    return n
  } catch { return undefined }
}

/**
 * POST /api/unlock { pin } | { password } | { challengeId, credential }. The shared admin password unlocks with itself; a person
 * with their PIN, their password or one of their own passkeys. Five wrong tries in a row end the session (sign in again).
 */
/** Without Google: is this really the person who is signed in? By PIN (floor staff), password or passkey. { method, ok }, or { error } when that way is not theirs. */
function proveIt(req, who, b, { person = false } = {}) {
  const a = who.account
  if (b.challengeId !== undefined || b.credential !== undefined) {
    if (!a) return { error: 'Use the admin password.' }
    if (!security.get().passkeys) return { error: 'Passkeys are switched off. Use your PIN or password.' }
    return { method: 'passkey', ok: ownPasskey(req, a, b.challengeId, b.credential, person) !== undefined }
  }
  if (b.pin !== undefined) {
    if (!a?.pinHash || a.role !== 'floor') return { error: 'There is no PIN for this account. Use the password.' }
    return { method: 'pin', ok: users.verifyPin(a.username, String(b.pin)) }
  }
  if (b.password === undefined) return { error: 'Enter your PIN or password.' }
  const pw = String(b.password)
  return { method: 'password', ok: a ? !!users.verify(a.username, pw) : who.kind === 'shared' ? !!EDITOR_PASSWORD && same(pw, EDITOR_PASSWORD) : !!VIEWER_PASSWORD && same(pw, VIEWER_PASSWORD) }
}
const WRONG_SECRET = { pin: 'That PIN is not right.', password: 'That password is not right.', passkey: 'That passkey was not accepted.' }

/**
 * POST /api/sensitive/open { appId, pageId, pin | password | passkey }: the person enters their own PIN to visit a sensitive page.
 * Answers with the visit's token and the app as they see it while there. /keep: still on the page. /leave: gone from it.
 * Wrong tries count together with those on the lock screen: five in a row and they are signed out.
 */
async function sensitiveRoutes(req, res, who, p) {
  const sid = who.sid ?? ''
  if (p === '/api/sensitive/keep') return visits.get(visitToken(req), sid) ? json(res, 200, { ok: true }) : json(res, 403, VISIT_OVER, { 'x-visit-over': '1' })
  const b = await readObj(req)
  if (p === '/api/sensitive/leave') { visits.close(b.visit, sid); return json(res, 200, { ok: true }) }
  if (p !== '/api/sensitive/open') return json(res, 404, { error: 'Not found' })
  const apps = await allApps(true), appId = Number(b.appId), pageId = String(b.pageId ?? '')
  // the page has to be one they can see at all; for an admin it may be in the draft
  const a = (who.role === 'editor' ? apps : seenBy({ ...who, visit: undefined }, apps)).find((x) => x.rowId === appId)
  const has = (l) => l?.pages?.find((x) => x?.id === pageId && (x.locked || pageAsks(l, x)))
  const page = has(a?.layout) ?? (who.role === 'editor' ? has(a?.draft) : undefined)
  if (!page) return json(res, 404, { error: 'That page was not found, or it does not ask for a PIN any more. Load the app again.' })
  const name = whoName(who), ip = clientIp(req), about = { who: name, role: who.role, ip, app: a.layout.name, page: page.name }
  if (who.kind !== 'open') {
    let method = 'pin', ok = false, error = 'That is not your PIN.'
    // A PC several people use: a colleague may have seen the PIN, so it is their password that opens a locked page.
    const strict = wantsPassword(who, pcId(req)), own = who.account?.username
    if (strict && b.pin !== undefined) return json(res, 400, { error: 'Other people use this PC too, so type your password.', code: 'password', attemptsLeft: MAX_UNLOCK_TRIES - sessions.fails(sid) })
    if (b.password !== undefined && own && throttled('sens:' + own)) return tooMany(ip, res)
    if (google && b.password !== undefined) {
      if (!who.account.lockHash) return json(res, 400, { error: 'You have no password yet. Enter your PIN.', code: 'pin' })
      method = 'password'; ok = users.lockPasswordOk(own, b.password); error = WRONG_SECRET.password
    } else if (google) {
      const pin = String(b.pin ?? '')
      if (!/^\d{4}$/.test(pin)) return json(res, 400, { error: 'Enter your PIN: 4 numbers.' })
      if (pinProblem(pin)) return json(res, 401, { error, attemptsLeft: MAX_UNLOCK_TRIES - sessions.fails(sid) }) // nobody's: a key held down
      // Only their own counts: a colleague's PIN on the same Google account is as wrong as any other, and is not told apart.
      const r = await tryPin(req, res, who.account.email, pin, { who: name, role: who.role, check: async () => { const u = await users.byEmailPin(who.account.email, pin); return u?.username === who.account.username ? u : undefined } })
      if (!r) return
      ok = !!r.u
    } else {
      const r = proveIt(req, who, b, { person: true }) // a passkey must check the person (face, finger, code), not just that the device is there
      if (r.error) return json(res, 400, { error: r.error })
      method = r.method; ok = r.ok; error = WRONG_SECRET[method]
    }
    if (!identity(req) || sessions.isEnded(sid)) return json(res, 401, { error: 'Sign in again.', signedOut: true }) // signed out while this waited its turn
    if (!ok) {
      if (method === 'password' && own) failed('sens:' + own) // unlocking with the PIN in between does not start the count again
      if (!google && who.account) failed('u:' + who.account.username) // slows password guessing for that account
      const n = sessions.fail(sid)
      const last = n >= MAX_UNLOCK_TRIES
      audit({ kind: 'sensitive-failed', action: last ? 'ended' : 'wrong', method, ...about })
      if (!last) return json(res, 401, { error, attemptsLeft: MAX_UNLOCK_TRIES - n })
      sessions.end(sid); visits.closeAll(sid)
      return json(res, 401, { error: 'Too many wrong tries. Sign in again.', signedOut: true }, { 'set-cookie': cookieHeader(req, '', 0) })
    }
    if (lockState(who) !== 'ok') return json(res, 423, { error: 'Locked', locked: true }) // locked while this waited: the right PIN here must not unlock it
    if (method !== 'pin') notePc(pcId(req), who, { proved: true }) // it is them: if nobody else uses this PC, their PIN will do next time
    sessions.unlock(sid) // the wrong tries before it are forgotten, and it counts as using the screen
    audit({ kind: 'sensitive', action: 'open', method, ...about })
  }
  const visit = visits.open(sid, appId, pageId)
  const seen = who.role === 'editor' ? undefined : seenBy({ ...who, visit: { appId, pageId } }, apps).find((x) => x.rowId === appId)?.layout
  return json(res, 200, { visit, ...(seen ? { layout: forScreen(who, seen) } : {}) }, { 'cache-control': 'no-store' })
}

async function unlock(req, res, who) {
  if (who.kind === 'open') return json(res, 200, { ok: true })
  // The limit here is this screen's own 5 tries (then it is signed out). The address and account limits are not checked: on
  // the studio's shared address one person's typos, or a stranger guessing the password elsewhere, must not stop an unlock.
  const ip = clientIp(req), a = who.account, ukey = a ? 'u:' + a.username : undefined
  const b = await readObj(req)
  if (b.quick === true && b.pin !== undefined) return quickTurn(who.sid, () => json(res, 429, { error: 'Busy. Try again in a moment.' }), () => unlockQuick(req, res, who, String(b.pin), typeof b.as === 'string' ? b.as : undefined))
  if (google) return unlockWithPin(req, res, who, String(b.pin ?? ''))
  const r = proveIt(req, who, b)
  if (r.error) return json(res, 400, { error: r.error })
  const { method, ok } = r

  const name = whoName(who)
  if (ok) {
    sessions.unlock(who.sid)
    audit({ kind: 'unlock', who: name, role: who.role, ip, method })
    notePc(pcId(req), who, { proved: method !== 'pin' })
    return json(res, 200, { ok: true, saved: await freshKey(who) })
  }
  if (ukey) failed(ukey) // still slows password guessing for that account
  const n = sessions.fail(who.sid)
  if (n >= MAX_UNLOCK_TRIES) {
    sessions.end(who.sid)
    audit({ kind: 'unlock-ended', who: name, role: who.role, ip, method, reason: `${n} wrong tries` })
    return json(res, 401, { error: 'Too many wrong tries. Sign in again.', signedOut: true }, { 'set-cookie': cookieHeader(req, '', 0) })
  }
  audit({ kind: 'unlock-failed', who: name, role: who.role, ip, method })
  return json(res, 401, { error: WRONG_SECRET[method], attemptsLeft: MAX_UNLOCK_TRIES - n })
}

/** Their key for saved copies, or nothing when the apps can't be read quickly: signing in and unlocking never wait for a slow database. */
async function freshKey(who) {
  if (!who?.account) return undefined
  let t
  try { return await Promise.race([allApps().then((apps) => savedKey(who, apps), () => undefined), new Promise((r) => { t = setTimeout(r, 500) })]) } finally { clearTimeout(t) }
}
/**
 * One PIN at a time per screen, looked at and counted before the next: a script sending hundreds at once gets three tries like anyone.
 * A queue nobody types by hand is refused without looking.
 */
const quickTurns = new Map()
async function quickTurn(sid, busy, fn) {
  const line = quickTurns.get(sid) ?? { n: 0, last: Promise.resolve() }
  if (line.n >= 5) return busy()
  line.n++; quickTurns.set(sid, line)
  const mine = line.last.then(fn)
  line.last = mine.catch(() => {})
  try { return await mine } finally { if (--line.n === 0) quickTurns.delete(sid) }
}
/**
 * POST /api/unlock { pin, quick: true, as? }: a locked PC takes the PIN of anyone who used it in the last month (and, with Google, of
 * anyone on the same Google account, as before). Their own carries on where they were; someone else's signs that person in instead.
 * Two wrong ones, and the third counts only for the person named in `as`; three, and it is the normal sign-in again.
 * (Screens loaded before this existed never send `quick`, and keep the rules they were made for.)
 */
async function unlockQuick(req, res, who, pin, as) {
  const ip = clientIp(req), a = who.account, name = whoName(who), id = pcId(req)
  if (!identity(req) || sessions.isEnded(who.sid)) return json(res, 401, { error: 'Sign in again.', signedOut: true })   // ended by the one before it in the queue
  const left = () => QUICK_TRIES - sessions.quickFails(who.sid)
  if (google ? !/^\d{4}$/.test(pin) : !/^\d{4,8}$/.test(pin)) return json(res, 400, { error: 'Enter your PIN: 4 numbers.' })
  if (left() <= 1 && !as) return json(res, 400, { error: 'Say who is signing in first.', attemptsLeft: Math.max(1, left()), lastTry: true })
  const nobody = 'That PIN doesn’t belong to anyone on this PC.'
  if (pinProblem(pin) && (google || pin.length === 4)) return json(res, 401, { error: nobody, attemptsLeft: Math.max(1, left()), ...(left() <= 1 ? { lastTry: true } : {}) }) // nobody's: a key held down
  const mine = a && (!as || as === a.username) && (google || a.role === 'floor') ? [{ name: a.username, pv: a.pv }] : []
  const others = pcPeople(id, ip).filter(({ u, pin: may }) => may && u.username !== a?.username && (!as || u.username === as) && (google || !users.pinLocked(u.username))).map(({ p }) => p)
  // A PIN is short, so wrong ones are counted for the whole Google account, or without Google for this PC, over a day (pinguard.mjs):
  // else someone could try two of a colleague's, open the screen with their own, and go on for ever.
  const look = async () => await users.whosePin(mine, pin) ?? await users.whosePin(others, pin)
    ?? (google && a ? await users.byEmailPin(a.email, pin).then((u) => (u && (!as || u.username === as) ? u : undefined)) : undefined)
  let u
  if (google) {
    const r = await tryPin(req, res, a.email, pin, { who: name, role: who.role, check: look })
    if (!r) return
    u = r.u
  } else {
    u = await users.whosePin(mine, pin)   // their own always works, however many wrong ones others typed
    if (!u) {
      const r = await pinGuard.run('pc:' + (id || who.sid), look)
      if (r.busy) return json(res, 429, { error: 'Busy. Try again in a moment.' })
      if (r.wait) { noteOnce('pc ' + id, { kind: 'login-blocked', who: name, role: who.role, ip, method: 'pin', reason: 'too many wrong PINs on this PC' }); if (!mine.length) return json(res, 429, { error: `Too many wrong PINs on this PC. Try again in ${waitWords(pinGuard.wait('pc:' + (id || who.sid)))}, or sign in the normal way.` }) }
      u = r.found
    }
  }
  if (!identity(req) || sessions.isEnded(who.sid)) return json(res, 401, { error: 'Sign in again.', signedOut: true }) // signed out while this waited its turn
  if (left() <= 1 && !as) return json(res, 400, { error: 'Say who is signing in first.', attemptsLeft: 1, lastTry: true }) // another wrong one landed meanwhile
  if (u && u.username === a?.username) {
    sessions.unlock(who.sid); users.pinWorked(u.username, pin); notePc(id, who)
    audit({ kind: 'unlock', who: name, role: who.role, ip, method: 'pin' })
    return json(res, 200, { ok: true, user: u.username, saved: await freshKey(who) })
  }
  if (u) {
    if (!allowedHere({ role: u.role === 'admin' ? 'editor' : u.role, kind: 'user', account: u }, ip)) {
      audit({ kind: 'login-blocked', who: u.username, role: u.role, ip, method: 'pin', reason: 'not on the studio network' })
      return json(res, 403, { error: 'That person’s account can only be used on the studio network.', attemptsLeft: left() })
    }
    users.pinWorked(u.username, pin); notePc(id, who, { use: false })
    sessions.end(who.sid); visits.closeAll(who.sid)
    audit({ kind: 'logout', who: name, role: who.role, reason: 'someone else took over the screen with their PIN' })
    const as2 = google ? personSession(u) : { sess: { k: 'user', u: u.username, pv: u.pv }, role: u.role, account: u, method: 'pin' }
    return signIn(req, res, { ...as2, ip, quick: true, extra: { ok: true, switched: true } })
  }
  const n = sessions.failQuick(who.sid)
  if (n >= QUICK_TRIES) {
    sessions.end(who.sid)
    audit({ kind: 'unlock-ended', who: name, role: who.role, ip, method: 'pin', reason: `${n} wrong tries` })
    return json(res, 401, { error: 'Too many wrong tries. Sign in the normal way.', signedOut: true }, { 'set-cookie': cookieHeader(req, '', 0) })
  }
  audit({ kind: 'unlock-failed', who: name, role: who.role, ip, method: 'pin' })
  return json(res, 401, { error: nobody, attemptsLeft: QUICK_TRIES - n, ...(n >= QUICK_TRIES - 1 ? { lastTry: true } : {}) })
}

/**
 * Unlocking with Google sign-in on: a PIN, whoever's it is on this Google account. Their own carries on where they were; someone
 * else's signs that person in instead (a shared tablet changing hands). Wrong ones count with the wrong ones typed at sign-in.
 */
async function unlockWithPin(req, res, who, pin) {
  const ip = clientIp(req), a = who.account, name = whoName(who)
  if (!/^\d{4}$/.test(pin)) return json(res, 400, { error: 'Enter your PIN: 4 numbers.' })
  if (pinProblem(pin)) return json(res, 401, { error: wrongPin(a.email), attemptsLeft: MAX_UNLOCK_TRIES - sessions.fails(who.sid) })
  const r = await tryPin(req, res, a.email, pin, { who: name, role: who.role })
  if (!r) return
  if (!identity(req) || sessions.isEnded(who.sid)) return json(res, 401, { error: 'Sign in again.', signedOut: true }) // signed out while this waited its turn
  const u = r.u
  if (u?.username === a.username) {
    sessions.unlock(who.sid)
    audit({ kind: 'unlock', who: name, role: who.role, ip, method: 'pin' })
    return json(res, 200, { ok: true, user: a.username })
  }
  if (u) {
    if (!allowedHere({ role: u.role === 'admin' ? 'editor' : u.role, kind: 'user', account: u }, ip)) {
      audit({ kind: 'login-blocked', who: u.username, role: u.role, ip, method: 'google and PIN', reason: 'not on the studio network' })
      return json(res, 403, { error: 'That person’s account can only be used on the studio network.' })
    }
    sessions.end(who.sid)
    audit({ kind: 'logout', who: name, role: who.role, reason: 'someone else took over the screen with their PIN' })
    return signIn(req, res, { ...personSession(u), ip, extra: { ok: true, switched: true } })
  }
  const n = sessions.fail(who.sid)
  if (n >= MAX_UNLOCK_TRIES) {
    sessions.end(who.sid)
    audit({ kind: 'unlock-ended', who: name, role: who.role, ip, method: 'pin', reason: `${n} wrong tries` })
    return json(res, 401, { error: 'Too many wrong tries. Sign in again.', signedOut: true }, { 'set-cookie': cookieHeader(req, '', 0) })
  }
  audit({ kind: 'unlock-failed', who: name, role: who.role, ip, method: 'pin' })
  return json(res, 401, { error: wrongPin(a.email), attemptsLeft: MAX_UNLOCK_TRIES - n })
}

const NO_ACCOUNT = "The shared admin password has no account of its own. Add yourself under People as an Admin to use a PIN and passkeys."
const pinsTaken = new Map()
/** /api/me...: a person's own name, PIN, password and passkeys. */
async function myAccount(req, res, who, p) {
  const a = who.account
  if (!a) return json(res, 400, { error: NO_ACCOUNT })
  const me = a.username, role = who.role, ip = clientIp(req), ukey = 'u:' + me
  const m = req.method
  const passkeysOff = () => json(res, 404, { error: 'Passkeys are switched off. An admin can switch them on in Settings > Security.' })
  /** Runs a change that needs the current password, counting a wrong one as a wrong try (like signing in). */
  const withPassword = (fn) => {
    if (throttled(ip) || throttled(ukey)) return { blocked: true }
    try { return { out: fn() } } catch (e) { if (e.wrongPassword) { failed(ip); failed(ukey) } throw e }
  }

  if (google) {
    // names, Google accounts and PINs are the super admin's to change; only someone who shares their Google account with nobody may
    // choose their own PIN (being told "that one is taken" would hand them a colleague's)
    const mayPin = isSuperAdmin(who) || users.sharingCount(a.email) === 1
    if (p === '/api/me' && m === 'GET') return json(res, 200, { ...users.pub(a), canChangePin: mayPin, canChangeName: isSuperAdmin(who) })
    if (p === '/api/me/pin' && m === 'POST') {
      if (!mayPin) return json(res, 403, { error: 'You share this Google account, so only the super admin can change your PIN.' })
      const b = await readObj(req)
      const r = await tryPin(req, res, a.email, '', { who: me, role, check: async () => { const u = await users.byEmailPin(a.email, b.currentPin); return u?.username === me && u } })
      if (!r) return
      if (!r.u) {
        audit({ kind: 'unlock-failed', who: me, role, ip: clientIp(req), method: 'pin', reason: 'wrong current PIN while changing it' })
        return json(res, 400, { error: 'Your current PIN is not right.' })
      }
      if (!identity(req) || sessions.isEnded(who.sid)) return json(res, 401, { error: 'Sign in again.' })
      const pv = users.setOwnGooglePin(me, b.pin)
      audit({ kind: 'pin', action: 'changed own PIN', who: me, role, target: me })
      return json(res, 200, { ...users.pub(users.get(me)), canChangePin: mayPin, canChangeName: isSuperAdmin(who) }, { 'set-cookie': cookieHeader(req, makeSession({ k: 'user', u: me, pv, ...googleClaims(a), sid: who.sid }), SESSION_DAYS * 86400) })
    }
    // their password for locked pages on a PC several people use: the first one needs their PIN, a new one the old one
    if (p === '/api/me/lock-password' && m === 'POST') {
      const b = await readObj(req)
      if (a.lockHash) {
        if (throttled('sens:' + me)) return tooMany(ip, res)
        if (!users.lockPasswordOk(me, b.current)) { failed('sens:' + me); audit({ kind: 'unlock-failed', who: me, role, ip, method: 'password', reason: 'wrong current password while changing it' }); return json(res, 400, { error: 'Your current password is not right.' }) }
      } else {
        const r = await tryPin(req, res, a.email, '', { who: me, role, check: async () => { const u = await users.byEmailPin(a.email, b.current); return u?.username === me && u } })
        if (!r) return
        if (!r.u) { audit({ kind: 'unlock-failed', who: me, role, ip, method: 'pin', reason: 'wrong PIN while choosing a password' }); return json(res, 400, { error: 'Your PIN is not right.' }) }
      }
      if (!identity(req) || sessions.isEnded(who.sid)) return json(res, 401, { error: 'Sign in again.' })
      const out = users.setLockPassword(me, b.password)
      audit({ kind: 'user', action: a.lockHash ? 'change own password for locked pages' : 'choose own password for locked pages', who: me, role, target: me, detail: { passwordChanged: true } })
      return json(res, 200, { ...out, canChangePin: mayPin, canChangeName: isSuperAdmin(who) })
    }
    if (p !== '/api/me' || m !== 'PUT') return json(res, 404, { error: 'Not used with Google sign-in.' })
    if (!isSuperAdmin(who)) return json(res, 403, SUPER_ONLY)
  }
  if (p === '/api/me' && m === 'GET') return json(res, 200, users.pub(a))
  if (p === '/api/me' && m === 'PUT') {
    const b = await readObj(req)
    const out = users.setDisplayName(me, b.displayName)
    audit({ kind: 'user', action: 'change own name', who: me, role, target: me, detail: { displayName: out.displayName } })
    return json(res, 200, google ? { ...out, canChangePin: true, canChangeName: true } : out) // (with Google only the super admin gets here)
  }
  if (p === '/api/me/pin' && m === 'POST') {
    const b = await readObj(req)
    // "someone has that one" gives a PIN away (not whose), so only a few of those a day
    if ((pinsTaken.get(me) ?? []).filter((t) => Date.now() - t < 86400000).length >= 3) return json(res, 429, { error: 'You tried several PINs that are in use. Ask an admin to set your PIN, or try again tomorrow.' })
    let r
    try { r = withPassword(() => users.setOwnPin(me, b.currentPassword, b.pin)) } catch (e) {
      if (e.pinTaken) { pinsTaken.set(me, [...(pinsTaken.get(me) ?? []).slice(-5), Date.now()]); audit({ kind: 'pin', action: 'chose a PIN that is in use', who: me, role, target: me }) }
      throw e
    }
    if (r.blocked) return tooMany(ip, res)
    audit({ kind: 'pin', action: a.pinHash ? 'changed own PIN' : 'set own PIN', who: me, role, target: me })
    return json(res, 200, r.out)
  }
  if (p === '/api/me/password' && m === 'POST') {
    const b = await readObj(req)
    const r = withPassword(() => users.setOwnPassword(me, b.currentPassword, b.password))
    if (r.blocked) return tooMany(ip, res)
    audit({ kind: 'user', action: 'change own password', who: me, role, target: me, detail: { passwordChanged: true } })
    notePc(pcId(req), { kind: 'user', account: users.get(me) }, { proved: true })
    // Every other device is signed out (the password version changed); this one gets a fresh cookie with the same sid.
    return json(res, 200, { ok: true }, { 'set-cookie': cookieHeader(req, makeSession({ k: 'user', u: me, pv: r.out, sid: who.sid }), SESSION_DAYS * 86400) })
  }
  if (p === '/api/me/passkeys/options' && m === 'POST') {
    if (!security.get().passkeys) return passkeysOff()
    if (!rateOk(passkeyAsks, ip, 30, 300000)) return json(res, 429, { error: 'Too many passkey requests. Try again in a few minutes.' })
    // A passkey is a lasting way in (from anywhere): someone at an unlocked screen must not add their own without the password.
    const b = await readObj(req)
    const r = withPassword(() => { if (!users.verify(me, b.currentPassword)) throw Object.assign(new Error('Your current password is not right.'), { status: 400, wrongPassword: true }) })
    if (r.blocked) return tooMany(ip, res)
    const userId = users.webauthnIdFor(me)
    const { challengeId, challenge } = challenges.issue({ purpose: 'register', username: me })
    return json(res, 200, { challengeId, publicKey: {
      challenge, rp: { id: rpOf(req).rpId, name: 'App Builder' }, user: { id: userId, name: me, displayName: a.displayName || me },
      pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: (a.passkeys ?? []).map((k) => ({ type: 'public-key', id: k.id })),
      timeout: 60000, attestation: 'none',
    } })
  }
  if (p === '/api/me/passkeys' && m === 'POST') {
    if (!security.get().passkeys) return passkeysOff()
    const b = await readObj(req)
    const ch = challenges.take(b.challengeId, 'register')
    if (!ch || ch.username !== me) return json(res, 400, { error: 'That took too long. Try adding the passkey again.' })
    const v = verifyRegistration(b.credential, { challenge: ch.challenge, ...rpOf(req), requireUV: true })
    const out = users.addPasskey(me, { ...v, name: b.name, transports: b.credential?.transports })
    audit({ kind: 'passkey', action: 'added', who: me, role, target: me, detail: { name: out.passkeys.find((k) => k.id === v.id)?.name } })
    return json(res, 200, out)
  }
  const pk = p.match(/^\/api\/me\/passkeys\/([^/]+)$/)
  if (pk && m === 'PUT') return json(res, 200, users.renamePasskey(me, decodeURIComponent(pk[1]), (await readObj(req)).name))
  if (pk && m === 'DELETE') {
    const name = users.removePasskey(me, decodeURIComponent(pk[1]))
    audit({ kind: 'passkey', action: 'removed', who: me, role, target: me, detail: { name } })
    return json(res, 200, users.pub(users.get(me)))
  }
  return json(res, 404, { error: 'Not found' })
}

/** What a Settings > Security save changed, for the activity log. */
function securityChanges(before, after) {
  const out = {}
  const show = (n) => (n.label ? `${n.label} (${n.address})` : n.address)
  const key = (n) => `${n.label}|${n.address}`
  const was = new Set(before.networks.map(key)), now = new Set(after.networks.map(key))
  const added = after.networks.filter((n) => !was.has(key(n))).map(show), removed = before.networks.filter((n) => !now.has(key(n))).map(show)
  if (added.length) out.networksAdded = added
  if (removed.length) out.networksRemoved = removed
  for (const part of ['where', 'lockMinutes']) {
    const diff = {}
    for (const r of Object.keys(after[part])) if (before[part][r] !== after[part][r]) diff[r] = `${before[part][r]} → ${after[part][r]}`
    if (Object.keys(diff).length) out[part] = diff
  }
  if (before.passkeys !== after.passkeys) out.passkeys = after.passkeys
  return out
}

// ---------- routes ----------
// Pictures may come from anywhere over https (logos, picture elements); fonts from Google Fonts (app themes); everything else only from here.
const CSP = "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; connect-src 'self'; font-src 'self' data: https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
const server = createServer(async (req, res) => {
  const t0 = Date.now()
  let url
  try { url = new URL(req.url, 'http://x') } catch { res.writeHead(400); return res.end() }
  const p = url.pathname
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('content-security-policy', CSP)
  res.setHeader('permissions-policy', 'camera=(self), microphone=(), geolocation=()') // the camera: taking a picture straight into a picture field
  if (secureCookie(req)) res.setHeader('strict-transport-security', 'max-age=31536000')
  if (p !== '/healthz' && p !== '/readyz') {
    res.on('finish', () => log('info', 'req', { m: req.method, p: p.replace(/^(\/api\/[a-z]+).*/, '$1'), s: res.statusCode, ms: Date.now() - t0, ip: clientIp(req) }))
  }
  try {
    if (p === '/healthz') return json(res, 200, { ok: true })
    if (p === '/readyz') {
      try { mkdirSync(DATA_DIR, { recursive: true }); accessSync(DATA_DIR, constants.W_OK); return json(res, 200, { ok: true, uptime: Math.round(process.uptime()) }) }
      catch { return json(res, 503, { ok: false, error: 'Data folder is not writable' }) }
    }

    if (p === '/api/session' && req.method === 'GET') { const a = await sessionAnswer(req); return json(res, 200, a.body, a.headers) }
    if (p.startsWith('/auth/google/')) return await googleRoutes(req, res, p, url)
    if (google && req.method === 'POST' && ['/api/google/pin', '/api/google/setup', '/api/google/unblock'].includes(p)) {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      return await (p === '/api/google/pin' ? googlePin : p === '/api/google/setup' ? googleSetup : googleUnblock)(req, res)
    }
    // with Google sign-in on, every other way in is shut (GOOGLE_LOGIN=off on the server opens them again)
    if (google && ['/api/login', '/api/passkey/options', '/api/passkey/login', '/api/pin-people', '/api/pin-login'].includes(p)) return json(res, 403, { error: 'Sign in with Google.', code: 'google' })
    if (p === '/api/login' && req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      const ip = clientIp(req)
      const { username = '', password = '' } = await readObj(req)
      const ukey = 'u:' + String(username).trim().toLowerCase() // also limit per account, so spreading guesses over many IPs doesn't help
      if (throttled(ip) || (String(username).trim() && throttled(ukey))) return tooMany(ip, res)
      let sess, role, name, account
      if (String(username).trim()) {
        const u = users.verify(username, password)
        if (u) { sess = { k: 'user', u: u.username, pv: u.pv }; role = u.role === 'admin' ? 'editor' : u.role; name = u.username; account = u }
      } else {
        role = EDITOR_PASSWORD && same(password, EDITOR_PASSWORD) ? 'editor' : VIEWER_PASSWORD && same(password, VIEWER_PASSWORD) ? 'viewer' : undefined
        if (role) sess = { k: role }
      }
      if (!sess) {
        failed(ip); if (String(username).trim()) failed(ukey)
        // Name the account only if it exists: a mistyped name could really be someone's password.
        const account = String(username).trim() ? users.get(username) : undefined
        audit({ kind: 'login-failed', who: account?.username, ip, reason: account ? (account.disabled ? 'account is disabled' : 'wrong password') : String(username).trim() ? 'no such account' : 'wrong admin password' })
        log('warn', 'login failed', { ip, user: account?.username })
        return json(res, 401, { error: String(username).trim() ? 'Wrong username or password' : 'Wrong password' }) }
      return signIn(req, res, { sess, role, account, ip, method: 'password' })
    }
    if (p === '/api/logout' && req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      const was = identity(req), live = !!was && !sessions.isEnded(was.sid)   // (a copy of a cookie that was signed out before says nothing about this PC)
      if (was && !isOpen()) { audit({ kind: 'logout', who: whoName(was), role: was.role }); sessions.end(was.sid) } // a kept copy of the cookie is no good now
      const how = await readObj(req), leaving = how.switch !== true || !googleStep(req)
      // (keep: someone else ended it from the lock screen, so whoever locked it did not sign out)
      // (noted first: with a new PIN or password of their own since they signed in, they are still one of its people)
      if (live && was.kind === 'user') { notePc(pcId(req), was); if (leaving && how.keep !== true) pcs.out(pcId(req), was.account.username) }
      // { switch: true }: only the person goes; the Google account stays, so the next one just types their PIN
      const step = googleStep(req)
      if (!google || (step && !leaving)) return json(res, 200, { ok: true }, { 'set-cookie': cookieHeader(req, '', 0) })
      if (step) sessions.end(step.sid)
      return json(res, 200, { ok: true }, { 'set-cookie': [cookieHeader(req, '', 0), setCookie(req, STEP_COOKIE, '', 0)] })
    }

    // ---- passkeys: sign in without a password (the browser and the phone or laptop do the work) ----
    if (p === '/api/passkey/options' && req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      if (!security.get().passkeys) return json(res, 404, { error: 'Passkeys are switched off.' })
      if (!rateOk(passkeyAsks, clientIp(req), 30, 300000)) return json(res, 429, { error: 'Too many passkey requests. Try again in a few minutes.' })
      const { challengeId, challenge } = challenges.issue({ purpose: 'login' })
      return json(res, 200, { challengeId, publicKey: { challenge, rpId: rpOf(req).rpId, timeout: 60000, userVerification: 'required' } })
    }
    if (p === '/api/passkey/login' && req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      if (!security.get().passkeys) return json(res, 404, { error: 'Passkeys are switched off.' })
      const ip = clientIp(req)
      if (throttled(ip)) return tooMany(ip, res)
      const { challengeId, credential } = await readObj(req)
      const ch = challenges.take(challengeId, 'login') // used up whatever happens next
      const u = users.findByCredential(credential?.id)
      const ukey = u ? 'u:' + u.username : undefined
      if (ukey && throttled(ukey)) return tooMany(ip, res)
      const k = u?.passkeys?.find((x) => x.id === credential.id)
      let reason, signCount
      if (!ch) reason = 'passkey request ran out of time or was already used'
      else if (!u || !k) reason = 'unknown passkey'
      else if (credential.userHandle && credential.userHandle !== u.webauthnId) reason = 'passkey does not belong to that account'
      else {
        try { signCount = verifyAssertion(credential, { challenge: ch.challenge, ...rpOf(req), publicKey: k.publicKey, alg: k.alg, signCount: k.signCount, requireUV: true }) } catch (e) { reason = e.message }
        if (!reason && u.disabled) reason = 'account is disabled'
      }
      if (reason) {
        failed(ip); if (ukey) failed(ukey)
        audit({ kind: 'login-failed', who: u?.username, ip, method: 'passkey', reason })
        log('warn', 'passkey login failed', { ip, user: u?.username })
        return json(res, 401, { error: ch ? 'That passkey was not accepted.' : 'That took too long. Try again.' })
      }
      users.touchPasskey(u.username, k.id, signCount)
      return signIn(req, res, { sess: { k: 'user', u: u.username, pv: u.pv }, role: u.role === 'admin' ? 'editor' : u.role, account: u, ip, method: 'passkey' })
    }

    // ---- floor staff sign in with their name and PIN, but only on the studio network (a shared tablet at the studio) ----
    // The names are only given out there too. Anywhere else, and before any studio network is set, this does not exist.
    if (p === '/api/pin-people' && req.method === 'GET') {
      if (!pinSignInHere(clientIp(req))) return json(res, 404, { error: 'Not here' })
      return json(res, 200, users.pinPeople())
    }
    if (p === '/api/pin-login' && req.method === 'POST') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })
      const ip = clientIp(req)
      if (!pinSignInHere(ip)) { audit({ kind: 'login-blocked', ip, method: 'pin', reason: 'PIN sign-in off the studio network' }); return json(res, 403, { error: 'PIN sign-in only works on the studio network.', code: 'network' }) }
      const { username = '', pin = '' } = await readObj(req)
      // wrong PINs count apart from wrong passwords, so a PIN lockout still leaves the password working
      const uname = String(username).trim().toLowerCase(), ukey = 'pinu:' + uname
      // Limits: per person (10 wrong in 5 minutes), per address and person, and a looser one for the whole address (the studio's
      // tablets all share one address, so one person's typos must not stop everyone). After 10 wrong PINs in a row, PIN sign-in
      // stops for that person until they sign in with their password or an admin gives them a new PIN.
      if (users.pinLocked(uname)) {
        audit({ kind: 'login-failed', who: uname, ip, method: 'pin', reason: 'PIN sign-in is locked after too many wrong PINs' })
        return json(res, 403, { error: 'Too many wrong PINs. Sign in with your password this time, or ask an admin for a new PIN.', code: 'pin-locked' })
      }
      if (throttled(ukey) || throttled(`pin:${ip}|${uname}`) || throttled('pin:' + ip, 40)) return tooMany(ip, res)
      const ok = users.verifyPin(uname, String(pin)) // floor staff, enabled, with this PIN
      const u = ok ? users.get(uname) : undefined
      if (!u) {
        failed(ukey); failed(`pin:${ip}|${uname}`); failed('pin:' + ip)
        const account = users.get(uname)
        const n = account?.role === 'floor' && account.pinHash ? users.pinFailed(uname) : 0
        audit({ kind: 'login-failed', who: account?.username, ip, method: 'pin', reason: !account ? 'no such account' : account.disabled ? 'account is disabled' : account.role !== 'floor' ? 'PIN sign-in is for floor staff only' : !account.pinHash ? 'no PIN set' : `wrong PIN (${n} in a row)` })
        log('warn', 'pin login failed', { ip, user: account?.username })
        return json(res, 401, { error: 'Wrong PIN' })
      }
      users.pinWorked(u.username, pin)
      return signIn(req, res, { sess: { k: 'user', u: u.username, pv: u.pv }, role: u.role, account: u, ip, method: 'pin' })
    }

    // ---- portal pages: your own HTML, shown in a sandbox (they check the sign-in themselves) ----
    const pm = p.match(/^\/portal(-draft)?\/(\d+)\/(.+)$/)
    if (pm && (req.method === 'GET' || req.method === 'HEAD')) return await servePortal(req, res, { draft: !!pm[1], appId: Number(pm[2]), rest: pm[3] })

    const needsAuth = p.startsWith('/api/') || p.startsWith('/nocodb/') || p.startsWith('/n8n/') || p.startsWith('/portal-api')
    if (needsAuth) {
      const who = identity(req)
      const role = who?.role
      if (!role) return json(res, 401, { error: 'Sign in required' })
      // On EVERY request: the studio network (so leaving it cuts an open screen off), then the lock. Unlocking and locking
      // are the only things a locked screen may do.
      const g = gate(req, who, { lockedOk: p === '/api/unlock' || p === '/api/lock' })
      if (g?.status === 423) visits.closeAll(who.sid) // locked by time: sensitive pages are closed too
      if (g) return json(res, g.status, g.body, g.clear ? { 'set-cookie': cookieHeader(req, '', 0) } : {})
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return json(res, 403, { error: 'Bad origin' })

      // ---- sensitive pages: a visit opened with their PIN ----
      if (p.startsWith('/api/sensitive/') && req.method === 'POST') return await sensitiveRoutes(req, res, who, p)
      const visit = visitToken(req, p === '/api/live' ? url : undefined)
      if (visit && !['/api/activity', '/api/lock', '/api/unlock', '/api/session'].includes(p)) {
        who.visit = visits.get(visit, who.sid ?? '')
        if (!who.visit) return json(res, 403, VISIT_OVER, { 'x-visit-over': '1' })
        res.setHeader('cache-control', 'no-store')
      }
      who.draft = { 0: false, 1: true }[req.headers['x-app-draft']]

      // ---- the screen lock ----
      if (p === '/api/activity' && req.method === 'POST') { sessions.touch(who.sid); return json(res, 200, { ok: true, lockMinutes: lockMinutesOf(who) }) }
      if (p === '/api/lock' && req.method === 'POST') { if (who.kind !== 'open') { sessions.lock(who.sid); visits.closeAll(who.sid) } return json(res, 200, { ok: true }) }
      if (p === '/api/unlock' && req.method === 'POST') return await unlock(req, res, who)

      // ---- my account: name, PIN, password, passkeys (people with an account of their own) ----
      if (p === '/api/me' || p.startsWith('/api/me/')) return await myAccount(req, res, who, p)

      // ---- sign-in security (Settings > Security): editors only ----
      if (p === '/api/security') {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        const ip = clientIp(req)
        if (req.method === 'GET') return json(res, 200, { settings: security.get(), yourAddress: ip, onStudioNetwork: security.onStudioNetwork(ip), trustProxy: TRUST_PROXY, behindProxy: !!req.headers['x-forwarded-for'] })
        if (req.method === 'PUT') {
          if (!managesPeople(who)) return json(res, 403, SUPER_ONLY)
          const b = await readObj(req)
          const next = security.preview(b)
          // A named admin must not save themself out (the shared admin password always gets in, so it needs no check).
          if (who.account && !security.allowedWith(next, { policyRole: policyRole(who), account: who.account, shared: false }, ip)) return json(res, 400, { error: 'This would lock you out: add the address you are on now first.' })
          const before = security.get(), saved = security.save(b)
          audit({ kind: 'security', action: 'change security settings', who: whoName(who), role, detail: securityChanges(before, saved) })
          return json(res, 200, saved)
        }
        return json(res, 404, { error: 'Not found' })
      }

      // Names and base IDs of the connections (no addresses or secrets), for the builder's pickers.
      if (p === '/api/config') {
        return json(res, 200, { connections: store.publicList().map((c) => ({ id: c.id, type: c.type, name: c.name, baseId: c.baseId, ...(c.bases && c.bases.length > 1 ? { bases: c.bases } : {}), isDefault: c.isDefault, writable: c.writable, ...(c.was.length ? { was: c.was } : {}) })) })
      }

      // ---- users (Settings): editors only ----
      if (p.startsWith('/api/users')) {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        if (p === '/api/users' && req.method === 'GET') return json(res, 200, google ? users.list().map((u) => ({ ...u, pinLocked: !!u.email && pinGuard.wait(u.email) > 0, ...(u.role === 'admin' && google.isSuper(u.email) ? { superAdmin: true } : {}) })) : users.list())
        if (!managesPeople(who)) return json(res, 403, SUPER_ONLY)
        if (p === '/api/users' && req.method === 'POST') {
          if (!EDITOR_PASSWORD) return json(res, 400, { error: 'Set EDITOR_PASSWORD on the server before adding users, otherwise you would be locked out.' })
          const b = await readObj(req)
          const user = users.create(b)
          const detail = { role: user.role, apps: user.apps }
          if (user.email) detail.email = user.email
          if (user.displayName) detail.displayName = user.displayName
          if (user.anywhere) detail.anywhere = true
          if (user.hasPin) detail.pinSet = true // never the PIN itself
          audit({ kind: 'user', action: 'add person', who: whoName(who), role, target: user.username, detail })
          return json(res, 200, { ok: true, user })
        }
        const m = p.match(/^\/api\/users\/([^/]+)$/)
        const self = m && who.account && decodeURIComponent(m[1]).trim().toLowerCase() === who.account.username
        const selfNo = (what) => json(res, 400, { error: `You can't ${what} your own account while you are signed in with it.` })
        if (m && req.method === 'PUT') {
          const b = await readObj(req), target = decodeURIComponent(m[1])
          if (self && b.disabled === true) return selfNo('disable')
          // taking away your own "anywhere" exception while you are outside the studio would cut you off at once
          if (self && b.anywhere === false && !security.allowedFrom({ policyRole: 'admin', account: { ...who.account, anywhere: false }, shared: false }, clientIp(req))) return json(res, 400, { error: 'This would lock you out: you are not on the studio network now.' })
          if (self && b.role !== undefined && b.role !== 'admin') return selfNo('take Admin away from')
          if (google && self && b.email !== undefined && b.email !== who.account.email) return selfNo('change the Google account of')
          const was = users.get(target)
          const user = users.update(target, b)
          const changed = {}
          if (b.role !== undefined) changed.role = b.role
          if (b.apps !== undefined) changed.apps = b.apps
          if (b.disabled !== undefined) changed.disabled = !!b.disabled
          if (b.anywhere !== undefined) changed.anywhere = !!b.anywhere
          if (b.displayName !== undefined) changed.displayName = user.displayName
          if (b.email !== undefined && user.email !== was?.email) changed.email = user.email ?? 'none'
          if (b.clearPinTries === true && user.email) { pinGuard.clear(user.email); changed.wrongPinsForgiven = true }
          if (google && b.resetGoogle === true) changed.googleAccountReset = true
          if (b.resetLockPassword === true && was?.lockHash) changed.passwordForLockedPagesRemoved = true
          if (b.password) changed.passwordChanged = true // never the password itself
          if (typeof b.pin === 'string' && b.pin) changed.pinChanged = true // nor the PIN
          if (b.pin === null) changed.pinCleared = true
          if (b.signOutEverywhere === true) changed.signedOutEverywhere = true
          if (Object.keys(changed).length) audit({ kind: 'user', action: 'change person', who: whoName(who), role, target: user.username, detail: changed })
          // ("name", not "passkey": the log hides values under keys that look like passwords)
          if (b.removePasskey !== undefined) audit({ kind: 'passkey', action: 'removed', who: whoName(who), role, target: user.username, detail: { name: was?.passkeys?.find((k) => k.id === b.removePasskey)?.name } })
          // An admin who resets their own password here stays signed in on this device (everywhere else is signed out).
          const keep = self && (b.password || (google && b.pin)) && !b.signOutEverywhere ? { 'set-cookie': cookieHeader(req, makeSession({ k: 'user', u: user.username, pv: users.get(user.username).pv, ...(google ? googleClaims(user) : {}), sid: who.sid }), SESSION_DAYS * 86400) } : {}
          if (keep['set-cookie']) notePc(pcId(req), { kind: 'user', account: users.get(user.username) })   // still at this PC, with the new password
          return json(res, 200, { ok: true, user }, keep)
        }
        if (m && req.method === 'DELETE') {
          const target = decodeURIComponent(m[1])
          if (self) return selfNo('remove')
          users.remove(target)
          const cleaned = await forgetPerson(target)   // their name comes off every list, so a new person with the same username inherits nothing
          audit({ kind: 'user', action: 'remove person', who: whoName(who), role, target: target.toLowerCase(), ...(cleaned ? { detail: { removedFromApps: cleaned } } : {}) })
          return json(res, 200, { ok: true })
        }
        return json(res, 404, { error: 'Not found' })
      }

      // ---- where apps are saved (Settings): editors only ----
      if (p.startsWith('/api/storage')) {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        const count = async (mode) => { try { return (await (await backend(mode)).list()).length } catch { return null } }
        if (p === '/api/storage' && req.method === 'GET') {
          const db = store.real('database')
          return json(res, 200, { mode: storageMode(), database: db ? { id: db.id, name: db.name, type: db.type } : null, counts: { file: await count('file'), database: db ? await count('database') : null } })
        }
        if (p === '/api/storage' && req.method === 'PUT') {
          const { mode } = await readJson(req)
          if (!['file', 'database'].includes(mode)) return json(res, 400, { error: 'Choose file or database.' })
          if (mode === 'database') primary()
          store.setSetting('storage', mode); dropAppsCache()
          audit({ kind: 'storage', action: 'change where apps are saved', who: whoName(who), role, detail: { mode } })
          return json(res, 200, { ok: true })
        }
        if (p === '/api/storage/copy' && req.method === 'POST') {
          const { from, to } = await readJson(req)
          if (!['file', 'database'].includes(from) || !['file', 'database'].includes(to) || from === to) return json(res, 400, { error: 'Choose two different places.' })
          const src = await backend(from), dst = await backend(to)
          let n = 0
          for (const r of await src.list()) {
            let name = 'App'
            try { name = String(JSON.parse(String(r.layout)).name || 'App') } catch { continue }
            await dst.insert(name, String(r.layout)); n++
          }
          dropAppsCache()
          return json(res, 200, { copied: n })
        }
        return json(res, 404, { error: 'Not found' })
      }

      // ---- activity log (Settings): editors only ----
      if (p === '/api/audit' && req.method === 'GET') {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        const g = url.searchParams.get('group') ?? ''
        const csv = url.searchParams.get('format') === 'csv'
        const q = {
          limit: csv ? 5000 : Math.min(500, Number(url.searchParams.get('limit')) || 100),
          kinds: KIND_GROUPS[g], who: url.searchParams.get('who') ?? '', q: url.searchParams.get('q') ?? '',
          before: url.searchParams.get('before') || undefined, since: url.searchParams.get('since') || undefined,
        }
        const out = activity.read(q)
        if (!csv) return json(res, 200, out)
        audit({ kind: 'audit-export', who: whoName(who), role, detail: { rows: out.entries.length, group: g || 'everything' } })
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="activity-log.csv"', 'cache-control': 'no-store' })
        return res.end('\uFEFF' + toCsv(out.entries))
      }

      // ---- connections (Settings): editors only ----
      if (p.startsWith('/api/connections')) {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        if (p === '/api/connections' && req.method === 'GET') return json(res, 200, store.publicList())
        if (p === '/api/connections' && req.method === 'POST') {
          const b = await readJson(req)
          const id = store.create(b)
          audit({ kind: 'connection', action: 'add connection', who: whoName(who), role, target: id, detail: { name: b.name, type: b.type } })
          return json(res, 200, { id })
        }
        if (p === '/api/connections/test' && req.method === 'POST') return json(res, 200, await probe(await readJson(req)))
        const ht = p.match(/^\/api\/connections\/([\w-]+)\/history-test$/)
        if (ht && req.method === 'POST') return json(res, 200, await testNocoHistory(ht[1]))
        const di = p.match(/^\/api\/connections\/([\w-]+)\/direct(\/check)?$/)
        if (di) { // read a NocoDB connection's data straight from Postgres
          const [, asked, check] = di, noco = store.real('database', asked), id = noco?.id
          if (noco?.type !== 'nocodb') return json(res, 404, { error: 'That NocoDB connection no longer exists.' })
          const known = () => names.get(id)
          const state = async (report) => {
            const d = store.direct(id), k = known()
            if (d.on) await repairDirect(id)
            const inUse = !!store.resolve('database', id)?.noco && !shutOut.has(id)
            return { ...d, inUse, at: (k ?? known())?.at ?? null, report: report ?? k?.report ?? null, reads: reads.report(id) }
          }
          if (!check && req.method === 'GET') return json(res, 200, await state())
          const b = await readJson(req)
          if (check && req.method === 'POST') {
            const d = store.direct(id)
            if (d.on && d.pg !== b.pg) return json(res, 409, { error: 'This connection is already read from another Postgres connection. Switch that off first.' })
            return json(res, 200, await checkDirect(id, String(b.pg ?? '')))
          }
          if (!check && req.method === 'PUT') {
            if (typeof b.on !== 'boolean') return json(res, 400, { error: 'Say whether to switch it on or off.' })
            const d = store.direct(id); let report
            if (b.on) {
              if (d.on && d.pg !== b.pg) return json(res, 409, { error: 'This connection is already read from another Postgres connection. Switch that off first.' })
              const last = known() // (`checked`: the check the person has just seen the result of. It takes a while with many tables, so it is not made twice)
              report = b.checked && last?.pg === b.pg && last.report?.checked === b.checked && b.checked > Date.now() - 10 * 60000 && store.real('database', b.pg)?.type === 'postgres' ? last.report : await checkDirect(id, String(b.pg ?? ''), true)
              if (report.wrong) return json(res, 409, { error: `Not switched on. ${report.wrong}`, report })
            }
            store.setDirect(id, { pg: b.on ? String(b.pg) : d.pg, on: b.on }); forgetTables()
            audit({ kind: 'connection', action: b.on ? 'read straight from Postgres' : 'read through NocoDB again', who: whoName(who), role, target: id, detail: { name: noco.name } })
            return json(res, 200, await state(report))
          }
          return json(res, 405, { error: 'Not allowed' })
        }
        if (p === '/api/connections/old') { // ids that saved apps brought from another server, and what is used for them here
          if (req.method === 'GET') return json(res, 200, store.unknownIds(idsUsed(await allApps(true))))
          if (req.method !== 'PUT') return json(res, 405, { error: 'Not allowed' })
          const b = await readJson(req), from = String(b.id ?? ''), to = String(b.to ?? '')
          store.setAlias(from, to); forgetTables()
          audit({ kind: 'connection', action: to ? 'use for an old connection' : 'stop using for an old connection', who: whoName(who), role, target: from, detail: to ? { name: store.publicList().find((c) => c.id === to)?.name } : {} })
          return json(res, 200, { ok: true })
        }
        const m = p.match(/^\/api\/connections\/([\w-]+)(\/default)?$/)
        if (m) {
          const [, id, isDefault] = m
          const nameOf = () => store.publicList().find((c) => c.id === id)?.name
          if (isDefault && req.method === 'POST') { store.setDefault(id); layoutTableIds.clear(); dropAppsCache(); audit({ kind: 'connection', action: 'make default', who: whoName(who), role, target: id, detail: { name: nameOf() } }); return json(res, 200, { ok: true }) }
          if (!isDefault && req.method === 'PUT') {
            const b = await readJson(req)
            store.update(id, b); pgdb.dropPools(id); forgetTables()
            audit({ kind: 'connection', action: 'change connection', who: whoName(who), role, target: id, detail: { name: nameOf(), writable: b.writable, credentialsChanged: Object.keys(b).some((k) => /secret|token|pass/i.test(k) && b[k]) || undefined } })
            return json(res, 200, { ok: true })
          }
          if (!isDefault && req.method === 'DELETE') { const name = nameOf(); store.remove(id); reads.forget(id); pgdb.dropPools(id); forgetTables(); audit({ kind: 'connection', action: 'remove connection', who: whoName(who), role, target: id, detail: { name } }); return json(res, 200, { ok: true }) }
        }
        return json(res, 404, { error: 'Not found' })
      }

      // Portal pages: calls from a page's HTML to n8n, and the editor's "find the workflows this page calls".
      const pa = p.match(/^\/portal-api(-draft)?\/(\d+)\/([\w-]+)\/(webhook|webhook-test)\/(.+)$/)
      if (pa) return await portalCall(req, res, who, url, { draft: !!pa[1], appId: Number(pa[2]), pageId: pa[3], mode: pa[4], rest: pa[5] })
      if (p === '/api/portal/scan' && req.method === 'POST') {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        const b = await readJson(req)
        const html = await portalSource({ source: b.source, html: b.html, connectionId: b.connectionId, path: b.path, sendUser: false }, who)
        return json(res, 200, { bytes: Buffer.byteLength(html), ...scanHtml(html) })
      }

      // Edit one record (see "editing records" above for the rules).
      if (p === '/api/live' && req.method === 'GET') return openLive(req, res, who, url)
      if (p === '/api/records/history' && req.method === 'GET') return json(res, 200, await recordHistory(who, url.searchParams))
      if (p === '/api/records/linked' && req.method === 'POST') return json(res, 200, await linkedRecords(who, await readJson(req)))
      if (p === '/api/records/link-options' && req.method === 'GET') return json(res, 200, await linkOptions(who, url.searchParams))
      if (p === '/api/records/upload' && req.method === 'POST') {
        const body = await readJson(req)
        try { return json(res, 200, await uploadFiles(who, body)) }
        catch (e) {
          if (e.status === 403) audit({ kind: 'denied', action: 'upload', who: whoName(who), role, app: (await findBlock(who, Number(body?.appId), String(body?.blockId)).catch(() => undefined))?.app, detail: { block: body?.blockId, field: body?.field }, error: e.message })
          throw e
        }
      }
      if (p === '/api/related/action' && req.method === 'POST') return json(res, 200, await runListAction(who, await readJson(req)).catch((e) => { throw plain(e) }))
      if (p === '/api/times' && req.method === 'POST') return json(res, 200, await saveTimes(who, await readJson(req)).catch((e) => { throw plain(e) }))
      if (p === '/api/records/undo' && req.method === 'POST') return json(res, 200, await undoRecord(who, await readJson(req)).catch((e) => { throw plain(e) }))
      const press = { '/api/records/action': runRecordAction, '/api/records/duplicate': runDuplicate, '/api/records/duplicate/plan': duplicatePlan, '/api/records/copy': runCopy }[p]
      if (press && req.method === 'POST') {
        const body = await readJson(req)
        try { return json(res, 200, await press(who, body)) }
        catch (e) {
          if (e.status === 403) audit({ kind: 'denied', action: 'button', who: whoName(who), role, app: (await findBlock(who, Number(body?.appId), String(body?.blockId)).catch(() => undefined))?.app, detail: { block: body?.blockId, button: body?.buttonId }, error: e.message })
          throw plain(e)
        }
      }
      if (p === '/api/records' && (req.method === 'PATCH' || req.method === 'POST')) {
        const body = await readJson(req), action = req.method === 'PATCH' ? 'edit' : 'create'
        try { return json(res, 200, await (action === 'edit' ? editRecord : createRecord)(who, body)) }
        catch (e) {
          // A refused attempt is worth a line too: someone tried something they are not allowed to do.
          if (e.status === 403) audit({ kind: 'denied', action, who: whoName(who), role, app: (await findBlock(who, Number(body?.appId), String(body?.blockId)).catch(() => undefined))?.app, detail: { block: body?.blockId, fields: Object.keys(body?.changes ?? body?.values ?? {}).slice(0, 20) }, error: e.message })
          throw plain(e)
        }
      }

      if (p === '/api/apps') {
        if (req.method === 'GET') {
          const apps = await allApps(role === 'editor')
          if (role === 'editor') return json(res, 200, apps)
          // People only learn their own name from the lists, never who else is on them or the app's own list.
          // The charts' field map keeps only the tables their visible charts read. Sensitive parts are closed until their PIN.
          return json(res, 200, seenBy(who, apps).map((a) => ({ ...a, layout: forScreen(who, a.layout) })))
        }
        if (req.method === 'PUT') {
          if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
          const b = await readJson(req)
          const saved = await saveApp(b)
          dropAppsCache()
          audit({ kind: 'app', action: { draft: 'save draft', discard: 'discard draft' }[b.mode] ?? 'publish', who: whoName(who), role, app: String(saved.layout?.name ?? b.layout?.name ?? 'App'), target: String(saved.rowId) })
          return json(res, 200, saved)
        }
      }
      const del = p.match(/^\/api\/apps\/(\d+)$/)
      if (del && req.method === 'DELETE') {
        if (role !== 'editor') return json(res, 403, { error: 'Editors only' })
        const gone = (await allApps(true)).find((a) => a.rowId === Number(del[1]))
        await deleteApp(Number(del[1]))
        dropAppsCache()
        audit({ kind: 'app', action: 'delete app', who: whoName(who), role, app: gone?.layout?.name, target: del[1] })
        return json(res, 200, { ok: true })
      }

      // NocoDB: read-only through the proxy. /nocodb/<path> uses the default connection, /nocodb/@<id>/<path> a specific one.
      if (p.startsWith('/nocodb/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Read-only' })
        const m = p.match(/^\/nocodb\/(?:@([\w-]+)\/)?(.*)$/)
        // a page whose picture links have run out, or that never had them, asks for new ones: NocoDB answers that itself (same access rules)
        const links = url.searchParams.get('pictures') === 'fresh'
        if (links) url.searchParams.delete('pictures') // (anything else is handed on letter for letter)
        const file = /^(download|dltemp)\//.test(m[2])
        let keep = file && PICTURE.test(m[2]) // may the device keep this picture for a while? (never a document)
        let conn = store.resolve('database', m[1])
        if (conn?.noco && file) conn = conn.noco // pictures are still NocoDB's to give
        if (!conn) return json(res, 503, { error: m[1] ? 'That database connection no longer exists.' : 'No database connection yet. An editor can add one in Settings.' })
        const apps = who.role === 'editor' ? [] : await allApps()
        let search = url.searchParams // (what is asked: less than that below, for some)
        if (who.role !== 'editor' && heldToPages(who, apps)) {
          // Supervisors and floor staff may only read the tables used on pages they can see (plus picture downloads).
          const mt = m[2].match(/^api\/v2\/(?:meta\/)?tables\/([^/?]+)/)
          if (mt) {
            const readable = tablesOf(seenBy(who, apps))
            if (!readable.has(`${conn.id}|${decodeURIComponent(mt[1])}`)) return json(res, 403, { error: 'You do not have access to that data.' })
            // a link field's records (popup chips, related lists): only their names when the table it leads to is not readable here.
            // Judged as NocoDB reads the path (decoded, any case); any other path with a "links" part is refused.
            const lp = linkPath(m[2])
            // NocoDB can be asked for more of the linked records than their names (nested[Customer][fields]=...). The app never does,
            // and the table they are in may not be readable here, so that part of a question is left out. ([nested][Customer] is read the same way.)
            for (const k of [...url.searchParams.keys()]) if (/^[\s[\]]*nested/i.test(k)) url.searchParams.delete(k)
            if (lp.bad || (lp.mentionsLinks && !lp.links)) return json(res, 403, { error: 'Not allowed.' })
            if (lp.links && (conn.noco || conn.type !== 'postgres')) {
              if (!readable.has(`${conn.id}|${lp.links.table}`)) return json(res, 403, { error: 'You do not have access to that data.' })
              if (conn.noco) await upToDate(conn).catch((e) => { viaNoco(conn, e); conn = conn.noco; passed(res, who, e) }) // (who may read what is judged by the fields as they are now)
              const find = async (c) => (await columnsFor(c, lp.links.table)).find((x) => x.id === lp.links.col), col = await find(conn) ?? (conn.noco && await find(conn.noco))
              if (!col?.linkTo) return json(res, 403, { error: 'Not a link field.' })
              if (!readable.has(`${conn.id}|${col.linkTo}`)) {
                search = namesOnly(url.search, await columnsFor(conn, col.linkTo)) // (whoever answers is asked this and nothing else)
              }
            }
          } else if (!file) return json(res, 403, { error: 'Not allowed.' })
        }
        if (file) { // a picture of a table that sensitive parts show is not kept on the device, whoever looks at it
          const parts = m[2].split('/').map((x) => { try { return decodeURIComponent(x) } catch { return x } })
          const open = publishedOnly(who.role === 'editor' ? await allApps() : apps), named = tablesOf(open.filter((a) => appAsks(a.layout))), free = tablesOf(open.map((a) => ({ ...a, layout: lockLayout(a.layout) })))
          keep &&= !named.size // (an address does not always say which table it is from: with locked pages about, it is asked for each time)
          if (parts.some((t) => named.has(`${conn.id}|${t}`) && !free.has(`${conn.id}|${t}`))) res.setHeader('cache-control', 'no-store')
        }
        if (links && conn.noco) conn = conn.noco
        if (conn.noco) { // straight from Postgres when that gives exactly NocoDB's answer; anything else NocoDB answers itself, as it always did
          let out
          try { conn = await upToDate(conn); out = await pgdb.handleApi({ ...conn, sign: signPictures(conn.noco) }, m[2], search) } catch (e) {
            if (e.stale) askAgain(conn, e)
            viaNoco(conn, e); passed(res, who, e)
            conn = conn.noco
          }
          if (out) { reads.postgres(conn.id); res.setHeader('x-read-from', 'postgres'); return json(res, 200, out) }
        } else if (conn.type === 'postgres') return json(res, 200, await pgdb.handleApi(conn, m[2], search))
        if (who.role === 'editor' && Date.now() - (metaMemo.get(`${conn.id}|${conn.url}|${m[2]}`)?.at ?? 0) > 1000) metaMemo.delete(`${conn.id}|${conn.url}|${m[2]}`) // (somebody building sees a field added in NocoDB at once)
        const told = !url.search && /^api\/v2\/meta\/tables\/[\w-]+$/.test(m[2]) && await tableMeta(conn, m[2]).catch(() => undefined) // (when that fails, NocoDB's own words are handed on below)
        if (told) return json(res, 200, told)
        return forward(res, conn.url + '/' + m[2] + (search === url.searchParams ? url.search : `?${search}`), { method: req.method, headers: { 'xc-token': conn.secret, ...(file && unchanged(req, m[2])) } }, true, keep ? keepFor(m[2]) : 0, (text) => tableGone(text, who.role, conn))
      }

      // n8n: only webhook calls and the health check, nothing else on your n8n. /n8n/@<id>/... picks an instance.
      if (p.startsWith('/n8n/')) {
        const m = p.match(/^\/n8n\/(?:@([\w-]+)\/)?(.*)$/)
        const sub = '/' + m[2]
        const conn = store.resolve('n8n', m[1])
        if (!conn) return json(res, 503, { error: m[1] ? 'That n8n connection no longer exists.' : 'No n8n connection yet. An editor can add one in Settings.' })
        const headers = conn.headerName && conn.secret ? { [conn.headerName]: conn.secret } : {}
        const hook = sub.startsWith('/webhook/') || sub.startsWith('/webhook-test/') || sub.startsWith('/webhook-waiting/')
        if (sub === '/healthz' && req.method === 'GET') return forward(res, conn.url + sub, { method: 'GET', headers })
        if (!hook) return json(res, 403, { error: 'Only n8n webhook URLs can be called' })
        if (who.role !== 'editor' && hookClosed(who, await allApps(), sub)) return json(res, 403, VISIT_OVER)
        const hasBody = !['GET', 'HEAD'].includes(req.method)
        const body = hasBody ? await readBody(req) : undefined
        // (also when nobody waited for the answer: the page was closed, say)
        res.on('close', () => audit({ kind: 'n8n', who: whoName(who), role, connection: conn.name, method: req.method, path: sub, status: res.headersSent ? res.statusCode : 0, ...pressedOf(body) }))
        return forward(res, conn.url + sub + url.search, {
          method: req.method,
          headers: { 'content-type': req.headers['content-type'] || 'application/json', ...headers },
          body,
        })
      }
      return json(res, 404, { error: 'Not found' })
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end() }
    serveStatic(req, res, p)
  } catch (e) {
    const gone = e.status && tableGone(e.message, identity(req)?.role)
    if (gone) { if (!res.headersSent) json(res, 404, { error: gone, code: 'no-table' }); else res.end(); return }
    const status = e.status || 500
    if (status >= 500 && !e.status) log('error', 'unhandled', { p, error: e.message, stack: String(e.stack).split('\n').slice(0, 4).join(' | ') })
    if (!res.headersSent) json(res, status, { error: e.status ? e.message : 'Server error', ...(e.status === 409 && e.row ? { row: e.row } : {}), ...(e.status === 409 && e.code === 'moved' ? { code: e.code } : {}) }) // internal details stay in the log
    else res.end()
  }
})

server.requestTimeout = 120000
server.headersTimeout = 20000
server.keepAliveTimeout = 65000 // longer than typical proxy idle timeouts
process.on('unhandledRejection', (e) => log('error', 'unhandledRejection', { error: String(e?.message ?? e) }))
process.on('uncaughtException', (e) => { log('error', 'uncaughtException', { error: e.message }); process.exit(1) })
let stopping = false
function shutdown(sig) {
  if (stopping) return
  stopping = true
  log('info', 'shutting down', { sig })
  live.closeAll()
  for (const r of liveOpen) { try { r.end() } catch { /* gone */ } }
  server.close(async () => { try { await pgdb.dropPools?.() } catch {} process.exit(0) })
  server.closeIdleConnections?.()
  setTimeout(() => process.exit(0), 10000).unref()
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(sig))

server.listen(PORT, () => {
  const c = store.publicList()
  const n = (t) => c.filter((x) => x.type === t).length
  console.log(`App server on http://localhost:${PORT}  ·  login: ${isOpen() ? 'OFF (open access)' : 'on'}  ·  users: ${users.count()}  ·  NocoDB: ${n('nocodb')}  ·  Postgres: ${n('postgres')}  ·  n8n: ${n('n8n')}  ·  apps saved: ${storageMode()}  ·  data: ${DATA_DIR}`)
})
