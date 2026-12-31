// Which fields calendars, figures and the lists behind a number ask for. Each element is worked out twice, from whole rows and from
// rows holding only the fields asked for: the two must be the same, or something would show empty. Every option is switched on.
// Run: node --test builder/test/read-fields.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
const { calendarFields, calendarFieldsKey, drillFields, figureFields, figureWants } = await import('../src/read-fields.ts')
const { buildEntries } = await import('../src/calendar.ts')
const { rowHit, searchedFields } = await import('../src/calendar-search-core.ts')
const { daysFilters, joined } = await import('../src/calendar-window-core.ts')
const { drillColumns } = await import('../src/drill-core.ts')
const { figureValue } = await import('../src/supersum-core.ts')
const { deltaPlan, deltaResult, tileCurrency } = await import('../src/supersum-dates-core.ts')
const { splitLines } = await import('../src/breakdown-core.ts')
const { alertState } = await import('../src/alert-core.ts')
const { asTile, writeSummary } = await import('../src/summary-core.ts')
const { sparkPlan, sparkValues } = await import('../src/spark-core.ts')
const { wideFields } = await import('../src/wide-core.ts')

const COLS = [
  ['Id', 'ID'], ['Name', 'SingleLineText'], ['Item', 'SingleLineText'], ['Starts', 'DateTime'], ['Ends', 'Date'], ['Room', 'SingleSelect'], ['Colour', 'SingleLineText'], ['Line', 'SingleLineText'],
  ['Ink', 'SingleSelect'], ['Paid', 'Checkbox'], ['Course', 'Number'], ['Phone', 'PhoneNumber'], ['Code', 'SingleLineText'], ['Unit Price', 'Decimal'], ['Qty', 'Number'], ['Currency', 'SingleSelect'],
  ['Shop', 'SingleSelect'], ['Notes', 'LongText'], ['Worked out', 'Formula'], ['Guests', 'Links'], ['Photo', 'Attachment'],
].map(([title, uidt]) => ({ title, uidt, ...(uidt === 'ID' ? { pk: true } : {}) }))
const row = (i, more) => ({
  Id: i, Name: `Guest ${i}`, Item: 'Bowl', Starts: `2026-06-${String(i).padStart(2, '0')}T10:00:00+00:00`, Ends: `2026-06-${String(i + 1).padStart(2, '0')}`, Room: 'Blue', Colour: '#112233', Line: '#445566', Ink: 'Dark', Paid: i % 2 === 0,
  Course: 7, Phone: `08700000${i}`, Code: `C-${i}`, 'Unit Price': 10 * i, Qty: 2, Currency: 'EUR', Shop: i % 2 ? 'North' : 'South', Notes: 'long', 'Worked out': 1, Guests: 3, Photo: [], ...more,
})
const ROWS = Array.from({ length: 14 }, (_, i) => row(i + 1))
const only = (rows, fields) => rows.map((r) => Object.fromEntries(fields.map((f) => [f, r[f]])))
const HEAVY = ['Notes', 'Worked out', 'Guests', 'Photo']
const light = (fields) => { assert.ok(fields, 'a list of fields was expected'); assert.deepEqual(fields.filter((f) => HEAVY.includes(f)), []); return fields }

const SRC = {
  id: 's', label: 'Classes', tableId: 't', startField: 'Starts', endField: 'Ends', titleTemplate: '{Name} · { Item }', detailFields: ['Room'], searchFields: ['Code'],
  fill: { mode: 'option', field: 'Room', map: { Blue: '#0000ff' } }, border: { mode: 'field', field: 'Line' }, text: { mode: 'option', field: 'Ink', map: { Dark: '#000000' } },
  rules: [{ field: 'Paid', op: 'eq', value: 'true', fill: '#00ff00' }], linked: { linkField: 'Course', tableId: 'c', fields: ['Teacher'] },
  actions: [{ id: 'a', label: 'Go', webhook: '', onlyWhen: { field: 'Notes', op: 'nempty' } }], filters: [{ field: 'Shop', op: 'eq', value: 'North' }],
}

test('a calendar using every option looks the same from the fields it asks for', () => {
  const fields = light(calendarFields(SRC, COLS, true)), slim = only(ROWS, fields)
  const look = (rows) => buildEntries(SRC, 0, rows, COLS).map(({ row: r, ...e }) => ({ ...e, details: SRC.detailFields.map((f) => r[f]), main: r[SRC.linked.linkField], hit: ['guest 3 c-3', 'bowl', 'blue'].map((t) => rowHit(r, searchedFields(SRC, COLS), e.title, [t])) }))
  assert.deepEqual(look(slim), look(ROWS))
  assert.equal(look(slim).filter((e) => e.hit[0]).length, 1)
  assert.deepEqual(fields, ['Id', 'Name', 'Item', 'Starts', 'Ends', 'Room', 'Line', 'Ink', 'Paid', 'Course', 'Code'])
})

test('a calendar with few settings: its usual title, and the fields people search by when they can search', () => {
  const s = { id: 's', label: 'x', tableId: 't', startField: 'Starts', fill: { mode: 'fixed', color: '#fff', field: 'Notes' }, border: { mode: 'none' }, text: { mode: 'auto' } }
  assert.deepEqual(calendarFields(s, COLS, false), ['Id', 'Name', 'Starts'])
  assert.deepEqual(calendarFields(s, COLS, true), ['Id', 'Name', 'Starts', 'Phone'])
  assert.deepEqual(calendarFields({ ...s, titleField: 'Item' }, COLS, false), ['Id', 'Item', 'Starts'])
  assert.ok(calendarFields({ ...s, detailFields: ['Worked out'] }, COLS, false).includes('Worked out'))
})

test('a calendar reads every field when one can’t be placed, or an entry could not be completed later', () => {
  assert.equal(calendarFields({ ...SRC, titleTemplate: '{Nmae}' }, COLS, true), undefined)
  assert.equal(calendarFields({ ...SRC, detailFields: ['Gone'] }, COLS, true), undefined)
  assert.equal(calendarFields(SRC, [], true), undefined)
  assert.equal(calendarFields(SRC, COLS.map((c) => ({ ...c, pk: false })), true), undefined)
  assert.equal(calendarFields(SRC, [...COLS, { title: 'Id 2', uidt: 'ID', pk: true }], true), undefined)
  assert.equal(calendarFields({ ...SRC, detailFields: ['Size (cm)'] }, [...COLS, { title: 'Size (cm)', uidt: 'Number' }], true), undefined)   // a name a list can't carry
})

test('a changed setting that needs other fields reads the calendar again, another colour does not', () => {
  const k = calendarFieldsKey(SRC, true)
  for (const more of [{ titleTemplate: '{Name}' }, { detailFields: [] }, { rules: [] }, { searchFields: undefined }, { fill: { mode: 'field', field: 'Colour' } }, { linked: undefined }]) assert.notEqual(calendarFieldsKey({ ...SRC, ...more }, true), k)
  assert.notEqual(calendarFieldsKey(SRC, false), k)
  assert.equal(calendarFieldsKey({ ...SRC, fill: { ...SRC.fill, map: { Blue: '#ffffff' } } }, true), k)
})

test('the days on screen and the weeks around them leave no day out, and count nothing twice', () => {
  const d = (n) => new Date(2026, 5, n)
  assert.deepEqual(daysFilters({ startField: 'Starts' }, d(1), d(7), false), [{ field: 'Starts', op: 'gte', value: '2026-06-01', date: true }, { field: 'Starts', op: 'lte', value: '2026-06-07', date: true }])
  assert.deepEqual(daysFilters({ startField: 'Starts', endField: 'Ends' }, d(1), d(7), true)[0].any.map((f) => [f.field, f.op, f.value]), [['Starts', 'gte', '2026-06-01'], ['Ends', 'gte', '2026-06-01']])
  const got = joined([{ rows: [ROWS[4]], total: 1 }, { rows: [ROWS[2], ROWS[1]], total: 2 }, { rows: [ROWS[1], ROWS[0]], total: 2 }], 'Id')
  assert.deepEqual([got.rows.map((r) => r.Id), got.total], [[5, 3, 2, 1], 4])
  assert.equal(joined([{ rows: [ROWS[0]], total: 9 }, { rows: [ROWS[1]] }], 'Id').total, 10)   // eight were not read: the calendar says so
})

const SCOPE = { mode: 'page', field: 'Starts' }, SEL = { range: 'custom', from: '2026-06-08', to: '2026-06-14' }, NOW = +new Date(2026, 5, 20)
const TILE = {
  figures: [{ id: 'a', name: 'income', tableId: 't', agg: 'sum', rowExpr: '[unit price] * qty' }, { id: 'b', name: 'orders', tableId: 't', agg: 'count' }], mode: 'code', code: 'income / orders',
  format: 'currency', currency: 'auto', delta: { against: 'prev' }, breakdown: { by: 'Shop' }, spark: { period: 'day', points: 5 },
}
test('a super sum with a formula per row, a currency, a change, a split and a small line', () => {
  const all = (pick) => {
    const at = (from, to) => Object.fromEntries(TILE.figures.map((f) => [f.id, pick(f, ROWS.slice(from, to))])), rows = at(7, 14), earlier = at(0, 7), plan = deltaPlan(TILE, SCOPE, SEL, NOW), spark = sparkPlan(TILE, SCOPE, NOW, +new Date(2026, 5, 15))
    assert.ok(plan?.windows && spark)
    return { values: TILE.figures.map((f) => figureValue(f, rows[f.id])), money: tileCurrency(TILE, rows), change: deltaResult(TILE, SCOPE, plan, rows, earlier), split: splitLines(TILE, { rows, earlier, plan, scope: SCOPE, total: 210 }), line: sparkValues(TILE, SCOPE, spark, rows, {}) }
  }
  const slim = all((f, rows) => only(rows, light(figureFields(figureWants(f, SCOPE, TILE), COLS)))), whole = all((_, rows) => rows)
  assert.deepEqual(slim, whole)
  assert.ok(slim.values[0].value > 0 && slim.money.sign && slim.change.delta && slim.split.lines.length === 2 && slim.line.some((n) => n > 0))
  assert.deepEqual(figureFields(figureWants(TILE.figures[1], SCOPE, TILE), COLS), ['Id', 'Starts', 'Shop'])   // a count needs no currency
})

test('a summary and an alert', () => {
  const f = { id: 'a', name: 'income', tableId: 't', agg: 'sum', field: 'Unit Price', format: 'currency', currency: 'auto', currencyField: 'Currency' }, cfg = { figures: [f], template: '{income} {dir(income)} {pct(income)} on {before}' }
  const fields = light(figureFields(figureWants(f, SCOPE, f), COLS)), say = (pick) => writeSummary(cfg, SCOPE, SEL, 'prev', NOW, { a: pick(ROWS.slice(7)) }, { a: pick(ROWS.slice(0, 7)) })
  assert.deepEqual(fields, ['Id', 'Starts', 'Unit Price', 'Currency'])
  assert.ok(asTile(f).currencyField)
  assert.deepEqual(say((r) => only(r, fields)), say((r) => r))
  const alert = { figures: [{ id: 'n', name: 'late', tableId: 't', agg: 'distinct', field: 'Name' }], showWhen: [{ figure: 'late', count: 'gt', value: 3 }], template: '{late} late' }
  const few = light(figureFields(figureWants(alert.figures[0], undefined), COLS))
  assert.deepEqual(few, ['Id', 'Name'])
  assert.deepEqual(alertState(alert, { n: { rows: only(ROWS, few) } }), alertState(alert, { n: { rows: ROWS } }))
})

test('a figure that can’t be told reads every field; one that only counts reads the key', () => {
  const f = { id: 'a', name: 'n', tableId: 't', agg: 'sum' }
  assert.equal(figureWants({ ...f, rowExpr: 'qty *' }, undefined), undefined)
  assert.equal(figureFields(figureWants({ ...f, rowExpr: '[Nope] * 2' }, undefined), COLS), undefined)
  assert.equal(figureFields(figureWants({ ...f, field: 'Gone' }, undefined), COLS), undefined)
  assert.equal(figureFields(['Qty'], []), undefined)   // the table's fields could not be read
  assert.deepEqual(figureFields(figureWants({ ...f, agg: 'count' }, undefined), COLS), ['Id'])
  assert.ok(!figureWants({ ...f, field: 'Qty', dateScope: 'none' }, SCOPE).includes('Starts'))
  assert.ok(figureWants({ ...f, field: 'Qty', dateField: 'Ends' }, SCOPE).includes('Ends'))
  // two fields one name could mean: both come along, so the same one is picked as from a whole row
  assert.deepEqual(figureFields(['unit price'], [...COLS, { title: 'unit_price', uidt: 'Number' }]), ['Id', 'Unit Price', 'unit_price'])
})

test('the rows behind a number: the columns listed, the key a click opens, and the date', () => {
  const d = { tableId: 't', dateField: 'Starts', columns: ['Name', 'Shop'] }
  assert.deepEqual(drillFields(d, COLS), ['Id', 'Name', 'Starts', 'Shop'])
  const usual = drillFields({ tableId: 't', dateField: 'Starts' }, COLS)
  for (const c of drillColumns({ tableId: 't', dateField: 'Starts' }, COLS)) assert.ok(usual.includes(c))
  assert.equal(drillFields({ ...d, dateField: 'Gone' }, COLS), undefined)
})

test('a tile’s words beside its title bring their fields', () => {
  assert.deepEqual(wideFields({ id: 'n', type: 'number', config: { agg: 'count', headNote: 'from {earliest:Starts|time}' } }, COLS), ['Id', 'Starts', 'Currency'])
})
