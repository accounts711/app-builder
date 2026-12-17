// Sign-in security settings: studio network addresses (IPv4 and IPv6 ranges), who may sign in from where, and saving.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULTS, allowedUnder, createSecurity, matcherFor, matches, parseAddress, plainIp, validate } from '../security.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'ab-security-'))
const nets = (...addresses) => addresses.map((address, i) => ({ id: 'n' + i, label: 'Net ' + i, address }))

test('addresses and ranges are read; anything else is not', () => {
  assert.deepEqual(parseAddress('203.0.113.7'), { ip: '203.0.113.7', type: 'ipv4' })
  assert.deepEqual(parseAddress(' 203.0.113.0/24 '), { ip: '203.0.113.0', prefix: 24, type: 'ipv4' })
  assert.deepEqual(parseAddress('2001:db8:12::/48'), { ip: '2001:db8:12::', prefix: 48, type: 'ipv6' })
  assert.deepEqual(parseAddress('::ffff:10.0.0.1'), { ip: '10.0.0.1', type: 'ipv4' })
  for (const bad of ['', 'studio', '203.0.113', '203.0.113.0/33', '2001:db8::/129', '256.1.1.1', '1.2.3.4/', '1.2.3.4/24/1', 'http://1.2.3.4', '1.2.3.4 5.6.7.8'])
    assert.equal(parseAddress(bad), undefined, bad)
  assert.equal(plainIp('::ffff:192.0.2.1'), '192.0.2.1'); assert.equal(plainIp('fe80::1%en0'), 'fe80::1')
})

test('IPv4 ranges and single addresses match exactly what they cover', () => {
  const list = matcherFor(nets('203.0.113.0/24', '198.51.100.7', '10.0.0.0/8'))
  for (const ip of ['203.0.113.0', '203.0.113.255', '198.51.100.7', '10.200.3.4', '::ffff:203.0.113.9']) assert.equal(matches(list, ip), true, ip)
  for (const ip of ['203.0.114.1', '198.51.100.8', '11.0.0.1', '2001:db8::1', '', 'nonsense', undefined]) assert.equal(matches(list, ip), false, String(ip))
})

test('IPv6 ranges match exactly what they cover', () => {
  const list = matcherFor(nets('2001:db8:12::/48', '2001:db8:99::5'))
  for (const ip of ['2001:db8:12::1', '2001:db8:12:ffff:ffff:ffff:ffff:ffff', '2001:DB8:12:5::9', '2001:db8:99::5']) assert.equal(matches(list, ip), true, ip)
  for (const ip of ['2001:db8:13::1', '2001:db8:99::6', '203.0.113.1', 'fe80::1']) assert.equal(matches(list, ip), false, ip)
  assert.equal(matches(matcherFor(nets('fe80::/10')), 'fe80::1%en0'), true, 'a zone id is ignored')
})

test('settings are checked with plain messages', () => {
  assert.deepEqual(validate({}), structuredClone(DEFAULTS))
  assert.throws(() => validate({ networks: [{ address: 'studio wifi' }] }), /not an internet address/)
  assert.throws(() => validate({ networks: [{ address: '1.2.3.4', label: 'x'.repeat(41) }] }), /40 characters/)
  assert.throws(() => validate({ networks: Array.from({ length: 51 }, (_, i) => ({ address: `10.0.${i}.1` })) }), /At most 50/)
  assert.doesNotThrow(() => validate({ networks: Array.from({ length: 50 }, (_, i) => ({ address: `10.0.${i}.1` })) }))
  assert.throws(() => validate({ networks: 'x' }), /list/)
  assert.throws(() => validate({ where: { floor: 'studio' } }), /studio network first/)
  assert.throws(() => validate({ where: { floor: 'somewhere' } }), /anywhere/)
  assert.throws(() => validate({ lockMinutes: { floor: 3 } }), /Lock after/)
  assert.throws(() => validate({ lockMinutes: { floor: -1 } }), /Lock after/)
  const ok = validate({ networks: [{ address: '203.0.113.0/24', label: ' Studio ' }], where: { floor: 'studio' }, lockMinutes: { floor: 0, admin: 240 }, passkeys: false, extra: 1 })
  assert.equal(ok.networks[0].label, 'Studio'); assert.match(ok.networks[0].id, /^[\w-]+$/)
  assert.deepEqual(ok.where, { admin: 'anywhere', supervisor: 'anywhere', floor: 'studio' })
  assert.deepEqual(ok.lockMinutes, { admin: 240, supervisor: 15, floor: 0 })
  assert.equal(ok.passkeys, false); assert.equal(ok.extra, undefined)
  // taking the last network away while a role is kept to it is refused
  assert.throws(() => validate({ networks: [] }, ok), /studio network first/)
})

test('who may sign in from where', () => {
  const s = validate({ networks: nets('203.0.113.0/24'), where: { floor: 'studio', supervisor: 'studio' } })
  const list = matcherFor(s.networks)
  const inside = '203.0.113.20', outside = '192.0.2.1'
  assert.equal(allowedUnder(s, list, { policyRole: 'floor' }, inside), true)
  assert.equal(allowedUnder(s, list, { policyRole: 'floor' }, outside), false)
  assert.equal(allowedUnder(s, list, { policyRole: 'floor', account: { anywhere: true } }, outside), true, "the person's own exception")
  assert.equal(allowedUnder(s, list, { policyRole: 'admin' }, outside), true, 'admins: anywhere by default')
  assert.equal(allowedUnder({ ...s, where: { ...s.where, admin: 'studio' } }, list, { policyRole: 'admin', shared: true }, outside), true, 'the shared admin password always gets in')
  assert.equal(allowedUnder({ ...s, where: { ...s.where, admin: 'studio' } }, list, { policyRole: 'admin', account: {} }, outside), false)
})

test('saved settings are private (0600), survive a restart, and a broken file falls back to the defaults', () => {
  const dir = tmp()
  try {
    const a = createSecurity({ dataDir: dir })
    assert.deepEqual(a.get(), structuredClone(DEFAULTS))
    assert.equal(a.onStudioNetwork('203.0.113.5'), false)
    const saved = a.save({ networks: [{ label: 'Studio', address: '203.0.113.0/24' }], where: { floor: 'studio' } })
    assert.equal(statSync(join(dir, 'security.json')).mode & 0o777, 0o600)
    assert.equal(a.onStudioNetwork('203.0.113.5'), true)
    assert.equal(a.allowedFrom({ policyRole: 'floor' }, '192.0.2.1'), false)
    // a change that would leave someone out can be looked at before it is saved
    const next = a.preview({ where: { supervisor: 'studio' } })
    assert.equal(a.allowedWith(next, { policyRole: 'supervisor' }, '192.0.2.1'), false)
    assert.equal(a.allowedFrom({ policyRole: 'supervisor' }, '192.0.2.1'), true, 'preview changed nothing')
    assert.throws(() => a.save({ lockMinutes: { admin: 7 } }), /Lock after/)
    const b = createSecurity({ dataDir: dir }) // a restart
    assert.deepEqual(b.get(), saved)
    assert.equal(b.onStudioNetwork('203.0.113.5'), true)
    const got = b.get(); got.networks.length = 0
    assert.equal(b.get().networks.length, 1, 'get() hands out a copy')
    writeFileSync(join(dir, 'security.json'), '{ broken')
    const err = console.error; console.error = () => {}
    try { assert.deepEqual(createSecurity({ dataDir: dir }).get(), structuredClone(DEFAULTS)) } finally { console.error = err }
    assert.equal(readFileSync(join(dir, 'security.json'), 'utf8'), '{ broken', 'never overwritten just by reading')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
