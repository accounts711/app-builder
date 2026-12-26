// The apps a person loaded last, remembered in memory so screens draw at once. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAppsMemory, whoKey } from '../src/apps-memory-core.ts'

const app = (rowId, name, extra = {}) => ({ rowId, layout: { name, pages: [{ id: 'p1', blocks: [] }] }, ...extra })

test('who is looking: the person, their role and how they signed in', () => {
  assert.equal(whoKey({ role: 'floor', user: 'sam', account: { kind: 'user' } }), whoKey({ role: 'floor', user: 'sam', account: { kind: 'user' } }))
  const all = [{ role: 'floor', user: 'sam', account: { kind: 'user' } }, { role: 'supervisor', user: 'sam', account: { kind: 'user' } }, { role: 'floor', user: 'alex', account: { kind: 'user' } },
    { role: 'editor', account: { kind: 'shared' } }, { role: 'editor', user: 'editor', account: { kind: 'user' } }, { role: null }, {}].map(whoKey)
  assert.equal(new Set(all).size, all.length - 1, 'only signed out twice is the same')
})

test('nothing is remembered until something was loaded, and only for the person who loaded it', () => {
  const m = createAppsMemory()
  assert.equal(m.peek('floor|sam|user'), undefined)
  const list = m.keep('floor|sam|user', [app(1, 'Front desk'), app(2, 'Stock')])
  assert.deepEqual(m.peek('floor|sam|user'), list)
  for (const other of ['floor|alex|user', 'supervisor|sam|user', '||', '']) assert.equal(m.peek(other), undefined, other)
})

test('the next person replaces what was kept: the first finds nothing afterwards', () => {
  const m = createAppsMemory()
  m.keep('floor|sam|user', [app(1, 'Front desk')])
  m.keep('floor|alex|user', [app(2, 'Stock')])
  assert.equal(m.peek('floor|sam|user'), undefined)
  assert.deepEqual(m.peek('floor|alex|user').map((a) => a.rowId), [2])
})

test('an app that did not change keeps its identity; a changed, new or removed one does not linger', () => {
  const m = createAppsMemory()
  const [a1, a2] = m.keep('w', [app(1, 'Front desk'), app(2, 'Stock')])
  const again = m.keep('w', [app(1, 'Front desk'), app(2, 'Stock room'), app(3, 'New')])
  assert.equal(again[0], a1, 'the same object: nothing to redraw')
  assert.notEqual(again[1], a2); assert.equal(again[1].layout.name, 'Stock room')
  assert.equal(again.length, 3)
  const fewer = m.keep('w', [app(3, 'New')])
  assert.deepEqual(fewer.map((a) => a.rowId), [3]); assert.equal(fewer[0], again[2])
  assert.deepEqual(m.peek('w'), fewer)
})

test('a draft appearing or going, or being published, counts as a change', () => {
  const m = createAppsMemory()
  const [a] = m.keep('w', [app(1, 'Front desk')])
  const [b] = m.keep('w', [app(1, 'Front desk', { draft: { name: 'Front desk', pages: [] } })])
  assert.notEqual(b, a)
  const [c] = m.keep('w', [app(1, 'Front desk', { published: false })])
  assert.notEqual(c, b)
})

test('an identity is never borrowed from another person, even for the same app', () => {
  const m = createAppsMemory()
  const [a] = m.keep('floor|sam|user', [app(1, 'Front desk')])
  const [b] = m.keep('floor|alex|user', [app(1, 'Front desk')])
  assert.notEqual(b, a)
})

test('drop forgets everything; rows with no id yet are passed through', () => {
  const m = createAppsMemory()
  m.keep('w', [app(1, 'Front desk')]); m.drop()
  assert.equal(m.peek('w'), undefined)
  const fresh = { layout: { name: 'Unsaved' } }
  assert.equal(m.keep('w', [fresh])[0], fresh)
})
