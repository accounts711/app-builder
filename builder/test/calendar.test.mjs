import test from 'node:test'
import assert from 'node:assert/strict'
import { canHide, displayName, fallbackName, isStandardName, nameAfterTableChange, perDay, startsHidden } from '../src/calendar-core.ts'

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

// calendar.ts (the colour rules) imports sibling files without their .ts endings, as Vite allows: tell Node where to find them.
// Older Node (before 22.15 / 23.5) has no registerHooks: those checks are skipped there rather than failing.
import * as nodeModule from 'node:module'
const canLoad = typeof nodeModule.registerHooks === 'function'
if (canLoad) nodeModule.registerHooks({ resolve(spec, ctx, next) { if (/^\.\.?\//.test(spec) && !/\.[a-z]+$/i.test(spec)) { try { return next(spec + '.ts', ctx) } catch { /* not one of ours: resolve as written */ } } return next(spec, ctx) } })
const { optionColor, pick, styleFor } = canLoad ? await import('../src/calendar.ts') : {}
const colourTest = (name, fn) => test(name, { skip: canLoad ? false : 'needs Node 22.15+ to load calendar.ts' }, fn)

const cols = [
  { title: 'Id', uidt: 'ID', pk: true },
  { title: 'Stage', uidt: 'SingleSelect', options: ['Painted', 'In Kiln', 'Ready'], colors: { Painted: '#ffa374', 'In Kiln': '#ef4444' } },
  { title: 'Note', uidt: 'SingleLineText' },
]

colourTest('colour per choice: the builder\'s own colour wins, else the colour NocoDB gives the choice, else nothing', () => {
  const spec = { mode: 'option', field: 'Stage', map: { Painted: '#123456' } }
  assert.equal(pick(spec, { Stage: 'Painted' }, cols), '#123456')       // set in the builder
  assert.equal(pick(spec, { Stage: 'In Kiln' }, cols), '#ef4444')       // not set: NocoDB's colour for that choice
  assert.equal(pick(spec, { Stage: 'Ready' }, cols), undefined)         // no colour anywhere: the caller falls back to the table colour
  assert.equal(pick(spec, { Stage: 'In Kiln' }), undefined)             // older callers without columns behave as before
  assert.equal(pick({ mode: 'option', field: 'Stage' }, { Stage: 'Painted' }, cols), '#ffa374') // no map at all (a field just chosen)
  assert.equal(optionColor({ field: 'Stage', map: {} }, 'In Kiln', cols), '#ef4444')
  assert.equal(optionColor({ field: 'Stage', map: { 'In Kiln': 'not a colour' } }, 'In Kiln', cols), '#ef4444') // a bad value is ignored, not injected
  assert.equal(optionColor({ map: {} }, 'In Kiln', cols), undefined)    // no field chosen
})

colourTest('an entry\'s fill uses the choice colour from NocoDB when the builder set none', () => {
  const src = { id: 's', label: 'Pieces', fill: { mode: 'option', field: 'Stage', map: {} }, border: { mode: 'none' }, text: { mode: 'auto' } }
  assert.equal(styleFor(src, { Stage: 'Painted' }, 0, 6, cols).accent, '#ffa374')
  assert.equal(styleFor(src, { Stage: 'Ready' }, 0, 6, cols).accent, '#2563eb')   // nothing for Ready: the table's palette colour
  assert.equal(styleFor(src, { Stage: 'Painted' }, 0, 6).accent, '#2563eb')        // without columns nothing changes for older callers
})

test('a calendar starts hidden only where people can show it again', () => {
  assert.equal(startsHidden(undefined, { startHidden: true }), true)
  assert.equal(startsHidden({}, {}), false)
  assert.equal(startsHidden({ allowHide: false }, { startHidden: true }), false, 'the block does not let people hide/show')
  assert.equal(startsHidden({}, { startHidden: true, allowHide: false }), false, 'this calendar is locked on')
  assert.equal(startsHidden({ legend: false }, { startHidden: true }), false, 'no legend to switch it on from')
})

test('entries per day: month and week, 0 = all, week follows month unless set', () => {
  assert.equal(perDay(undefined, 'month'), 4)
  assert.equal(perDay(undefined, 'week'), 4)
  assert.equal(perDay({ maxPerDay: 6 }, 'week'), 6)
  assert.equal(perDay({ maxPerDay: 6, weekMaxPerDay: 0 }, 'week'), Infinity)
  assert.equal(perDay({ maxPerDay: 0 }, 'month'), Infinity)
  assert.equal(perDay({ maxPerDay: 3, weekMaxPerDay: 12 }, 'month'), 3)
})
