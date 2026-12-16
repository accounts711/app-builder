import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bulkOnly, bulkWarning, inBulkBar } from '../src/action-core.ts'

const upd = { id: 'u', kind: 'update', label: 'Mark ready', webhook: '', set: [{ field: 'Status', value: 'Ready' }, { field: 'Note', value: '' }] }

test('which buttons show in the bar for ticked records', () => {
  assert.equal(inBulkBar({ ...upd }), true)                                   // older button: follows rows / cards (default on)
  assert.equal(inBulkBar({ ...upd, inGrid: false }), false)                   // older button hidden from rows: not in the bar either
  assert.equal(inBulkBar({ ...upd, inGrid: false, inBulk: true }), true)      // new: in the bar only
  assert.equal(inBulkBar({ ...upd, inGrid: true, inBulk: false }), false)     // on rows but not in the bar
  assert.equal(inBulkBar({ id: 'd', kind: 'duplicate', label: 'D', webhook: '', inBulk: true }), false)  // duplicating never
  assert.equal(bulkOnly({ ...upd, inGrid: false, inRecord: false, inBulk: true }), true)
  assert.equal(bulkOnly({ ...upd, inGrid: false, inBulk: true }), false)      // still in the record popup
})

test('the warning says what changes, how many, and what is skipped', () => {
  const w = bulkWarning({ ...upd, confirm: 'Are the pieces really ready?' }, 5, 2)
  assert.equal(w.title, 'Mark ready — 5 records?')
  assert.equal(w.ok, 'Change 5 records')
  assert.match(w.message, /^Are the pieces really ready\?/)
  assert.match(w.message, /This will change 5 records:\n• Status → “Ready”\n• Note → empty/)
  assert.match(w.message, /2 selected records do not meet the button's rules/)
  assert.match(w.message, /cannot be undone/)
  const one = bulkWarning({ ...upd, set: [], prompt: { field: 'Shelf' } }, 1)
  assert.equal(one.ok, 'Change 1 record')
  assert.match(one.message, /Shelf → the value you type next/)
  assert.doesNotMatch(one.message, /do not meet/)
  assert.match(bulkWarning({ id: 'n', label: 'Send', webhook: '/w' }, 3).message, /send 3 records to n8n/)
  assert.match(bulkWarning({ id: 'c', kind: 'copy', label: 'Copy', webhook: '' }, 2).message, /make 2 new records/)
  assert.match(bulkWarning({ id: 'c', kind: 'copy', label: 'Copy', webhook: '', set: [{ field: 'Status', value: 'Draft' }] }, 2).message, /On each copy:\n• Status → “Draft”/)
  assert.match(bulkWarning({ ...upd, webhook: '/w' }, 2).message, /then sent to n8n/)
})
