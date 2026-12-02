// The form block's rules (what each field starts as, what is checked, what is sent). Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { initialValues, validate, valuesToSend, widgetOf, stepOf, isFormColumn, labelOf, missingFields, newFormField, todayISO } from '../src/form-core.ts'

const NOW = new Date(2026, 10, 11, 9, 0)
const cols = [
  { title: 'Id', uidt: 'ID', pk: true },
  { title: 'Item', uidt: 'SingleLineText' }, { title: 'Notes', uidt: 'LongText' }, { title: 'Email', uidt: 'Email' },
  { title: 'Qty', uidt: 'Number' }, { title: 'Price', uidt: 'Decimal' }, { title: 'Paid', uidt: 'Checkbox' },
  { title: 'Due', uidt: 'Date' }, { title: 'Status', uidt: 'SingleSelect', options: ['New', 'Ready'] },
  { title: 'Photo', uidt: 'Attachment' }, { title: 'Made', uidt: 'CreatedTime' },
]
const f = (field, extra = {}) => ({ id: field, field, ...extra })

test('which columns a form can fill in, and the right widget for each', () => {
  assert.deepEqual(cols.filter(isFormColumn).map((c) => c.title), ['Item', 'Notes', 'Email', 'Qty', 'Price', 'Paid', 'Due', 'Status']) // not the id, pictures or timestamps
  const w = Object.fromEntries(cols.map((c) => [c.title, widgetOf(c)]))
  assert.deepEqual([w.Item, w.Notes, w.Email, w.Qty, w.Paid, w.Due, w.Status], ['text', 'longtext', 'email', 'number', 'checkbox', 'date', 'select'])
  assert.equal(stepOf(cols[4]), '1'); assert.equal(stepOf(cols[5]), 'any') // whole numbers vs decimals
  assert.equal(labelOf(f('Item')), 'Item'); assert.equal(labelOf(f('Item', { label: ' Name ' })), 'Name')
})

test('starting values: defaults, today for dates, tick boxes start unticked, hidden fields are left out', () => {
  const form = { fields: [f('Item', { default: 'Mug' }), f('Due', { default: 'today' }), f('Paid'), f('Qty'), f('Status', { hidden: true, default: 'New' }), f('Gone')] }
  assert.deepEqual(initialValues(form, cols, NOW), { Item: 'Mug', Due: '2026-11-11', Paid: false, Qty: '' })
  assert.equal(initialValues({ fields: [f('Paid', { default: 'true' })] }, cols).Paid, true)
  assert.equal(todayISO(NOW), '2026-11-11')
  assert.deepEqual(initialValues(undefined, cols), {})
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

test('what is sent: trimmed, empty things left out, tick boxes always, hidden fields never', () => {
  const form = { fields: [f('Item'), f('Notes'), f('Qty'), f('Paid'), f('Status', { hidden: true, default: 'New' })] }
  assert.deepEqual(valuesToSend(form, cols, { Item: '  Mug ', Notes: '   ', Qty: '', Paid: false, Status: 'Ready' }), { Item: 'Mug', Paid: false })
  assert.deepEqual(valuesToSend(form, cols, { Item: 'x', Qty: '4', Paid: true }), { Item: 'x', Qty: '4', Paid: true })
})

test('fields that have gone from the table are reported', () => {
  assert.deepEqual(missingFields({ fields: [f('Item'), f('Gone'), f('Old')] }, cols), ['Gone', 'Old'])
  assert.equal(newFormField(cols[1]).field, 'Item')
})
