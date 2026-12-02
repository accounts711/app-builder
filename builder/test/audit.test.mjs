// How activity-log entries read to a person. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, fmtValue, auditQuery, roleWord, GROUPS } from '../src/audit-core.ts'

test('a record change shows what changed from and to', () => {
  const d = describe({ at: 'x', kind: 'record', action: 'edit', who: 'sue', key: 1, block: 'Orders grid', app: 'Shop', changes: { Qty: { from: 2, to: 9 }, Note: { from: '', to: 'rush' } } })
  assert.equal(d.what, 'Changed a record (1)')
  assert.match(d.detail, /Qty: 2 → 9/); assert.match(d.detail, /Note: \(empty\) → rush/); assert.match(d.detail, /Orders grid · Shop/)
})
test('a created record lists what was saved', () => {
  const d = describe({ at: 'x', kind: 'record', action: 'create', created: { Customer: 'Fiona', Total: 27.5 }, block: 'Form', app: 'Shop' })
  assert.equal(d.what, 'Added a record'); assert.match(d.detail, /Customer: Fiona · Total: 27.5/)
})
test('many changed fields are summarised', () => {
  const changes = Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['F' + i, { from: 1, to: 2 }]))
  assert.match(describe({ at: 'x', kind: 'record', changes }).detail, /and 3 more/)
})
test('sign-ins, failures and refusals are flagged', () => {
  assert.equal(describe({ at: 'x', kind: 'login', role: 'supervisor', ip: '1.2.3.4' }).detail, 'Supervisor · from 1.2.3.4')
  const bad = describe({ at: 'x', kind: 'login-failed', who: 'sue', reason: 'wrong password', ip: '1.2.3.4' })
  assert.equal(bad.tone, 'warn'); assert.equal(bad.what, 'Failed sign-in as sue')
  assert.equal(describe({ at: 'x', kind: 'login-failed', reason: 'no such account' }).what, 'Failed sign-in')
  const no = describe({ at: 'x', kind: 'denied', action: 'create', error: 'Not allowed', block: 'Form' })
  assert.equal(no.tone, 'warn'); assert.match(no.what, /add a record/)
})
test('admin changes name who and what, with no secrets', () => {
  const u = describe({ at: 'x', kind: 'user', action: 'change person', target: 'tmp', detail: { role: 'supervisor', passwordChanged: true } })
  assert.equal(u.what, 'Change person: tmp'); assert.equal(u.detail, 'role: supervisor · passwordChanged: yes')
  assert.equal(describe({ at: 'x', kind: 'connection', action: 'add connection', detail: { name: 'Shop DB', type: 'nocodb' } }).what, 'Add connection: Shop DB')
  assert.equal(describe({ at: 'x', kind: 'app', action: 'publish', app: 'Shop' }).what, 'Publish: Shop')
})
test('workflow calls turn warm on errors', () => {
  assert.equal(describe({ at: 'x', kind: 'n8n', method: 'POST', path: '/webhook/a', status: 502 }).tone, 'warn')
  assert.equal(describe({ at: 'x', kind: 'n8n', method: 'POST', path: '/webhook/a', status: 200 }).tone, 'normal')
})
test('unknown kinds still show something', () => {
  assert.equal(describe({ at: 'x', kind: 'something-new' }).what, 'Something-new')
})
test('values and queries', () => {
  assert.equal(fmtValue(''), '(empty)'); assert.equal(fmtValue(null), '(empty)'); assert.equal(fmtValue('a'.repeat(100)).length, 61)
  assert.equal(auditQuery({}), ''); assert.equal(auditQuery({ group: 'problems', who: ' sue ', q: 'a b', before: '2026-01-01T00:00:00.000Z' }), '?group=problems&who=sue&q=a+b&before=2026-01-01T00%3A00%3A00.000Z')
  assert.equal(roleWord('editor'), 'Admin'); assert.equal(GROUPS[0].id, '')
})
