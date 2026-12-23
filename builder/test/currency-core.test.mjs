// Run: node --test builder/test/currency-core.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { currencyCode, currencySign } from '../src/currency-core.ts'

test('codes and signs are read in any case', () => {
  for (const [v, code, sign] of [['EUR', 'EUR', '€'], ['eur', 'EUR', '€'], ['€', 'EUR', '€'], ['GBP', 'GBP', '£'], [' gbp ', 'GBP', '£'], ['£', 'GBP', '£'], ['Usd', 'USD', '$'], ['$', 'USD', '$']]) {
    assert.equal(currencyCode(v), code)
    assert.equal(currencySign(v), sign)
  }
})

test('anything else is unknown, never a guess', () => {
  for (const v of [undefined, null, '', ' ', 'CHF', 'constructor', '__proto__', 5, true, {}, [], ['EUR', 'GBP'], ['EUR', null]]) {
    assert.equal(currencyCode(v), undefined)
    assert.equal(currencySign(v), undefined)
  }
})

test('a lookup field sends a list', () => {
  assert.equal(currencySign(['GBP']), '£')
  assert.equal(currencySign(['EUR', '€']), '€')
})
