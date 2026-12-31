// What people see while and after saving: the new value at once, slow and failed saves in words, the pressed record staying in its
// place, a second press that lands on another record, and a workflow that fails after the record was saved.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
const { cellId, heldValue, holdCell, notSavedText, noteTitles, runningNow, shownValue, track, waitText, whyOf } = await import('../src/saving-core.ts')
const { inOldGroup, KEEP, keepRow, withKept } = await import('../src/kept-core.ts')
const { stepName, stepWhy } = await import('../src/action-core.ts')
const { pressDone, recordId, rowsMoved, strayPress } = await import('../src/one-tap.ts')
const { describe } = await import('../src/audit-core.ts')

test('a value being saved shows as the new one, and as the old one again when it fails', async () => {
  const id = cellId('c', 't', 7, 'Seats')
  let fail; const p = holdCell(id, '33', () => new Promise((_, x) => { fail = x }))
  assert.deepEqual(heldValue(id).v, '33'); assert.equal(heldValue(cellId('c', 't', 8, 'Seats')), undefined)
  fail(new Error('busy')); await assert.rejects(p, /busy/); assert.equal(heldValue(id), undefined)
})
test('two changes of one field go one after the other; the failure of one that was replaced is not told', async () => {
  const id = cellId('c', 't', 1, 'A'), order = []; let no
  const a = holdCell(id, 'x', () => { order.push('x'); return new Promise((_, r) => { no = r }) }), b = holdCell(id, 'y', async () => { order.push('y') })
  assert.deepEqual(order, ['x'], 'the second waits'); assert.equal(heldValue(id).v, 'y')
  no(new Error('n')); assert.equal((await a.catch((e) => e)).replaced, true); await b; assert.deepEqual(order, ['x', 'y']); assert.equal(heldValue(id), undefined)
})
test('new values are shown the way the field shows them, never as nothing', () => {
  assert.equal(shownValue({ title: 'N', uidt: 'Number' }, 1, '2.5'), 2.5); assert.equal(shownValue({ title: 'N', uidt: 'Number' }, 1, ''), null); assert.equal(shownValue({ title: 'T', uidt: 'Checkbox' }, true, false), false)
  noteTitles('t', 'Room', [{ key: '4', title: 'Blue' }]); const room = { title: 'Room', uidt: 'LinkToAnotherRecord' }
  assert.deepEqual(shownValue(room, null, '4', 't'), { title: 'Blue' }); assert.deepEqual(shownValue(room, null, '5', 't'), { title: 'Record 5' }); assert.equal(shownValue(room, {}, null, 't'), null)
  const pics = [{ title: 'a.png' }]; assert.equal(shownValue({ title: 'P', uidt: 'Attachment' }, pics, { upload: 'u' }), pics, 'the pictures that are there, until the new one is')
})
test('a save that takes long is said after five seconds, and what failed is said with what was typed', async () => {
  let done; const p = track('Seats', new Promise((r) => { done = r })), [x] = runningNow()
  assert.equal(waitText([x], x.since + 4900), undefined); assert.match(waitText([x], x.since + 12000), /Still saving “Seats”: 12 seconds/); assert.match(waitText([x, x], x.since + 6000), /2 changes/)
  done(); await p; assert.equal(runningNow().length, 0)
  assert.equal(notSavedText('Seats', '33', 'It is busy'), '“Seats” was not saved. It is busy. You entered: 33'); assert.equal(notSavedText('Photo', { upload: 'u' }, 'No.'), '“Photo” was not saved. No.')
  assert.match(whyOf(new TypeError('Failed to fetch')), /could not be reached/); assert.equal(whyOf(new Error('NocoDB 500: {"msg":"busy"}')), 'The database did not take it (500: busy)'); assert.equal(whyOf(new Error('Not allowed.')), 'Not allowed.')
})

const rows = [1, 2, 3, 4].map((Id) => ({ Id, S: 'Open' }))
test('a changed row keeps its place, also when it left the list, was read again without it, or was sorted elsewhere', () => {
  let kept = keepRow([], rows, 'Id', 2, { Id: 2, S: 'Off' }, '✓ Home', 1000); assert.equal(kept[0].until, 1000 + KEEP); assert.equal(kept[0].was.S, 'Open')
  const gone = withKept([rows[0], rows[2], rows[3]], rows.filter((r) => r.Id !== 2), kept, 'Id'); assert.deepEqual(gone.rows.map((r) => `${r.Id}${r.S}`), ['1Open', '2Off', '3Open', '4Open']); assert.ok(gone.left.has(2))
  const moved = withKept([rows[0], rows[2], rows[3], { Id: 2, S: 'Off' }], rows, kept, 'Id'); assert.deepEqual(moved.rows.map((r) => r.Id), [1, 2, 3, 4]); assert.equal(moved.left.size, 0)
  kept = keepRow(kept, gone.rows, 'Id', 1, { S: 'Off' }, 'x', 1500); assert.deepEqual(withKept([rows[2], rows[3]], [], kept, 'Id').rows.map((r) => r.Id).sort(), [1, 2, 3, 4], 'two in a row, one after the other')
  assert.deepEqual(keepRow([], rows, 'Id', 9, {}, 'x', 0), [], 'a record that is not in the list'); assert.equal(withKept(rows, rows, [], 'Id').rows, rows)
})
test('in lanes and groups it counts as where it was, and is still the row it is now', () => {
  const now = { Id: 2, S: 'Off' }, list = [rows[0], now], { rows: as, back } = inOldGroup(list, new Map([['2', { was: rows[1], said: '', left: false }]]), 'Id', ['S', undefined])
  assert.deepEqual(as.map((r) => r.S), ['Open', 'Open']); assert.equal(back(as[1]), now); assert.equal(back(as[0]), rows[0]); assert.equal(now.S, 'Off')
})
test('a second press that lands on another record does not count; a meant one does', () => {
  mock.timers.enable({ apis: ['Date'], now: 1e6 }); const a = recordId('t', 1), b = recordId('t', 2), at = { x: 100, y: 100 }
  assert.equal(strayPress(a, at), false); mock.timers.tick(3000); pressDone(a)                 // a slow save, then the next record takes its place
  mock.timers.tick(200); assert.equal(strayPress(b, { x: 104, y: 98 }), true, 'the same spot, another record'); assert.equal(strayPress(b, { x: 100, y: 170 }), false, 'the row below, on purpose')
  mock.timers.tick(1000); assert.equal(strayPress(a, at), false); mock.timers.tick(950); assert.equal(strayPress(b, at), false, 'a second later it counts')
  assert.equal(strayPress(a), false, 'the keyboard'); mock.timers.tick(5000); rowsMoved('t'); mock.timers.tick(100); assert.equal(strayPress(a, at), true, 'the rows have only just moved'); assert.equal(strayPress(recordId('other', 1), at), false)
  mock.timers.tick(950); assert.equal(strayPress(a, at), false); mock.timers.reset()
})

test('why a workflow did not start, in plain words', () => {
  assert.equal(stepWhy(502, '{"error":"Upstream unreachable: fetch failed"}'), 'n8n could not be reached'); assert.match(stepWhy(404, '{"message":"not registered"}'), /switched on/)
  assert.equal(stepWhy(500, '{"message":"Error in workflow"}'), 'n8n answered with an error (500: Error in workflow)'); assert.equal(stepWhy(500, '<html>'), 'n8n answered with an error (500)'); assert.equal(stepWhy(503, '{"error":"No n8n connection yet."}'), 'No n8n connection yet')
  assert.equal(stepName({ webhook: 'https://n8n.example.com/webhook/send-home?x=1', label: 'Home' }), 'send home'); assert.equal(stepName({ webhook: '/webhook/0a1b2c3d-1111-2222-3333-444455556666', label: 'Home' }), 'Home')
  assert.match(JSON.stringify(describe({ at: '', kind: 'n8n', path: '/webhook/x', status: 502, button: 'Home' })), /Could not run a workflow.*button “Home”.*"tone":"warn"/)
})
test('the record is saved but its workflow fails: said so, and "Try again" only calls the workflow', async () => {
  const said = [], sent = []; let answer = () => new Response('{"message":"Error in workflow"}', { status: 500 })
  globalThis.window = { dispatchEvent: (e) => said.push(e.detail), setTimeout: (f, ms) => setTimeout(f, ms) }; globalThis.CustomEvent ??= class { constructor(_, o) { this.detail = o.detail } }
  const fetched = globalThis.fetch; globalThis.fetch = async (url) => { sent.push(url); return answer() }
  const { nextStep, sendEach } = await import('../src/n8n.ts'), b = { id: 'b', label: 'Home', webhook: '/webhook/send-home' }, block = { id: 'g', type: 'grid', title: 'G', config: {} }
  assert.equal(await nextStep(b, block, { Id: 1 }, true), false); assert.equal(said[0].message, 'Saved, but the next step (send home) could not be started: n8n answered with an error (500: Error in workflow).'); assert.equal(said[0].action.label, 'Try again')
  answer = () => new Response('Mail sent'); await said[0].action.run(); assert.deepEqual(sent, ['/n8n/webhook/send-home', '/n8n/webhook/send-home']); assert.equal(said[1].message, 'Mail sent'); assert.equal(said[1].about, said[0].about, 'it takes the place of the first message')
  // several records: it stops at the first that fails, and says which are left
  let n = 0; answer = () => (++n === 2 ? new Response('no', { status: 500 }) : new Response('ok')); const r = await sendEach(b, block, [{ Id: 1 }, { Id: 2 }, { Id: 3 }]); assert.equal(r.sent, 1); assert.deepEqual(r.left.map((x) => x.Id), [2, 3])
  // no answer: nobody waits longer than ten seconds, and a later answer is still told
  mock.timers.enable({ apis: ['setTimeout'] }); let late; answer = () => new Promise((ok) => { late = ok }); said.length = 0; const p = nextStep(b, block, { Id: 1 }, true)
  await new Promise(setImmediate); mock.timers.tick(10000); assert.equal(await p, false); assert.match(said[0].message, /has not answered after 10 seconds.*check before you try again/)
  late(new Response('Done at last')); for (let i = 0; i < 5; i++) await new Promise(setImmediate); assert.equal(said[1].message, 'send home: Done at last'); mock.timers.reset(); globalThis.fetch = fetched
})
