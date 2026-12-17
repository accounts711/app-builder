import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanGroup, flatten, groupNames, moveGroup, movePage, navItems, placePage, renameGroup, setGroup } from '../src/nav-core.ts'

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

test('moving a page to another section puts it at that section’s end (or in front of a chosen page); no section jumps', () => {
  const pages = [pg('a'), pg('b', 'S'), pg('c', 'S'), pg('d'), pg('e', 'T'), pg('f', 'T')]
  // a comes after T's pages, and T stays where it was (it used to jump to a's place)
  assert.equal(shape(navItems(placePage(pages, 'a', { group: 'T' }))), '[S: b,c] d [T: e,f,a]')
  assert.equal(shape(navItems(setGroup(pages, 'a', 't'))), '[S: b,c] d [T: e,f,a]', 'the Section box does the same')
  assert.equal(shape(navItems(placePage(pages, 'b', { group: 'T', before: 'f' }))), 'a [S: c] d [T: e,b,f]')
  // in front of a page of its own section: a reorder
  assert.equal(shape(navItems(placePage(pages, 'c', { group: 'S', before: 'b' }))), 'a [S: c,b] d [T: e,f]')
  // the last page of a section leaves: the section goes, the page stays in its place
  assert.equal(shape(navItems(placePage([pg('a'), pg('b', 'S'), pg('c')], 'b', {}))), 'a b c')
  assert.equal(shape(navItems(placePage([pg('a'), pg('b', 'S'), pg('c')], 'b', { group: 'S' }))), 'a [S: b] c')
})

test('a page taken out of a section lands just after it, or in front of a chosen top-level page', () => {
  const pages = [pg('a'), pg('b', 'S'), pg('c', 'S'), pg('d')]
  assert.equal(shape(navItems(placePage(pages, 'b', {}))), 'a [S: c] b d')
  assert.equal(shape(navItems(placePage(pages, 'c', { before: 'a' }))), 'c a [S: b] d')
  assert.equal(shape(navItems(placePage(pages, 'd', { before: 'a' }))), 'd a [S: b,c]')
  assert.equal(shape(navItems(placePage(pages, 'd', { group: 'New' }))), 'a [S: b,c] [New: d]', 'a new section where the page was')
  assert.equal(shape(navItems(placePage(pages, 'b', { group: '  new  ' }))), 'a [S: c] [new: b] d')
  assert.equal(ids(placePage(pages, 'zzz', { group: 'S' })), 'a,b,c,d')
  assert.equal(ids(placePage(pages, 'b', { group: 'S', before: 'b' })), 'a,b,c,d', 'in front of itself: nothing moves')
})
