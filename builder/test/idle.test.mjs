import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_IDLE_MINUTES, idleMinutesOf, isIdle, minutesText } from '../src/idle-core.ts'

test('idle time: five minutes unless the app says otherwise; 0 means never; nonsense gives the default', () => {
  assert.equal(DEFAULT_IDLE_MINUTES, 5)
  assert.equal(idleMinutesOf(undefined), 5); assert.equal(idleMinutesOf(null), 5); assert.equal(idleMinutesOf(''), 5)
  assert.equal(idleMinutesOf(15), 15); assert.equal(idleMinutesOf('60'), 60); assert.equal(idleMinutesOf(0), 0)
  assert.equal(idleMinutesOf(-3), 5); assert.equal(idleMinutesOf('soon'), 5); assert.equal(idleMinutesOf(NaN), 5)
  assert.equal(idleMinutesOf(99999), 1440)
})

test('a screen is idle once the whole time has passed with nothing touched, and never when the time is 0', () => {
  const t = 1_000_000
  assert.equal(isIdle(t, t + 5 * 60000 - 1, 5), false)
  assert.equal(isIdle(t, t + 5 * 60000, 5), true)
  assert.equal(isIdle(t, t + 3600 * 1000 * 24, 0), false)
  assert.equal(isIdle(t, t, 5), false)
})

test('the message names the time in plain words', () => {
  assert.equal(minutesText(5), '5 minutes'); assert.equal(minutesText(1), '1 minute'); assert.equal(minutesText(60), '60 minutes')
  assert.equal(minutesText(0.5), '30 seconds'); assert.equal(minutesText(0.1), '6 seconds')
})

test('a portal page that is being used counts as activity', async () => {
  const { usedEvent, USED_REAL, USED_ANY } = await import('../src/idle-core.ts')
  assert.equal(usedEvent({ __portal: 1, type: 'used', real: true }), USED_REAL)
  assert.equal(usedEvent({ __portal: 1, type: 'used', real: false }), USED_ANY)
  for (const x of [null, 'used', { type: 'used', real: true }, { __portal: 1, type: 'fetch' }]) assert.equal(usedEvent(x), undefined)
})
