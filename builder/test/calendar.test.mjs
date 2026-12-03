import test from 'node:test'
import assert from 'node:assert/strict'
import { canHide, displayName, fallbackName, isStandardName, nameAfterTableChange } from '../src/calendar-core.ts'

test('a calendar starts with a placeholder name, then takes its table\'s own name', () => {
  assert.equal(fallbackName(0), 'Calendar 1')
  assert.equal(nameAfterTableChange('Calendar 1', undefined, 'Orders', 0), 'Orders')
  assert.equal(nameAfterTableChange('Table 2', undefined, 'Classes', 1), 'Classes')   // the older placeholder counts too
  assert.equal(nameAfterTableChange('', undefined, 'Members', 2), 'Members')
  assert.equal(nameAfterTableChange('Calendar 1', undefined, undefined, 0), 'Calendar 1') // no table chosen yet
})

test('changing the table renames a calendar that still has the old table\'s name, never a nickname', () => {
  assert.equal(nameAfterTableChange('Orders', 'Orders', 'Classes', 0), 'Classes')
  assert.equal(nameAfterTableChange('Kiln firings', 'Orders', 'Classes', 0), 'Kiln firings')
  assert.equal(nameAfterTableChange('  Kiln firings ', 'Orders', 'Classes', 0), '  Kiln firings ')
  assert.equal(nameAfterTableChange('Kiln firings', undefined, undefined, 0), 'Kiln firings') // picking "— choose —" keeps a nickname
  assert.equal(nameAfterTableChange('Orders', 'Orders', undefined, 3), 'Calendar 4')         // ...but a table-name default goes back to the placeholder
})

test('placeholders are recognised, real names are not', () => {
  for (const p of ['', '  ', 'Table 1', 'Calendar 12']) assert.equal(isStandardName(p), true, JSON.stringify(p))
  for (const n of ['Orders', 'Table', 'Table one', 'My Calendar 1']) assert.equal(isStandardName(n), false, n)
  assert.equal(isStandardName(undefined), true)
})

test('a blank name shows a placeholder, a nickname shows as typed', () => {
  assert.equal(displayName({ label: '' }, 1), 'Calendar 2')
  assert.equal(displayName({ label: '   ' }, 0), 'Calendar 1')
  assert.equal(displayName({ label: ' Studio ' }, 0), 'Studio')
  assert.equal(displayName({}, 4), 'Calendar 5')
})

test('people may hide a calendar only if the block AND the calendar both allow it; unset means allowed (older apps)', () => {
  assert.equal(canHide(undefined, {}), true)                                    // an app built before these switches
  assert.equal(canHide({}, {}), true)
  assert.equal(canHide({ allowHide: true }, { allowHide: true }), true)
  assert.equal(canHide({ allowHide: false }, {}), false)                        // the block's switch is off: nothing can be hidden
  assert.equal(canHide({ allowHide: false }, { allowHide: true }), false)
  assert.equal(canHide({ allowHide: true }, { allowHide: false }), false)       // this one is locked always-visible
  assert.equal(canHide({}, { allowHide: false }), false)
})
