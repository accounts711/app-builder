import test from 'node:test'
import assert from 'node:assert/strict'
import { appOpens, cleanList, forget, listAllows, pageAllows, scrubFor, tidyAccess } from '../access.mjs'

const user = (username, role, apps = []) => ({ username, role, apps })
const who = (u) => ({ role: u.role, user: u })

test('a list lets in a role or a named person, and a missing list lets nobody in', () => {
  const pat = user('pat', 'floor'), quinn = user('quinn', 'supervisor')
  assert.equal(listAllows(['supervisor', 'user:pat'], who(quinn)), true)
  assert.equal(listAllows(['supervisor', 'user:pat'], who(pat)), true)
  assert.equal(listAllows(['floor'], who(quinn)), false)
  assert.equal(listAllows(['user:pat'], { role: 'floor' }), false)          // no person behind it: only roles can match
  assert.equal(listAllows(undefined, who(pat)), false)
  assert.equal(listAllows([], who(pat)), false)
  assert.equal(listAllows('user:pat', who(pat)), false)                    // not a list
  assert.equal(listAllows(['user:pat'], undefined), false)
})

test('pages are open unless they carry a list', () => {
  const pat = user('pat', 'floor')
  assert.equal(pageAllows({}, pat), true)
  assert.equal(pageAllows({ roles: ['user:pat'] }, pat), true)
  assert.equal(pageAllows({ roles: ['supervisor'] }, pat), false)
  assert.equal(pageAllows({ roles: [] }, pat), false)
})

test('an app with its own list ignores the apps given in People; without one they decide', () => {
  const sue = user('sue', 'supervisor', 'all'), pat = user('pat', 'floor', [])
  assert.equal(appOpens(pat, { rowId: 1, layout: { access: ['user:pat'] } }), true)
  assert.equal(appOpens(sue, { rowId: 1, layout: { access: ['user:pat'] } }), false)
  assert.equal(appOpens(sue, { rowId: 1, layout: { access: [] } }), false)
  assert.equal(appOpens(sue, { rowId: 1, layout: {} }), true)
  assert.equal(appOpens(pat, { rowId: 1, layout: {} }), false)
  assert.equal(appOpens(user('x', 'floor', [1]), { rowId: 1, layout: {} }), true)
})

test('saved lists keep only well-formed entries', () => {
  assert.deepEqual(cleanList(['floor', 'floor', 'user:pat', 'user:', 'user:A b', 'nope', 4, null]), ['floor', 'user:pat'])
  assert.equal(cleanList('floor'), undefined)
  const l = tidyAccess({ access: 'everyone', pages: [{ roles: ['supervisor', 'x'] }, { roles: 'floor' }, {}] })
  assert.equal('access' in l, false); assert.deepEqual(l.pages[0].roles, ['supervisor']); assert.equal('roles' in l.pages[1], false); assert.equal('roles' in l.pages[2], false)
})

test('people only learn their own name from the lists, never the app\'s own list', () => {
  const layout = {
    name: 'A', access: ['user:pat', 'user:quinn'],
    pages: [{ id: 'p', roles: ['user:pat', 'user:quinn', 'floor'], blocks: [{ config: { editRoles: ['user:quinn', 'user:pat'], form: { roles: ['user:quinn'] }, actions: [{ roles: ['user:quinn', 'supervisor'] }] } }] }],
  }
  const seen = scrubFor(layout, user('pat', 'floor'))
  assert.equal('access' in seen, false)
  assert.deepEqual(seen.pages[0].roles, ['user:pat', 'floor'])
  assert.deepEqual(seen.pages[0].blocks[0].config.editRoles, ['user:pat'])
  assert.deepEqual(seen.pages[0].blocks[0].config.form.roles, [])
  assert.deepEqual(seen.pages[0].blocks[0].config.actions[0].roles, ['supervisor'])
  assert.ok(!JSON.stringify(seen).includes('quinn'))
  assert.deepEqual(layout.pages[0].roles, ['user:pat', 'user:quinn', 'floor'], 'the saved app itself is not changed')
})

test('a removed person comes off every list, and nobody else does', () => {
  const layout = { access: ['user:pat', 'floor'], pages: [{ roles: ['user:pat', 'user:quinn'], blocks: [{ config: { editRoles: ['user:pat'], actions: [{ roles: ['supervisor', 'user:pat'] }], form: { roles: ['user:quinn'] } } }] }] }
  const { value, changed } = forget(layout, 'Pat')
  assert.equal(changed, true)
  assert.deepEqual(value.access, ['floor'])
  assert.deepEqual(value.pages[0].roles, ['user:quinn'])
  assert.deepEqual(value.pages[0].blocks[0].config.editRoles, [])
  assert.deepEqual(value.pages[0].blocks[0].config.actions[0].roles, ['supervisor'])
  assert.deepEqual(value.pages[0].blocks[0].config.form.roles, ['user:quinn'])
  assert.deepEqual(layout.access, ['user:pat', 'floor'], 'the input is left alone')
  assert.equal(forget(value, 'pat').changed, false)
})
