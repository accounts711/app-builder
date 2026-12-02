// The activity log: what is written, what is hidden, rotation, filtering and paging. Runs the module on its own.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clean, createAudit, toCsv, KIND_GROUPS } from '../audit.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'ab-audit-'))

test('secret-looking keys are hidden, but what people typed into records is kept', () => {
  const c = clean({ kind: 'user', password: 'hunter2', detail: { token: 'abc', apiKey: 'k', name: 'ok', passwordChanged: true }, changes: { Password: { from: 'a', to: 'b' }, Qty: { from: 1, to: 2 } } })
  assert.equal(c.password, '[hidden]')
  assert.equal(c.detail.token, '[hidden]'); assert.equal(c.detail.apiKey, '[hidden]'); assert.equal(c.detail.name, 'ok')
  assert.deepEqual(c.changes.Password, { from: 'a', to: 'b' }) // a column that happens to be called Password is data, not a secret of ours
  assert.deepEqual(c.changes.Qty, { from: 1, to: 2 })
})

test('long text is cut and odd values do not break the writer', () => {
  assert.equal(clean('x'.repeat(2000)).length, 501)
  const loop = {}; loop.self = loop
  assert.doesNotThrow(() => JSON.stringify(clean(loop)))
  assert.equal(clean(undefined), undefined)
})

test('entries are appended with a time, in order, and read back newest first', () => {
  const dir = tmp()
  try {
    const a = createAudit({ dir })
    for (let i = 1; i <= 5; i++) a.write({ kind: 'login', who: 'u' + i })
    const { entries, next } = a.read({ limit: 10 })
    assert.deepEqual(entries.map((e) => e.who), ['u5', 'u4', 'u3', 'u2', 'u1'])
    assert.equal(next, undefined)
    const times = entries.map((e) => e.at); assert.deepEqual([...times].sort().reverse(), times)
    assert.equal(new Set(times).size, 5) // every time is different, so paging by time is exact
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('paging: before= continues where the last page stopped', () => {
  const dir = tmp()
  try {
    const a = createAudit({ dir })
    for (let i = 1; i <= 7; i++) a.write({ kind: 'record', who: 'u' + i })
    const p1 = a.read({ limit: 3 }); assert.deepEqual(p1.entries.map((e) => e.who), ['u7', 'u6', 'u5']); assert.ok(p1.next)
    const p2 = a.read({ limit: 3, before: p1.next }); assert.deepEqual(p2.entries.map((e) => e.who), ['u4', 'u3', 'u2']); assert.ok(p2.next)
    const p3 = a.read({ limit: 3, before: p2.next }); assert.deepEqual(p3.entries.map((e) => e.who), ['u1']); assert.equal(p3.next, undefined)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('filters: kind group, person (any case), text', () => {
  const dir = tmp()
  try {
    const a = createAudit({ dir })
    a.write({ kind: 'login', who: 'Sue' }); a.write({ kind: 'record', who: 'sue', table: 'orders', changes: { Item: { from: 'Mug', to: 'Jug' } } })
    a.write({ kind: 'login-failed', ip: '1.2.3.4' }); a.write({ kind: 'user', who: 'admin', target: 'bob' })
    assert.equal(a.read({ kinds: KIND_GROUPS.problems }).entries.length, 1)
    assert.equal(a.read({ who: 'SUE' }).entries.length, 2)
    assert.equal(a.read({ q: 'jug' }).entries.length, 1)
    assert.equal(a.read({ kinds: KIND_GROUPS.admin, who: 'sue' }).entries.length, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('entries from before there were kinds count as record changes, and bad lines are skipped', () => {
  const dir = tmp()
  try {
    writeFileSync(join(dir, 'audit.log'), JSON.stringify({ at: '2026-01-01T00:00:00.000Z', who: 'old', table: 'orders', changes: {} }) + '\nnot json\n\n')
    const a = createAudit({ dir })
    const { entries } = a.read({})
    assert.equal(entries.length, 1); assert.equal(entries[0].kind, 'record'); assert.equal(entries[0].action, 'edit')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('rotation keeps a fixed number of older files and reads across them', () => {
  const dir = tmp()
  try {
    const a = createAudit({ dir, maxBytes: 300, keep: 2 })
    for (let i = 1; i <= 40; i++) a.write({ kind: 'login', who: 'user-number-' + i })
    assert.ok(existsSync(join(dir, 'audit.log.1'))); assert.ok(existsSync(join(dir, 'audit.log.2')))
    assert.ok(!existsSync(join(dir, 'audit.log.3'))) // the oldest is dropped
    const { entries } = a.read({ limit: 100 })
    assert.equal(entries[0].who, 'user-number-40')
    assert.ok(entries.length < 40 && entries.length > 5) // some history is gone, the rest reads newest first across files
    const nums = entries.map((e) => Number(e.who.split('-').pop())); assert.deepEqual([...nums].sort((x, y) => y - x), nums)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a huge entry is trimmed instead of bloating the log, and a missing folder is not fatal', () => {
  const dir = tmp()
  try {
    const a = createAudit({ dir })
    const changes = {}; for (let i = 0; i < 60; i++) changes['F' + i] = 'y'.repeat(400)
    a.write({ kind: 'record', who: 'u', changes })
    const line = readFileSync(join(dir, 'audit.log'), 'utf8').trim()
    assert.ok(line.length < 17000); assert.equal(JSON.parse(line).truncated, true)
    const bad = createAudit({ dir: join(dir, 'audit.log', 'nope') }) // a file where a folder should be
    assert.doesNotThrow(() => bad.write({ kind: 'login' }))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('CSV: quoted, and spreadsheet formulas are defused', () => {
  const csv = toCsv([{ at: '2026-01-01T00:00:00.000Z', kind: 'record', who: '=HYPERLINK("x")', changes: { A: { from: 'a,b', to: 'c' } } }])
  const [head, row] = csv.trim().split('\r\n')
  assert.ok(head.startsWith('When,Kind,Who'))
  assert.ok(row.includes(`"'=HYPERLINK(""x"")"`))
  assert.ok(row.includes('""from"":""a,b""'))
})

test('audit.read: "since" stops at the first older line, so a long log is not read to the end; oldest() needs only the first line', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'ab-since-'))
  try {
    const mk = (at, extra = {}) => JSON.stringify({ at, kind: 'record', action: 'edit', table: 't', key: 1, ...extra })
    const old = Array.from({ length: 2000 }, (_, i) => mk(new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), { changes: { A: { from: i, to: i + 1 } } }))
    const recent = ['2026-11-10T10:00:00.000Z', '2026-11-12T10:00:00.000Z'].map((a) => mk(a))
    const long = mk('2026-01-01T00:00:00.000Z', { changes: { Note: { from: '', to: 'x'.repeat(9000) } } }) // a line far longer than any buffer we peek at
    writeFileSync(join(dir, 'audit.log'), [long, ...old, ...recent].join('\n') + '\n')
    const log = createAudit({ dir })
    let parsed = 0
    const r = log.read({ since: '2026-11-01T00:00:00.000Z', limit: 100, match: () => { parsed++; return true } })
    assert.deepEqual(r.entries.map((e) => e.at), ['2026-11-12T10:00:00.000Z', '2026-11-10T10:00:00.000Z'])
    assert.ok(parsed <= 3, `only the recent lines were looked at (${parsed})`)
    assert.equal(log.oldest(), '2026-01-01T00:00:00.000Z')
    const older = log.read({ before: '2026-11-01T00:00:00.000Z', limit: 1 })
    assert.equal(older.entries.length, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
