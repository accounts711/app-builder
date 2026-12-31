// Start and end fields: which belong together, and what a form and an edit say when the end comes first.
import test from 'node:test'
import assert from 'node:assert/strict'
import { editTrouble, endsFirst, formPairs, pairsOf } from '../src/pair-core.ts'

const c = (title, uidt) => ({ title, uidt })
const f = (field, extra = {}) => ({ id: field, field, ...extra })

test('only unmistakable pairs of one type go together', () => {
  assert.deepEqual(pairsOf([c('Start', 'DateTime'), c('End', 'DateTime')]), [{ start: 'Start', end: 'End', uidt: 'DateTime' }])
  assert.deepEqual(pairsOf([c('Start time', 'Time'), c('End time', 'Time'), c('Start date', 'Date'), c('End date', 'Date')]).map((p) => [p.start, p.end]), [['Start date', 'End date'], ['Start time', 'End time']])
  assert.deepEqual(pairsOf([c('Class start', 'DateTime'), c('Class end', 'DateTime'), c('Sale start', 'DateTime'), c('Sale end', 'DateTime')]).map((p) => p.end), ['Class end', 'Sale end'])
  assert.equal(pairsOf([c('StartsAt', 'Date'), c('ends_at', 'Date')]).length, 1)
  assert.equal(pairsOf([c('From', 'Date'), c('To', 'Date')]).length, 1)
  for (const no of [[c('Start', 'DateTime'), c('End', 'Date')], [c('Start', 'Date'), c('To', 'Date')], [c('Class start', 'Date'), c('Sale end', 'Date')], [c('Weekend', 'Date'), c('Restart', 'Date')], [c('Start', 'Date'), c('Starts', 'Date'), c('End', 'Date')], [c('Start to end', 'Date'), c('End', 'Date')], [c('Start', 'Number'), c('End', 'Number')]]) assert.deepEqual(pairsOf(no), [], JSON.stringify(no))
})
test('which comes first: the same is allowed, and what is empty or unreadable is not judged', () => {
  assert.equal(endsFirst('Time', '22:00', '01:00:00'), true); assert.equal(endsFirst('Time', '10:00', '10:00:00'), false)
  assert.equal(endsFirst('Date', '2026-06-02', '2026-06-01'), true); assert.equal(endsFirst('Date', '2026-06-02', ''), false)
  assert.equal(endsFirst('DateTime', '2026-06-01 10:00:00+00:00', '2026-06-01T09:59:00.000Z'), true)
  assert.equal(endsFirst('DateTime', '2026-06-01 10:00:00+00:00', '2026-06-01T12:30:00+02:00'), false) // the moment counts, not the clock
  assert.equal(endsFirst('DateTime', '…', '2026-06-01T09:59:00.000Z'), false)
})
test('a form refuses an end before its start, and asks about times that may run past midnight', () => {
  const cols = [c('Start', 'DateTime'), c('End', 'DateTime'), c('Doors', 'Time'), c('Close', 'Time'), c('Start time', 'Time'), c('End time', 'Time'), c('Start date', 'Date'), c('End date', 'Date')]
  const form = { checkPairs: true, fields: [f('Start'), f('End', { label: 'Until' })] }, bad = { Start: '2026-06-01T10:00', End: '2026-06-01T09:00' }
  assert.deepEqual(formPairs(form, cols, bad).errors, { End: 'Until must not be before Start.' })
  assert.deepEqual(formPairs({ ...form, checkPairs: undefined }, cols, bad).errors, {}, 'only when whoever builds the app asks for it')
  assert.deepEqual(formPairs({ checkPairs: true, fields: [f('Start', { hidden: true }), f('End')] }, cols, bad).errors, {})
  const night = { 'Start time': '22:00', 'End time': '01:00' }, times = { checkPairs: true, fields: [f('Start time'), f('End time'), f('Start date'), f('End date')] }, r = formPairs(times, cols, night)
  assert.deepEqual(r.errors, {}); assert.deepEqual(r.nextDay, ['End time']); assert.match(r.ask[0].text, /^End time \(01:00\) is before Start time \(22:00\)\. Does it end the next day\?$/)
  const days = formPairs(times, cols, { ...night, 'Start date': '2026-06-01', 'End date': '2026-06-02' }) // its own days say so: no question
  assert.deepEqual([days.ask.length, days.nextDay], [0, ['End time']])
  const own = { fields: [f('Doors'), f('Close', { notBefore: 'Doors' })] }
  assert.deepEqual(formPairs(own, cols, { Doors: '22:00', Close: '01:00' }).nextDay, ['Close']); assert.equal(formPairs(own, cols, { Doors: '10:00', Close: '11:00' }).ask.length, 0)
})
test('an edit: a wrong end is refused, a start that is moved later is asked about, a night that was one already is left alone', () => {
  const cols = [c('Start', 'DateTime'), c('End', 'DateTime'), c('Start time', 'Time'), c('End time', 'Time'), c('Title', 'SingleLineText')], row = { Start: '2026-06-01 10:00:00+00:00', End: '2026-06-01 12:00:00+00:00', 'Start time': '22:00:00', 'End time': '23:00:00' }
  assert.match(editTrouble(cols, row, 'End', '2026-06-01T09:00:00.000Z').refuse, /^Not saved: “End” must not be before “Start”/)
  assert.ok(editTrouble(cols, row, 'Start', '2026-06-02T10:00:00.000Z').ask)
  assert.equal(editTrouble(cols, row, 'End', '2026-06-01T13:00:00.000Z'), undefined); assert.equal(editTrouble(cols, row, 'Title', 'x'), undefined); assert.equal(editTrouble(cols, row, 'End', null), undefined)
  assert.match(editTrouble(cols, row, 'End time', '01:00').ask, /next day/)
  assert.equal(editTrouble(cols, { ...row, 'End time': '01:00:00' }, 'End time', '02:00'), undefined)
})
