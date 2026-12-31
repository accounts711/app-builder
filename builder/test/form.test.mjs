// The form block's rules (what each field starts as, what is checked, what is sent). Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initialValues, validate, valuesToSend, widgetOf, stepOf, isFormColumn, labelOf, missingFields, newFormField, skippedFields, todayISO,
  localDateTime, toDateTimeLocal, fromDateTimeLocal, toTimeInput, linkKey, linkTitle, pendingUploads, canScan,
} from '../src/form-core.ts'

const NOW = new Date(2026, 10, 11, 9, 0)
const cols = [
  { title: 'Id', uidt: 'ID', pk: true },
  { title: 'Item', uidt: 'SingleLineText' }, { title: 'Notes', uidt: 'LongText' }, { title: 'Email', uidt: 'Email' },
  { title: 'Qty', uidt: 'Number' }, { title: 'Price', uidt: 'Decimal' }, { title: 'Paid', uidt: 'Checkbox' },
  { title: 'Due', uidt: 'Date' }, { title: 'Status', uidt: 'SingleSelect', options: ['New', 'Ready'] },
  { title: 'Photo', uidt: 'Attachment' }, { title: 'Made', uidt: 'CreatedTime' },
  { title: 'Starts', uidt: 'DateTime' }, { title: 'Customer', uidt: 'LinkToAnotherRecord', linkTo: 'customers' }, { title: 'Box', uidt: 'Links', linkTo: 'boxes' },
]
const f = (field, extra = {}) => ({ id: field, field, ...extra })

test('which columns a form can fill in, and the right widget for each', () => {
  assert.deepEqual(cols.filter(isFormColumn).map((c) => c.title), ['Item', 'Notes', 'Email', 'Qty', 'Price', 'Paid', 'Due', 'Status', 'Photo', 'Starts', 'Customer', 'Box']) // not the id or timestamps
  const w = Object.fromEntries(cols.map((c) => [c.title, widgetOf(c)]))
  assert.deepEqual([w.Item, w.Notes, w.Email, w.Qty, w.Paid, w.Due, w.Status], ['text', 'longtext', 'email', 'number', 'checkbox', 'date', 'select'])
  assert.deepEqual([w.Photo, w.Starts, w.Customer, w.Box], ['files', 'datetime', 'link', 'link'])
  assert.equal(stepOf(cols[4]), '1'); assert.equal(stepOf(cols[5]), 'any') // whole numbers vs decimals
  assert.equal(labelOf(f('Item')), 'Item'); assert.equal(labelOf(f('Item', { label: ' Name ' })), 'Name')
  // only text and number boxes can take a scanned code
  assert.deepEqual(['text', 'number', 'email', 'date', 'files', 'link'].map(canScan), [true, true, false, false, false, false])
})

test('starting values: defaults, today for dates, tick boxes start unticked, hidden fields are left out', () => {
  const form = { fields: [f('Item', { default: 'Mug' }), f('Due', { default: 'today' }), f('Paid'), f('Qty'), f('Status', { hidden: true, default: 'New' }), f('Gone')] }
  assert.deepEqual(initialValues(form, cols, NOW), { Item: 'Mug', Due: '2026-11-11', Paid: false, Qty: '' })
  assert.equal(initialValues({ fields: [f('Paid', { default: 'true' })] }, cols).Paid, true)
  assert.equal(todayISO(NOW), '2026-11-11')
  assert.deepEqual(initialValues(undefined, cols), {})
})

test('starting values: "now" for a date-time, no pictures yet, no linked record yet', () => {
  const form = { fields: [f('Starts', { default: 'now' }), f('Photo'), f('Customer')] }
  assert.deepEqual(initialValues(form, cols, NOW), { Starts: '2026-11-11T09:00', Photo: [], Customer: '' })
  assert.equal(initialValues({ fields: [f('Starts')] }, cols, NOW).Starts, '')
  // a fixed moment as a default is shown in the device's own time
  const fixed = new Date(2026, 0, 5, 14, 30).toISOString()
  assert.equal(initialValues({ fields: [f('Starts', { default: fixed })] }, cols, NOW).Starts, '2026-01-05T14:30')
})

test('date-times move between what the box shows (local) and what is stored (the exact moment)', () => {
  assert.equal(localDateTime(NOW), '2026-11-11T09:00')
  const iso = new Date(2026, 10, 11, 9, 0).toISOString()
  assert.equal(toDateTimeLocal(iso), '2026-11-11T09:00')
  assert.equal(toDateTimeLocal(iso.replace('T', ' ')), '2026-11-11T09:00') // NocoDB's own spelling
  assert.equal(toDateTimeLocal('2026-11-11 09:00:00'), '2026-11-11T09:00') // no zone: taken as wall-clock time
  assert.equal(toDateTimeLocal(''), ''); assert.equal(toDateTimeLocal(null), ''); assert.equal(toDateTimeLocal('not a date'), '')
  assert.equal(fromDateTimeLocal('2026-11-11T09:00'), iso)
  assert.equal(fromDateTimeLocal(' '), null); assert.equal(fromDateTimeLocal('nope'), null)
})

test('link values: the key and the name, whatever shape NocoDB sends', () => {
  assert.equal(linkKey({ Id: 7, Name: 'Sam' }), '7'); assert.equal(linkTitle({ Id: 7, Name: 'Sam' }), 'Sam')
  assert.equal(linkKey([{ Id: 3, Title: 'Box A' }]), '3'); assert.equal(linkTitle([{ Id: 3, Title: 'Box A' }]), 'Box A')
  assert.equal(linkKey('12'), '12'); assert.equal(linkKey(12), '12'); assert.equal(linkTitle('12'), '12')
  assert.equal(linkKey(null), null); assert.equal(linkKey(''), null); assert.equal(linkKey([]), null); assert.equal(linkTitle(undefined), '')
  assert.equal(linkTitle({ Id: 9 }), '9') // nothing but the key: show the key
})

test('checks: required, numbers, whole numbers, dates, email, choices', () => {
  const form = { fields: [f('Item', { required: true }), f('Qty'), f('Due'), f('Email'), f('Status'), f('Paid', { required: true, label: 'Agreed' })] }
  const ok = { Item: 'Mug', Qty: '3', Due: '2026-11-11', Email: 'a@b.ie', Status: 'New', Paid: true }
  assert.deepEqual(validate(form, cols, ok), {})
  assert.deepEqual(validate(form, cols, { ...ok, Item: '   ' }), { Item: 'Item is required.' })
  assert.match(validate(form, cols, { ...ok, Paid: false }).Paid, /Agreed must be ticked/)
  assert.match(validate(form, cols, { ...ok, Qty: 'abc' }).Qty, /number/)
  assert.match(validate(form, cols, { ...ok, Qty: '2.5' }).Qty, /whole number/)
  assert.match(validate(form, cols, { ...ok, Due: '11/11/2026' }).Due, /date/)
  assert.match(validate(form, cols, { ...ok, Email: 'nope' }).Email, /email/)
  assert.match(validate(form, cols, { ...ok, Status: 'Other' }).Status, /options/)
  // optional empty things are fine
  assert.deepEqual(validate(form, cols, { Item: 'x', Paid: true }), {})
  // a decimal field takes decimals; hidden fields are never checked
  assert.deepEqual(validate({ fields: [f('Price')] }, cols, { Price: '2.5' }), {})
  assert.deepEqual(validate({ fields: [f('Item', { required: true, hidden: true, default: 'x' })] }, cols, {}), {})
})

test('checks: date-times, pictures and linked records', () => {
  const form = { fields: [f('Starts', { required: true }), f('Photo', { required: true }), f('Customer', { required: true })] }
  assert.deepEqual(validate(form, cols, { Starts: '2026-11-11T09:00', Photo: [{ name: 'pot.jpg' }], Customer: '7' }), {})
  assert.deepEqual(validate(form, cols, { Starts: '2026-11-11T09:00:30', Photo: [{ name: 'pot.jpg' }], Customer: 'rec-abc' }), {})
  assert.match(validate(form, cols, { Starts: '', Photo: [], Customer: '' }).Starts, /required/)
  assert.match(validate(form, cols, { Starts: '', Photo: [], Customer: '' }).Photo, /at least one picture/)
  assert.match(validate(form, cols, { Starts: '', Photo: [], Customer: '' }).Customer, /required/)
  assert.match(validate(form, cols, { Starts: '11/11/2026 9am', Photo: [{ name: 'a' }], Customer: '1' }).Starts, /date and time/)
  assert.match(validate(form, cols, { Starts: '2026-11-11', Photo: [{ name: 'a' }], Customer: '1' }).Starts, /date and time/) // a date alone is not enough
  assert.match(validate(form, cols, { Starts: '2026-11-11T09:00', Photo: [{ name: 'a' }], Customer: 'not a key!' }).Customer, /choose a record/)
  // optional ones may stay empty
  assert.deepEqual(validate({ fields: [f('Starts'), f('Photo'), f('Customer')] }, cols, { Starts: '', Photo: [], Customer: '' }), {})
})

test('what is sent: trimmed, empty things left out, tick boxes always, hidden fields never', () => {
  const form = { fields: [f('Item'), f('Notes'), f('Qty'), f('Paid'), f('Status', { hidden: true, default: 'New' })] }
  assert.deepEqual(valuesToSend(form, cols, { Item: '  Mug ', Notes: '   ', Qty: '', Paid: false, Status: 'Ready' }), { Item: 'Mug', Paid: false })
  assert.deepEqual(valuesToSend(form, cols, { Item: 'x', Qty: '4', Paid: true }), { Item: 'x', Qty: '4', Paid: true })
})

test('what is sent: a date-time as the exact moment, pictures as their upload, a link as its key', () => {
  const form = { fields: [f('Starts'), f('Photo'), f('Customer'), f('Box')] }
  const values = { Starts: '2026-11-11T09:00', Photo: [{ name: 'pot.jpg' }], Customer: ' 7 ', Box: '' }
  // the form uploads first and passes the ids in; a picture field with no upload is left out
  assert.deepEqual(valuesToSend(form, cols, values, { Photo: 'up-1' }), { Starts: new Date(2026, 10, 11, 9, 0).toISOString(), Photo: { upload: 'up-1' }, Customer: '7' })
  assert.deepEqual(valuesToSend(form, cols, values), { Starts: new Date(2026, 10, 11, 9, 0).toISOString(), Customer: '7' })
  assert.deepEqual(valuesToSend(form, cols, { Starts: '', Photo: [], Customer: '' }), {})
  // which picture fields still need uploading
  assert.deepEqual(pendingUploads(form, cols, values), [{ field: 'Photo', files: [{ name: 'pot.jpg' }] }])
  assert.deepEqual(pendingUploads(form, cols, { Photo: [] }), [])
  assert.deepEqual(pendingUploads({ fields: [f('Photo', { hidden: true })] }, cols, { Photo: [{ name: 'x' }] }), []) // hidden fields are never uploaded
})

test('fields that have gone from the table are reported', () => {
  assert.deepEqual(missingFields({ fields: [f('Item'), f('Gone'), f('Old')] }, cols), ['Gone', 'Old'])
  assert.equal(newFormField(cols[1]).field, 'Item')
})

test('time-of-day fields: a time box, defaults read the usual ways, checked, sent as typed (the server stores 13:00:00)', () => {
  const tc = [...cols, { title: 'Start Time', uidt: 'Time' }]
  const col = tc[tc.length - 1]
  assert.equal(isFormColumn(col), true); assert.equal(widgetOf(col), 'time')
  assert.deepEqual(['13:00:00', '13:00', '1pm', '3:30 PM', '12am', 'now', '1300', '', null, '13', 'soon', '25:00', '2599'].map((v) => toTimeInput(v, NOW)),
    ['13:00', '13:00', '13:00', '15:30', '00:00', '09:00', '13:00', '', '', '', '', '', ''])
  const form = { fields: [f('Start Time', { required: true, default: '1pm' })] }
  assert.deepEqual(initialValues(form, tc, NOW), { 'Start Time': '13:00' })
  assert.deepEqual(validate(form, tc, { 'Start Time': '13:00' }), {})
  assert.match(validate(form, tc, { 'Start Time': 'soon' })['Start Time'], /must be a time/)
  assert.match(validate(form, tc, { 'Start Time': '' })['Start Time'], /required/)
  assert.deepEqual(valuesToSend(form, tc, { 'Start Time': ' 13:00 ' }), { 'Start Time': '13:00' })
})

test('fields that cannot work are left out, and only a needed one stops the form', () => {
  const all = [...cols, { title: 'Helper', uidt: 'User' }, { title: 'Days', uidt: 'MultiSelect', options: ['Mon', 'Tue'] }]
  const form = { fields: [f('Item'), f('Helper'), f('Gone', { required: true }), f('Made', { hidden: true, default: 'now' }), f('Days', { default: 'Mon' })] }
  assert.deepEqual(skippedFields(form, all).map((x) => [x.field, x.why, x.stops]), [['Helper', 'kind', false], ['Gone', 'gone', true], ['Made', 'kind', true]])
  assert.deepEqual(skippedFields(form, []), []) // the table has not been read yet
  assert.deepEqual(initialValues(form, all), { Item: '', Days: 'Mon' })
  assert.deepEqual(valuesToSend(form, all, { Item: 'Mug', Helper: 'x', Days: 'Mon,Tue' }), { Item: 'Mug', Days: 'Mon,Tue' })
  assert.deepEqual(Object.keys(validate(form, all, { Item: 'Mug', Days: 'Mon,Sun' })), ['Days'])
})
