// Fixed filters: the date presets, the NocoDB filter code they turn into, and testing a record against them. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { presetRange, filterActive, filterWhere, filtersWhere, filterMatches } from '../src/filter-core.ts'

const NOW = new Date(2026, 11, 16, 10, 30) // Wednesday 16 December 2026

test('date presets: today, weeks start on Monday, past/next N days, open ended', () => {
  assert.deepEqual(presetRange('today', NOW), ['2026-12-16', '2026-12-17'])
  assert.deepEqual(presetRange('yesterday', NOW), ['2026-12-15', '2026-12-16'])
  assert.deepEqual(presetRange('tomorrow', NOW), ['2026-12-17', '2026-12-18'])
  assert.deepEqual(presetRange('this_week', NOW), ['2026-12-14', '2026-12-21'])
  assert.deepEqual(presetRange('next_week', NOW), ['2026-12-21', '2026-12-28'])
  assert.deepEqual(presetRange('past_7', NOW), ['2026-12-09', '2026-12-17'])     // the past week includes today
  assert.deepEqual(presetRange('next_30', NOW), ['2026-12-16', '2027-01-16'])    // crosses the year end
  assert.deepEqual(presetRange('this_month', NOW), ['2026-12-01', '2027-01-01'])
  assert.deepEqual(presetRange('past_or_today', NOW), ['0001-01-01', '2026-12-17'])
  assert.deepEqual(presetRange('future_or_today', NOW), ['2026-12-16', '9999-12-31'])
  assert.equal(presetRange('nonsense', NOW), undefined)
})

test('a half-built filter is not active, so it never hides every row', () => {
  assert.equal(filterActive({ field: 'Status', op: 'eq', value: '' }), false)
  assert.equal(filterActive({ field: '', op: 'eq', value: 'x' }), false)
  assert.equal(filterActive({ field: 'Paid', op: 'checked' }), true)
  assert.equal(filterActive({ field: 'Status', op: 'anyof', values: [] }), false)
  assert.equal(filterActive({ field: 'Due', op: 'within', value: 'nonsense' }), false)
  assert.equal(filterActive({ field: '', op: 'eq', any: [{ field: 'A', op: 'eq', value: '' }, { field: 'B', op: 'blank' }] }), true)
})

test('filter code: the new operators and OR groups in NocoDB\'s own language', () => {
  assert.equal(filterWhere({ field: 'Status', op: 'eq', value: 'Paid' }), '(Status,eq,Paid)')
  assert.equal(filterWhere({ field: 'Note', op: 'blank' }), '(Note,is,blank)')
  assert.equal(filterWhere({ field: 'Paid', op: 'checked' }), '(Paid,eq,true)')
  assert.equal(filterWhere({ field: 'Paid', op: 'unchecked' }), '(Paid,neq,true)')
  assert.equal(filterWhere({ field: 'Status', op: 'anyof', values: ['New', 'Ready'] }), '(Status,in,New,Ready)')
  assert.equal(filterWhere({ field: 'Status', op: 'noneof', values: ['Done'] }), '(Status,neq,Done)')
  assert.equal(filterWhere({ field: 'Tags', op: 'anyof', values: ['New', 'Ready'], multi: true }), '(Tags,anyof,New,Ready)')   // a multiple-choice field
  assert.equal(filterWhere({ field: 'Tags', op: 'noneof', values: ['Done', 'Lost'], multi: true }), '(Tags,nanyof,Done,Lost)')
  assert.equal(filterWhere({ field: 'Due', op: 'within', value: 'this_week' }, NOW), '(Due,gte,exactDate,2026-12-14)~and(Due,lt,exactDate,2026-12-21)')
  assert.equal(filterWhere({ field: 'Due', op: 'within', value: 'past_or_today' }, NOW), '(Due,lt,exactDate,2026-12-17)')
  assert.equal(filterWhere({ field: 'Due', op: 'within', value: 'future_or_today' }, NOW), '(Due,gte,exactDate,2026-12-16)')
  const group = { field: '', op: 'eq', any: [{ field: 'Status', op: 'eq', value: 'New' }, { field: 'Qty', op: 'gt', value: '5' }, { field: 'X', op: 'eq', value: '' }] }
  assert.equal(filterWhere(group), '((Status,eq,New)~or(Qty,gt,5))') // the half-built one is left out; one pair of brackets per group
  assert.equal(filtersWhere([{ field: 'A', op: 'eq', value: '1' }, group], '(B,eq,2)'), '((Status,eq,New)~or(Qty,gt,5))~and(A,eq,1)~and(B,eq,2)')
  assert.equal(filtersWhere([], '(B,eq,2)'), '(B,eq,2)')
  assert.equal(filtersWhere([{ field: 'A', op: 'eq', value: '' }]), '')
})

test('matching loaded rows means the same as the filter code', () => {
  const row = { Status: 'New', Qty: 5, Paid: true, Tags: ['a', 'b'], Due: '2026-12-15T09:00:00.000Z', Who: { Id: 3, title: 'Ann' }, Note: null }
  const m = (f) => filterMatches(row, f, NOW)
  assert.equal(m({ field: 'Status', op: 'eq', value: 'New' }), true)
  assert.equal(m({ field: 'Status', op: 'anyof', values: ['Ready', 'New'] }), true)
  assert.equal(m({ field: 'Status', op: 'noneof', values: ['New'] }), false)
  assert.equal(m({ field: 'Tags', op: 'anyof', values: ['b'] }), true)      // any of the record's own values
  assert.equal(m({ field: 'Paid', op: 'checked' }), true)
  assert.equal(m({ field: 'Paid', op: 'unchecked' }), false)
  assert.equal(m({ field: 'Note', op: 'blank' }), true)
  assert.equal(m({ field: 'Who', op: 'like', value: 'an' }), true)           // linked records match on their name
  assert.equal(m({ field: 'Due', op: 'within', value: 'this_week' }), true)
  assert.equal(m({ field: 'Due', op: 'within', value: 'today' }), false)
  assert.equal(m({ field: 'Due', op: 'within', value: 'past_7' }), true)
  assert.equal(m({ field: 'Qty', op: 'gt', value: '4' }), true)
  assert.equal(m({ field: '', op: 'eq', any: [{ field: 'Status', op: 'eq', value: 'Ready' }, { field: 'Qty', op: 'gte', value: '5' }] }), true)
  assert.equal(m({ field: '', op: 'eq', any: [{ field: 'Status', op: 'eq', value: 'Ready' }, { field: 'Qty', op: 'gte', value: '6' }] }), false)
  assert.equal(m({ field: 'Status', op: 'eq', value: '' }), true)            // half-built: lets everything through
})
