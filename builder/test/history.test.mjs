// The record history panel's logic. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { show, initials, hueOf, dayLabel, ago, toItems, lines, sampleHistory, mergeEntries } from '../src/history-core.ts'

const NOW = new Date(2026, 10, 14, 15, 0, 0)
const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).toISOString()

test('values: empty is null, tick boxes are Yes/No, long text is cut', () => {
  assert.equal(show(''), null); assert.equal(show(null), null); assert.equal(show(undefined), null)
  assert.equal(show(true), 'Yes'); assert.equal(show(false), 'No'); assert.equal(show(0), '0')
  assert.equal(show('x'.repeat(300)).length, 201)
})
test('initials and colours are steady', () => {
  assert.equal(initials('sue'), 'S'); assert.equal(initials('sue.murphy'), 'SM'); assert.equal(initials(undefined), '?')
  assert.equal(hueOf('Sue'), hueOf('sue')); assert.notEqual(hueOf('sue'), hueOf('flo'))
  assert.ok(hueOf('anyone') >= 0 && hueOf('anyone') < 360)
})
test('day headings and relative times', () => {
  assert.equal(dayLabel(at(14, 9), NOW), 'Today'); assert.equal(dayLabel(at(13, 23), NOW), 'Yesterday')
  assert.match(dayLabel(at(2, 9), NOW), /2/)
  assert.equal(ago(new Date(+NOW - 10000).toISOString(), NOW), 'just now')
  assert.equal(ago(new Date(+NOW - 5 * 60000).toISOString(), NOW), '5 min ago')
  assert.equal(ago(new Date(+NOW - 2 * 3600000).toISOString(), NOW), '2 h ago')
  assert.equal(ago('nonsense', NOW), '')
})
test('messages: a run from the same person is folded, a new day starts a heading', () => {
  const e = (who, d, h, m) => ({ at: at(d, h, m), who, action: 'edit', changes: { A: { from: 1, to: 2 } } })
  const items = toItems([e('sue', 13, 9, 0), e('sue', 13, 9, 5), e('flo', 13, 9, 6), e('flo', 13, 12, 0), e('flo', 14, 9, 0)], NOW)
  assert.deepEqual(items.map((i) => i.head), [true, false, true, true, true])
  assert.deepEqual(items.map((i) => i.day), ['Yesterday', undefined, undefined, undefined, 'Today'])
  assert.deepEqual(toItems([]), [])
})
test('lines: edits show before and after, a new record shows what was saved', () => {
  assert.deepEqual(lines({ at: 'x', action: 'edit', changes: { Qty: { from: 2, to: 9 }, Note: { from: '', to: 'rush' } } }),
    [{ field: 'Qty', from: '2', to: '9' }, { field: 'Note', from: null, to: 'rush' }])
  assert.deepEqual(lines({ at: 'x', action: 'create', created: { Customer: 'Fiona' } }), [{ field: 'Customer', from: null, to: 'Fiona' }])
  assert.deepEqual(lines({ at: 'x', action: 'edit' }), [])
})
test('the sample shows a created record and two edits, oldest first, folded by person', () => {
  const e = sampleHistory(NOW)
  assert.deepEqual(e.map((x) => x.action), ['create', 'edit', 'edit'])
  assert.deepEqual([...e.map((x) => x.at)].sort(), e.map((x) => x.at))
  assert.equal(toItems(e, NOW).length, 3)
  assert.ok(lines(e[1])[0].from && lines(e[1])[0].to)
})
test('NocoDB entries: tagged, not folded into a person\'s own run, and notes have no lines', () => {
  const e = (who, src, m) => ({ at: at(13, 9, m), who, source: src, action: 'edit', changes: { A: { from: 1, to: 2 } } })
  const items = toItems([e('sue', undefined, 0), e('sue', 'nocodb', 1), e('sue', undefined, 2)], NOW)
  assert.deepEqual(items.map((i) => i.head), [true, true, true]) // a name from NocoDB with the same text is a different person
  assert.deepEqual(lines({ at: 'x', action: 'note', note: 'Deleted this record', source: 'nocodb' }), [])
})

test('merging older changes into what is shown: oldest first, each change once, whatever order they arrive in', () => {
  const e = (at, who, to) => ({ at, who, action: 'edit', changes: { Qty: { from: 0, to } } })
  const recent = [e('2026-11-10T10:00:00Z', 'sue', 3), e('2026-11-12T10:00:00Z', 'flo', 4)]
  const older = [e('2026-09-01T10:00:00Z', 'sue', 1), e('2026-10-01T10:00:00Z', 'sue', 2)]
  const all = mergeEntries(recent, older)
  assert.deepEqual(all.map((x) => x.changes.Qty.to), [1, 2, 3, 4])
  assert.equal(mergeEntries(all, recent).length, 4)              // a refresh brings the same newest changes again: no copies
  assert.equal(mergeEntries(all, [...older, ...recent]).length, 4)
  assert.equal(mergeEntries([], []).length, 0)
  const sameTime = [e('2026-11-12T10:00:00Z', 'sue', 5), e('2026-11-12T10:00:00Z', 'flo', 6)]
  assert.equal(mergeEntries(sameTime, []).length, 2)             // two people at the same moment are two changes
})
