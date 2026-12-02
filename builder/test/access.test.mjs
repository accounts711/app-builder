import test from 'node:test'
import assert from 'node:assert/strict'
import { allows, appLabel, cleanWho, describe, opensApp, pageLabel, peopleIn, personEntry, rolesIn, withPerson, withRole } from '../src/access-core.ts'
import { canPress } from '../src/action-core.ts'
import { migrateLayout } from '../src/portable.ts'

test('a list lets in a role OR a named person; a missing list lets nobody in', () => {
  const list = ['supervisor', 'user:pat']
  assert.equal(allows(list, 'supervisor', 'quinn'), true)   // by role
  assert.equal(allows(list, 'floor', 'pat'), true)          // by name, whatever the role
  assert.equal(allows(list, 'floor', 'flo'), false)
  assert.equal(allows(list, 'floor', undefined), false)
  assert.equal(allows(undefined, 'supervisor', 'pat'), false)
  assert.equal(allows([], 'supervisor', 'pat'), false)
  assert.equal(allows(['user:pat'], 'floor', 'Pat'), true, 'names are compared in lower case, as the server stores them')
})

test('lists are edited without repeats, roles first, people in the order they were added', () => {
  let l = []
  l = withPerson(l, 'Pat', true); l = withRole(l, 'floor', true); l = withPerson(l, 'quinn', true); l = withPerson(l, 'pat', true)
  assert.deepEqual(l, ['floor', 'user:pat', 'user:quinn'])
  assert.deepEqual(rolesIn(l), ['floor']); assert.deepEqual(peopleIn(l), ['pat', 'quinn'])
  assert.deepEqual(withPerson(l, 'pat', false), ['floor', 'user:quinn'])
  assert.deepEqual(withRole(l, 'floor', false), ['user:pat', 'user:quinn'])
  assert.equal(personEntry('  Sam '), 'user:sam')
})

test('the words on the buttons say who gets in', () => {
  assert.equal(pageLabel(undefined), '👁 Everyone')
  assert.equal(pageLabel([]), '🔒 Admins only')
  assert.equal(pageLabel(['supervisor']), '🔒 Supervisors')
  assert.equal(pageLabel(['user:pat']), '🔒 pat')
  assert.equal(describe(['supervisor', 'floor', 'user:a', 'user:b']), 'Supervisors + Floor staff + 2 people')
  assert.equal(appLabel(undefined), '👥 Set in People')
  assert.equal(appLabel([]), '🔒 Admins only')
})

test('an app with its own list decides for itself; without one the apps given to the person decide', () => {
  const pat = { username: 'pat', role: 'floor', apps: [] }
  const sue = { username: 'sue', role: 'supervisor', apps: 'all' }
  assert.equal(opensApp(pat, { rowId: 1, access: ['user:pat'] }), true)
  assert.equal(opensApp(sue, { rowId: 1, access: ['user:pat'] }), false, '"all apps" does not override the app\'s own list')
  assert.equal(opensApp(sue, { rowId: 1, access: [] }), false)
  assert.equal(opensApp(sue, { rowId: 1 }), true)
  assert.equal(opensApp(pat, { rowId: 1 }), false)
  assert.equal(opensApp({ ...pat, apps: [1] }, { rowId: 1 }), true)
})

test('update buttons can name people', () => {
  const b = { id: 'x', kind: 'update', label: 'L', webhook: '', roles: ['user:pat'] }
  assert.equal(canPress(b, 'floor', 'pat'), true)
  assert.equal(canPress(b, 'floor', 'flo'), false)
  assert.equal(canPress(b, 'supervisor', 'pat'), true)
  assert.equal(canPress(b, 'editor', undefined), true)
})

test('lists in older designs are cleaned when they are opened or imported, and readable ones are kept as they are', () => {
  assert.deepEqual(cleanWho(['floor', 'floor', 'user:ok', 'user:Bad Name', 'x', 3]), ['floor', 'user:ok'])
  assert.equal(cleanWho('everyone'), undefined)
  const { layout, notes } = migrateLayout({ version: 1, name: 'A', access: 'nope', pages: [{ id: 'p', name: 'P', roles: ['user:pat', 'junk'], blocks: [] }, { id: 'q', name: 'Q', roles: 'all', blocks: [] }] })
  assert.equal(layout.access, undefined)
  assert.deepEqual(layout.pages[0].roles, ['user:pat'])
  assert.equal(layout.pages[1].roles, undefined)
  assert.ok(notes.length >= 2)
  const kept = migrateLayout({ version: 2, name: 'A', access: ['user:pat', 'supervisor'], pages: [] }).layout
  assert.deepEqual(kept.access, ['user:pat', 'supervisor'])
})
