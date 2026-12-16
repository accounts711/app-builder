// Duplicate buttons: the calendar's own sums (run in a zone with a clock change, so days and times are really checked).
process.env.TZ = 'Europe/Dublin'
import test from 'node:test'
import assert from 'node:assert/strict'
const { addDays, copyRow, daysBetween, defaultSetup, MAX_COPIES, monthDays, ready, setupProblem, toggleDay, whenOf } = await import('../src/duplicate-core.ts')
const { canPress, writes } = await import('../src/action-core.ts')
const core = await import('../src/duplicate-core.ts')
const server = await import('../../server/duplicate.mjs')

const cols = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Teacher', uidt: 'SingleLineText' }, { title: 'Class name', uidt: 'LongText' },
  { title: 'created_at', uidt: 'DateTime' }, { title: 'Starts', uidt: 'DateTime' }, { title: 'Ends', uidt: 'Date' }, { title: 'Seats', uidt: 'Number' },
]

test('a new button guesses the name and date fields, never a bookkeeping timestamp', () => {
  assert.deepEqual(defaultSetup(cols), { nameField: 'Class name', dateField: 'Starts', moveFields: [] })
  assert.deepEqual(defaultSetup([{ title: 'created_at', uidt: 'DateTime' }]), { nameField: undefined, dateField: undefined, moveFields: [] })
})

test('a button without fields, or naming a field that has gone, says what is wrong', () => {
  assert.match(setupProblem(undefined, cols), /name field and a date field/)
  assert.match(setupProblem({ nameField: 'Class name', dateField: 'Gone' }, cols), /“Gone”/)
  assert.match(setupProblem({ nameField: 'Class name', dateField: 'Starts', moveFields: ['Old'] }, cols), /“Old”/)
  assert.equal(setupProblem({ nameField: 'Class name', dateField: 'Starts', moveFields: ['Ends'] }, cols), undefined)
})

test('days are counted on the calendar, across a clock change and a year end', () => {
  assert.equal(addDays('2026-10-24', 2), '2026-10-26')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2)
  assert.equal(daysBetween('2026-12-07', '2026-12-01'), -6)
})

test('the day and time of a stored value, as the viewer sees it', () => {
  assert.deepEqual(whenOf('2026-12-07'), { day: '2026-12-07' })
  assert.deepEqual(whenOf('2026-07-01T23:30:00.000Z'), { day: '2026-07-02', time: '00:30' })
  assert.deepEqual(whenOf('2026-12-07 10:00:00+00:00'), { day: '2026-12-07', time: '10:00' })
  assert.equal(whenOf(''), undefined)
  assert.equal(whenOf('soon'), undefined)
})

test('a month is laid out in weeks starting on Monday', () => {
  const d = monthDays(2026, 11) // December 2026 begins on a Tuesday
  assert.deepEqual(d.slice(0, 3), [undefined, '2026-12-01', '2026-12-02'])
  assert.equal(d.filter(Boolean).length, 31)
  assert.equal(monthDays(2027, 1).filter(Boolean).length, 28)
})

test('clicking days adds copies in date order, named like the original, and a second click removes one', () => {
  let c = toggleDay([], '2026-12-14', 'Wheel')
  c = toggleDay(c, '2026-12-07', 'Wheel')
  assert.deepEqual(c, [{ date: '2026-12-07', name: 'Wheel' }, { date: '2026-12-14', name: 'Wheel' }])
  assert.deepEqual(toggleDay(c, '2026-12-07', 'Wheel'), [{ date: '2026-12-14', name: 'Wheel' }])
  let many = []
  for (let i = 0; i < MAX_COPIES + 5; i++) many = toggleDay(many, addDays('2027-01-01', i), 'x')
  assert.equal(many.length, MAX_COPIES)
})

test('copies can be created only when there is at least one and each has a name', () => {
  assert.equal(ready([]), false)
  assert.equal(ready([{ date: '2026-12-07', name: '  ' }]), false)
  assert.equal(ready([{ date: '2026-12-07', name: 'A' }]), true)
})

test('sample-data copies change only the name, the date and the ticked dates, keeping the time on the clock', () => {
  const row = { Id: 1, 'Class name': 'Wheel', Starts: '2026-10-20T09:00:00.000Z', Ends: '2026-10-21', Seats: 8 } // 10:00 in Dublin, summer time
  const out = copyRow(row, { nameField: 'Class name', dateField: 'Starts', moveFields: ['Ends'] }, { date: '2026-11-03', name: ' Wheel B ' })
  assert.equal(out['Class name'], 'Wheel B')
  assert.equal(out.Starts, '2026-11-03T10:00:00.000Z') // still 10:00 on the clock after the clocks went back
  assert.equal(out.Ends, '2026-11-04')
  assert.equal(out.Seats, 8)
  assert.equal(row['Class name'], 'Wheel') // the original is untouched
})

test('who sees a duplicate button follows the same rule as an update button; n8n buttons are for everyone', () => {
  const b = { id: 'd', kind: 'duplicate', label: 'Duplicate', webhook: '', roles: ['supervisor'] }
  assert.equal(writes(b), true)
  assert.equal(writes({ id: 'n', label: 'Send', webhook: 'x' }), false)
  assert.equal(canPress(b, 'editor'), true)
  assert.equal(canPress(b, 'supervisor', 'sue'), true)
  assert.equal(canPress(b, 'floor', 'flo'), false)
  assert.equal(canPress({ ...b, roles: ['user:flo'] }, 'floor', 'flo'), true)
})

test('the builder and the server guess the same money fields and allow the same connections', () => {
  for (const n of ['Price', 'Sales total', 'TotalSales', 'Total', 'Total attendees', 'Seats', 'Deposit', 'VAT', 'Feedback', 'Coffee', 'Value €', 'amount_paid', 'Number of people'])
    assert.equal(core.looksLikeMoney({ title: n, uidt: 'Number' }), server.looksLikeMoney(n, 'Number'), n)
  const kinds = ['ID', 'SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'DateTime', 'SingleSelect', 'MultiSelect', 'Attachment', 'Formula', 'Links', 'ForeignKey', 'JSON']
  for (const from of kinds) for (const to of kinds) assert.equal(core.fits(from, to), server.fits(from, to), `${from} > ${to}`)
})

const dayCols = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Main event', uidt: 'Number' }, { title: 'Name', uidt: 'SingleLineText' }, { title: 'Date', uidt: 'Date' },
  { title: 'Seats', uidt: 'Number' }, { title: 'Price', uidt: 'Number' }, { title: 'created_at', uidt: 'DateTime' },
]
const mainCols = [...cols, { title: 'Price', uidt: 'Currency' }]

test('a new table of days is guessed at, and same-named fields are connected, but never money', () => {
  assert.deepEqual(core.guessDays(dayCols), { linkField: 'Main event', nameField: 'Name', dateField: 'Date' })
  const d = core.guessDays(dayCols)
  assert.deepEqual(core.dayTargets(d, dayCols).map((c) => c.title), ['Seats', 'Price'])
  assert.deepEqual(core.autoConnect(d, mainCols, dayCols, ['Price']), { Seats: 'Seats' })
  assert.deepEqual(core.moneyFields(undefined, mainCols), ['Price'])
})

test('sample-data days carry the link, name, date and connections only', () => {
  const setup = { nameField: 'Class name', dateField: 'Starts', moveFields: ['Ends'], days: { tableId: 'days', linkField: 'Main event', nameField: 'Name', dateField: 'Date' } }
  const main = { Id: 4, 'Class name': 'Wheel', Starts: '2026-12-01', Ends: '2026-12-01', Seats: 8, Price: 45 }
  assert.deepEqual(core.dayRow(main, 4, setup, { Seats: 'Seats', Until: 'Ends', Price: '' }, { date: '2026-12-02', name: ' Day 2 ' }), { 'Main event': 4, Name: 'Day 2', Date: '2026-12-02', Seats: 8, Until: '2026-12-02' })
})
