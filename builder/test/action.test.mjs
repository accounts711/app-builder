import test from 'node:test'
import assert from 'node:assert/strict'
import { canPress, conditionText, holds, summary } from '../src/action-core.ts'

test('only-when rules: is, is not, empty, not empty (text compared without caring about capitals)', () => {
  assert.equal(holds(undefined, { A: 1 }), true)
  assert.equal(holds({ field: '', op: 'is' }, {}), true)
  assert.equal(holds({ field: 'Status', op: 'is', value: 'new' }, { Status: 'New' }), true)
  assert.equal(holds({ field: 'Status', op: 'is', value: 'Paid' }, { Status: 'New' }), false)
  assert.equal(holds({ field: 'Status', op: 'isnt', value: 'Paid' }, { Status: 'New' }), true)
  assert.equal(holds({ field: 'Status', op: 'isnt', value: 'Paid' }, { Status: 'Paid' }), false)
  assert.equal(holds({ field: 'Note', op: 'empty' }, { Note: null }), true)
  assert.equal(holds({ field: 'Note', op: 'empty' }, {}), true)
  assert.equal(holds({ field: 'Note', op: 'empty' }, { Note: 'x' }), false)
  assert.equal(holds({ field: 'Note', op: 'nempty' }, { Note: 'x' }), true)
  assert.equal(holds({ field: 'Done', op: 'is', value: 'true' }, { Done: true }), true) // ticked boxes
  assert.equal(holds({ field: 'Qty', op: 'is', value: '3' }, { Qty: 3 }), true)
})

test('who sees an update button: admins, the roles ticked on it, and the builder canvas', () => {
  const b = { id: 'x', kind: 'update', label: 'L', webhook: '', roles: ['supervisor'] }
  assert.equal(canPress(b, undefined), true)   // builder canvas: nobody signed in as a person yet
  assert.equal(canPress(b, 'editor'), true)
  assert.equal(canPress(b, 'supervisor'), true)
  assert.equal(canPress(b, 'floor'), false)
  assert.equal(canPress({ ...b, roles: undefined }, 'supervisor'), false) // no roles ticked: admins only
  assert.equal(canPress({ id: 'y', label: 'n8n', webhook: '/webhook/x' }, 'floor'), true) // n8n buttons are not decided here
})

test('a button says what it does', () => {
  assert.equal(summary({ id: 'x', label: 'L', webhook: '', set: [{ field: 'Status', value: 'Paid' }, { field: 'Note', value: '' }] }), 'Status → Paid, Note → empty')
  assert.equal(summary({ id: 'x', label: 'L', webhook: '' }), 'Nothing set yet')
  assert.equal(conditionText({ field: 'Status', op: 'is', value: 'New' }), 'Status is “New”')
  assert.equal(conditionText({ field: 'Note', op: 'empty' }), 'Note is empty')
  assert.equal(conditionText(undefined), '')
})
