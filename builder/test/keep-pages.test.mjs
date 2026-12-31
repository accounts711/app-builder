// Pages of the finished app kept open in the background once visited, so switching back is instant. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
import { dropPage, keepPages, KEEP_PAGES } from '../src/keep-pages-core.ts'
await useHooks('./ts-hooks.mjs')
globalThis.window = new EventTarget()
const { AWAKE, createLiveScope, startLive } = await import('../src/live.ts')

const none = { ids: [], used: {} }
const open = (...ids) => ids.reduce((k, id, i) => keepPages(k, id, i + 1, 3), none)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('pages are kept in the order first opened, and going back to one moves nothing', () => {
  assert.deepEqual(open('home', 'find', 'home', 'find').ids, ['home', 'find'])
  assert.deepEqual(open('home', 'find', 'reception').ids, ['home', 'find', 'reception'])
})

test('past the limit the page left alone longest goes, never the one just opened', () => {
  assert.deepEqual(open('a', 'b', 'c', 'a', 'd').ids, ['a', 'c', 'd'], 'b was left alone longest (a was visited again)')
  const k = open('a', 'b', 'c', 'd', 'e')
  assert.deepEqual(k.ids, ['c', 'd', 'e'])
  assert.deepEqual(Object.keys(k.used).sort(), ['c', 'd', 'e'], 'nothing is remembered about a page that went')
  assert.deepEqual(keepPages(none, 'x', 1, 0).ids, ['x'], 'the page on screen is always kept')
  assert.ok(KEEP_PAGES >= 2)
})

test('a page closed for good is forgotten, and the others stay where they are', () => {
  const k = open('a', 'b', 'c')
  assert.deepEqual(dropPage(k, 'b').ids, ['a', 'c']); assert.deepEqual(Object.keys(dropPage(k, 'b').used), ['a', 'c'])
  assert.equal(dropPage(k, 'x'), k)
})

test('every element that keeps itself up to date stops while its page is in the background', async () => {
  const { readdirSync, readFileSync } = await import('node:fs'), dir = new URL('../src/', import.meta.url)
  for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x) && x !== 'live.ts')) {
    const s = readFileSync(new URL(f, dir), 'utf8'), calls = s.split('startLive(').length - 1
    if (calls) assert.equal(s.split('liveScope)').length - 1, calls, `${f}: startLive without the page's scope`)
  }
})

// ---------- live updates of a page kept in the background ----------
function fakeDocument() { globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} } }

test('an element on a page in the background checks nothing and reads nothing until its page is shown again', async () => {
  fakeDocument()
  const scope = createLiveScope()
  let sigs = 0, reads = 0, sig = 'v1'
  const stop = startLive([{ id: 'grid', tableId: 't', signature: async () => { sigs++; return sig }, reload: () => { reads++ } }], 0.02, scope)
  await sleep(60)
  assert.ok(sigs > 0, 'checks while on screen')
  scope.set(true)
  await sleep(10)
  const before = sigs
  sig = 'v2'                                    // a colleague changes the table while the page is away
  await sleep(100)
  assert.equal(sigs, before, 'no checks in the background')
  assert.equal(reads, 0, 'no reads in the background')
  scope.set(false)                              // shown again: one check finds the change and reads once
  await sleep(10)
  assert.equal(reads, 1)
  stop()
})

test('shown again with nothing changed meanwhile: nothing is read again, and a stopped element does nothing', async () => {
  fakeDocument()
  const scope = createLiveScope()
  let reads = 0
  const stop = startLive([{ id: 'grid', tableId: 't', signature: async () => 'same', reload: () => { reads++ } }], 0, scope)
  await sleep(300)                              // (its first look, to have something to compare with)
  scope.set(true)
  scope.set(true)                               // (said twice: still one wake)
  scope.set(false)
  await sleep(10)
  assert.equal(reads, 0, 'nothing changed meanwhile: nothing is read again')
  stop()
  // after it stopped, being shown again does nothing at all
  scope.set(true); scope.set(false)
  await sleep(10)
  assert.equal(reads, 0)
})

test('elements outside a kept page are always on screen', () => {
  assert.equal(AWAKE.asleep(), false)
  assert.doesNotThrow(() => AWAKE.onWake(() => {})())
})
