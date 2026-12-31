// When something counts as finished, which rows of the blocked times cannot be read, and what a board may also set.
import test from 'node:test'
import assert from 'node:assert/strict'
import { endFieldOf, overAt } from '../src/relatedlist-core.ts'
import { blockedOf, dayState, planDay, unreadRows } from '../src/times-core.ts'
import { stampFields } from '../src/action-core.ts'

const cols = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Start', uidt: 'DateTime' }, { title: 'End', uidt: 'DateTime' }, { title: 'Until', uidt: 'Time' }]
const at = (h, d = 9) => new Date(2026, 10, d, h), iso = (h, d) => at(h, d).toISOString()
test('finished: by the end when there is one, whether it is chosen, named like the start, or only a time of day', () => {
  const row = { Start: iso(9), End: iso(23) }, c = { startField: 'Start' }
  assert.equal(overAt(row, c, cols), +at(23), '9 to 23 is not over at 16')
  assert.equal(endFieldOf(c, cols), 'End'); assert.equal(endFieldOf({ ...c, lasts: 60 }, cols), undefined); assert.equal(endFieldOf({ ...c, endField: 'Until' }, cols), 'Until')
  assert.equal(overAt(row, { ...c, lasts: 60 }, cols), +at(10), 'a length somebody set is kept')
  assert.equal(overAt({ Start: iso(9), End: null }, c, cols), +at(11)); assert.equal(overAt({ Start: iso(9), End: iso(8) }, c, cols), +at(11), 'an end before the start says nothing')
  const t = { startField: 'Start', endField: 'Until' }
  assert.equal(overAt({ Start: iso(9), Until: '23:00:00' }, t, cols), +at(23)); assert.equal(overAt({ Start: iso(22), Until: '01:00:00' }, t, cols), +at(1, 10), 'past midnight')
  assert.equal(overAt({ Start: '2026-11-09', Until: '17:00:00' }, t, cols), +at(17)); assert.equal(overAt({ Start: '2026-11-09', Until: '01:00:00' }, t, cols), +at(1, 10))
  assert.equal(overAt({ Start: iso(9), Until: null }, t, cols), +at(11)); assert.equal(overAt({ Start: [iso(9)], End: [iso(23)] }, { startField: 'Start', endField: 'End' }, cols), +at(23), 'looked up')
})
test('blocked times with no readable day are named, and a row whose times are gone is an open day', () => {
  const b = { dateField: 'Day', timeField: 'T' }, rows = [{ Id: 4, Day: 'soon', T: '9:00' }, { Id: 5, Day: null, T: '10:00' }, { Id: 6, Day: null, T: '' }, { Id: 7, Day: '2026-11-09', T: '' }, { Id: 8, Day: '2026-11-10', T: null }]
  assert.deepEqual(unreadRows(rows, b, 'Id'), [{ key: 4, date: 'soon' }, { key: 5, date: '' }]); const got = blockedOf(rows, b, 'Id'); assert.equal(got.unread, 2)
  for (const d of ['2026-11-09', '2026-11-10']) assert.equal(dayState(['09:00'], got.days.get(d).times), 'open')
  assert.deepEqual(planDay({ day: '2026-11-09', times: ['09:00'], reason: '', seen: [] }, got.days.get('2026-11-09'), 'day').map((x) => x.key), [7], 'and is used again')
})
test('a board is offered the dates its own buttons set with the same stage', () => {
  const b = (id, set, o = {}) => ({ id, kind: 'update', label: id, webhook: '', set, ...o }), now = { field: 'Changed', value: 'Now' }
  assert.deepEqual(stampFields([b('a', [{ field: 'Stage', value: 'Dry' }, now]), b('b', [{ field: 'Stage', value: 'Wet' }, now, { field: 'Note', value: 'x' }])], 'Stage'), [{ field: 'Changed', value: 'now' }])
  assert.deepEqual(stampFields([b('a', [now], { prompts: [{ field: 'Stage' }] })], 'Stage').length, 1)
  assert.deepEqual(stampFields([b('a', [now]), { id: 'c', label: 'c', webhook: 'x' }], 'Stage'), []); assert.deepEqual(stampFields(undefined, 'Stage'), [])
})
