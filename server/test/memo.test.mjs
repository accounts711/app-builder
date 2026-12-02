import { test } from 'node:test'
import assert from 'node:assert/strict'
import { remember } from '../memo.mjs'

test('remember: an answer is reused while it is fresh and worked out again when it is old', () => {
  let t = 1000, made = 0
  const map = new Map(), now = () => t
  const get = () => remember(map, 'k', 5000, () => ++made, { now })
  assert.equal(get(), 1); assert.equal(get(), 1)
  t += 4999; assert.equal(get(), 1)
  t += 2; assert.equal(get(), 2)
})

test('remember: a time of 0 turns it off, and different keys do not share answers', () => {
  let made = 0
  const map = new Map()
  assert.equal(remember(map, 'k', 0, () => ++made), 1); assert.equal(remember(map, 'k', 0, () => ++made), 2)
  assert.equal(map.size, 0)
  assert.equal(remember(map, 'a', 1000, () => 'A'), 'A'); assert.equal(remember(map, 'b', 1000, () => 'B'), 'B')
})

test('remember: a failed answer is forgotten at once, so the error is not served again', async () => {
  const map = new Map()
  let n = 0
  const make = () => (++n === 1 ? Promise.reject(new Error('down')) : Promise.resolve('fine'))
  await assert.rejects(remember(map, 'k', 60000, make), /down/)
  await new Promise((r) => setImmediate(r))
  assert.equal(await remember(map, 'k', 60000, make), 'fine')
  assert.equal(await remember(map, 'k', 60000, make), 'fine'); assert.equal(n, 2)
})

test('remember: old answers are swept out when the map grows', () => {
  let t = 0
  const map = new Map(), now = () => t
  for (let i = 0; i < 5; i++) remember(map, 'k' + i, 100, () => i, { now, max: 3 })
  t = 1000
  remember(map, 'new', 100, () => 'x', { now, max: 3 })
  assert.ok(map.size <= 2, `size ${map.size}`)
})
