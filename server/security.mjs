// Sign-in security settings, chosen by an admin in Settings > Security. Stored in <DATA_DIR>/security.json.
//   networks     the studio's own internet addresses (one address, or a range like 203.0.113.0/24 or 2001:db8:12::/48)
//   where        per role: 'anywhere', or 'studio' (only from the studio network)
//   lockMinutes  per role: lock the screen after this many minutes with no use (0 = never)
//   passkeys     whether people may sign in with a passkey
// The shared admin password always works from anywhere: it is the way back in if the settings ever lock everyone out.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

export const POLICY_ROLES = ['admin', 'supervisor', 'floor']
export const LOCK_CHOICES = [0, 1, 2, 5, 10, 15, 30, 60, 120, 240]
export const MAX_NETWORKS = 50
export const DEFAULTS = Object.freeze({
  networks: [],
  where: { admin: 'anywhere', supervisor: 'anywhere', floor: 'anywhere' },
  lockMinutes: { admin: 30, supervisor: 15, floor: 5 },
  passkeys: true,
})

const httpError = (status, message) => Object.assign(new Error(message), { status })
const ROLE_WORDS = { admin: 'admins', supervisor: 'supervisors', floor: 'floor staff' }

/** An address as the network sees it: no "::ffff:" wrapping around an IPv4 address, no "%en0" zone. */
export const plainIp = (ip) => String(ip ?? '').trim().replace(/%.*$/, '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1')

/** "203.0.113.7" or "203.0.113.0/24" -> { ip, prefix?, type } or undefined if it is not an address. */
export function parseAddress(text) {
  const s = String(text ?? '').trim()
  const m = s.match(/^([^/\s]+)(?:\/(\d{1,3}))?$/)
  if (!m) return undefined
  const ip = plainIp(m[1]), v = isIP(ip)
  if (!v) return undefined
  const type = v === 4 ? 'ipv4' : 'ipv6'
  if (m[2] === undefined) return { ip, type }
  const prefix = Number(m[2])
  if (prefix > (v === 4 ? 32 : 128)) return undefined
  return { ip, prefix, type }
}

/** A BlockList (node's address matcher) holding every studio network. */
export function matcherFor(networks) {
  const list = new BlockList()
  for (const n of networks ?? []) {
    const a = parseAddress(n.address)
    if (!a) continue
    if (a.prefix === undefined) list.addAddress(a.ip, a.type)
    else list.addSubnet(a.ip, a.prefix, a.type)
  }
  return list
}
/** Is this address one of the studio networks? */
export function matches(list, ip) {
  const p = plainIp(ip), v = isIP(p)
  if (!v) return false
  try { return list.check(p, v === 4 ? 'ipv4' : 'ipv6') } catch { return false }
}

/**
 * Checks a change and returns the full settings it gives (current settings with the change on top). Throws a 400 with a
 * plain message when something is not right. Unknown keys are ignored.
 */
export function validate(body, current = DEFAULTS) {
  const b = body && typeof body === 'object' ? body : {}
  const out = structuredClone({ ...DEFAULTS, ...current })
  if (b.networks !== undefined) {
    if (!Array.isArray(b.networks)) throw httpError(400, 'The studio network must be a list of addresses.')
    if (b.networks.length > MAX_NETWORKS) throw httpError(400, `At most ${MAX_NETWORKS} studio network addresses.`)
    const seen = new Set()
    out.networks = b.networks.map((n) => {
      const address = String(n?.address ?? '').trim()
      if (!parseAddress(address)) throw httpError(400, `“${address.slice(0, 60) || '(empty)'}” is not an internet address. Use one like 203.0.113.7, or a range like 203.0.113.0/24.`)
      const label = String(n?.label ?? '').trim()
      if (label.length > 40) throw httpError(400, 'A network name can be at most 40 characters.')
      let id = typeof n?.id === 'string' && /^[\w-]{1,40}$/.test(n.id) ? n.id : randomBytes(6).toString('hex')
      if (seen.has(id)) id = randomBytes(6).toString('hex')
      seen.add(id)
      return { id, label, address }
    })
  }
  if (b.where !== undefined) {
    if (!b.where || typeof b.where !== 'object') throw httpError(400, 'Choose where each role can sign in.')
    for (const r of POLICY_ROLES) if (b.where[r] !== undefined) {
      if (!['anywhere', 'studio'].includes(b.where[r])) throw httpError(400, 'Where people can sign in must be "anywhere" or "studio".')
      out.where[r] = b.where[r]
    }
  }
  if (b.lockMinutes !== undefined) {
    if (!b.lockMinutes || typeof b.lockMinutes !== 'object') throw httpError(400, 'Choose when screens lock for each role.')
    for (const r of POLICY_ROLES) if (b.lockMinutes[r] !== undefined) {
      const n = Number(b.lockMinutes[r])
      if (!LOCK_CHOICES.includes(n)) throw httpError(400, `Lock after: choose one of ${LOCK_CHOICES.join(', ')} minutes (0 = never).`)
      out.lockMinutes[r] = n
    }
  }
  if (b.passkeys !== undefined) out.passkeys = !!b.passkeys
  for (const r of POLICY_ROLES) {
    if (out.where[r] === 'studio' && !out.networks.length) throw httpError(400, `Add the studio network first, then you can keep ${ROLE_WORDS[r]} to it.`)
  }
  return out
}

/** May someone sign in (or carry on) from this address under these settings? */
export function allowedUnder(settings, list, { policyRole, account, shared }, ip) {
  if (shared) return true                      // the shared admin password: always, so there is a way back in
  if (account?.anywhere) return true           // this person's own exception
  if ((settings.where?.[policyRole] ?? 'anywhere') === 'anywhere') return true
  return matches(list, ip)
}

export function createSecurity({ dataDir }) {
  const file = join(dataDir, 'security.json')
  const load = () => {
    try { return validate(JSON.parse(readFileSync(file, 'utf8'))) } catch (e) {
      if (e.code !== 'ENOENT') console.error(`Could not read ${file} (${e.message}); using the default security settings until an admin saves them again.`)
      return structuredClone(DEFAULTS)
    }
  }
  let settings = load(), list = matcherFor(settings.networks)

  return {
    get: () => structuredClone(settings),
    /** The settings a change would give, checked but not saved (to see whether it would lock someone out first). */
    preview: (body) => validate(body, settings),
    save(body) {
      const next = validate(body, settings)
      mkdirSync(dataDir, { recursive: true })
      const tmp = file + '.tmp'
      writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
      renameSync(tmp, file)
      settings = next; list = matcherFor(next.networks)
      return structuredClone(next)
    },
    onStudioNetwork: (ip) => matches(list, ip),
    allowedFrom: (who, ip) => allowedUnder(settings, list, who, ip),
    /** The same question under settings not saved yet. */
    allowedWith: (next, who, ip) => allowedUnder(next, matcherFor(next.networks), who, ip),
  }
}
