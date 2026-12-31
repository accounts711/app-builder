// NocoDB's own columns stay out of every automatic list of fields; one that somebody chose by name still shows.
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
const { toColumnMeta } = await import('../src/nocodb.ts')
const { resolveColumns } = await import('../src/data.ts')
const { drillColumns } = await import('../src/drill-core.ts')
const { isFormColumn } = await import('../src/form-core.ts')

const cols = [['Id', 'ID', false, true], ['CreatedAt', 'CreatedTime', true], ['UpdatedAt', 'LastModifiedTime', true], ['nc_created_by', 'CreatedBy', true], ['nc_order', 'Order', true], ['nc_row_meta', 'Meta', true], ['__nc_deleted', 'Deleted', true], ['_nc_m2m_A_B', 'LinkToAnotherRecord', true], ['Rooms_id', 'ForeignKey', false], ['Title', 'SingleLineText'], ['Made by', 'CreatedBy'], ['Room', 'LinkToAnotherRecord']]
  .map(([title, uidt, system, pk]) => toColumnMeta({ title, uidt, system, pk }))
const own = ['CreatedAt', 'UpdatedAt', 'Title', 'Made by', 'Room']
test('what NocoDB marks as its own, and the keys behind links, are marked; when a record was made and changed is not', () => {
  assert.deepEqual(cols.filter((c) => !c.system && !c.pk).map((c) => c.title), own)
  assert.equal(toColumnMeta({ title: 'nc_order', uidt: 'Decimal' }).system, true) // an older NocoDB, or its tables read as plain Postgres
  assert.equal('system' in toColumnMeta({ title: 'Sync count', uidt: 'Number' }), false)
})
test('a list with no columns chosen leaves them out; chosen ones stay', () => {
  assert.deepEqual(resolveColumns({}, cols).map((c) => c.field), own)
  assert.deepEqual(resolveColumns({ columns: [{ field: 'nc_order' }, { field: 'Title' }] }, cols).map((c) => c.field), ['nc_order', 'Title'])
  assert.deepEqual(resolveColumns({ fields: ['Rooms_id'] }, cols).map((c) => c.field), ['Rooms_id'])
  assert.deepEqual(drillColumns({ columns: ['nc_order'] }, cols), ['nc_order']); assert.ok(!drillColumns({}, cols).some((c) => /nc_|_id/.test(c)))
  assert.deepEqual(cols.filter(isFormColumn).map((c) => c.title), ['Title', 'Room'])
})
