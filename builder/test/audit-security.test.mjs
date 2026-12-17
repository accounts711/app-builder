// How the sign-in security entries (passkeys, PINs, the lock screen, the studio network) read in the activity log.
import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, roleWord } from '../src/audit-core.ts'

test('sign-ins say when a passkey was used, and network refusals are flagged', () => {
  assert.equal(describe({ at: 'x', kind: 'login', method: 'passkey', role: 'floor', ip: '1.2.3.4' }).what, 'Signed in with a passkey')
  assert.equal(describe({ at: 'x', kind: 'login', method: 'password', role: 'floor' }).what, 'Signed in')
  const net = describe({ at: 'x', kind: 'login-blocked', who: 'flo', role: 'floor', reason: 'network', ip: '9.9.9.9' })
  assert.equal(net.what, 'Refused flo: not on the studio network'); assert.equal(net.tone, 'warn'); assert.equal(net.detail, 'Floor staff · from 9.9.9.9')
  assert.equal(describe({ at: 'x', kind: 'login-blocked', reason: 'too many wrong passwords' }).what, 'Sign-ins paused') // the old meaning still reads the same
  assert.equal(roleWord('admin'), 'Admin')
})

test('the lock screen: unlocks, wrong tries and being signed out', () => {
  assert.equal(describe({ at: 'x', kind: 'unlock', method: 'pin' }).what, 'Unlocked the screen with their PIN')
  assert.equal(describe({ at: 'x', kind: 'unlock', detail: { method: 'passkey' } }).what, 'Unlocked the screen with a passkey')
  assert.equal(describe({ at: 'x', kind: 'unlock' }).what, 'Unlocked the screen')
  const bad = describe({ at: 'x', kind: 'unlock-failed', method: 'pin', detail: { attemptsLeft: 2 }, ip: '1.2.3.4' })
  assert.equal(bad.what, 'Wrong PIN on the lock screen'); assert.equal(bad.detail, '2 tries left · from 1.2.3.4'); assert.equal(bad.tone, 'warn')
  assert.equal(describe({ at: 'x', kind: 'unlock-failed' }).detail, '')
  assert.equal(describe({ at: 'x', kind: 'unlock-ended' }).tone, 'warn')
})

test('passkeys, PINs and security settings name what changed, never a secret', () => {
  assert.equal(describe({ at: 'x', kind: 'passkey', action: 'added', who: 'sam', target: 'sam', detail: { name: 'iPhone' } }).what, 'Added a passkey “iPhone”')
  assert.equal(describe({ at: 'x', kind: 'passkey', action: 'removed', who: 'admin', target: 'sam', detail: { name: 'iPad' } }).what, 'Removed a passkey “iPad” for sam')
  assert.equal(describe({ at: 'x', kind: 'pin', action: 'set', who: 'sam', target: 'sam' }).what, 'Set their PIN')
  assert.equal(describe({ at: 'x', kind: 'pin', action: 'cleared', who: 'admin', target: 'flo' }).what, 'Removed the PIN for flo')
  const s = describe({ at: 'x', kind: 'security', detail: { lockMinutes: 'floor 5 → 2', networks: 1 } })
  assert.equal(s.what, 'Changed the security settings'); assert.equal(s.detail, 'lockMinutes: floor 5 → 2 · networks: 1')
})
