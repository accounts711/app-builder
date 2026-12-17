// People: roles, password and PIN rules, PINs, own changes, passkeys, and reading older users.json files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes, scryptSync } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUsers, pinProblem, ROLES } from '../users.mjs'

const withUsers = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-users-'))
  try { return fn(createUsers({ dataDir: dir }), dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('roles are admin, supervisor and floor staff', () => withUsers((u) => {
  assert.deepEqual(ROLES, ['admin', 'supervisor', 'floor'])
  assert.equal(u.create({ username: 'Ann', password: 'ann-pass-1', role: 'admin' }).role, 'admin')
  assert.equal(u.create({ username: 'flo', password: 'flo-pass' }).role, 'floor', 'floor staff by default')
  assert.throws(() => u.create({ username: 'x1', password: 'x-pass-1', role: 'owner' }), /admin, supervisor or floor/)
  assert.equal(u.get('ANN').username, 'ann', 'usernames are lower case')
  assert.throws(() => u.create({ username: 'ann', password: 'ann-pass-2' }), /taken/)
}))

test('passwords: at least 8 characters for admins and 6 for others, for new or changed ones; old ones keep working', () => withUsers((u, dir) => {
  assert.throws(() => u.create({ username: 'boss', password: 'seven77', role: 'admin' }), /at least 8 characters for an admin/)
  assert.throws(() => u.create({ username: 'sue', password: 'five5', role: 'supervisor' }), /at least 6/)
  u.create({ username: 'sue', password: 'six666', role: 'supervisor' })
  assert.throws(() => u.update('sue', { role: 'admin', password: 'seven77' }), /at least 8/, 'judged by the new role')
  u.update('sue', { role: 'admin' }) // no new password: the old one is kept and still works
  assert.ok(u.verify('sue', 'six666'))
  // an account written before these rules, with a 4-character password
  const salt = randomBytes(16), data = JSON.parse(readFileSync(join(dir, 'users.json'), 'utf8'))
  data.users.push({ username: 'old', role: 'floor', apps: [], salt: salt.toString('base64'), hash: scryptSync('abcd', salt, 32).toString('base64'), pv: 'p1', createdAt: '2024-01-01T00:00:00.000Z' })
  writeFileSync(join(dir, 'users.json'), JSON.stringify(data))
  assert.ok(u.verify('old', 'abcd'))
  assert.throws(() => u.setOwnPassword('old', 'abcd', 'abcde'), /at least 6/)
  const pub = u.list().find((x) => x.username === 'old')
  assert.deepEqual({ hasPin: pub.hasPin, passkeys: pub.passkeys, anywhere: pub.anywhere, displayName: pub.displayName }, { hasPin: false, passkeys: [], anywhere: false, displayName: '' })
}))

test('PIN rules: 4 to 8 digits, not one digit repeated, not a straight run', () => {
  for (const ok of ['2580', '1357', '9073', '12345679', '0012', '1243', '7890', '0987']) assert.equal(pinProblem(ok), '', ok)
  for (const bad of ['123', '123456789', '12a4', ' 1234', 1234, undefined, '']) assert.match(pinProblem(bad), /4 to 8 digits/, String(bad))
  for (const bad of ['0000', '1111', '99999999']) assert.match(pinProblem(bad), /same digit/, bad)
  for (const bad of ['1234', '0123', '98765', '43210', '23456789']) assert.match(pinProblem(bad), /straight run/, bad)
})

test('PINs are hashed with their own salt, checked, changed and cleared', () => withUsers((u, dir) => {
  assert.throws(() => u.create({ username: 'flo', password: 'flo-pass', pin: '1234' }), /straight run/)
  const p = u.create({ username: 'flo', password: 'flo-pass', pin: '2580' })
  assert.equal(p.hasPin, true); assert.ok(p.pinSetAt)
  const raw = readFileSync(join(dir, 'users.json'), 'utf8')
  assert.ok(!raw.includes('2580'), 'the PIN is never stored as it is')
  assert.equal(statSync(join(dir, 'users.json')).mode & 0o777, 0o600)
  const rec = u.get('flo'); assert.notEqual(rec.pinSalt, rec.salt)
  assert.equal(u.verifyPin('flo', '2580'), true)
  assert.equal(u.verifyPin('flo', '2581'), false)
  assert.equal(u.verifyPin('nobody', '2580'), false)
  u.update('flo', { pin: '' }) // '' means "no change"
  assert.equal(u.verifyPin('flo', '2580'), true)
  u.update('flo', { pin: '9073' }); assert.equal(u.verifyPin('flo', '9073'), true); assert.equal(u.verifyPin('flo', '2580'), false)
  assert.throws(() => u.update('flo', { pin: '5555' }), /same digit/)
  u.update('flo', { disabled: true }); assert.equal(u.verifyPin('flo', '9073'), false, 'a disabled account cannot unlock'); u.update('flo', { disabled: false })
  const cleared = u.update('flo', { pin: null })
  assert.equal(cleared.hasPin, false); assert.equal(cleared.pinSetAt, undefined)
  assert.equal(u.verifyPin('flo', '9073'), false, 'no PIN: nothing matches')
  assert.equal(u.create({ username: 'nopin', password: 'nopin-1', pin: '' }).hasPin, false)
}))

test('people change their own PIN and password with their current password', () => withUsers((u) => {
  u.create({ username: 'sue', password: 'sue-pass', role: 'supervisor' })
  u.create({ username: 'fay', password: 'fay-pass', role: 'floor' })
  assert.throws(() => u.setOwnPin('fay', 'wrong', '2580'), (e) => e.status === 400 && e.wrongPassword === true)
  assert.throws(() => u.setOwnPin('fay', 'fay-pass', '1111'), /same digit/)
  assert.equal(u.setOwnPin('fay', 'fay-pass', '2580').hasPin, true)
  assert.equal(u.verifyPin('fay', '2580'), true)
  // a PIN is for floor staff only
  assert.throws(() => u.setOwnPin('sue', 'sue-pass', '2580'), /Only floor staff/)
  assert.throws(() => u.create({ username: 'ann', password: 'ann-pass-12', role: 'admin', pin: '2580' }), /Only floor staff/)
  assert.deepEqual(u.pinPeople().map((x) => x.username), ['fay'])
  u.update('fay', { role: 'supervisor' })
  assert.equal(u.get('fay').pinHash, undefined, 'the PIN goes with the floor role')
  assert.equal(u.verifyPin('fay', '2580'), false)
  assert.deepEqual(u.pinPeople(), [])
  const pv = u.get('sue').pv
  assert.throws(() => u.setOwnPassword('sue', 'nope', 'new-pass-1'), (e) => e.wrongPassword === true)
  const next = u.setOwnPassword('sue', 'sue-pass', 'new-pass-1')
  assert.notEqual(next, pv); assert.equal(u.get('sue').pv, next)
  assert.ok(u.verify('sue', 'new-pass-1')); assert.equal(u.verify('sue', 'sue-pass'), undefined)
  assert.equal(u.setDisplayName('sue', '  Sue Smith  ').displayName, 'Sue Smith')
  assert.throws(() => u.setDisplayName('sue', 'x'.repeat(61)), /60/)
  assert.equal(u.setDisplayName('sue', '').displayName, '')
}))

test('an admin edits a person: name, exception, sign out everywhere; the browser view has no secrets', () => withUsers((u) => {
  u.create({ username: 'flo', password: 'flo-pass', displayName: 'Flo', anywhere: true, apps: [1, 2] })
  let p = u.list()[0]
  assert.equal(p.displayName, 'Flo'); assert.equal(p.anywhere, true); assert.deepEqual(p.apps, [1, 2])
  const pv = u.get('flo').pv
  p = u.update('flo', { anywhere: false, displayName: 'Florence', signOutEverywhere: true })
  assert.equal(p.anywhere, false); assert.equal(p.displayName, 'Florence'); assert.notEqual(u.get('flo').pv, pv)
  u.touchLogin('flo', '203.0.113.9')
  p = u.list()[0]
  assert.equal(p.lastLoginIp, '203.0.113.9'); assert.ok(p.lastLogin)
  for (const k of ['salt', 'hash', 'pv', 'pinSalt', 'pinHash', 'webauthnId']) assert.ok(!(k in p), k)
  assert.throws(() => u.update('nobody', { apps: [] }), (e) => e.status === 404)
}))

test('passkeys: added, named, found, counted, renamed and removed', () => withUsers((u) => {
  u.create({ username: 'sam', password: 'sam-pass', role: 'supervisor' })
  u.create({ username: 'kim', password: 'kim-pass' })
  const wid = u.webauthnIdFor('sam')
  assert.match(wid, /^[\w-]{22}$/); assert.equal(u.webauthnIdFor('sam'), wid, 'made once')
  const p = u.addPasskey('sam', { id: 'cred-1', publicKey: 'AAAA', alg: -7, signCount: 3, name: ' iPhone ', transports: ['internal', 'hybrid', 'BAD!', 5] })
  assert.deepEqual(p.passkeys.map((k) => k.name), ['iPhone'])
  assert.ok(!('publicKey' in p.passkeys[0]), 'the public key stays on the server')
  assert.deepEqual(u.get('sam').passkeys[0].transports, ['internal', 'hybrid'])
  assert.equal(u.addPasskey('sam', { id: 'cred-2', publicKey: 'BBBB', alg: -8 }).passkeys[1].name, 'Passkey', 'a default name')
  assert.throws(() => u.addPasskey('kim', { id: 'cred-1', publicKey: 'CCCC', alg: -7 }), (e) => e.status === 409, 'one passkey, one person')
  assert.throws(() => u.addPasskey('sam', { id: 'cred-3', publicKey: 'x', alg: -7, name: 'x'.repeat(41) }), /40/)
  assert.equal(u.findByCredential('cred-2').username, 'sam'); assert.equal(u.findByCredential('nope'), undefined); assert.equal(u.findByCredential(undefined), undefined)
  u.touchPasskey('sam', 'cred-1', 9)
  assert.equal(u.get('sam').passkeys[0].signCount, 9); assert.ok(u.get('sam').passkeys[0].lastUsedAt)
  u.touchPasskey('sam', 'cred-1', 2)
  assert.equal(u.get('sam').passkeys[0].signCount, 9, 'the counter is never lowered')
  assert.equal(u.renamePasskey('sam', 'cred-1', 'Work phone').passkeys[0].name, 'Work phone')
  assert.throws(() => u.renamePasskey('sam', 'cred-1', '  '), /name/)
  assert.throws(() => u.renamePasskey('sam', 'nope', 'x'), (e) => e.status === 404)
  assert.equal(u.removePasskey('sam', 'cred-1'), 'Work phone')
  assert.throws(() => u.removePasskey('sam', 'cred-1'), (e) => e.status === 404)
  assert.deepEqual(u.update('sam', { removePasskey: 'cred-2' }).passkeys, [], 'an admin can remove one too')
  for (let i = 0; i < 20; i++) u.addPasskey('kim', { id: 'k' + i, publicKey: 'x', alg: -7 })
  assert.throws(() => u.addPasskey('kim', { id: 'k20', publicKey: 'x', alg: -7 }), /At most 20/)
}))

test('a removed person is gone from verify, PIN checks and passkey lookups', () => withUsers((u) => {
  u.create({ username: 'tmp', password: 'tmp-pass', pin: '2580' })
  u.addPasskey('tmp', { id: 'c', publicKey: 'x', alg: -7 })
  u.remove('tmp')
  assert.equal(u.verify('tmp', 'tmp-pass'), undefined); assert.equal(u.verifyPin('tmp', '2580'), false); assert.equal(u.findByCredential('c'), undefined)
  assert.doesNotThrow(() => { u.touchLogin('tmp'); u.touchPasskey('tmp', 'c', 1) }, 'touching a removed person is harmless')
}))
