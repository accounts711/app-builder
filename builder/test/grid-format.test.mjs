// How a table's columns show money and dates. Run: node --test builder/test/grid-format.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { dateLookText, formatCell } from '../src/data.ts'

const money = (v, k = {}, row) => formatCell(v, { field: 'Price', format: 'currency', ...k }, undefined, row)
const NUM = (n) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

test('money with no currency chosen is exactly as before: the prefix', () => {
  assert.equal(money(1234.5), NUM(1234.5))
  assert.equal(money(1234.5, { prefix: '€', suffix: ' net' }), '€' + NUM(1234.5) + ' net')
  assert.equal(money(-5, { prefix: '€' }), '€' + NUM(-5))
  assert.equal(money('n/a', { prefix: '€' }), 'n/a')
  assert.equal(money(''), '')
})

test('a chosen currency gives the sign', () => {
  assert.equal(money(5, { currency: 'EUR' }), '€' + NUM(5))
  assert.equal(money('5', { currency: 'GBP', decimals: 0 }), '£5')
  assert.equal(money(-5, { currency: 'USD', decimals: 0 }), '-$5')
  assert.equal(money('n/a', { currency: 'EUR' }), 'n/a')
  assert.equal(money(5, { currency: 'EUR', decimals: 0, prefix: '€' }), '€5')         // never €€5
  assert.equal(money(5, { currency: 'EUR', decimals: 0, prefix: 'about ' }), 'about €5')
  assert.equal(formatCell(5, { field: 'n', format: 'number', currency: 'EUR' }), '5')  // only money columns
})

test('each row’s own currency; no sign when it is not known', () => {
  const own = (row, k) => money(5, { currency: 'auto', decimals: 0, ...k }, row)
  assert.equal(own({ Currency: 'EUR' }), '€5')
  assert.equal(own({ Currency: 'gbp' }), '£5')
  assert.equal(own({ Currency: '$' }), '$5')
  assert.equal(own({ Money: '£', Currency: 'EUR' }, { currencyField: 'Money' }), '£5')
  for (const row of [undefined, {}, { Currency: null }, { Currency: 'CHF' }]) assert.equal(own(row), '5')
  assert.equal(own({ Currency: 'CHF' }, { prefix: '€' }), '5')   // an old € prefix never lands on another currency's row
})

const NOW = () => new Date(2026, 11, 22, 12)
test('a date on its own is the same day in every time zone', () => {
  const was = process.env.TZ
  try {
    for (const tz of ['Europe/Dublin', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo', 'UTC']) {
      process.env.TZ = tz
      const t = (v, look, uidt) => dateLookText(v, look, uidt && { uidt }, NOW())
      assert.equal(t('2026-12-14', 'day'), 'Mon 14 Dec', tz)
      assert.equal(t('2026-12-14', 'week', 'Date'), 'w/c 14 Dec', tz)
      assert.equal(t('2026-12-20', 'week'), 'w/c 14 Dec', tz)            // Sunday ends its week
      assert.equal(t('2026-12-21', 'week'), 'w/c 21 Dec', tz)
      assert.equal(t('2026-03-29', 'week'), 'w/c 23 Mar', tz)            // the clocks change that Sunday in Europe
      assert.equal(t('2026-12-14T00:00:00.000Z', 'day', 'Date'), 'Mon 14 Dec', tz)   // a date-only field with a time hung on it
      assert.equal(t('2026-12-14 23:30:00', 'day', 'DateTime'), 'Mon 14 Dec', tz)    // no zone: the clock time it says
    }
    process.env.TZ = 'Europe/Dublin'
    assert.equal(dateLookText('2026-07-13 23:30:00+00:00', 'day', { uidt: 'DateTime' }, NOW()), 'Tue 14 Jul')   // a real moment: the day it was here
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was }
})

test('the year is added when it is not this one (for a week: its Monday’s)', () => {
  assert.equal(dateLookText('2025-12-14', 'day', undefined, NOW()), 'Sun 14 Dec 2025')
  assert.equal(dateLookText('2027-01-02', 'week', undefined, NOW()), 'w/c 28 Dec')
  assert.equal(dateLookText('2026-01-01', 'week', undefined, NOW()), 'w/c 29 Dec 2025')
})

test('what can’t be read as a date shows as it is, and no style chosen is as before', () => {
  for (const v of ['soon', '2026-02-30', '2026-13-01', '14/12/2026', 5]) assert.equal(formatCell(v, { field: 'd', format: 'date', dateLook: 'day' }), String(v))
  assert.equal(formatCell(['2026-12-14'], { field: 'd', format: 'date', dateLook: 'week' }).slice(0, 10), 'w/c 14 Dec')   // a lookup sends a list
  assert.equal(formatCell('2026-12-14', { field: 'd', format: 'date' }), new Date('2026-12-14').toLocaleDateString())
  assert.equal(formatCell('2026-12-14', { field: 'd' }), '2026-12-14')
  assert.equal(formatCell(null, { field: 'd', format: 'date', dateLook: 'day' }), '')
})
