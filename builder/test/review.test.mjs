// Record review: which badges are filled in, titles, search, sorting. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { badgeOn, badgeStates, badgeUsed, defaultBadges, fiveBadges, matchFilter, newReviewSource, rowKey, searchText, sortRows, subtitlesOf, titleOf, todayISO, truthy, clampLimit } from '../src/review-core.ts'

const NOW = new Date(2026, 10, 11, 9, 30) // 11 Nov 2026
const f = (field, op, value) => ({ field, op, value })
const b = (when, extra = {}) => ({ id: 'b', icon: 'star', label: 'B', when, ...extra })

test('text and choice conditions', () => {
  const row = { Status: 'Ready', Customer: 'Aoife Murphy' }
  assert.equal(matchFilter(row, f('Status', 'eq', 'Ready')), true)
  assert.equal(matchFilter(row, f('Status', 'eq', 'ready')), true) // case does not matter
  assert.equal(matchFilter(row, f('Status', 'neq', 'Ready')), false)
  assert.equal(matchFilter(row, f('Customer', 'like', 'murphy')), true)
  assert.equal(matchFilter(row, f('Customer', 'like', 'zzz')), false)
  assert.equal(matchFilter(row, f('Nope', 'blank')), true)
  assert.equal(matchFilter(row, f('Status', 'notblank')), true)
  assert.equal(matchFilter(row, f('', 'eq', 'x')), false) // no field chosen
})

test('empty values: lists, pictures and blanks count as empty', () => {
  assert.equal(matchFilter({ P: null }, f('P', 'blank')), true)
  assert.equal(matchFilter({ P: [] }, f('P', 'blank')), true)
  assert.equal(matchFilter({ P: '  ' }, f('P', 'blank')), true)
  assert.equal(matchFilter({ P: [{ title: 'a.jpg' }] }, f('P', 'notblank')), true)
})

test('numbers compare as numbers, and an empty cell is never "less than"', () => {
  assert.equal(matchFilter({ T: 30 }, f('T', 'gte', '30')), true)
  assert.equal(matchFilter({ T: 9 }, f('T', 'gt', '10')), false) // numeric, not text (text order would say "9" > "10")
  assert.equal(matchFilter({ T: '25.5' }, f('T', 'lt', '30')), true)
  assert.equal(matchFilter({ T: null }, f('T', 'lt', '5')), false)
  assert.equal(matchFilter({ T: 'abc' }, f('T', 'gt', '1')), false)
})

test('tick boxes: true, 1, "yes" all count as ticked', () => {
  for (const v of [true, 1, 'true', 'Yes', '1']) assert.equal(matchFilter({ Paid: v }, f('Paid', 'eq', 'true')), true, String(v))
  for (const v of [false, 0, null, '', 'false']) assert.equal(matchFilter({ Paid: v }, f('Paid', 'eq', 'true')), false, String(v))
  assert.equal(matchFilter({ Paid: false }, f('Paid', 'neq', 'true')), true)
  assert.equal(matchFilter({ Paid: null }, f('Paid', 'eq', 'false')), true)
  assert.equal(truthy('no'), false)
})

test('dates: compare with today, with a date, and ignore the time of day', () => {
  assert.equal(todayISO(NOW), '2026-11-11')
  assert.equal(matchFilter({ D: '2026-11-05' }, f('D', 'lt', 'today'), NOW), true)
  assert.equal(matchFilter({ D: '2026-11-11' }, f('D', 'lt', 'today'), NOW), false)
  assert.equal(matchFilter({ D: '2026-11-11' }, f('D', 'eq', 'Today'), NOW), true)
  assert.equal(matchFilter({ D: '2026-11-11T23:59:00' }, f('D', 'lte', 'today'), NOW), true)
  assert.equal(matchFilter({ D: '2026-11-12T00:00:00' }, f('D', 'gt', 'today'), NOW), true)
  assert.equal(matchFilter({ D: '2026-11-05 10:00:00' }, f('D', 'lt', '2026-11-10'), NOW), true)
  assert.equal(matchFilter({ D: null }, f('D', 'lt', 'today'), NOW), false) // no date is not overdue
})

test('a badge is filled when all (or any) conditions match, and unused without conditions', () => {
  const row = { Status: 'Firing', Total: 40, 'Collect by': '2026-11-01' }
  const overdue = b([f('Collect by', 'lt', 'today'), f('Status', 'neq', 'Collected')])
  assert.equal(badgeOn(overdue, row, NOW), true)
  assert.equal(badgeOn(overdue, { ...row, Status: 'Collected' }, NOW), false)
  const both = b([f('Status', 'eq', 'Ready'), f('Total', 'gte', '30')])
  assert.equal(badgeOn(both, row, NOW), false) // all
  assert.equal(badgeOn({ ...both, match: 'any' }, row, NOW), true) // any
  assert.equal(badgeOn(b([]), row, NOW), false)
  assert.equal(badgeOn(b([f('', 'eq', 'x')]), row, NOW), false) // a condition without a field does not count
  assert.equal(badgeUsed(b([])), false)
  assert.equal(badgeUsed(b([f('', 'eq', 'x')])), false)
  assert.equal(badgeUsed(b([f('Status', 'eq', 'x')])), true)
})

test('the five slots: unused ones are hidden, order is kept, never more than five', () => {
  const src = newReviewSource(0, { tableId: 't' })
  assert.equal(src.badges.length, 5)
  assert.deepEqual(badgeStates(src, { A: 1 }, NOW), []) // nothing configured yet
  src.badges[1].when = [f('A', 'eq', '1')]
  src.badges[3].when = [f('A', 'eq', '2')]
  const st = badgeStates(src, { A: 1 }, NOW)
  assert.deepEqual(st.map((x) => x.on), [true, false])
  assert.deepEqual(st.map((x) => x.badge.id), [src.badges[1].id, src.badges[3].id])
  const many = { ...src, badges: [...src.badges, ...defaultBadges()].map((x) => ({ ...x, when: [f('A', 'eq', '1')] })) }
  assert.equal(badgeStates(many, { A: 1 }, NOW).length, 5)
  assert.equal(fiveBadges(undefined).length, 5)
  assert.equal(fiveBadges([src.badges[0]]).length, 5)
  assert.equal(fiveBadges([src.badges[0]])[0].id, src.badges[0].id)
  assert.equal(fiveBadges([...src.badges, ...src.badges]).length, 5)
})

test('titles, small lines, keys, search and sorting', () => {
  const cols = [{ title: 'Id', pk: true, uidt: 'ID' }, { title: 'Item', uidt: 'SingleLineText' }, { title: 'Cust', uidt: 'SingleLineText' }]
  const row = { Id: 7, Item: 'Mug', Cust: 'Aoife', Note: '', Photo: [{ title: 'x' }] }
  assert.equal(titleOf({ id: 's', label: 'S', badges: [] }, row, cols), 'Mug') // first text field
  assert.equal(titleOf({ id: 's', label: 'S', badges: [], titleField: 'Cust' }, row, cols), 'Aoife')
  assert.equal(titleOf({ id: 's', label: 'S', badges: [], titleTemplate: '{Item} · {Cust}' }, row, cols), 'Mug · Aoife')
  assert.equal(titleOf({ id: 's', label: 'S', badges: [], titleTemplate: '{Nope}' }, row, cols), '(untitled)')
  assert.deepEqual(subtitlesOf({ id: 's', label: 'S', badges: [], subtitleFields: ['Cust', 'Note', 'Item'] }, row), ['Aoife', 'Mug'])
  assert.equal(rowKey(row, cols, 3), '7')
  assert.equal(rowKey({ Item: 'x' }, cols, 3), '#3')
  assert.ok(searchText(row).includes('aoife'))
  assert.ok(!searchText(row).includes('x')) // the picture list is not searched
  const rows = [{ N: 'b10' }, { N: 'b2' }, { N: '' }, { N: 'a1' }]
  assert.deepEqual(sortRows(rows, { field: 'N', dir: 'asc' }).map((r) => r.N), ['a1', 'b2', 'b10', ''])
  assert.deepEqual(sortRows(rows, { field: 'N', dir: 'desc' }).map((r) => r.N), ['b10', 'b2', 'a1', ''])
  assert.equal(sortRows(rows, undefined), rows)
  assert.equal(clampLimit(undefined), 300); assert.equal(clampLimit(5), 20); assert.equal(clampLimit(99999), 1000)
})

test('custom emoji: one symbol only, from whatever was typed or pasted', async () => {
  const { cleanEmoji } = await import('../src/review-core.ts')
  assert.equal(cleanEmoji('🔥'), '🔥')
  assert.equal(cleanEmoji('  🔥🔥 '), '🔥') // only the first one
  assert.equal(cleanEmoji('❤️'), '❤️') // a symbol with a variation selector stays whole
  assert.equal(cleanEmoji('👨‍👩‍👧'), '👨‍👩‍👧') // a joined family is one emoji
  assert.equal(cleanEmoji('🇮🇪x'), '🇮🇪') // a flag is one emoji
  assert.equal(cleanEmoji(''), undefined)
  assert.equal(cleanEmoji('   '), undefined)
  assert.equal(cleanEmoji(null), undefined)
})
