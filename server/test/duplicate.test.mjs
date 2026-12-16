// Duplicate buttons: what the page may ask for, the date arithmetic, and what is sent to NocoDB.
import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, dayOf, dayTargets, fits, looksLikeMoney, MAX_COPIES, moneyFields, nocoCopies, nocoDays, readConnect, readCopies, readDays, readKeep, readSetup, safeZone, shiftValue, valueOnDay } from '../duplicate.mjs'

const DUB = 'Europe/Dublin'

test('only a day and a name are taken from the page, within limits', () => {
  assert.deepEqual(readCopies([{ date: '2026-12-07', name: ' A ', Total: 999, Id: 1 }]), [{ date: '2026-12-07', name: 'A' }])
  for (const bad of [undefined, [], {}, [{ date: '2026-02-30', name: 'A' }], [{ date: 'tomorrow', name: 'A' }], [{ date: '2026-12-07', name: '  ' }], [{ date: '2026-12-07', name: 5 }], [{ date: '2026-12-07', name: 'x'.repeat(2001) }],
    Array.from({ length: MAX_COPIES + 1 }, () => ({ date: '2026-12-07', name: 'A' }))]) assert.throws(() => readCopies(bad), (e) => e.status === 400, JSON.stringify(bad)?.slice(0, 60))
})

test('the time zone is only used when it is a real one', () => {
  assert.equal(safeZone(DUB), DUB)
  for (const z of [undefined, 5, '', '+01:00', "x'; drop table", 'Not/AZone', 'a'.repeat(80)]) assert.equal(safeZone(z), 'UTC', String(z))
})

test('days and date-times move by whole days and keep the time on the clock across a clock change', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(shiftValue('2026-10-24', 2, DUB), '2026-10-26')
  // 09:00 UTC is 10:00 in Dublin in October; two weeks later the clocks have gone back, so 10:00 is 10:00 UTC
  assert.equal(shiftValue('2026-10-20 09:00:00+00:00', 14, DUB), '2026-11-03 10:00:00+00:00')
  assert.equal(shiftValue('2027-03-20T10:00:00.000Z', 14, DUB), '2027-04-03T09:00:00+00:00')
  assert.equal(shiftValue('2026-10-20 09:00:00+00:00', 0, DUB), '2026-10-20 09:00:00+00:00')
  assert.equal(shiftValue('2026-10-20 09:00', 1, DUB), '2026-10-21 09:00:00') // stored without a zone: only the day changes
  assert.equal(shiftValue('next week', 3, DUB), 'next week')
})

test('the day of a value is the day on the viewer\'s calendar, and the main date lands on the chosen day', () => {
  assert.equal(dayOf('2026-07-01 23:30:00+00:00', DUB), '2026-07-02')
  assert.equal(dayOf('2026-07-01 23:30:00+00:00', 'UTC'), '2026-07-01')
  assert.equal(dayOf(null, DUB), undefined)
  assert.equal(valueOnDay('2026-07-01 23:30:00+00:00', '2026-07-10', 'DateTime', DUB), '2026-07-09 23:30:00+00:00') // 00:30 on the 10th in Dublin
  assert.equal(valueOnDay('2026-11-01', '2026-12-07', 'Date', DUB), '2026-12-07')
  assert.equal(valueOnDay(null, '2026-12-07', 'Date', DUB), '2026-12-07')
  assert.equal(valueOnDay(null, '2026-07-07', 'DateTime', DUB), '2026-07-06 23:00:00+00:00') // midnight in Dublin
})

const cols = [
  { name: 'Id', uidt: 'ID', pk: true }, { name: 'Class', uidt: 'SingleLineText' }, { name: 'Starts', uidt: 'DateTime' }, { name: 'Ends', uidt: 'Date' }, { name: 'Seats', uidt: 'Number' },
]

test('the button must name a text field and a date field that still exist', () => {
  const ok = readSetup({ copy: { nameField: 'Class', dateField: 'Starts', moveFields: ['Ends', 'Ends', 'Starts'] } }, cols)
  assert.deepEqual([ok.name.name, ok.date.name, ok.move.map((c) => c.name)], ['Class', 'Starts', ['Ends']])
  for (const copy of [undefined, {}, { nameField: 'Class' }, { nameField: 'Seats', dateField: 'Starts' }, { nameField: 'Class', dateField: 'Seats' }, { nameField: 'Id', dateField: 'Starts' }, { nameField: 'Class', dateField: 'Gone' }, { nameField: 'Class', dateField: 'Starts', moveFields: ['Seats'] }])
    assert.throws(() => readSetup({ copy }, cols), (e) => e.status === 400, JSON.stringify(copy))
})

test('NocoDB copies carry the original values, but not what NocoDB fills in or what ties other records to this one', () => {
  const meta = [
    { title: 'Id', uidt: 'ID', pk: true, ai: true }, { title: 'Class', uidt: 'SingleLineText' }, { title: 'Starts', uidt: 'DateTime' }, { title: 'Ends', uidt: 'Date' }, { title: 'Due', uidt: 'Date' },
    { title: 'Seats', uidt: 'Number' }, { title: 'Open', uidt: 'Checkbox' }, { title: 'Note', uidt: 'LongText' }, { title: 'Photo', uidt: 'Attachment' }, { title: 'teacher_id', uidt: 'ForeignKey', system: true },
    { title: 'Bookings', uidt: 'Links' }, { title: 'Teacher', uidt: 'LinkToAnotherRecord' }, { title: 'Total', uidt: 'Formula' }, { title: 'CreatedAt', uidt: 'CreatedTime', system: true }, { title: 'nc_order', uidt: 'Order', system: true },
  ]
  const original = { Id: 7, Class: 'Wheel', Starts: '2026-12-01 18:00:00+00:00', Ends: '2026-12-02', Due: '2026-11-25', Seats: 8, Open: false, Note: null,
    Photo: [{ path: 'download/a.jpg', title: 'a.jpg', signedPath: 'x', thumbnails: {} }], teacher_id: 3, Bookings: 4, Teacher: { Id: 3 }, Total: 12, CreatedAt: '2026-01-01 00:00:00+00:00', nc_order: 1 }
  const setup = readSetup({ copy: { nameField: 'Class', dateField: 'Starts', moveFields: ['Ends'] } }, meta.map((c) => ({ name: c.title, uidt: c.uidt, pk: c.pk })))
  const [a, b] = nocoCopies(meta, original, setup, [{ date: '2026-12-08', name: 'Wheel 2' }, { date: '2026-12-15', name: 'Wheel 3' }], DUB)
  assert.deepEqual(a, { Class: 'Wheel 2', Starts: '2026-12-08 18:00:00+00:00', Ends: '2026-12-09', Due: '2026-11-25', Seats: 8, Open: false, Note: null, Photo: [{ path: 'download/a.jpg', title: 'a.jpg' }], teacher_id: 3 })
  assert.equal(b.Ends, '2026-12-16')
  const [c] = nocoCopies(meta, { ...original, Starts: null }, setup, [{ date: '2026-12-08', name: 'x' }], 'UTC')
  assert.deepEqual([c.Starts, c.Ends], ['2026-12-08 00:00:00+00:00', '2026-12-02']) // nothing to measure from: other dates stay
})

test('money fields are guessed from their names and kinds, and counts are not money', () => {
  for (const n of ['Price', 'Sales total', 'sales_total', 'TotalSales', 'Total', 'Grand total', 'Deposit', 'Amount paid', 'VAT', 'Room cost', 'Fee', 'Income', 'Value €']) assert.equal(looksLikeMoney(n, 'Number'), true, n)
  for (const n of ['Seats', 'Total attendees', 'total_seats', 'Number of people', 'Total hours', 'Class', 'Teacher', 'Feedback', 'Taxi booked', 'Coffee', 'Wholesale supplier']) assert.equal(looksLikeMoney(n, 'Number'), false, n)
  assert.equal(looksLikeMoney('Anything', 'Currency'), true)
})

const main = [
  { name: 'Id', uidt: 'ID', pk: true }, { name: 'Class', uidt: 'SingleLineText' }, { name: 'Starts', uidt: 'DateTime' }, { name: 'Ends', uidt: 'Date' },
  { name: 'Seats', uidt: 'Number' }, { name: 'Price', uidt: 'Currency' }, { name: 'Sales total', uidt: 'Number' }, { name: 'Kind', uidt: 'SingleSelect' },
]
const day = [
  { name: 'Id', uidt: 'ID', pk: true }, { name: 'Main event', uidt: 'Number' }, { name: 'Name', uidt: 'SingleLineText' }, { name: 'Date', uidt: 'Date' },
  { name: 'Attendees', uidt: 'Number' }, { name: 'Notes', uidt: 'LongText' }, { name: 'Ends', uidt: 'Date' }, { name: 'CreatedAt', uidt: 'CreatedTime' }, { name: 'created_at', uidt: 'DateTime' },
]
const days = { tableId: 'days', linkField: 'Main event', nameField: 'Name', dateField: 'Date', connect: { Attendees: 'Seats' } }

test('the money list is the builder\'s ticks, or the guess; only those can be ticked to be copied', () => {
  assert.deepEqual(moneyFields({ nameField: 'Class', dateField: 'Starts' }, main), ['Price', 'Sales total'])
  assert.deepEqual(moneyFields({ money: ['Seats', 'Class', 'Gone', 'Id'], nameField: 'Class' }, main), ['Seats']) // never the name or the key
  assert.deepEqual(moneyFields({ money: [] }, main), [])
  assert.deepEqual(readKeep(undefined, ['Price']), [])
  assert.deepEqual(readKeep(['Price', 'Price'], ['Price']), ['Price'])
  for (const bad of [['Seats'], 'Price', {}]) assert.throws(() => readKeep(bad, ['Price']), (e) => e.status === 400)
})

test('only values of a fitting kind can cross into the new table', () => {
  assert.equal(fits('Number', 'Number'), true)
  assert.equal(fits('SingleSelect', 'SingleLineText'), true)
  assert.equal(fits('Date', 'DateTime'), true)
  assert.equal(fits('DateTime', 'Date'), false)
  assert.equal(fits('SingleLineText', 'Number'), false)
  assert.equal(fits('Formula', 'SingleLineText'), false)
  assert.deepEqual(dayTargets(days, day).map((c) => c.name), ['Attendees', 'Notes', 'Ends'])
})

test('the new table needs a link, a name and a date column of the right kinds', () => {
  assert.deepEqual(Object.values(readDays(days, day)).map((c) => c.name), ['Main event', 'Name', 'Date'])
  for (const bad of [undefined, {}, { ...days, linkField: 'Date' }, { ...days, linkField: 'Id' }, { ...days, nameField: 'Attendees' }, { ...days, dateField: 'Notes' }, { ...days, linkField: 'Name' }, { ...days, dateField: 'Gone' }])
    assert.throws(() => readDays(bad, day), (e) => e.status === 400, JSON.stringify(bad))
})

test('connections: the person\'s choice unless locked, and money never crosses', () => {
  const money = ['Price', 'Sales total']
  const names = (asked, d = days) => readConnect(d, main, day, money, asked).map((c) => `${c.from.name}>${c.to.name}`)
  assert.deepEqual(names(undefined), ['Seats>Attendees'])
  assert.deepEqual(names({ Notes: 'Kind', Attendees: '' }), ['Kind>Notes'])
  assert.deepEqual(names({ Notes: 'Kind' }, { ...days, locked: true }), ['Seats>Attendees'])
  for (const asked of [{ Attendees: 'Price' }, { Notes: 'Sales total' }, { Attendees: 'Class' }, { 'Main event': 'Seats' }, { Name: 'Class' }, { Gone: 'Seats' }, { Attendees: 'Id' }, { Attendees: 'Gone' }, 'x', ['Seats']])
    assert.throws(() => names(asked), (e) => e.status === 400, JSON.stringify(asked))
  assert.throws(() => names(undefined, { ...days, connect: { Attendees: 'Price' } }), (e) => e.status === 400) // not even the saved setting
})

test('NocoDB: a day row holds the link, name, date and connected values only', () => {
  const setup = readSetup({ copy: { nameField: 'Class', dateField: 'Starts', moveFields: ['Ends'] } }, main)
  const cols = readDays(days, day)
  const connect = readConnect(days, main, day, ['Price', 'Sales total'], { Attendees: 'Seats', Ends: 'Ends' })
  const original = { Id: 7, Class: 'Wheel', Starts: '2026-12-01 18:00:00+00:00', Ends: '2026-12-01', Seats: 8, Price: 45, 'Sales total': 360 }
  assert.deepEqual(nocoDays(setup, cols, connect, original, '7', [{ date: '2026-12-02', name: 'Wheel day 2' }], DUB), [{ 'Main event': 7, Name: 'Wheel day 2', Date: '2026-12-02', Attendees: 8, Ends: '2026-12-02' }])
})

test('NocoDB copies leave the money fields out', () => {
  const meta = [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Class', uidt: 'SingleLineText' }, { title: 'Starts', uidt: 'Date' }, { title: 'Price', uidt: 'Currency' }]
  const setup = readSetup({ copy: { nameField: 'Class', dateField: 'Starts' } }, meta.map((c) => ({ name: c.title, uidt: c.uidt, pk: c.pk })))
  assert.deepEqual(nocoCopies(meta, { Id: 1, Class: 'A', Starts: '2026-12-01', Price: 45 }, setup, [{ date: '2026-12-08', name: 'B' }], DUB, ['Price']), [{ Class: 'B', Starts: '2026-12-08' }])
})
