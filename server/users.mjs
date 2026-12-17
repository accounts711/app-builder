// People who can sign in to the apps, managed by an admin in Settings. Stored in <DATA_DIR>/users.json.
// Passwords and PINs are hashed (scrypt, each with its own salt) and never leave the server. Passkeys keep only their public key.
// Roles: 'admin' (does everything the shared admin password does, under their own name), 'supervisor', 'floor' (floor staff).
// Older files (no PIN, no passkeys, no display name) read as they are: every new field is optional.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'

/** Wrong PINs in a row before PIN sign-in stops for that person (their password, or a new PIN from an admin, starts it again). */
export const PIN_SIGNIN_TRIES = 10
export const ROLES = ['admin', 'supervisor', 'floor']
export const MAX_PASSKEYS = 20
/** New or changed passwords: admins need a longer one, as an admin account can change everything. Old ones keep working. */
export const minPassword = (role) => (role === 'admin' ? 8 : 6)

const httpError = (status, message) => Object.assign(new Error(message), { status })
/** 400, not 401: a wrong current password must not look like being signed out. Marked so the server can count it as a wrong try. */
const wrongPassword = () => Object.assign(httpError(400, 'Your current password is not right.'), { wrongPassword: true })

/** Why this PIN can't be used, or '' if it is fine. 4 to 8 digits; not one digit repeated; not a straight run (1234, 98765). */
export function pinProblem(pin) {
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return 'A PIN is 4 to 8 digits.'
  if (/^(\d)\1+$/.test(pin)) return 'Choose a PIN that is not the same digit over and over.'
  const steps = new Set([...pin].slice(1).map((d, i) => Number(d) - Number(pin[i])))
  if (steps.size === 1 && (steps.has(1) || steps.has(-1))) return 'Choose a PIN that is not a straight run like 1234.'
  return ''
}

export function createUsers({ dataDir }) {
  const file = join(dataDir, 'users.json')

  const read = () => {
    try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return { version: 1, users: [] } }
  }
  const write = (data) => {
    mkdirSync(dataDir, { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
  }
  const hash = (pw, salt) => scryptSync(pw, salt, 32)
  const norm = (u) => String(u ?? '').trim().toLowerCase()
  const now = () => new Date().toISOString()
  const newPv = () => randomBytes(6).toString('hex')

  /** Browser-safe view (no hashes, no keys). */
  const pub = (u) => ({
    username: u.username, displayName: u.displayName ?? '', role: u.role, apps: u.apps, disabled: !!u.disabled, anywhere: !!u.anywhere,
    hasPin: !!u.pinHash, pinSetAt: u.pinSetAt, pinLocked: (Number(u.pinFails) || 0) >= PIN_SIGNIN_TRIES,
    passkeys: (u.passkeys ?? []).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })),
    createdAt: u.createdAt, lastLogin: u.lastLogin, lastLoginIp: u.lastLoginIp,
  })

  const cleanName = (v, max, what) => {
    if (v === undefined || v === null) return ''
    if (typeof v !== 'string') throw httpError(400, `${what} must be text.`)
    const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim()
    if (s.length > max) throw httpError(400, `${what} can be at most ${max} characters.`)
    return s
  }
  const checkPassword = (password, role) => {
    if (typeof password !== 'string' || password.length < minPassword(role)) throw httpError(400, `Password must be at least ${minPassword(role)} characters${role === 'admin' ? ' for an admin' : ''}.`)
    if (password.length > 200) throw httpError(400, 'That password is too long.')
  }
  const checkPin = (pin) => { const p = pinProblem(pin); if (p) throw httpError(400, p) }
  const setPassword = (u, password) => {
    const salt = randomBytes(16)
    u.salt = salt.toString('base64'); u.hash = hash(password, salt).toString('base64')
    u.pv = newPv() // signs the person out everywhere
  }
  const setPin = (u, pin) => {
    if (pin === null) { delete u.pinSalt; delete u.pinHash; delete u.pinSetAt; return }
    const salt = randomBytes(16)
    u.pinSalt = salt.toString('base64'); u.pinHash = hash(pin, salt).toString('base64'); u.pinSetAt = now()
    delete u.pinFails // a new PIN starts with a clean slate
  }

  function checkFields(b, { creating, role }) {
    if (creating && !/^[a-z0-9][a-z0-9._@-]{1,39}$/.test(b.username)) throw httpError(400, 'Username: 2 to 40 letters, numbers, dots, dashes or underscores.')
    if (b.role !== undefined && !ROLES.includes(b.role)) throw httpError(400, 'Role must be admin, supervisor or floor staff.')
    if (creating || (b.password !== undefined && b.password !== '')) checkPassword(b.password, role)
    if (b.pin !== undefined && b.pin !== null && b.pin !== '') { // '' means "no change"
      if (role !== 'floor') throw httpError(400, 'Only floor staff have a PIN. Supervisors and admins use their password or a passkey.')
      checkPin(b.pin)
    }
    if (b.apps !== undefined && b.apps !== 'all' && !(Array.isArray(b.apps) && b.apps.every((n) => Number.isInteger(n)))) throw httpError(400, 'Apps must be "all" or a list of apps.')
    if (b.displayName !== undefined) cleanName(b.displayName, 60, 'The name')
    for (const k of ['disabled', 'anywhere']) if (b[k] !== undefined && typeof b[k] !== 'boolean') throw httpError(400, `${k} must be true or false.`)
  }

  /** Reads the file, finds the person, lets `fn` change them, and saves. 404 if there is no such person. */
  const change = (username, fn) => {
    const data = read()
    const u = data.users.find((x) => x.username === norm(username))
    if (!u) throw httpError(404, 'User not found.')
    const out = fn(u, data)
    write(data)
    return out
  }
  /** Is this the person's password? Takes the same time whether or not they exist. */
  const passwordOk = (u, password) => {
    const salt = u ? Buffer.from(u.salt, 'base64') : Buffer.alloc(16)
    const got = hash(String(password ?? ''), salt)
    const want = u ? Buffer.from(u.hash, 'base64') : Buffer.alloc(32)
    return !!u && timingSafeEqual(got, want)
  }

  return {
    ROLES,
    pub,
    count: () => read().users.length,
    list: () => read().users.map(pub),
    get: (username) => { const u = read().users.find((x) => x.username === norm(username)); return u ? { ...u } : undefined },

    create(body) {
      const username = norm(body.username)
      const role = body.role ?? 'floor'
      checkFields({ ...body, username }, { creating: true, role })
      const data = read()
      if (data.users.some((u) => u.username === username)) throw httpError(409, 'That username is taken.')
      const u = { username, role, apps: body.apps ?? [], createdAt: now() }
      const dn = cleanName(body.displayName, 60, 'The name'); if (dn) u.displayName = dn
      if (body.anywhere) u.anywhere = true
      setPassword(u, body.password)
      if (typeof body.pin === 'string' && body.pin) setPin(u, body.pin)
      data.users.push(u)
      write(data)
      return pub(u)
    },

    /** An admin's changes. pin: a string sets it, null clears it. signOutEverywhere ends every session of theirs. */
    update(username, body) {
      return change(username, (u) => {
        checkFields(body, { creating: false, role: body.role ?? u.role })
        if (body.role !== undefined) u.role = body.role
        if (u.role !== 'floor' && u.pinHash) setPin(u, null) // a PIN is for floor staff only: it goes with the role
        if (body.apps !== undefined) u.apps = body.apps
        if (body.disabled !== undefined) u.disabled = !!body.disabled
        if (body.anywhere !== undefined) { if (body.anywhere) u.anywhere = true; else delete u.anywhere }
        if (body.displayName !== undefined) { const dn = cleanName(body.displayName, 60, 'The name'); if (dn) u.displayName = dn; else delete u.displayName }
        if (body.password) setPassword(u, body.password)
        if (body.pin === null || (typeof body.pin === 'string' && body.pin)) setPin(u, body.pin)
        if (body.signOutEverywhere === true) u.pv = newPv()
        if (body.removePasskey !== undefined) {
          const before = (u.passkeys ?? []).length
          u.passkeys = (u.passkeys ?? []).filter((k) => k.id !== body.removePasskey)
          if (u.passkeys.length === before) throw httpError(404, 'That passkey was not found.')
        }
        return pub(u)
      })
    },

    remove(username) {
      const data = read()
      if (!data.users.some((x) => x.username === norm(username))) throw httpError(404, 'User not found.')
      data.users = data.users.filter((x) => x.username !== norm(username))
      write(data)
    },

    /** The user if the password is right and the account is enabled, else undefined. Takes the same time either way. */
    verify(username, password) {
      const u = read().users.find((x) => x.username === norm(username))
      return passwordOk(u, password) && !u.disabled ? { ...u } : undefined
    },

    /** Is this the person's PIN? false when they have none. Takes the same time either way. */
    verifyPin(username, pin) {
      const u = read().users.find((x) => x.username === norm(username))
      const has = !!(u?.pinHash && u?.pinSalt)
      const got = hash(String(pin ?? ''), has ? Buffer.from(u.pinSalt, 'base64') : Buffer.alloc(16))
      const want = has ? Buffer.from(u.pinHash, 'base64') : Buffer.alloc(32)
      return timingSafeEqual(got, want) && has && !u.disabled && u.role === 'floor'
    },

    /** Floor staff who can sign in with their PIN (on the studio network): enabled, with a PIN. Names only. */
    pinPeople: () => read().users.filter((u) => u.role === 'floor' && u.pinHash && !u.disabled)
      .map((u) => ({ username: u.username, ...(u.displayName ? { displayName: u.displayName } : {}) }))
      .sort((a, b) => (a.displayName ?? a.username).localeCompare(b.displayName ?? b.username)),

    /** The person sets their own PIN; their current password proves it is them. */
    setOwnPin(username, currentPassword, pin) {
      checkPin(pin)
      return change(username, (u) => {
        if (u.role !== 'floor') throw httpError(400, 'Only floor staff have a PIN. Use your password or a passkey.')
        if (!passwordOk(u, currentPassword)) throw wrongPassword()
        setPin(u, pin)
        return pub(u)
      })
    },

    /** The person changes their own password. Signs them out everywhere else; returns the new pv for this device's cookie. */
    setOwnPassword(username, currentPassword, next) {
      return change(username, (u) => {
        if (!passwordOk(u, currentPassword)) throw wrongPassword()
        checkPassword(next, u.role)
        setPassword(u, next)
        return u.pv
      })
    },

    setDisplayName(username, name) {
      const dn = cleanName(name, 60, 'The name')
      return change(username, (u) => { if (dn) u.displayName = dn; else delete u.displayName; return pub(u) })
    },

    /** The id passkeys know this person by (random, not their username). Made the first time it is needed. */
    webauthnIdFor(username) {
      return change(username, (u) => { if (!u.webauthnId) u.webauthnId = randomBytes(16).toString('base64url'); return u.webauthnId })
    },

    /** pk: { id, publicKey, alg, signCount, name, transports } as checked by webauthn.mjs. */
    addPasskey(username, pk) {
      const name = cleanName(pk.name, 40, 'A passkey name') || 'Passkey'
      return change(username, (u, data) => {
        if (data.users.some((x) => (x.passkeys ?? []).some((k) => k.id === pk.id))) throw httpError(409, 'That passkey is already saved.')
        u.passkeys = u.passkeys ?? []
        if (u.passkeys.length >= MAX_PASSKEYS) throw httpError(400, `At most ${MAX_PASSKEYS} passkeys per person. Remove one first.`)
        if (!u.webauthnId) u.webauthnId = randomBytes(16).toString('base64url')
        const transports = Array.isArray(pk.transports) ? pk.transports.filter((t) => typeof t === 'string' && /^[a-z-]{1,20}$/.test(t)).slice(0, 8) : undefined
        u.passkeys.push({ id: pk.id, publicKey: pk.publicKey, alg: pk.alg, signCount: Number(pk.signCount) || 0, name, ...(transports?.length ? { transports } : {}), createdAt: now() })
        return pub(u)
      })
    },
    renamePasskey(username, id, name) {
      const n = cleanName(name, 40, 'A passkey name')
      if (!n) throw httpError(400, 'Give the passkey a name.')
      return change(username, (u) => {
        const k = (u.passkeys ?? []).find((x) => x.id === id)
        if (!k) throw httpError(404, 'That passkey was not found.')
        k.name = n
        return pub(u)
      })
    },
    /** Returns the removed passkey's name (for the activity log). */
    removePasskey(username, id) {
      return change(username, (u) => {
        const k = (u.passkeys ?? []).find((x) => x.id === id)
        if (!k) throw httpError(404, 'That passkey was not found.')
        u.passkeys = u.passkeys.filter((x) => x.id !== id)
        return k.name
      })
    },
    /** The person (whole record) a passkey belongs to, or undefined. */
    findByCredential(id) {
      if (typeof id !== 'string' || !id) return undefined
      const u = read().users.find((x) => (x.passkeys ?? []).some((k) => k.id === id))
      return u ? { ...u } : undefined
    },
    /** After a passkey sign-in: its counter (never lowered) and when it was last used. */
    touchPasskey(username, id, signCount) {
      try {
        change(username, (u) => {
          const k = (u.passkeys ?? []).find((x) => x.id === id)
          if (k) { k.signCount = Math.max(Number(k.signCount) || 0, Number(signCount) || 0); k.lastUsedAt = now() }
        })
      } catch { /* removed meanwhile */ }
    },

    touchLogin(username, ip) {
      // any sign-in proves it is them: wrong PIN sign-ins before it no longer count
      try { change(username, (u) => { u.lastLogin = now(); if (ip) u.lastLoginIp = String(ip).slice(0, 64); delete u.pinFails }) } catch { /* removed meanwhile */ }
    },

    /** Wrong PIN sign-ins in a row (kept in the file, so a restart doesn't reset it). Returns the new count. */
    pinFailed(username) {
      try { return change(username, (u) => { u.pinFails = (Number(u.pinFails) || 0) + 1; return u.pinFails }) } catch { return 0 }
    },
    /** PIN sign-in is off for this person after this many wrong PINs in a row, until they sign in another way or get a new PIN. */
    pinLocked: (username) => (Number(read().users.find((x) => x.username === norm(username))?.pinFails) || 0) >= PIN_SIGNIN_TRIES,
  }
}
