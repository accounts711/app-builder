// People, PINs, passkeys and the studio network: the small rules the screens share. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  pinProblem, passwordProblem, keypadAdd, makePassword, initialOf, relativeTime, deviceName, lockLabel, LOCK_CHOICES, activityEvery,
  filterPeople, roleCounts, sortPeople, toB64url, fromB64url, parseIp, parseNetwork, addressProblem, onNetworks,
} from '../src/people-core.ts'

test('a PIN is 4 to 8 numbers, not one number repeated and not a straight run', () => {
  for (const ok of ['2580', '1357', '9021', '1212', '1243', '0912']) assert.equal(pinProblem(ok), '', ok)
  for (const bad of ['', '123', '12345', '123456789', '12a4', ' 1234', '1234 ']) assert.match(pinProblem(bad), /4 numbers/, bad)
  for (const same of ['0000', '7777']) assert.match(pinProblem(same), /same number/, same)
  for (const run of ['1234', '0123', '9876', '4321']) assert.match(pinProblem(run), /straight run/, run)
})

test('passwords: admins need 8 characters, everyone else 6', () => {
  assert.equal(passwordProblem('abcdefg', 'admin'), 'A password needs at least 8 characters for an admin.')
  assert.equal(passwordProblem('abcdefgh', 'admin'), '')
  assert.equal(passwordProblem('abcde', 'floor'), 'A password needs at least 6 characters.')
  assert.equal(passwordProblem('abcdef', 'supervisor'), '')
})

test('the keypad adds digits up to eight and ignores anything else', () => {
  assert.equal(keypadAdd('12', '3'), '123')
  assert.equal(keypadAdd('12345678', '9'), '12345678')
  assert.equal(keypadAdd('12', 'x'), '12')
  assert.equal(keypadAdd('12', '10'), '12')
})

test('generated passwords are three groups of four easy-to-read characters, long enough for an admin', () => {
  let seed = 7
  const random = (n) => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256)
  const pw = makePassword(random)
  assert.match(pw, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/)
  assert.equal(passwordProblem(pw, 'admin'), '')
  assert.notEqual(makePassword(random), pw)
  // bytes that would favour some letters are skipped, so all-high bytes still finish once good ones come
  let calls = 0
  assert.match(makePassword((n) => (calls++ < 3 ? new Uint8Array(n).fill(255) : Uint8Array.from({ length: n }, (_, i) => i))), /^abcd-efgh-jkmn$/)
})

test('avatars show the first letter, times read in plain words', () => {
  assert.equal(initialOf('sam'), 'S'); assert.equal(initialOf('  Éamon'), 'É'); assert.equal(initialOf(''), '?'); assert.equal(initialOf(undefined), '?')
  const now = new Date(2026, 11, 17, 12, 0, 0).getTime()
  const ago = (ms) => new Date(now - ms).toISOString()
  assert.equal(relativeTime(ago(10e3), now), 'just now')
  assert.equal(relativeTime(ago(60e3), now), '1 minute ago')
  assert.equal(relativeTime(ago(25 * 60e3), now), '25 minutes ago')
  assert.equal(relativeTime(ago(3 * 3600e3), now), '3 hours ago')
  assert.equal(relativeTime(ago(30 * 3600e3), now), 'yesterday')
  assert.equal(relativeTime(ago(4 * 86400e3), now), '4 days ago')
  assert.equal(relativeTime(new Date(2026, 2, 12).toISOString(), now), '12 Mar')
  assert.equal(relativeTime(new Date(2025, 2, 12).toISOString(), now), '12 Mar 2025')
  assert.equal(relativeTime(ago(-60e3), now), 'just now') // a clock slightly ahead
  assert.equal(relativeTime(undefined, now), ''); assert.equal(relativeTime('not a date', now), '')
})

test('a new passkey is named after the device it is added on', () => {
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'iPhone')
  assert.equal(deviceName('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'iPad')
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'iPad') // iPadOS asks for the desktop site
  assert.equal(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'Mac')
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'Windows PC')
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari'), 'Android phone')
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 13; SM-X200) Safari'), 'Android tablet')
  assert.equal(deviceName('Mozilla/5.0 (X11; CrOS x86_64 15000)'), 'Chromebook')
  assert.equal(deviceName('Mozilla/5.0 (X11; Linux x86_64)'), 'Linux computer')
  assert.equal(deviceName(''), 'This device')
})

test('lock times: the allowed choices, their words, and how often use is reported', () => {
  assert.deepEqual([...LOCK_CHOICES], [0, 1, 2, 5, 10, 15, 30, 60, 120, 240])
  assert.deepEqual(LOCK_CHOICES.map(lockLabel), ['Never', '1 minute', '2 minutes', '5 minutes', '10 minutes', '15 minutes', '30 minutes', '1 hour', '2 hours', '4 hours'])
  assert.equal(lockLabel(90), '90 minutes')
  assert.equal(activityEvery(30), 60000)  // once a minute is plenty
  assert.equal(activityEvery(1), 30000)   // twice within a 1-minute lock, so someone working never gets locked
  assert.equal(activityEvery(0.1), 10000) // never more often than every 10 seconds
})

test('the people list: search, role chips with counts, admins first then by name', () => {
  const list = [
    { username: 'zoe', role: 'floor' }, { username: 'sam', displayName: 'Sam Byrne', role: 'supervisor' },
    { username: 'ann', role: 'admin' }, { username: 'bob', displayName: 'Robert', role: 'floor', disabled: true },
  ]
  assert.deepEqual(filterPeople(list, 'byr', '').map((u) => u.username), ['sam'])
  assert.deepEqual(filterPeople(list, ' ROB ', '').map((u) => u.username), ['bob'])
  assert.deepEqual(filterPeople(list, '', 'floor').map((u) => u.username), ['zoe', 'bob'])
  assert.deepEqual(filterPeople(list, 'sam', 'floor'), [])
  assert.deepEqual(roleCounts(list), { '': 4, admin: 1, supervisor: 1, floor: 2 })
  assert.deepEqual(sortPeople(list).map((u) => u.username), ['ann', 'sam', 'bob', 'zoe']) // "Robert" sorts before "zoe"
})

test('base64url goes both ways, with no padding or + and /', () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 254, 255])
  const s = toB64url(bytes)
  assert.equal(s, 'AAEC-vv8_f7_')
  assert.deepEqual([...fromB64url(s)], [...bytes])
  for (const n of [0, 1, 2, 3, 4, 5, 31, 32, 33]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256)
    assert.deepEqual([...fromB64url(toB64url(b))], [...b], `length ${n}`)
    assert.doesNotMatch(toB64url(b), /[+/=]/)
  }
  assert.equal(toB64url(bytes.buffer), s)                      // an ArrayBuffer works too
  assert.equal(toB64url(new DataView(bytes.buffer, 1, 2)), 'AQI') // and a view into part of one
})

test('addresses: IPv4, IPv6 (short forms too) and ranges are read like the server reads them', () => {
  assert.deepEqual(parseIp('203.0.113.7'), { v: 4, n: 0xcb007107n })
  assert.deepEqual(parseIp('::ffff:203.0.113.7'), { v: 4, n: 0xcb007107n })
  assert.equal(parseIp('2001:db8::1').v, 6)
  assert.equal(parseIp('2001:db8::1').n, parseIp('2001:0db8:0000:0000:0000:0000:0000:0001').n)
  assert.equal(parseIp('::').n, 0n); assert.equal(parseIp('::1').n, 1n)
  assert.equal(parseIp('fe80::1%en0').v, 6)
  for (const bad of ['256.1.1.1', '1.2.3', '1:2:3:4:5:6:7:8:9', '1::2::3', '12345::', 'hello', '', '1.2.3.4.5', ':1:2:3:4:5:6:7']) assert.equal(parseIp(bad), null, bad)
  assert.deepEqual(parseNetwork('203.0.113.0/24'), { v: 4, n: 0xcb007100n, len: 24 })
  assert.equal(parseNetwork('2001:db8:12::/48').len, 48)
  assert.equal(parseNetwork('10.0.0.1').len, 32)
  for (const bad of ['10.0.0.0/33', '10.0.0.0/', '10.0.0.0/8/8', '2001:db8::/129', '/24']) assert.equal(parseNetwork(bad), null, bad)
  assert.equal(addressProblem('203.0.113.0/24'), '')
  assert.match(addressProblem('studio wifi'), /Not an address/)
  assert.equal(addressProblem('  '), 'Type an address.')
})

test('is this address on the studio network?', () => {
  const nets = ['203.0.113.0/24', '198.51.100.9', '2001:db8:12::/48', 'nonsense']
  assert.equal(onNetworks('203.0.113.200', nets), true)
  assert.equal(onNetworks('::ffff:203.0.113.5', nets), true)
  assert.equal(onNetworks('203.0.114.1', nets), false)
  assert.equal(onNetworks('198.51.100.9', nets), true)
  assert.equal(onNetworks('198.51.100.10', nets), false)
  assert.equal(onNetworks('2001:db8:12:ffff::1', nets), true)
  assert.equal(onNetworks('2001:db8:13::1', nets), false)
  assert.equal(onNetworks('10.1.2.3', ['0.0.0.0/0']), true)
  assert.equal(onNetworks(undefined, nets), false)
  assert.equal(onNetworks('203.0.113.7', []), false)
})

test('a made-up PIN always follows the rules, and addresses are checked', async () => {
  const { makePin, emailProblem } = await import('../src/people-core.ts')
  let n = 0
  const random = (k) => Uint8Array.from({ length: k }, () => (n = (n * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255)
  for (let i = 0; i < 2000; i++) assert.equal(pinProblem(makePin(random)), '')
  let calls = 0
  assert.equal(makePin(() => (calls++ ? Uint8Array.from([2, 5, 8, 0]) : new Uint8Array(16))), '2580', '0000 is thrown away')
  for (const ok of ['a@example.com', ' Sam.Byrne+x@Example.co.uk ']) assert.equal(emailProblem(ok), '')
  for (const bad of ['', 'sam', 'sam@', 'sam@example', 'a b@example.com']) assert.ok(emailProblem(bad), bad)
})
