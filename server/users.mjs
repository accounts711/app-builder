// People who can sign in to the apps, managed by an admin in Settings.
// Passwords are hashed (scrypt) and never leave the server. Stored in <DATA_DIR>/users.json.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'

export const ROLES = ['supervisor', 'floor']

const httpError = (status, message) => Object.assign(new Error(message), { status })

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

  /** Browser-safe view (no hashes). */
  const pub = (u) => ({ username: u.username, role: u.role, apps: u.apps, disabled: !!u.disabled, createdAt: u.createdAt, lastLogin: u.lastLogin })

  function checkFields({ username, role, apps, password }, { creating }) {
    if (creating) {
      if (!/^[a-z0-9][a-z0-9._@-]{1,39}$/.test(username)) throw httpError(400, 'Username: 2 to 40 letters, numbers, dots, dashes or underscores.')
      if (typeof password !== 'string' || password.length < 4) throw httpError(400, 'Password must be at least 4 characters.')
    } else if (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 4)) {
      throw httpError(400, 'Password must be at least 4 characters.')
    }
    if (role !== undefined && !ROLES.includes(role)) throw httpError(400, 'Role must be supervisor or floor staff.')
    if (apps !== undefined && apps !== 'all' && !(Array.isArray(apps) && apps.every((n) => Number.isInteger(n)))) throw httpError(400, 'Apps must be "all" or a list of apps.')
  }

  return {
    ROLES,
    count: () => read().users.length,
    list: () => read().users.map(pub),
    get: (username) => { const u = read().users.find((x) => x.username === norm(username)); return u ? { ...u } : undefined },

    create(body) {
      const username = norm(body.username)
      checkFields({ ...body, username }, { creating: true })
      const data = read()
      if (data.users.some((u) => u.username === username)) throw httpError(409, 'That username is taken.')
      const salt = randomBytes(16)
      data.users.push({
        username, role: body.role ?? 'floor', apps: body.apps ?? [],
        salt: salt.toString('base64'), hash: hash(body.password, salt).toString('base64'),
        pv: randomBytes(6).toString('hex'), createdAt: new Date().toISOString(),
      })
      write(data)
    },

    update(username, body) {
      checkFields(body, { creating: false })
      const data = read()
      const u = data.users.find((x) => x.username === norm(username))
      if (!u) throw httpError(404, 'User not found.')
      if (body.role !== undefined) u.role = body.role
      if (body.apps !== undefined) u.apps = body.apps
      if (body.disabled !== undefined) u.disabled = !!body.disabled
      if (body.password) {
        const salt = randomBytes(16)
        u.salt = salt.toString('base64'); u.hash = hash(body.password, salt).toString('base64')
        u.pv = randomBytes(6).toString('hex') // signs the person out everywhere
      }
      write(data)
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
      const salt = u ? Buffer.from(u.salt, 'base64') : Buffer.alloc(16)
      const got = hash(String(password ?? ''), salt)
      const want = u ? Buffer.from(u.hash, 'base64') : Buffer.alloc(32)
      return u && !u.disabled && timingSafeEqual(got, want) ? { ...u } : undefined
    },

    touchLogin(username) {
      const data = read()
      const u = data.users.find((x) => x.username === norm(username))
      if (u) { u.lastLogin = new Date().toISOString(); write(data) }
    },
  }
}
