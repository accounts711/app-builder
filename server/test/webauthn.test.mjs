// Passkeys: real signatures (ES256, Ed25519, RS256) checked by webauthn.mjs, and every way an answer can be wrong.
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { createChallenges, originOf, parseAuthData, verifyAssertion, verifyRegistration } from '../webauthn.mjs'
import { assertion, authData, b64, makeKey, registration } from './passkey-kit.mjs'

const RP = 'studio.example', ORIGIN = 'https://studio.example', CH = b64(Buffer.from('a-challenge-of-32-bytes-or-so!!!'))
const expect = { challenge: CH, origin: ORIGIN, rpId: RP }
const KEYS = { ES256: makeKey(-7), Ed25519: makeKey(-8), RS256: makeKey(-257) }

for (const [name, key] of Object.entries(KEYS)) {
  test(`${name}: a new passkey is accepted and a signed sign-in checks out`, () => {
    const saved = verifyRegistration(registration(key, { ...expect, count: 0 }), expect)
    assert.equal(saved.id, b64(key.id)); assert.equal(saved.alg, key.alg); assert.equal(saved.signCount, 0)
    assert.equal(Buffer.from(saved.publicKey, 'base64').toString('hex'), key.spki.toString('hex'))
    const n = verifyAssertion(assertion(key, { ...expect, count: 7 }), { ...expect, publicKey: saved.publicKey, alg: saved.alg, signCount: 0 })
    assert.equal(n, 7)
  })

  test(`${name}: a sign-in signed by a different key, or with a changed signature, is refused`, () => {
    const saved = verifyRegistration(registration(key, expect), expect)
    const other = makeKey(key.alg)
    assert.throws(() => verifyAssertion(assertion(key, { ...expect, signer: other }), { ...expect, ...saved }), /signature/)
    const a = assertion(key, expect)
    const sig = Buffer.from(a.signature, 'base64url'); sig[sig.length - 1] ^= 1
    assert.throws(() => verifyAssertion({ ...a, signature: b64(sig) }, { ...expect, ...saved }), /signature/)
    // the signed data changed after signing (a different counter): refused
    assert.throws(() => verifyAssertion({ ...a, authenticatorData: b64(authData({ rpId: RP, count: 99 })) }, { ...expect, ...saved }), /signature/)
  })
}

test('registration: the wrong kind, challenge, origin or site is refused', () => {
  const key = KEYS.ES256
  assert.throws(() => verifyRegistration(registration(key, { ...expect, cd: { type: 'webauthn.get' } }), expect), /wrong kind/)
  assert.throws(() => verifyRegistration(registration(key, { ...expect, cd: { challenge: b64(Buffer.from('another')) } }), expect), /different request/)
  assert.throws(() => verifyRegistration(registration(key, { ...expect, cd: { origin: 'https://evil.example' } }), expect), /different web address/)
  assert.throws(() => verifyRegistration(registration(key, { ...expect, cd: { origin: 'http://studio.example' } }), expect), /different web address/)
  assert.throws(() => verifyRegistration(registration(key, { ...expect, rpId: 'evil.example' }), expect), /different site/)
  assert.throws(() => verifyRegistration(registration(key, { ...expect, flags: 0x04 }), expect), /present/) // no "user present" flag
  assert.throws(() => verifyRegistration({ ...registration(key, expect), clientDataJSON: 'not json' }, expect), /could not be read/)
  assert.throws(() => verifyRegistration({ ...registration(key, expect), authenticatorData: b64(Buffer.alloc(10)) }, expect), /incomplete/)
})

test('registration: unsupported algorithms, keys that do not match their algorithm, and mismatched ids are refused', () => {
  assert.throws(() => verifyRegistration(registration(KEYS.ES256, { ...expect, alg: -35 }), expect), /not supported/)
  assert.throws(() => verifyRegistration(registration(KEYS.ES256, { ...expect, alg: -257 }), expect), /does not match/)
  assert.throws(() => verifyRegistration(registration(KEYS.RS256, { ...expect, alg: -8 }), expect), /does not match/)
  const p384 = { ...makeKey(-7) }
  p384.spki = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'der', type: 'spki' })
  assert.throws(() => verifyRegistration(registration(p384, expect), expect), /does not match/)
  assert.throws(() => verifyRegistration({ ...registration(KEYS.ES256, expect), publicKey: b64(Buffer.from('garbage')) }, expect), /could not be read/)
  assert.throws(() => verifyRegistration(registration(KEYS.ES256, { ...expect, idInData: Buffer.from('another id') }), expect), /does not match its data/)
  assert.throws(() => verifyRegistration({ ...registration(KEYS.ES256, expect), id: '' }, expect), /no usable id/)
})

test('sign-in: the wrong kind, challenge, origin or site is refused, and so is a missing "present" flag', () => {
  const key = KEYS.Ed25519, saved = verifyRegistration(registration(key, expect), expect)
  const stored = { ...expect, publicKey: saved.publicKey, alg: saved.alg }
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, cd: { type: 'webauthn.create' } }), stored), /wrong kind/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, challenge: b64(Buffer.from('old challenge')) }), stored), /different request/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, origin: 'https://studio.example:8443' }), stored), /different web address/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, rpId: 'example' }), stored), /different site/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, flags: 0x00 }), stored), /present/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, cd: { crossOrigin: true } }), stored), /another site/)
  assert.throws(() => verifyAssertion(assertion(key, expect), { ...stored, alg: -7 }), /does not match/) // stored alg must fit the key
})

test('sign-in: a counter that does not go up means a copied key; a key with no counter (0) is fine', () => {
  const key = KEYS.ES256, saved = verifyRegistration(registration(key, expect), expect)
  const stored = (signCount) => ({ ...expect, publicKey: saved.publicKey, alg: saved.alg, signCount })
  assert.equal(verifyAssertion(assertion(key, { ...expect, count: 6 }), stored(5)), 6)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, count: 5 }), stored(5)), /copy/)
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, count: 3 }), stored(5)), /copy/)
  assert.equal(verifyAssertion(assertion(key, { ...expect, count: 0 }), stored(0)), 0)   // authenticators without a counter
  assert.equal(verifyAssertion(assertion(key, { ...expect, count: 0 }), stored(5)), 0)   // both must be non-zero to compare
})

test('challenges are single use, expire after 5 minutes, and only fit their purpose', () => {
  let t = 1000
  const c = createChallenges({ now: () => t })
  const a = c.issue({ purpose: 'login' })
  assert.match(a.challenge, /^[\w-]{43}$/) // 32 random bytes
  assert.equal(c.take(a.challengeId, 'login').challenge, a.challenge)
  assert.equal(c.take(a.challengeId, 'login'), undefined, 'second use')
  const b = c.issue({ purpose: 'register', username: 'sam' })
  assert.equal(c.take(b.challengeId, 'login'), undefined, 'wrong purpose')
  assert.equal(c.take(b.challengeId, 'register'), undefined, 'the wrong-purpose try used it up')
  const d = c.issue({ purpose: 'login' })
  t += 5 * 60000
  assert.equal(c.take(d.challengeId, 'login'), undefined, 'expired')
  c.issue({ purpose: 'login' }); t += 5 * 60000 + 1; c.sweep(); assert.equal(c.size, 0)
  assert.equal(c.take(undefined, 'login'), undefined); assert.equal(c.take({}, 'login'), undefined)
  const small = createChallenges({ max: 3 })
  for (let i = 0; i < 10; i++) small.issue({ purpose: 'login' })
  assert.equal(small.size, 3, 'the store never grows past its cap')
})

test('origin and relying party id come from the protocol and host', () => {
  assert.deepEqual(originOf({ proto: 'https', host: 'studio.example' }), { origin: 'https://studio.example', rpId: 'studio.example' })
  assert.deepEqual(originOf({ proto: 'http', host: 'localhost:5190' }), { origin: 'http://localhost:5190', rpId: 'localhost' })
  assert.deepEqual(originOf({ proto: 'https, http', host: 'Apps.Example.com:8443, other' }), { origin: 'https://apps.example.com:8443', rpId: 'apps.example.com' })
  assert.equal(originOf({ proto: 'ftp', host: 'x' }).origin, 'http://x')
  assert.equal(originOf({ proto: 'http', host: '[::1]:8787' }).rpId, '[::1]')
})

test('authenticator data: flags, counter and the credential id are read', () => {
  const ad = parseAuthData(authData({ rpId: RP, flags: 0x05, count: 258, credId: Buffer.from('abc') }))
  assert.equal(ad.up, true); assert.equal(ad.uv, true); assert.equal(ad.at, true); assert.equal(ad.signCount, 258)
  assert.equal(ad.credentialId.toString(), 'abc')
  assert.throws(() => parseAuthData(Buffer.alloc(36)), /incomplete/)
  assert.throws(() => parseAuthData('nope'), /incomplete/)
})

test('sign-in and adding a passkey can require that the device checked who is holding it (face, finger, device PIN)', () => {
  const key = KEYS.ES256
  assert.throws(() => verifyRegistration(registration(key, { ...expect, flags: 0x01 }), { ...expect, requireUV: true }), /check who you are/)
  const saved = verifyRegistration(registration(key, expect), { ...expect, requireUV: true })
  const stored = { ...expect, publicKey: saved.publicKey, alg: saved.alg }
  assert.throws(() => verifyAssertion(assertion(key, { ...expect, flags: 0x01 }), { ...stored, requireUV: true }), /check who you are/)
  assert.equal(verifyAssertion(assertion(key, { ...expect, flags: 0x01, count: 3 }), stored), 3, 'unlocking a screen (no requireUV) only needs presence')
  assert.equal(verifyAssertion(assertion(key, { ...expect, count: 4 }), { ...stored, requireUV: true }), 4)
})
