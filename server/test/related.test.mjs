// "Related records" lists: which tables they let people read, the check that an edited record belongs to the open one, and
// what a link field gives away when the table it leads to is not readable.
import test from 'node:test'
import assert from 'node:assert/strict'
import { belongsTo, findRelatedItem, linkPath, namesOnly, relatedTables } from '../related.mjs'

const rel = (id, paths, extra = {}) => ({ id, kind: 'related', x: 0, y: 0, w: 12, h: 5, related: { paths, fields: ['Name'], ...extra } })
const LAYOUT = {
  popupViews: [{ id: 'pv1', name: 'Event', layout: { items: [rel('r1', [[{ linkField: 'Listings', tableId: 'listings' }, { linkField: 'Attendees', tableId: 'att' }]], { editFields: ['Checked In'] })] } }],
  pages: [{
    blocks: [
      { id: 'b1', tableId: 'sessions', connectionId: 'c2', config: { recordViewId: 'pv1' } },
      { id: 'b2', tableId: 'orders', config: { record: { items: [rel('r2', [[{ linkField: 'Member', tableId: 'members' }]]), { id: 'f', kind: 'field', field: 'X' }] } } },
      { id: 'b3', type: 'calendar', config: { calendar: { sources: [{ id: 's1', tableId: 'classes', connectionId: 'c3', record: { items: [rel('r3', [[{ linkField: 'People' }], [{ linkField: 'Rooms', tableId: 'rooms' }]])] } }] } } },
      { id: 'b4', config: { recordViewId: 'gone' } },
    ],
  }],
}

test('the tables a related list leads through are readable, on the connection of the popup’s table', () => {
  assert.deepEqual([...relatedTables(LAYOUT, 'c1')].sort(), ['c1|members', 'c2|att', 'c2|listings', 'c3|rooms'])
  assert.deepEqual([...relatedTables({}, 'c1')], [])
  assert.deepEqual([...relatedTables({ pages: [{ blocks: [{ config: { record: { items: [{ kind: 'related' }, null] } } }] }] }, 'c1')], [])
})

test('a saved layout that a list’s rows open on top counts too (and a loop of layouts ends)', () => {
  const l = {
    popupViews: [
      { id: 'a', layout: { items: [rel('ra', [[{ linkField: 'X', tableId: 'tx' }]], { recordViewId: 'b' })] } },
      { id: 'b', layout: { items: [rel('rb', [[{ linkField: 'Y', tableId: 'ty' }]], { recordViewId: 'a' })] } },
    ],
    pages: [{ blocks: [{ tableId: 't', config: { recordViewId: 'a' } }] }],
  }
  assert.deepEqual([...relatedTables(l, 'c')].sort(), ['c|tx', 'c|ty'])
})

test('the list is found by id in the layout the holder uses (a saved view or its own)', () => {
  assert.equal(findRelatedItem(LAYOUT, LAYOUT.pages[0].blocks[0].config, 'r1')?.id, 'r1')
  assert.equal(findRelatedItem(LAYOUT, LAYOUT.pages[0].blocks[1].config, 'r2')?.id, 'r2')
  assert.equal(findRelatedItem(LAYOUT, LAYOUT.pages[0].blocks[1].config, 'r1'), undefined, 'a list from another popup')
  assert.equal(findRelatedItem(LAYOUT, LAYOUT.pages[0].blocks[1].config, 'f'), undefined, 'not a related list')
  assert.equal(findRelatedItem(LAYOUT, LAYOUT.pages[0].blocks[3].config, 'r1'), undefined)
  // a saved layout that was deleted: the block's own layout is the one its popup shows
  assert.equal(findRelatedItem(LAYOUT, { recordViewId: 'gone', record: { items: [rel('own', [])] } }, 'own')?.id, 'own')
  assert.deepEqual([...relatedTables({ pages: [{ blocks: [{ config: { recordViewId: 'gone', record: { items: [rel('o', [[{ linkField: 'Z', tableId: 'tz' }]])] } } }] }] }, 'c')], ['c|tz'])
})

// Sessions --Listings--> listings --Attendees--> att
const COLS = {
  sessions: [{ name: 'Id', pk: true }, { name: 'Listings', uidt: 'Links', id: 'cl', linkTo: 'listings' }, { name: 'Title', uidt: 'SingleLineText' }],
  listings: [{ name: 'Id', pk: true }, { name: 'Attendees', uidt: 'Links', id: 'ca', linkTo: 'att' }],
  att: [{ name: 'Id', pk: true }, { name: 'Name', uidt: 'SingleLineText', pv: true }, { name: 'Email', uidt: 'Email' }],
}
const LINKS = { 'sessions|cl|1': [10, 11], 'listings|ca|10': [100], 'listings|ca|11': [101, 102], 'sessions|cl|2': [12], 'listings|ca|12': [200] }
const deps = { columns: async (t) => COLS[t] ?? [], linkedKeys: async (t, c, k) => LINKS[`${t}|${c}|${k}`] ?? [] }
const PATHS = [[{ linkField: 'Listings' }, { linkField: 'Attendees' }]]

test('an attendee of this session’s listings belongs; one of another session does not', async () => {
  assert.equal(await belongsTo(deps, 'sessions', 1, PATHS, 'att', 102), true)
  assert.equal(await belongsTo(deps, 'sessions', 1, PATHS, 'att', '100'), true, 'keys compare as text')
  assert.equal(await belongsTo(deps, 'sessions', 1, PATHS, 'att', 200), false, 'another session’s attendee')
  assert.equal(await belongsTo(deps, 'sessions', 1, PATHS, 'listings', 10), false, 'a record in the wrong table')
  assert.equal(await belongsTo(deps, 'sessions', 1, [[{ linkField: 'Listings' }]], 'listings', 10), true, 'one step')
})

test('a path that is not made of link fields, or none, never lets anything through', async () => {
  assert.equal(await belongsTo(deps, 'sessions', 1, [[{ linkField: 'Title' }]], 'att', 102), false)
  assert.equal(await belongsTo(deps, 'sessions', 1, [[{ linkField: 'Gone' }, { linkField: 'Attendees' }]], 'att', 102), false)
  assert.equal(await belongsTo(deps, 'sessions', 1, [], 'att', 102), false)
  assert.equal(await belongsTo(deps, 'sessions', 1, undefined, 'att', 102), false)
  assert.equal(await belongsTo(deps, 'sessions', 1, [[]], 'att', 102), false)
})

test('a link to a table people cannot read gives only the key and display name', () => {
  const q = namesOnly('?limit=25&offset=0&fields=Name,Email&where=(Email,like,%25x%25)&sort=-Email', COLS.att)
  assert.equal(q.toString(), 'limit=25&offset=0&fields=Id%2CName')
  // other spellings NocoDB's query parser would also read are not passed on
  const odd = namesOnly('?fields%5B%5D=Email&fields[0]=Email&where[]=(Email,eq,x)&sort[0]=Email&limit=1e9&offset=-1&nested[x]=1', COLS.att)
  assert.equal(odd.toString(), 'fields=Id%2CName')
})

test('link-field paths are judged as NocoDB reads them: decoded, any case', () => {
  assert.deepEqual(linkPath('api/v2/tables/t1/links/c1/records/5').links, { table: 't1', col: 'c1' })
  assert.deepEqual(linkPath('api/v2/tables/t1/LINKS/c1/Records/5?x=1').links, { table: 't1', col: 'c1' })
  assert.deepEqual(linkPath('api/v2/tables/t1/%6Cinks/c1/records/5').links, { table: 't1', col: 'c1' })
  // anything else with a "links" part is not a plain link read (the proxy refuses it)
  for (const p of ['api/v2/tables/t1/links/c1/records/5/extra', 'api/v2/tables/t1/links/c1/records', 'api/v2/tables/t1/LINKS', 'api/v2/tables/t1/%6C%69nks/c1/x/5']) {
    const r = linkPath(p)
    assert.ok(r.mentionsLinks && !r.links, p)
  }
  // ordinary reads stay ordinary, whatever the record key says
  for (const p of ['api/v2/tables/t1/records?where=(Links,eq,1)', 'api/v2/tables/t1/records/Linksys', 'api/v2/tables/t1/records/links', 'api/v2/meta/tables/t1', 'api/v2/tables/t1/records/count'])
    assert.equal(linkPath(p).mentionsLinks, false, p)
  // an encoded "/" in a parent key stays inside the key
  assert.deepEqual(linkPath('api/v2/tables/t1/links/c1/records/a%2Fb').links, { table: 't1', col: 'c1' })
  assert.equal(linkPath('api/v2/tables/t1/%E0%A4%A').bad, true)
})
