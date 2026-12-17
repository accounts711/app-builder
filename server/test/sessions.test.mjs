// The screen lock registry: when a screen locks, what unlocks it, wrong tries, signing out, and what a restart does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessions } from '../sessions.mjs'

const MIN = 60000

test('a screen locks after the set minutes with no use, and stays locked', () => {
  const s = createSessions()
  s.touch('a', 0)
  assert.equal(s.state('a', 5, 5 * MIN), 'ok', 'exactly 5 minutes is still fine')
  assert.equal(s.state('a', 5, 5 * MIN + 1), 'locked')
  assert.equal(s.state('a', 60, 5 * MIN + 2), 'locked', 'a longer setting later does not unlock it')
  s.touch('a', 6 * MIN)
  assert.equal(s.state('a', 5, 6 * MIN), 'locked', 'activity does not unlock a locked screen')
})

test('looking does not keep a screen awake; only touch (sign-in, unlock, activity) does', () => {
  const s = createSessions()
  s.touch('a', 0)
  for (let t = MIN; t <= 4 * MIN; t += MIN) assert.equal(s.state('a', 5, t), 'ok') // live polling and data requests
  assert.equal(s.state('a', 5, 5 * MIN + 1), 'locked')
  const b = createSessions()
  b.touch('b', 0); b.touch('b', 4 * MIN)
  assert.equal(b.state('b', 5, 8 * MIN), 'ok', 'activity at 4 minutes moved the clock')
  assert.equal(b.state('b', 5, 9 * MIN + 1), 'locked')
})

test('0 minutes never locks by time, but Lock screen still works', () => {
  const s = createSessions()
  s.touch('a', 0)
  assert.equal(s.state('a', 0, 1000 * MIN), 'ok')
  s.lock('a', 1000 * MIN)
  assert.equal(s.state('a', 0, 1000 * MIN), 'locked')
})

test('unlocking starts the idle clock again and forgets wrong tries', () => {
  const s = createSessions()
  s.touch('a', 0); s.lock('a', 1)
  assert.equal(s.fail('a'), 1); assert.equal(s.fail('a'), 2); assert.equal(s.fails('a'), 2)
  s.unlock('a', 10 * MIN)
  assert.equal(s.fails('a'), 0)
  assert.equal(s.state('a', 5, 14 * MIN), 'ok')
  assert.equal(s.state('a', 5, 15 * MIN + 1), 'locked')
})

test('after a restart (a sid never seen) a screen starts locked when locking is on, and open when it is off', () => {
  const s = createSessions()
  assert.equal(s.state('old', 15, 0), 'locked')
  assert.equal(s.state('old', 15, 1), 'locked', 'and stays locked')
  s.unlock('old', 2)
  assert.equal(s.state('old', 15, 3), 'ok')
  assert.equal(s.state('other', 0, 0), 'ok')
  assert.equal(s.state(undefined, 15, 0), 'ok', 'no sid (open mode): nothing to lock')
})

test('an ended session stays ended: unlock and touch do not bring it back', () => {
  const s = createSessions()
  s.touch('a', 0); s.end('a')
  assert.equal(s.state('a', 5, 1), 'ended')
  s.unlock('a', 2); s.touch('a', 3)
  assert.equal(s.state('a', 0, 4), 'ended')
  s.end('never-seen')
  assert.equal(s.state('never-seen', 5, 5), 'ended')
})

test('entries not seen for longer than a session lasts are forgotten', () => {
  const s = createSessions({ maxAgeMs: 10 * MIN })
  s.touch('a', 0); s.touch('b', 8 * MIN)
  s.sweep(11 * MIN)
  assert.equal(s.size, 1)
  assert.equal(s.state('a', 5, 11 * MIN), 'locked', 'a forgotten sid is treated like one from before a restart')
})

test('signed-out sessions are handed over for saving and come back dead after a restart', () => {
  let saved = []
  const a = createSessions({ onEnded: (list) => { saved = list } })
  a.touch('s1', 1000); a.touch('s2', 1000)
  a.end('s1', 2000)
  assert.deepEqual(saved, [{ sid: 's1', at: 2000 }])
  const b = createSessions({ ended: saved }) // the restart
  assert.equal(b.state('s1', 0, 3000), 'ended')
  assert.equal(b.state('s2', 0, 3000), 'ok')
  // forgotten (and saved again) once older than a session can live
  const c = createSessions({ maxAgeMs: 10000, ended: saved, onEnded: (list) => { saved = list } })
  c.sweep(20000)
  assert.deepEqual(saved, [])
})
