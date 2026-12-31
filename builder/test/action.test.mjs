import test from 'node:test'
import assert from 'node:assert/strict'
import { buttonProblems, canPress, conditionText, holds, summary } from '../src/action-core.ts'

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

test('several rules on one button must all hold (the first "only when" and the extra conditions)', async () => {
  const { holdsAll, rulesOf } = await import('../src/action-core.ts')
  const b = { onlyWhen: { field: 'Status', op: 'is', value: 'Pending' }, conditions: [{ field: 'Paid', op: 'empty' }, { field: 'Qty', op: 'isnt', value: '0' }] }
  assert.equal(holdsAll(b, { Status: 'pending', Paid: null, Qty: 2 }), true)
  assert.equal(holdsAll(b, { Status: 'Paid', Paid: null, Qty: 2 }), false)      // the first rule fails
  assert.equal(holdsAll(b, { Status: 'Pending', Paid: 'yes', Qty: 2 }), false)  // an extra rule fails
  assert.equal(holdsAll(b, { Status: 'Pending', Paid: null, Qty: 0 }), false)
  assert.equal(holdsAll({}, { anything: 1 }), true)                             // no rules: always
  assert.equal(holdsAll({ conditions: [{ field: 'Paid', op: 'empty' }] }, { Paid: '' }), true) // extra rules work without a first one
  assert.equal(holdsAll({ onlyWhen: { field: '', op: 'is' }, conditions: [{ field: '', op: 'is' }] }, {}), true) // unfinished rules are skipped
  assert.deepEqual(rulesOf(b).map((c) => c.field), ['Status', 'Paid', 'Qty'])
  assert.deepEqual(rulesOf({ conditions: [{ field: '', op: 'is' }, { field: 'A', op: 'empty' }] }).map((c) => c.field), ['A'])
})

test('rules read as one sentence joined with "and"', async () => {
  const { conditionText, rulesOf } = await import('../src/action-core.ts')
  assert.equal(conditionText([{ field: 'Status', op: 'is', value: 'Pending' }, { field: 'Paid', op: 'empty' }]), 'Status is “Pending” and Paid is empty')
  assert.equal(conditionText(rulesOf({ onlyWhen: { field: 'Status', op: 'isnt', value: 'Done' }, conditions: [{ field: 'Due', op: 'nempty' }] })), 'Status is not “Done” and Due is not empty')
  assert.equal(conditionText([undefined, { field: '', op: 'is' }]), '')
  assert.equal(conditionText({ field: 'Status', op: 'is', value: 'New' }), 'Status is “New”') // one rule still works as before
})

test('the summary mentions the value it asks for and the workflow it runs afterwards', async () => {
  const { summary, workflowName } = await import('../src/action-core.ts')
  const base = { id: 'x', kind: 'update', label: 'Deny', webhook: '', set: [{ field: 'Status', value: 'Denied' }] }
  assert.equal(summary({ ...base, prompt: { field: 'Reason' } }), 'Status → Denied, Reason → what you type')
  assert.equal(summary({ ...base, webhook: 'https://n8n.example.com/webhook/deny-mail?x=1' }), 'Status → Denied, then runs /webhook/deny-mail')
  assert.equal(summary({ ...base, set: [], prompt: { field: 'Reason', label: 'Why?' }, webhook: '/webhook/deny' }), 'Reason → what you type, then runs /webhook/deny')
  assert.equal(summary({ ...base, set: [] }), 'Nothing set yet')
  assert.equal(summary({ id: 'n', label: 'Send', webhook: '/webhook/x' }), 'Nothing set yet') // a plain n8n button does not "run a workflow afterwards"
  assert.equal(workflowName('webhook/abc'), '/webhook/abc')
  assert.equal(workflowName(''), '')
})

test('copy buttons: recognised, counted as writing to the database, and described', async () => {
  const { isCopy, writes, canPress, summary } = await import('../src/action-core.ts')
  const copy = { id: 'c', kind: 'copy', label: 'Another piece', webhook: '', copyFields: ['Customer', 'Phone'], set: [{ field: 'Stage', value: 'New' }], roles: ['floor'] }
  assert.equal(isCopy(copy), true)
  assert.equal(isCopy({ id: 'u', kind: 'update', label: 'U', webhook: '' }), false)
  assert.equal(writes(copy), true)
  assert.equal(canPress(copy, 'floor'), true)
  assert.equal(canPress(copy, 'supervisor'), false)
  assert.equal(canPress(copy, undefined), true) // builder canvas
  assert.equal(summary(copy), 'Copies 2 fields into a new record, Stage → New')
  assert.equal(summary({ ...copy, copyFields: ['Customer'], set: [] }), 'Copies 1 field into a new record')
  assert.equal(summary({ ...copy, copyFields: [], set: [] }), 'Makes an empty new record')
})

test('the inspector warns about a button that sets a choice or a field the table does not have', () => {
  const cols = [{ title: 'Status', uidt: 'SingleSelect', options: ['New', 'Ready'] }, { title: 'Days', uidt: 'MultiSelect', options: ['Mon'] }, { title: 'Note', uidt: 'LongText' }]
  const b = (o) => ({ id: 'x', kind: 'update', label: 'L', webhook: '', ...o })
  assert.deepEqual(buttonProblems(b({ set: [{ field: 'Status', value: 'Ready' }, { field: 'Note', value: 'any' }, { field: 'Days', value: 'Mon' }] }), cols), [])
  assert.match(buttonProblems(b({ set: [{ field: 'Status', value: 'Done' }] }), cols)[0], /“Status” to “Done”.*not one of its choices/)
  assert.match(buttonProblems(b({ set: [{ field: 'Gone', value: '1' }] }), cols)[0], /not in the table any more/)
  assert.equal(buttonProblems(b({ prompts: [{ field: 'Status', options: ['New', { value: 'Old' }] }] }), cols).length, 1)
  assert.deepEqual(buttonProblems(b({ set: [{ field: 'Status', value: 'Done' }] }), []), []) // the table has not been read yet
})
