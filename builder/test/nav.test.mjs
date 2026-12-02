import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanGroup, flatten, groupNames, moveGroup, movePage, navItems, renameGroup, setGroup } from '../src/nav-core.ts'

const pg = (id, group) => ({ id, name: id.toUpperCase(), blocks: [], ...(group !== undefined ? { group } : {}) })
const ids = (pages) => pages.map((p) => p.id).join(',')
const shape = (items) => items.map((i) => (i.kind === 'page' ? i.page.id : `[${i.name}: ${ids(i.pages)}]`)).join(' ')

test('pages with the same section are shown together, where the first of them is; others stay in order', () => {
  const pages = [pg('a'), pg('b', 'Setup'), pg('c'), pg('d', 'setup '), pg('e', 'Reports')]
  assert.equal(shape(navItems(pages)), 'a [Setup: b,d] c [Reports: e]')
  assert.deepEqual(groupNames(pages), ['Setup', 'Reports'])
  assert.equal(ids(flatten(navItems(pages))), 'a,b,d,c,e')
})

test('no sections at all behaves exactly as before', () => {
  const pages = [pg('a'), pg('b'), pg('c')]
  assert.equal(shape(navItems(pages)), 'a b c')
  assert.equal(groupNames(pages).length, 0)
  assert.equal(pg('x', '   ').group, '   ')
  assert.equal(shape(navItems([pg('x', '   ')])), 'x') // only spaces is no section
})

test('moving a page works inside its section and among the top-level items, and stops at the ends', () => {
  const pages = [pg('a'), pg('b', 'S'), pg('c', 'S'), pg('d')]
  assert.equal(ids(movePage(pages, 'c', -1)), 'a,c,b,d')
  assert.equal(ids(movePage(pages, 'b', -1)), 'a,b,c,d')   // already first in its section
  assert.equal(ids(movePage(pages, 'd', -1)), 'a,d,b,c') // d jumps over the whole section
  assert.equal(ids(movePage(pages, 'a', 1)), 'b,c,a,d')    // a jumps over the whole section
  assert.equal(ids(movePage(pages, 'zzz', 1)), 'a,b,c,d')
})

test('moving a section moves all its pages together', () => {
  const pages = [pg('a'), pg('b', 'S'), pg('c'), pg('d', 'S'), pg('e', 'T')]
  assert.equal(ids(moveGroup(pages, 'S', 1)), 'a,c,b,d,e')
  assert.equal(ids(moveGroup(pages, 's', -1)), 'b,d,a,c,e') // names match whatever the capitals
  assert.equal(ids(moveGroup(pages, 'T', 1)), 'a,b,d,c,e')  // the last one stays last
})

test('renaming a section renames it for all its pages; an empty name dissolves it', () => {
  const pages = [pg('a', 'Old'), pg('b', 'old'), pg('c', 'Other')]
  const r = renameGroup(pages, 'OLD', '  New   name ')
  assert.deepEqual(r.map((p) => p.group), ['New name', 'New name', 'Other'])
  const d = renameGroup(pages, 'Old', '')
  assert.deepEqual(d.map((p) => p.group), [undefined, undefined, 'Other'])
  assert.ok(!('group' in d[0]))
  assert.equal(pages[0].group, 'Old', 'the input is not changed')
})

test('putting a page in a section joins an existing one whatever the capitals, and cleans the name', () => {
  const pages = [pg('a', 'Setup'), pg('b')]
  assert.equal(setGroup(pages, 'b', 'SETUP')[1].group, 'Setup')
  assert.equal(setGroup(pages, 'b', '  Brand   new ')[1].group, 'Brand new')
  assert.ok(!('group' in setGroup(pages, 'a', '')[0]))
  assert.equal(setGroup(pages, 'b', 'x'.repeat(100))[1].group.length, 40)
  assert.equal(cleanGroup(undefined), undefined)
})
