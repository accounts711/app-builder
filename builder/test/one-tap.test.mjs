// The guard against double taps, with a pretend page: which second taps are dropped and which count.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

let onClick, touch = true
globalThis.document = { documentElement: { classList: { contains: () => touch } }, addEventListener: (_, f) => { onClick = f } }
const { oneTap, SAME } = await import('../src/one-tap.ts')
/** A tap at x, y: true when the page gets it. */
const tap = (x, y, detail = 1) => { let through = true; onClick({ clientX: x, clientY: y, detail, stopPropagation: () => { through = false }, preventDefault: () => {} }); return through }

test('double taps count once, the next tap of a quick person counts', () => {
  mock.timers.enable({ apis: ['Date'], now: 1e6 })
  assert.ok(tap(100, 100)); oneTap()                       // a sheet opens under the finger
  mock.timers.tick(150); assert.ok(!tap(130, 110), 'the second half of a double tap')
  assert.ok(tap(300, 100), 'somewhere else counts at once')
  mock.timers.tick(500); assert.ok(tap(100, 100), 'half a second later the same spot counts')
  oneTap(); let got = 0; for (let i = 0; i < 12; i++) { mock.timers.tick(200); if (tap(100, 100)) { got++; break } } assert.equal(got, 1, 'someone who keeps tapping gets through')
  mock.timers.tick(2000); assert.ok(tap(500, 108)); oneTap(undefined, SAME)   // a tick box in a list, rows 61 px apart
  mock.timers.tick(250); assert.ok(tap(500, 153), 'the tick in the next row, both taps off centre')
  oneTap(undefined, SAME); mock.timers.tick(120); assert.ok(!tap(505, 158), 'the same tick box twice')
  assert.ok(tap(505, 158, 0), 'a key press is never held back')
  mock.timers.tick(2000); touch = false; oneTap(); assert.ok(tap(505, 158), 'nor is a mouse'); mock.timers.reset()
})
