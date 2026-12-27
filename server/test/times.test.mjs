// The times editor's rules on the server and in the builder must be the same, or the screen shows one thing and the save does another.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as srv from '../times.mjs'
const app = await import('../../builder/src/times-core.ts').catch(() => undefined)   // older Node cannot read TypeScript
const both = app ? [srv, app] : [srv]

test('times, weekdays and days are read the many ways a table writes them', () => {
  for (const m of both) {
    for (const t of ['9:00', '09:00:00', '9am', '9:00 AM']) assert.equal(m.timeKey(t), 'm540', t)
    assert.deepEqual(m.splitTimes('10:00, 10:30;10:00\n2pm'), ['10:00', '10:30', '2pm']); assert.deepEqual(m.splitTimes('["10:00","11:00"]'), ['10:00', '11:00']); assert.deepEqual(m.splitTimes('[]'), []); assert.deepEqual(m.splitTimes(null), [])
    assert.equal(m.joinerOf([null, '10:00;11:00'])(['1', '2']), '1;2'); assert.equal(m.joinerOf(['["a"]'])(['1']), '["1"]'); assert.equal(m.joinerOf([])(['1', '2']), '1, 2')
    assert.deepEqual(m.weekdaysOf('Mon, Tue'), [1, 2]); assert.deepEqual(m.weekdaysOf('Sunday'), [0]); assert.deepEqual(m.weekdaysOf(7), [0]); assert.deepEqual(m.weekdaysOf('someday'), [])
    const p = m.patternOf([{ D: 'Monday', T: '14:00, 9:00' }, { D: 'Mon', T: '09:00, 10:00' }], 'D', 'T'); assert.deepEqual(p[1], ['9:00', '10:00', '14:00']); assert.deepEqual(p[2], [])
    assert.equal(m.dayOf('2026-11-09T00:00:00.000Z'), '2026-11-09'); assert.equal(m.dayOf('9/11/2026'), undefined); assert.equal(m.weekdayOf('2026-11-09'), 1)
    assert.deepEqual([[], ['9:00'], ['9:00', '10:00']].map((b) => m.dayState(['09:00', '10:00'], b)), ['open', 'part', 'blocked']); assert.equal(m.dayState([], ['9:00']), 'closed')
  }
})
test('a change never deletes a row, and keeps what it need not touch', () => {
  const b = { dateField: 'Day', timeField: 'T', reasonField: 'Why' }, rows = [{ Id: 1, Day: '2026-11-09', T: '10:00', Why: 'Kiln' }, { Id: 2, Day: '2026-11-09', T: '11:00', Why: 'Kiln' }, { Id: 3, Day: 'soon', T: '9:00' }]
  for (const m of both) {
    const { days, unread } = m.blockedOf(rows, b, 'Id'), now = days.get('2026-11-09'); assert.equal(unread, 1); assert.deepEqual(now.times, ['10:00', '11:00'])
    const brief = (l) => l.map((x) => [x.key, x.times, x.reason]), plan = (times, reason, shape, n = now) => brief(m.planDay({ day: '2026-11-09', times, reason, seen: [] }, n, shape))
    assert.deepEqual(plan(['10:00', '11:00'], 'Kiln', 'time'), []); assert.deepEqual(plan([], '', 'time'), [[1, [], ''], [2, [], '']])
    assert.deepEqual(plan(['11:00', '12:00'], 'Kiln', 'time'), [[1, ['12:00'], 'Kiln']], 'the freed row is used again')
    assert.deepEqual(plan(['9:00'], 'x', 'day', null), [[undefined, ['9:00'], 'x']]); assert.deepEqual(plan(['9:00', '12:00'], 'x', 'time', null), [[undefined, ['9:00'], 'x'], [undefined, ['12:00'], 'x']])
  }
})
