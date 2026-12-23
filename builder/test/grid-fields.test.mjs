// Which fields a table element asks the database for, and completing a row that was read with only some of them.
// Run: node --test builder/test/grid-fields.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { EVERY_FIELD, gridFields, gridFieldsKey, isSlim, markSlim, sendsRowsOf, waitingRow, wholeRow } from '../src/grid-fields.ts'

const COLS = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Item', uidt: 'SingleLineText' }, { title: 'Status', uidt: 'SingleSelect' },
  { title: 'Price', uidt: 'Decimal' }, { title: 'Currency', uidt: 'SingleSelect' }, { title: 'Made on', uidt: 'Date' },
  { title: 'Notes', uidt: 'LongText' }, { title: 'Buyer', uidt: 'LinkToAnotherRecord' }, { title: 'Pieces', uidt: 'Rollup' }, { title: 'Photo', uidt: 'Attachment' },
]
const grid = (config = {}) => ({ id: 'g', type: 'grid', title: 'Orders', span: 12, tableId: 't', config: { columns: [{ field: 'Item' }, { field: 'Notes', hidden: true }], ...config } })
const has = (config, extra) => gridFields(grid(config), COLS, extra)

test('the shown columns and the key are asked for, and nothing else', () => {
  assert.deepEqual(has({}), ['Id', 'Item'])
  assert.deepEqual(has({ columns: undefined, fields: ['Price', 'Item'] }), ['Id', 'Item', 'Price'])   // older apps
})

test('fields the element uses without showing them are asked for too', () => {
  assert.deepEqual(has({ groupBy: 'Status' }), ['Id', 'Item', 'Status'])
  assert.deepEqual(has({ rules: [{ field: 'Buyer', op: 'blank' }, { field: '', op: 'eq' }] }), ['Id', 'Item', 'Buyer'])
  assert.deepEqual(has({ filterBar: [{ field: 'Status' }] }), ['Id', 'Item', 'Status'])
  assert.deepEqual(has({ filterBar: [{ field: 'Status', changeField: true, fieldChoices: ['Price'] }] }), ['Id', 'Item', 'Status', 'Price'])
  assert.deepEqual(has({ allowFilters: true, allowFilterFields: ['Made on'] }), ['Id', 'Item', 'Made on'])
  assert.deepEqual(has({ dateScope: { mode: 'page', field: 'Made on' } }), ['Id', 'Item', 'Made on'])
  assert.deepEqual(has({}, ['Status']), ['Id', 'Item', 'Status'])   // a filter handed over by a tile
})

test('money in each row’s own currency brings the currency field', () => {
  const money = (k) => has({ columns: [{ field: 'Price', format: 'currency', ...k }] })
  assert.deepEqual(money({ currency: 'auto' }), ['Id', 'Price', 'Currency'])
  assert.deepEqual(money({ currency: 'auto', currencyField: 'Status' }), ['Id', 'Status', 'Price'])
  assert.deepEqual(money({ currency: 'EUR' }), ['Id', 'Price'])
  assert.deepEqual(money({}), ['Id', 'Price'])
})

test('buttons: the ones this app carries out need their rules; the ones that send the row need all of it', () => {
  const act = (a, more) => has({ actions: [{ id: 'a', label: 'Go', webhook: '', ...a }], ...more })
  assert.deepEqual(act({ kind: 'update', onlyWhen: { field: 'Status', op: 'is', value: 'New' }, conditions: [{ field: 'Buyer', op: 'nempty' }], prompt: { field: 'Price' } }), ['Id', 'Item', 'Status', 'Price', 'Buyer'])
  assert.deepEqual(act({ kind: 'duplicate', copy: { nameField: 'Item', dateField: 'Made on' } }), ['Id', 'Item', 'Made on'])
  assert.deepEqual(act({ kind: 'copy', copyFields: ['Notes'] }), ['Id', 'Item'])   // copied by the server, from the key
  assert.equal(act({}), undefined)                                 // n8n, on the row
  assert.equal(act({ kind: 'something new' }), undefined)
  assert.deepEqual(act({ inGrid: false }), ['Id', 'Item'])         // n8n, only in the popup: that has the completed record
  assert.equal(act({ inGrid: false, inBulk: true }, { bulk: true }), undefined)
  assert.deepEqual(act({ inGrid: false, inBulk: true }), ['Id', 'Item'])   // nobody can tick rows
})

test('everything is read, as before, when the rows may be used whole or a slim row could not be completed', () => {
  assert.equal(has({ columns: undefined }), undefined)                       // no choice of columns
  assert.equal(has({ allowFilters: true }), undefined)                       // any field can be filtered by
  assert.equal(has({ filterBar: [{ field: 'Status', changeField: true }] }), undefined)
  assert.equal(has({}, [EVERY_FIELD]), undefined)                            // a page button sends these rows
  assert.equal(gridFields({ ...grid(), type: 'kanban' }, COLS), undefined)
  assert.equal(gridFields(grid(), COLS.map((c) => ({ ...c, pk: false }))), undefined)
  assert.equal(gridFields(grid(), [...COLS, { title: 'Id 2', uidt: 'ID', pk: true }]), undefined)
  assert.equal(gridFields(grid(), []), undefined)
  assert.equal(has({ columns: COLS.map((c) => ({ field: c.title })) }), undefined)   // all of them are shown
})

test('leaving out only light fields is not worth a request per popup, unless there is no popup', () => {
  const light = COLS.slice(0, 6)
  assert.equal(gridFields(grid(), light), undefined)
  assert.deepEqual(gridFields(grid({ style: { rowClick: 'none' } }), light), ['Id', 'Item'])
})

test('a field the table no longer has is not asked for; a name a list can’t carry means everything', () => {
  assert.deepEqual(has({ columns: [{ field: 'Item' }, { field: 'Gone' }] }), ['Id', 'Item'])
  for (const title of ['Size, cm', 'Size (cm)', ' Size']) assert.equal(gridFields(grid({ columns: [{ field: title }] }), [...COLS, { title, uidt: 'Number' }]), undefined)
})

test('the key changes with the fields called for, not with their order or looks', () => {
  const k = (columns) => gridFieldsKey(grid({ columns }))
  assert.equal(k([{ field: 'Item' }, { field: 'Price' }]), k([{ field: 'Price', label: 'Cost' }, { field: 'Item' }]))
  assert.notEqual(k([{ field: 'Item' }]), k([{ field: 'Price' }]))
  assert.equal(gridFieldsKey(grid({ allowFilters: true })), EVERY_FIELD)
  assert.equal(gridFieldsKey({ ...grid(), type: 'bar' }), '')
})

test('a page button that sends an element’s rows is found', () => {
  const button = { id: 'b', type: 'button', config: { sendFrom: 'g' } }
  assert.equal(sendsRowsOf([grid(), button], 'g'), true)
  assert.equal(sendsRowsOf([grid(), button], 'other'), false)
})

test('a slim row stays slim through an edit, shows what is missing, and is whole once completed', () => {
  const [row] = markSlim([{ Id: 1, Item: 'Mug', Status: null }], ['Id', 'Item', 'Status'])
  assert.ok(isSlim(row) && isSlim({ ...row, Item: 'Bowl' }))
  assert.equal(JSON.stringify(row), '{"Id":1,"Item":"Mug","Status":null}')   // the mark is never sent anywhere
  const wait = waitingRow(row, COLS)
  assert.equal(wait.Notes, '…')
  assert.equal(wait.Status, null)   // read, and empty
  const whole = wholeRow(row, { Id: 1, Item: 'Mug', Status: 'New', Notes: 'Blue' })
  assert.equal(whole.Notes, 'Blue')
  assert.equal(whole.Status, 'New')
  assert.ok(!isSlim(whole) && !isSlim({ ...whole, Item: 'Bowl' }) && !isSlim(undefined))
  const rows = [{ Id: 1 }]
  assert.equal(markSlim(rows, undefined), rows)
})
