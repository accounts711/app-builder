// What may be changed: the server's rule and the browser's give the same answer for every kind of field, and NocoDB's refusals in plain words.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as mine from '../editrule.mjs'
import * as screen from '../../builder/src/edit-rule-core.ts'
import { plainRefusal } from '../refusals.mjs'

const KINDS = ['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'DateTime', 'Time', 'SingleSelect', 'MultiSelect', 'Attachment', 'LinkToAnotherRecord', 'Links',
  'User', 'Formula', 'Rollup', 'Lookup', 'CreatedTime', 'LastModifiedTime', 'ID', 'ForeignKey', 'JSON', 'Duration', 'Button', 'SomethingNew']

test('browser and server allow the same fields: ticked, not ticked, older apps, keys, every kind', () => {
  for (const uidt of KINDS) for (const pk of [false, true]) for (const chosen of [undefined, [], ['F'], ['G']]) for (const locked of [new Set(), new Set(['F'])]) {
    const a = mine.mayEdit('F', { uidt, pk }, chosen, locked)
    assert.equal(a, screen.mayEdit('F', { uidt, pk }, chosen, locked), `${uidt} ${pk} ${chosen}`)
    if (chosen && !chosen.includes('F')) assert.equal(a, false)
  }
  for (const cfg of [{}, { editFields: ['A'] }, { popupEditFields: ['B'] }, { editFields: ['A'], popupEditFields: [] }]) for (const where of ['grid', 'popup']) assert.deepEqual(mine.chosenFields(cfg, where), screen.chosenFields(cfg, where))
  assert.equal(mine.mayEdit('F', { uidt: 'MultiSelect' }, ['F'], new Set()), true)
  assert.equal(mine.mayEdit('F', { uidt: 'MultiSelect' }, undefined, new Set()), false) // an older app without a list does not open up more than it did
  assert.equal(mine.mayEdit('F', { uidt: 'User' }, ['F'], new Set()), false)
})

test('NocoDB’s refusals, in plain words', () => {
  const say = (status, o) => plainRefusal(status, JSON.stringify(o))
  assert.deepEqual(say(422, { error: 'ERR_INVALID_VALUE_FOR_FIELD', message: "Invalid value '1e+23' for type 'Number' on column 'Seats'" }), { status: 400, message: '“Seats” did not take “1e+23”: it is not a number that fits.' })
  assert.equal(say(422, { error: 'ERR_INVALID_PK_VALUE', message: "Primary key value 'abc' is invalid for column 'Id'" }).status, 404)
  assert.equal(say(400, { msg: 'Invalid option(s) "Nope" provided for column "Stage". Valid options are "A, B"' }).message, '“Nope” is not one of the choices of “Stage”.')
  assert.equal(say(400, { error: 'ERR_DATABASE_OP_FAILED', message: 'x', code: '22001' }).message, 'One of the values is too long for its field.')
  assert.equal(say(404, {}).status, 404)
  assert.ok(!/[{}]/.test(plainRefusal(422, '{"odd":{"a":1}}').message)); assert.ok(!/</.test(plainRefusal(400, '<html>').message))
  assert.equal(say(500, { msg: 'x' }), undefined); assert.equal(say(401, { msg: 'x' }), undefined) // not about what was sent
})
