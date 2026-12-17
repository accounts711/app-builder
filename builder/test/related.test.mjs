// "Related records" in a popup (following link fields one or more steps) and dates with times shown for people.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanPaths, finishRows, loadRelated, neededFields, pathTables } from '../src/related-core.ts'
import { displayDateTime, formatDateTime, parseDateTime, validZone } from '../src/format-core.ts'

// Sessions --Listings (hm)--> Listings --Attendees (mm)--> Attendees; Listings also has Orders.
const COLS = {
  sessions: [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Name', uidt: 'SingleLineText' }, { title: 'Listings', uidt: 'Links', id: 'c_s_l', linkTo: 'listings' }, { title: 'Note', uidt: 'LongText' }],
  listings: [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Title', uidt: 'SingleLineText' }, { title: 'Attendees', uidt: 'Links', id: 'c_l_a', linkTo: 'attendees' }],
  attendees: [{ title: 'Id', uidt: 'ID', pk: true }, { title: 'Attendee Name', uidt: 'SingleLineText' }, { title: 'Ticket Status', uidt: 'SingleSelect' }, { title: 'Checked In', uidt: 'Checkbox' }, { title: 'Secret', uidt: 'SingleLineText' }],
}
const LINKS = {
  'sessions|c_s_l|1': [{ Id: 10 }, { Id: 11 }],
  'listings|c_l_a|10': [{ Id: 100 }, { Id: 101 }],
  'listings|c_l_a|11': [{ Id: 101 }, { Id: 102 }], // 101 reached through both listings: listed once
}
const ATT = {
  100: { Id: 100, 'Attendee Name': 'Zoe', 'Ticket Status': 'Valid', 'Checked In': true, Secret: 'x' },
  101: { Id: 101, 'Attendee Name': 'aidan', 'Ticket Status': 'Cancelled', 'Checked In': false, Secret: 'y' },
  102: { Id: 102, 'Attendee Name': 'Bríd', 'Ticket Status': 'Valid', 'Checked In': false, Secret: 'z' },
}
function fakeDeps() {
  const calls = []
  return {
    calls,
    columns: async (t) => COLS[t] ?? [],
    linked: async (t, colId, key, fields) => {
      calls.push({ t, colId, key, fields })
      const ids = LINKS[`${t}|${colId}|${key}`] ?? []
      return ids.map(({ Id }) => (t === 'listings' ? Object.fromEntries(fields.map((f) => [f, ATT[Id][f]])) : { Id }))
    },
  }
}

test('two steps: a session’s listings, then each listing’s attendees, each attendee once', async () => {
  const deps = fakeDeps()
  const r = { paths: [[{ linkField: 'Listings' }, { linkField: 'Attendees' }]], fields: ['Attendee Name', 'Checked In'], sort: [{ field: 'Attendee Name', dir: 'asc' }] }
  const out = await loadRelated('sessions', 1, r, deps)
  assert.deepEqual(out.problems, [])
  assert.deepEqual(out.rows.map((x) => x.row['Attendee Name']), ['aidan', 'Bríd', 'Zoe']) // sorted as people read, not by code point
  assert.equal(out.total, 3)
  assert.ok(out.rows.every((x) => x.tableId === 'attendees' && x.key === x.row.Id))
  // the step in between only asks for the key; the last step only for what is shown (and the key), never the other fields
  assert.deepEqual(deps.calls.filter((c) => c.t === 'sessions').map((c) => c.fields), [['Id']])
  assert.ok(deps.calls.filter((c) => c.t === 'listings').every((c) => !c.fields.includes('Secret') && c.fields.includes('Id')))
})

test('filters, descending sort, limit (the count is before the limit)', async () => {
  const r = { paths: [[{ linkField: 'Listings' }, { linkField: 'Attendees' }]], fields: ['Attendee Name'], filters: [{ field: 'Ticket Status', op: 'neq', value: 'Cancelled' }], sort: [{ field: 'Attendee Name', dir: 'desc' }], limit: 1 }
  const out = await loadRelated('sessions', 1, r, fakeDeps())
  assert.equal(out.total, 2)
  assert.deepEqual(out.rows.map((x) => x.row['Attendee Name']), ['Zoe'])
})

test('a broken path is named, the others still show', async () => {
  const r = { paths: [[{ linkField: 'Note' }], [{ linkField: 'Gone' }], [{ linkField: 'Listings' }, { linkField: 'Attendees' }]], fields: ['Attendee Name'] }
  const out = await loadRelated('sessions', 1, r, fakeDeps())
  assert.equal(out.rows.length, 3)
  assert.equal(out.problems.length, 2)
  assert.match(out.problems.join(' '), /not a link field/)
  assert.match(out.problems.join(' '), /Gone/)
})

test('no links: an empty list, no problems', async () => {
  const out = await loadRelated('sessions', 2, { paths: [[{ linkField: 'Listings' }, { linkField: 'Attendees' }]], fields: ['Attendee Name'] }, fakeDeps())
  assert.deepEqual(out, { rows: [], total: 0, problems: [], truncated: false })
})

test('paths without steps or with an empty step are left out', () => {
  assert.deepEqual(cleanPaths({ paths: [[], [{ linkField: '' }], [{ linkField: 'A' }]] }), [[{ linkField: 'A' }]])
  assert.deepEqual(cleanPaths(undefined), [])
})

test('fields asked for: shown, edited, sorted and filtered on (also inside "any of"), plus the key, only those the table has', () => {
  const r = { paths: [], fields: ['Attendee Name', 'Nope'], editFields: ['Checked In'], sort: [{ field: 'Ticket Status', dir: 'asc' }], filters: [{ field: '', op: 'eq', any: [{ field: 'Secret', op: 'eq', value: 'x' }] }] }
  assert.deepEqual(neededFields(r, COLS.attendees), ['Id', 'Attendee Name', 'Ticket Status', 'Checked In', 'Secret'])
})

test('finishRows sorts empty values last and keeps the order otherwise', () => {
  const rows = [{ row: { n: '' } }, { row: { n: 'b' } }, { row: { n: 'a' } }, { row: { n: null } }]
  assert.deepEqual(finishRows(rows, { sort: [{ field: 'n', dir: 'asc' }] }).rows.map((x) => x.row.n), ['a', 'b', '', null])
  assert.equal(finishRows(Array.from({ length: 250 }, () => ({ row: {} })), {}).rows.length, 200)
})

test('pathTables saves each step’s table (for the server’s read check)', async () => {
  const cols = async (t) => COLS[t] ?? []
  assert.deepEqual(await pathTables('sessions', [{ linkField: 'Listings' }, { linkField: 'Attendees' }], cols), [{ linkField: 'Listings', tableId: 'listings' }, { linkField: 'Attendees', tableId: 'attendees' }])
  assert.deepEqual(await pathTables('sessions', [{ linkField: 'Note' }, { linkField: 'Attendees' }], cols), [{ linkField: 'Note' }, { linkField: 'Attendees' }])
})

test('dates with times: NocoDB and ISO values, in the app’s zone with summer time', () => {
  const o = { timeZone: 'Europe/Dublin', locale: 'en-GB' }
  // (the exact punctuation depends on the language data the browser or Node has: check the parts)
  const is = (v, re) => assert.match(displayDateTime(v, undefined, o) ?? '', re)
  is('2026-12-19 12:00:00+00:00', /^Sat,? 19 Dec 2026,? 12:00$/)
  is('2026-07-01T11:30:00.000Z', /^Wed,? 1 Jul 2026,? 12:30$/) // Irish summer time
  is('2026-07-01 11:30:00+0100', /^Wed,? 1 Jul 2026,? 11:30$/)
  is('2026-07-01 11:30:00+01', /^Wed,? 1 Jul 2026,? 11:30$/)
  // no zone: only read as a date-time when the field is one (as the screen's own time)
  assert.equal(displayDateTime('2026-12-19 12:00', undefined, o), undefined)
  assert.ok(displayDateTime('2026-12-19 12:00', { uidt: 'DateTime' }, { locale: 'en-GB' })?.includes('19 Dec 2026'))
  // …and then it keeps the clock time it says on every screen, whatever the zone
  assert.match(displayDateTime('2026-07-01 11:30', { uidt: 'DateTime' }, { timeZone: 'America/New_York', locale: 'en-GB' }) ?? '', /1 Jul 2026,? 11:30$/)
  assert.equal(displayDateTime('2026-02-30 11:30', { uidt: 'DateTime' }, o), undefined, 'a day that does not exist')
  // dates alone, numbers and other text stay as they are
  for (const v of ['2026-12-19', 'Room 2026-12-19 12:00+00:00', 42, null, '', 'hello']) assert.equal(displayDateTime(v, { uidt: 'DateTime' }, o), undefined)
  assert.equal(parseDateTime('2026-13-45 99:99:00+00:00'), undefined)
})

test('time zones: known ones only', () => {
  assert.equal(validZone('Europe/Dublin'), true)
  assert.equal(validZone('Mars/Olympus'), false)
  assert.match(formatDateTime(new Date('2026-01-05T09:05:00Z'), { timeZone: 'UTC', locale: 'en-GB' }), /^Mon,? 5 Jan 2026,? 0?9:05$/)
})
