// A pretend passkey for the tests: real keys from node:crypto, and the bytes a browser would send, built by hand.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

export const b64 = (b) => Buffer.from(b).toString('base64url')
const sha256 = (b) => createHash('sha256').update(b).digest()

/** A key pair for a COSE algorithm: -7 ES256 (P-256), -8 EdDSA (Ed25519), -257 RS256 (RSA 2048). */
export function makeKey(alg) {
  const { publicKey, privateKey } = alg === -7 ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : alg === -8 ? generateKeyPairSync('ed25519')
    : generateKeyPairSync('rsa', { modulusLength: 2048 })
  return { alg, privateKey, spki: publicKey.export({ format: 'der', type: 'spki' }), id: randomBytes(16) }
}

/** The authenticator data: sha256(rpId), flags (0x01 someone present, 0x04 verified, 0x40 credential follows), counter. */
export function authData({ rpId, flags = 0x05, count = 0, credId } = {}) {
  const head = Buffer.alloc(37)
  sha256(Buffer.from(rpId)).copy(head, 0)
  head[32] = flags | (credId ? 0x40 : 0)
  head.writeUInt32BE(count, 33)
  if (!credId) return head
  const len = Buffer.alloc(2); len.writeUInt16BE(credId.length)
  return Buffer.concat([head, Buffer.alloc(16), len, credId, Buffer.from([0xa0])]) // aaguid, id length, id, a token CBOR key
}
export const clientData = (type, challenge, origin, extra = {}) => Buffer.from(JSON.stringify({ type, challenge, origin, ...extra }))

/** What the browser sends after navigator.credentials.create(). */
export function registration(key, { challenge, origin, rpId, flags, count = 0, alg = key.alg, cd = {}, credId = key.id, idInData = key.id }) {
  return {
    id: b64(credId),
    clientDataJSON: b64(clientData(cd.type ?? 'webauthn.create', cd.challenge ?? challenge, cd.origin ?? origin)),
    authenticatorData: b64(authData({ rpId, flags, count, credId: idInData })),
    publicKey: b64(key.spki), publicKeyAlgorithm: alg, transports: ['internal'],
  }
}

/** What the browser sends after navigator.credentials.get(), signed by the key. */
export function assertion(key, { challenge, origin, rpId, flags, count = 0, cd = {}, userHandle, signer = key }) {
  const ad = authData({ rpId, flags, count })
  const { type, challenge: c2, origin: o2, ...extra } = cd
  const cdj = clientData(type ?? 'webauthn.get', c2 ?? challenge, o2 ?? origin, extra)
  const signature = sign(signer.alg === -8 ? null : 'sha256', Buffer.concat([ad, sha256(cdj)]), signer.privateKey)
  return { id: b64(key.id), clientDataJSON: b64(cdj), authenticatorData: b64(ad), signature: b64(signature), ...(userHandle ? { userHandle } : {}) }
}
