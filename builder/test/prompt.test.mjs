// What a button's "ask for a value" question looks like for a finger. Runs the TypeScript source directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promptAnswer, promptBox, promptStart } from '../src/prompt-core.ts'

const col = (uidt) => ({ title: 'X', uidt })

test('a number gets the number keyboard, a date the date box, text plain text', () => {
  assert.deepEqual(promptBox(col('Decimal')), { type: 'number', inputMode: 'decimal', step: 'any' })
  assert.equal(promptBox(col('Number')).inputMode, 'numeric')
  assert.equal(promptBox(col('Date')).type, 'date')
  assert.equal(promptBox(col('DateTime')).type, 'datetime-local')
  assert.equal(promptBox(col('Time')).type, 'time')
  assert.deepEqual(promptBox(col('PhoneNumber')), { type: 'text', inputMode: 'tel' })
  assert.deepEqual(promptBox(col('SingleLineText')), { type: 'text' })
  assert.deepEqual(promptBox(undefined), { type: 'text' })
})

test('the box starts with what the record has, or empty when it cannot show it', () => {
  assert.equal(promptStart(col('Date'), '2026-12-24T00:00:00Z'), '2026-12-24')
  assert.equal(promptStart(col('Date'), 'soon'), '')
  assert.equal(promptStart(col('Time'), '13:00:00'), '13:00')
  assert.equal(promptAnswer(col('Time'), '13:00'), '13:00')
  assert.equal(promptStart(col('Decimal'), 18.5), '18.5')
  assert.equal(promptStart(col('Decimal'), 'n/a'), '')
  assert.equal(promptStart(col('SingleLineText'), 'Mug'), 'Mug')
  assert.equal(promptStart(col('SingleLineText'), null), '')
  assert.equal(promptStart(undefined, { a: 1 }), '')
})

test('a date with a time is sent as the exact moment and comes back the same', () => {
  const local = '2026-12-24T14:30'
  const sent = promptAnswer(col('DateTime'), local)
  assert.equal(sent, new Date(2026, 11, 24, 14, 30).toISOString())
  assert.equal(promptStart(col('DateTime'), sent), local)
  assert.equal(promptAnswer(col('DateTime'), ''), '')
  assert.equal(promptAnswer(col('Date'), '2026-12-24'), '2026-12-24')
})
