// A button that asks several questions: the app's rules and the server's are the same, and presses for one record wait their turn.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as app from '../../builder/src/prompts-core.ts'
import * as srv from '../prompts.mjs'

const Q = [
  { field: 'Stage', options: [{ value: 'In storage', from: ['Painted', 'Checked'] }, 'Ready', { value: 'Sent home', confirm: 'Sure?' }], required: true },
  { field: 'Box', label: 'Which box', requiredWhen: { field: 'Stage', op: 'eq', value: 'In storage' }, scan: true },
]
test('answers are checked the same way in the app and on the server', () => {
  const cases = [
    [{ Stage: 'In storage', Box: 'Box T' }, { Stage: 'Painted' }, []],
    [{ Stage: 'In storage' }, { Stage: 'Painted' }, ['Box']],
    [{ Stage: 'In storage' }, { Stage: 'Painted', Box: 'Box A' }, []],              // it has a box already
    [{ Stage: 'In storage', Box: ' ' }, { Stage: 'Painted', Box: 'Box A' }, ['Box']], // ...unless that is taken away
    [{ Stage: 'In storage', Box: 'B' }, { Stage: 'Ready' }, ['Stage']],             // can't go back
    [{ Stage: 'Broken' }, { Stage: 'Painted' }, ['Stage']],
    [{}, { Stage: 'Painted' }, ['Stage']],                                          // not one of the choices, so it must be chosen
    [{ Box: 'C' }, { Stage: 'In storage' }, []],
    [{ Stage: 'ready' }, { Stage: 'Painted' }, []],
  ]
  for (const [answers, now, bad] of cases) for (const m of [app, srv]) assert.deepEqual(Object.keys(m.promptProblems(Q, answers, now)), bad, JSON.stringify([answers, now]))
  for (const [answers, now] of cases) assert.deepEqual(app.promptProblems(Q, answers, now), srv.promptProblems(Q, answers, now))
  assert.equal(app.promptProblems(Q, { Stage: 'In storage' }, { Stage: 'Painted' }).Box, 'Which box is needed when Stage is “In storage”.')
})
test('the answers offered follow what the record is now, and some ask first', () => {
  assert.deepEqual(app.offered(Q[0], { value: 'Ready' }).map((o) => o.value), ['Ready', 'Sent home'])
  assert.deepEqual(app.offered(Q[0]).length, 3)
  assert.deepEqual(app.promptConfirms(Q, { Stage: 'Sent home' }), ['Sure?'])
  assert.deepEqual(app.promptConfirms(Q, { Box: 'x' }), [])
  assert.deepEqual(app.askedFields({ prompt: { field: 'Note' } }), ['Note'])
  assert.deepEqual(srv.askedFields({ prompt: { field: 'Note' }, prompts: Q }), ['Stage', 'Box'])
  assert.deepEqual(app.seenOf({ prompts: Q }, { Stage: 'Painted', Other: 1 }), { Stage: 'Painted' })
})
test('somebody else was quicker: the field that moved on is named', () => {
  assert.equal(srv.movedOn(Q, { Stage: 'Painted', Box: null }, { Stage: 'Ready', Box: '' }), 'Stage')
  assert.equal(srv.movedOn(Q, { Stage: 'Painted', Box: null }, { Stage: 'Painted', Box: '' }), undefined)
  assert.equal(srv.movedOn(Q, undefined, { Stage: 'Ready' }), undefined)
})
test('jobs for one record run one after the other; a failed one does not stop the next', async () => {
  const q = createLog(), run = srv.createQueue()
  const slow = run('a', async () => { q.push('a1'); await new Promise((r) => setTimeout(r, 15)); q.push('a1 done'); throw new Error('x') }), next = run('a', async () => { q.push('a2') }), other = run('b', async () => { q.push('b') })
  await assert.rejects(slow); await next; await other
  assert.deepEqual(q, ['a1', 'b', 'a1 done', 'a2'])
})
const createLog = () => []
