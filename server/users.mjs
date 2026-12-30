// People who can sign in to the apps, managed by an admin in Settings. Stored in <DATA_DIR>/users.json.
// Passwords and PINs are hashed (scrypt, each with its own salt) and never leave the server. Passkeys keep only their public key.
// Roles: 'admin' (does everything the shared admin password does, under their own name), 'supervisor', 'floor' (floor staff).
// Older files (no PIN, no passkeys, no display name) read as they are: every new field is optional.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { normEmail } from './google.mjs'

/** Wrong PINs in a row before PIN sign-in stops for that person (their password, or a new PIN from an admin, starts it again). */
export const PIN_SIGNIN_TRIES = 10
export const ROLES = ['admin', 'supervisor', 'floor']
export const MAX_PASSKEYS = 20
/** People who may share one Google account (each PIN typed is compared with every one of them). */
export const MAX_SHARING = 40
const scryptAsync = promisify(scrypt)
/** New or changed passwords: admins need a longer one, as an admin account can change everything. Old ones keep working. */
export const minPassword = (role) => (role === 'admin' ? 8 : 6)

const httpError = (status, message) => Object.assign(new Error(message), { status })
/** 400, not 401: a wrong current password must not look like being signed out. Marked so the server can count it as a wrong try. */
const wrongPassword = () => Object.assign(httpError(400, 'Your current password is not right.'), { wrongPassword: true })

/** Why this PIN can't be used, or '' if it is fine. Exactly 4 digits; not one digit repeated; not a straight run (1234, 9876). */
export function pinProblem(pin) {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return 'A PIN is 4 digits.'
  if (/^(\d)\1+$/.test(pin)) return 'Choose a PIN that is not the same digit over and over.'
  const steps = new Set([...pin].slice(1).map((d, i) => Number(d) - Number(pin[i])))
  if (steps.size === 1 && (steps.has(1) || steps.has(-1))) return 'Choose a PIN that is not a straight run like 1234.'
  return ''
}

/**
 * google: everyone signs in with Google and then their PIN (see google.mjs). Several people may share one Google account, so the PIN
 * says who it is: no two people with the same address may have the same PIN, every role has one, and passwords are not used.
 */
export function createUsers({ dataDir, google = false }) {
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
    username: u.username, displayName: u.displayName ?? '', role: u.role, ...(u.email ? { email: u.email } : {}), apps: u.apps, disabled: !!u.disabled, anywhere: !!u.anywhere,
    hasPin: !!u.pinHash, pinSetAt: u.pinSetAt, ...(google ? { hasLockPassword: !!u.lockHash } : {}), pinLocked: (Number(u.pinFails) || 0) >= PIN_SIGNIN_TRIES,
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
    if (pin === null) { delete u.pinSalt; delete u.pinHash; delete u.pinSetAt; delete u.pinShort; return }
    const salt = randomBytes(16)
    u.pinSalt = salt.toString('base64'); u.pinHash = hash(pin, salt).toString('base64'); u.pinSetAt = now(); u.pinShort = true
    delete u.pinFails // a new PIN starts with a clean slate
  }

  /**
   * Without Google sign-in a PIN alone can say who it is on a shared PC's lock screen, so no two people may have the same one.
   * (PINs from before this rule stay as they are; if two are the same, neither can take over a screen, and both still work as before.)
   */
  const pinTaken = (data, u, pin) => data.users.some((x) => x !== u && x.pinHash && x.pinSalt && timingSafeEqual(hash(pin, Buffer.from(x.pinSalt, 'base64')), Buffer.from(x.pinHash, 'base64')))
  const freePin = (data, u, pin) => { if (!google && pin && pinTaken(data, u, pin)) throw Object.assign(httpError(409, 'Someone else already has that PIN. Choose another one.'), { pinTaken: true }) }

  function checkFields(b, { creating, role }) {
    if (creating && !/^[a-z0-9][a-z0-9._@-]{1,39}$/.test(b.username)) throw httpError(400, 'Username: 2 to 40 letters, numbers, dots, dashes or underscores.')
    if (b.role !== undefined && !ROLES.includes(b.role)) throw httpError(400, 'Role must be admin, supervisor or floor staff.')
    if (google && b.password) throw httpError(400, 'Passwords are not used: people sign in with Google and their PIN.')
    if (google && creating && (!b.email || !b.pin)) throw httpError(400, 'Give them the Google account they sign in with, and a PIN.')
    if (google && b.pin === null) throw httpError(400, 'Everyone needs a PIN. Set a new one, or disable the person.')
    if (b.email !== undefined && b.email !== '' && !normEmail(b.email)) throw httpError(400, 'That is not an email address.')
    if (!google && (creating || (b.password !== undefined && b.password !== ''))) checkPassword(b.password, role)
    if (b.pin !== undefined && b.pin !== null && b.pin !== '') { // '' means "no change"
      if (!google && role !== 'floor') throw httpError(400, 'Only floor staff have a PIN. Supervisors and admins use their password or a passkey.')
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
  /** Everyone who signs in with this Google account. */
  const sharing = (data, email) => (email ? data.users.filter((x) => x.email === email) : [])
  /** Links a person to a Google account and gives them their PIN there. The PIN must be nobody else's on that account. */
  const setGoogle = (data, u, email, pin) => {
    const others = sharing(data, email).filter((x) => x !== u)
    if (others.length >= MAX_SHARING) throw httpError(400, `At most ${MAX_SHARING} people can share one Google account.`)
    if (pin && others.some((x) => x.pinHash && timingSafeEqual(hash(pin, Buffer.from(x.pinSalt, 'base64')), Buffer.from(x.pinHash, 'base64')))) throw httpError(409, 'Someone else who uses this Google account already has that PIN. Choose another one.')
    const was = u.email
    if (email) u.email = email; else delete u.email
    if (was && was !== email && !sharing(data, was).length && data.google) delete data.google[was] // nobody uses that account here any more
    if (pin) setPin(u, pin)
  }
  /** A username nobody has yet, from a person's name ("Sam Byrne" -> sam.byrne): it only shows in lists and the log. */
  const freeUsername = (data, name) => {
    const base = (String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 30)) || 'person'
    let out = base.length < 2 ? base + '.1' : base
    for (let n = 2; data.users.some((x) => x.username === out); n++) out = `${base}.${n}`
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
      const data = read(), role = body.role ?? 'floor'
      if (google && !norm(body.username) && !cleanName(body.displayName, 60, 'The name')) throw httpError(400, 'Give them a name.')
      const username = norm(body.username) || (google ? freeUsername(data, body.displayName) : '')
      checkFields({ ...body, username }, { creating: true, role })
      if (data.users.some((u) => u.username === username)) throw httpError(409, 'That username is taken.')
      const u = { username, role, apps: body.apps ?? [], createdAt: now() }
      const dn = cleanName(body.displayName, 60, 'The name'); if (dn) u.displayName = dn
      if (body.anywhere) u.anywhere = true
      setPassword(u, google ? randomBytes(32).toString('base64') : body.password) // with Google: one nobody knows
      const pin = typeof body.pin === 'string' && body.pin ? body.pin : undefined
      freePin(data, u, pin)
      if (normEmail(body.email)) setGoogle(data, u, normEmail(body.email), pin)
      else if (pin) setPin(u, pin)
      data.users.push(u)
      write(data)
      return pub(u)
    },

    /** An admin's changes. pin: a string sets it, null clears it. signOutEverywhere ends every session of theirs. */
    update(username, body) {
      return change(username, (u, data) => {
        checkFields(body, { creating: false, role: body.role ?? u.role })
        if (body.role !== undefined) u.role = body.role
        if (!google && u.role !== 'floor' && u.pinHash && !u.email) setPin(u, null) // without Google a PIN is for floor staff only: it goes with the role
        if (body.apps !== undefined) u.apps = body.apps
        if (body.disabled !== undefined) u.disabled = !!body.disabled
        if (body.anywhere !== undefined) { if (body.anywhere) u.anywhere = true; else delete u.anywhere }
        if (body.displayName !== undefined) { const dn = cleanName(body.displayName, 60, 'The name'); if (dn) u.displayName = dn; else delete u.displayName }
        if (body.password) setPassword(u, body.password)
        const pin = typeof body.pin === 'string' && body.pin ? body.pin : undefined
        freePin(data, u, pin)
        if (body.resetLockPassword === true) { delete u.lockSalt; delete u.lockHash }
        if (google) {
          const email = body.email === undefined ? u.email ?? '' : normEmail(body.email), moved = email !== (u.email ?? '')
          if (pin && !email) throw httpError(400, 'Add the Google account they sign in with first.')
          // (their old PIN may be someone else's on the other account, and only its scrambled form is kept, so it can't be compared)
          if (moved && email && !pin) throw httpError(400, 'Give them a new PIN as well when you change their Google account.')
          if (moved || pin) { setGoogle(data, u, email, pin); u.pv = newPv() } // signed out everywhere: whoever knew the old one is out
          if (body.resetGoogle === true && u.email && data.google) delete data.google[u.email]
        } else {
          // Google is switched off for now, but may come back: two people on one Google account must not end up with the same PIN
          const email = body.email === undefined ? u.email ?? '' : normEmail(body.email)
          if (email !== (u.email ?? '') && email && u.pinHash && !pin && body.pin !== null) throw httpError(400, 'Give them a new PIN as well when you change their Google account.')
          if (body.email !== undefined || (pin && email)) setGoogle(data, u, email, pin)
          if (body.pin === null || (pin && !email)) setPin(u, body.pin)
        }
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
      const gone = data.users.find((x) => x.username === norm(username))
      data.users = data.users.filter((x) => x !== gone)
      if (gone.email && !sharing(data, gone.email).length && data.google) delete data.google[gone.email]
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

    // ---- Google sign-in: the account says which people it could be, the PIN says which one it is ----
    /** Does anyone (who is not disabled) sign in with this Google account? */
    emailKnown: (email) => sharing(read(), normEmail(email)).some((u) => !u.disabled),
    /** Google's id for the account that uses this address, once it has signed in. */
    googleSub: (email) => read().google?.[normEmail(email)],
    sharingCount: (email) => sharing(read(), normEmail(email)).length,
    /** The person with this PIN on this Google account, or undefined. Every one of them is compared, whoever matches. */
    async byEmailPin(email, pin) {
      const list = sharing(read(), normEmail(email)).filter((u) => u.pinHash && u.pinSalt), text = String(pin ?? '').slice(0, 20)
      const hits = await Promise.all((list.length ? list : [{ pinSalt: '', pinHash: '' }]).map(async (u) => {
        const got = await scryptAsync(text, Buffer.from(u.pinSalt, 'base64'), 32), want = Buffer.from(u.pinHash, 'base64')
        return want.length === 32 && timingSafeEqual(got, want)
      }))
      const found = list.filter((u, i) => hits[i] && !u.disabled)
      return found.length === 1 ? { ...found[0] } : undefined // two with one PIN can't be saved; if it ever happened, neither gets in
    },
    /** An admin who signs in with one of these Google accounts and has a PIN. */
    hasAdminOn: (isSuper) => read().users.some((u) => u.role === 'admin' && !u.disabled && u.pinHash && u.email && isSuper(u.email)),
    /**
     * Google's own id for an account never changes hands, but an address can (someone leaves, the address is given to someone new).
     * The first sign-in ties the address to that id; false when the address now belongs to a different Google account.
     */
    tieGoogle(email, sub) {
      const data = read(), e = normEmail(email)
      data.google = data.google && typeof data.google === 'object' ? data.google : {}
      if (data.google[e]) return data.google[e] === sub
      data.google[e] = sub
      write(data)
      return true
    },
    /** With Google sign-in: the person changes their own PIN (the server has checked the old one). */
    setOwnGooglePin(username, pin) {
      checkPin(pin)
      return change(username, (u, data) => { setGoogle(data, u, u.email, pin); u.pv = newPv(); return u.pv })
    },

    // ---- the lock screen of a PC several people use: the PIN alone says who it is ----
    /** Whose PIN is this, of these people ([{ name, pv }], see pcs.mjs)? Everyone is compared. Two with the same PIN: neither. */
    async whosePin(people, pin) {
      const text = String(pin ?? '').slice(0, 20), data = read()
      const list = people.map((p) => data.users.find((u) => u.username === p.name && u.pv === p.pv && !u.disabled && u.pinHash && u.pinSalt && (google ? u.email : u.role === 'floor'))).filter(Boolean)
      const hits = await Promise.all((list.length ? list : [{ pinSalt: '', pinHash: '' }]).map(async (u) => {
        const got = await scryptAsync(text, Buffer.from(u.pinSalt, 'base64'), 32), want = Buffer.from(u.pinHash, 'base64')
        return want.length === 32 && timingSafeEqual(got, want)
      }))
      const found = list.filter((_, i) => hits[i])
      return found.length === 1 ? { ...found[0] } : undefined
    },
    /** A PIN of 4 numbers that worked: from now on the screen need not wait for the ✓ (older PINs may be longer). */
    pinWorked(username, pin) {
      const u = read().users.find((x) => x.username === norm(username))
      if (u?.pinHash && !u.pinShort && String(pin).length === 4) try { change(username, (x) => { x.pinShort = true }) } catch { /* removed meanwhile */ }
    },

    // ---- with Google sign-in: a password of their own, only for locked pages on a PC several people use ----
    lockPasswordOk(username, password) {
      const u = read().users.find((x) => x.username === norm(username)), has = !!(u?.lockHash && u?.lockSalt)
      const got = hash(String(password ?? ''), has ? Buffer.from(u.lockSalt, 'base64') : Buffer.alloc(16)), want = has ? Buffer.from(u.lockHash, 'base64') : Buffer.alloc(32)
      return timingSafeEqual(got, want) && has && !u.disabled
    },
    setLockPassword(username, password) {
      return change(username, (u) => {
        checkPassword(password, u.role)
        const salt = randomBytes(16)
        u.lockSalt = salt.toString('base64'); u.lockHash = hash(password, salt).toString('base64')
        return pub(u)
      })
    },

    /** Floor staff who can sign in with their PIN (on the studio network): enabled, with a PIN. Names only. */
    pinPeople: () => read().users.filter((u) => u.role === 'floor' && u.pinHash && !u.disabled)
      .map((u) => ({ username: u.username, ...(u.displayName ? { displayName: u.displayName } : {}), ...(u.pinShort ? { quick: true } : {}) }))
      .sort((a, b) => (a.displayName ?? a.username).localeCompare(b.displayName ?? b.username)),

    /** The person sets their own PIN; their current password proves it is them. */
    setOwnPin(username, currentPassword, pin) {
      checkPin(pin)
      return change(username, (u, data) => {
        if (u.role !== 'floor') throw httpError(400, 'Only floor staff have a PIN. Use your password or a passkey.')
        if (!passwordOk(u, currentPassword)) throw wrongPassword()
        // (Google is switched off for now.) Saying "that one is taken" would give a colleague's PIN away, so an admin sets it
        if (sharing(data, u.email).length > 1) throw httpError(400, 'You share a Google account with someone, so ask an admin to change your PIN.')
        freePin(data, u, pin)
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
