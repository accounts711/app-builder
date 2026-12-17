// Passkeys (WebAuthn) with node:crypto only: no CBOR, no libraries.
// At registration the browser hands us the public key already in SPKI DER form (response.getPublicKey()), so there is
// nothing to decode but the 37-byte header of the authenticator data. At sign-in we check the signature with that key.
// Everything here is pure (no files, no server state) except the challenge store, which lives in memory.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

/** The algorithms we accept, by their COSE numbers: ES256 (most phones and laptops), EdDSA (Ed25519), RS256 (Windows Hello). */
export const ALGS = [-7, -8, -257]
const KEY_TYPE = { [-7]: 'ec', [-8]: 'ed25519', [-257]: 'rsa' }

const bad = (message) => Object.assign(new Error(message), { status: 400 })
export const b64url = (buf) => Buffer.from(buf).toString('base64url')
/** base64url (or plain base64) text -> bytes. Anything that is not a non-empty string gives an empty buffer. */
export const fromB64url = (s) => (typeof s === 'string' && s ? Buffer.from(s, 'base64url') : Buffer.alloc(0))
const sha256 = (b) => createHash('sha256').update(b).digest()
const sameBytes = (a, b) => a.length === b.length && timingSafeEqual(a, b)

/** The origin the browser will report, and the passkey "relying party" id (the host without its port). */
export function originOf({ proto, host }) {
  const h = String(host ?? '').split(',')[0].trim().toLowerCase()
  const p = String(proto ?? 'http').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http'
  const rpId = h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.replace(/:\d+$/, '')
  return { origin: `${p}://${h}`, rpId }
}

/**
 * Challenges: each one is random, good for 5 minutes and can be used once. `take` removes it whatever the outcome, so a
 * captured answer can never be replayed. The store is capped so nobody can fill the memory by asking for thousands.
 */
export function createChallenges({ ttlMs = 5 * 60000, max = 5000, now = () => Date.now() } = {}) {
  const map = new Map()
  const sweep = () => { const t = now(); for (const [k, v] of map) if (v.exp <= t) map.delete(k) }
  return {
    issue({ purpose, username }) {
      if (map.size >= max) sweep()
      if (map.size >= max) map.delete(map.keys().next().value) // still full: the oldest goes
      const challengeId = b64url(randomBytes(16)), challenge = b64url(randomBytes(32))
      map.set(challengeId, { challenge, purpose, username, exp: now() + ttlMs })
      return { challengeId, challenge }
    },
    /** The challenge if it exists, has not expired and is for this purpose; it is used up either way. */
    take(challengeId, purpose) {
      if (typeof challengeId !== 'string') return undefined
      const c = map.get(challengeId)
      map.delete(challengeId)
      if (!c || c.exp <= now() || c.purpose !== purpose) return undefined
      return c
    },
    sweep,
    get size() { return map.size },
  }
}

/** The fixed start of the authenticator data: which site it was made for, the flags, and the signature counter. */
export function parseAuthData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 37) throw bad('The passkey sent incomplete data.')
  const flags = buf[32]
  const out = { rpIdHash: buf.subarray(0, 32), flags, up: !!(flags & 0x01), uv: !!(flags & 0x04), at: !!(flags & 0x40), signCount: buf.readUInt32BE(33) }
  // With the "attested credential data" flag the credential id follows: aaguid (16 bytes), its length (2), then the id itself.
  if (out.at && buf.length >= 55) {
    const n = buf.readUInt16BE(53)
    if (buf.length >= 55 + n) out.credentialId = buf.subarray(55, 55 + n)
  }
  return out
}

function checkClientData(clientDataJSON, { type, challenge, origin }) {
  let cd
  try { cd = JSON.parse(fromB64url(clientDataJSON).toString('utf8')) } catch { throw bad('The passkey answer could not be read.') }
  if (!cd || cd.type !== type) throw bad('The passkey answer is of the wrong kind.')
  if (typeof cd.challenge !== 'string' || !sameBytes(Buffer.from(cd.challenge), Buffer.from(String(challenge)))) throw bad('The passkey answered a different request. Try again.')
  if (cd.origin !== origin) throw bad('The passkey was used on a different web address.')
  if (cd.crossOrigin === true) throw bad('The passkey was used inside another site.')
  return cd
}
function checkAuthData(authenticatorData, rpId) {
  const ad = parseAuthData(fromB64url(authenticatorData))
  if (!sameBytes(ad.rpIdHash, sha256(Buffer.from(rpId)))) throw bad('The passkey belongs to a different site.')
  if (!ad.up) throw bad('The passkey did not confirm someone was present.')
  return ad
}
function keyOf(publicKey, alg) {
  let key
  try { key = createPublicKey({ key: Buffer.isBuffer(publicKey) ? publicKey : Buffer.from(String(publicKey ?? ''), 'base64'), format: 'der', type: 'spki' }) } catch { throw bad('The passkey public key could not be read.') }
  if (key.asymmetricKeyType !== KEY_TYPE[alg]) throw bad('The passkey key does not match its algorithm.')
  if (alg === -7 && key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw bad('The passkey key does not match its algorithm.')
  return key
}

/**
 * A new passkey. `credential` is what the browser sent (base64url strings); `expect` is the challenge we issued, our origin and
 * rpId. Returns what to keep: { id, publicKey (base64 SPKI DER), alg, signCount }. Throws (400) with a plain message otherwise.
 */
export function verifyRegistration(credential, { challenge, origin, rpId, requireUV = false }) {
  const { id, clientDataJSON, authenticatorData, publicKey, publicKeyAlgorithm } = credential ?? {}
  checkClientData(clientDataJSON, { type: 'webauthn.create', challenge, origin })
  const ad = checkAuthData(authenticatorData, rpId)
  if (requireUV && !ad.uv) throw bad('The passkey did not check who you are (face, fingerprint or device PIN).')
  const alg = Number(publicKeyAlgorithm)
  if (!ALGS.includes(alg)) throw bad('This kind of passkey is not supported.')
  const key = keyOf(fromB64url(publicKey), alg)
  const credId = fromB64url(id)
  if (!credId.length || credId.length > 1023) throw bad('The passkey has no usable id.')
  if (ad.credentialId && !sameBytes(ad.credentialId, credId)) throw bad('The passkey id does not match its data.')
  return { id: b64url(credId), publicKey: key.export({ format: 'der', type: 'spki' }).toString('base64'), alg, signCount: ad.signCount }
}

/**
 * A sign-in (or unlock) with a saved passkey. `stored` is { publicKey, alg, signCount } as kept by verifyRegistration.
 * Returns the new signature counter. A counter that goes backwards means a copied key, so it is refused.
 */
export function verifyAssertion(credential, { challenge, origin, rpId, publicKey, alg, signCount = 0, requireUV = false }) {
  const { clientDataJSON, authenticatorData, signature } = credential ?? {}
  checkClientData(clientDataJSON, { type: 'webauthn.get', challenge, origin })
  const ad = checkAuthData(authenticatorData, rpId)
  // signing in with a passkey replaces the password, so the device must have checked who is holding it (face, finger, PIN)
  if (requireUV && !ad.uv) throw bad('The passkey did not check who you are (face, fingerprint or device PIN).')
  if (!ALGS.includes(alg)) throw bad('This kind of passkey is not supported.')
  const key = keyOf(publicKey, alg)
  const data = Buffer.concat([fromB64url(authenticatorData), sha256(fromB64url(clientDataJSON))])
  let ok = false
  try { ok = verify(alg === -8 ? null : 'sha256', data, key, fromB64url(signature)) } catch { ok = false }
  if (!ok) throw bad('The passkey signature is not right.')
  if (signCount > 0 && ad.signCount > 0 && ad.signCount <= signCount) throw bad('This passkey looks like a copy. Remove it and add it again.')
  return ad.signCount
}
