// Filters and search that ask the database (not just the rows loaded), phone numbers in any spacing, days as they are here,
// linked records as their names, bar charts by day, and the checks that stop a list opening empty for no visible reason.
import test from 'node:test'
import assert from 'node:assert/strict'
import { useHooks } from './support/hooks.mjs'
await useHooks('./ts-hooks.mjs')
const { barNode, condNode, searchNode, likeText, phoneAsk } = await import('../src/bar-where.ts')
const { phoneKey, textHas } = await import('../src/search-core.ts')
const { matches, clashText, openChoices } = await import('../src/filters.ts')
const { filtersWhere, markDateFilters, objectText } = await import('../src/filter-core.ts')
const { cellText, chartGroups } = await import('../src/data.ts')
const { wideFields, wideFieldsKey } = await import('../src/wide-core.ts')
const { aggregate } = await import('../src/data.ts')
const { nocoWhere } = await import('../src/nocodb-where.ts')
const { whereMatches } = await import('../src/where.ts')

const NOW = new Date(2026, 11, 16, 10, 30)
const COLS = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Name', uidt: 'SingleLineText' }, { title: 'Phone', uidt: 'PhoneNumber' },
  { title: 'Box', uidt: 'SingleSelect', options: ['Box A', 'Box B'] }, { title: 'Tags', uidt: 'MultiSelect' },
  { title: 'Due', uidt: 'DateTime' }, { title: 'Qty', uidt: 'Number' }, { title: 'Label', uidt: 'Formula' }, { title: 'Paid', uidt: 'Checkbox' },
]
const code = (n) => nocoWhere(n)

test('a phone number is compared by its digits: spaces, brackets, a leading 0 or the country code make no difference', () => {
  assert.equal(phoneKey('085 123 4567'), '851234567')
  assert.equal(phoneKey('+353 (85) 123-4567'), '851234567')
  assert.equal(phoneKey('00353851234567'), '851234567')
  assert.equal(phoneKey('+44 7700 900123'), '7700900123')
  assert.equal(phoneKey('mug 12'), undefined)
  assert.equal(phoneKey('12345'), undefined)
  for (const stored of ['(085) 123-4567', '+353 85 123 4567', '0851234567', '085-1234567']) {
    for (const typed of ['0851234567', '085 123 4567', '+353851234567', '(085) 123-4567']) assert.ok(textHas(stored.toLowerCase(), typed), `${typed} finds ${stored}`)
  }
  assert.ok(!textHas('(085) 123-4567', '0859999999'))
  // the digits of two fields never run together
  assert.ok(!textHas('order 0851\n234567 mugs', '0851234567'))
  assert.ok(textHas('harbour mugs', 'mug'))
})

test('“contains” in the filters people set finds a phone number typed as digits', () => {
  const row = { Phone: '(085) 123-4567' }
  assert.ok(matches(row, { field: 'Phone', op: 'contains', value: '0851234567' }, 'text'))
  assert.ok(!matches(row, { field: 'Phone', op: 'ncontains', value: '085 123 4567' }, 'text'))
  assert.ok(!matches(row, { field: 'Phone', op: 'contains', value: '0861234567' }, 'text'))
})

test('a date and time is filtered by the day it is here, not the day in UTC', () => {
  // half past midnight on 2 July in a zone one hour ahead of UTC is stored as 23:30 on 1 July
  const at = '2026-07-01 23:30:00+00:00'
  const here = new Date('2026-07-01T23:30:00Z')
  const day = `${here.getFullYear()}-${String(here.getMonth() + 1).padStart(2, '0')}-${String(here.getDate()).padStart(2, '0')}`
  assert.ok(matches({ Due: at }, { field: 'Due', op: 'is', value: day }, 'date'))
  // a date on its own is that day everywhere
  assert.ok(matches({ Due: '2026-07-02' }, { field: 'Due', op: 'is', value: '2026-07-02' }, 'date'))
  assert.ok(!matches({ Due: '2026-07-02' }, { field: 'Due', op: 'is', value: '2026-07-01' }, 'date'))
})

test('a linked record reads as its name, not as code', () => {
  assert.equal(cellText({ Id: 8, 'Team Name': 'Harbour Painting' }), 'Harbour Painting')
  assert.equal(cellText([{ Id: 1, Name: 'Hillside' }, { Id: 2, Label: 'Harbour' }]), 'Hillside, Harbour')
  assert.equal(objectText({ title: 'T', Id: 3 }), 'T')
  assert.equal(objectText({ Id: 5 }), '5')
  // anything that is not a key with a display value stays as it was
  assert.equal(cellText({ a: 1, b: 2 }), '{"a":1,"b":2}')
  assert.equal(cellText({ Id: 1, a: 1, b: 2, c: 3, d: 4 }), '{"Id":1,"a":1,"b":2,"c":3,"d":4}')
})

test('each filter becomes a question for the database that asks for at least what it means', () => {
  const col = (t) => COLS.find((c) => c.title === t)
  assert.equal(code(condNode({ field: 'Box', op: 'is', value: 'Box A' }, 'select', col('Box'))), '(Box,eq,Box A)')
  assert.equal(code(condNode({ field: 'Name', op: 'is', value: 'harbour' }, 'text', col('Name'))), '(Name,like,harbour)')
  assert.equal(code(condNode({ field: 'Name', op: 'contains', value: 'mug' }, 'text', col('Name'))), '(Name,like,mug)')
  assert.equal(code(condNode({ field: 'Name', op: 'ncontains', value: 'mug' }, 'text', col('Name'))), '(Name,nlike,mug)')
  assert.equal(code(condNode({ field: 'Box', op: 'anyof', values: ['Box A', 'Box B'] }, 'select', col('Box'))), '(Box,in,Box A,Box B)')
  // "in" on a formula field is refused by NocoDB: one "is" per choice
  assert.equal(code(condNode({ field: 'Label', op: 'anyof', values: ['a', 'b'] }, 'select', col('Label'))), '((Label,eq,a)~or(Label,eq,b))')
  assert.equal(code(condNode({ field: 'Tags', op: 'hasall', values: ['x', 'y'] }, 'multi', col('Tags'))), '(Tags,like,x)~and(Tags,like,y)')
  assert.equal(condNode({ field: 'Tags', op: 'hasnone', values: ['x'] }, 'multi', col('Tags')), null)
  assert.equal(code(condNode({ field: 'Qty', op: 'gte', value: '3' }, 'number', col('Qty'))), '(Qty,gte,3)')
  assert.equal(condNode({ field: 'Qty', op: 'gte', value: 'abc' }, 'number', col('Qty')), null)
  assert.equal(code(condNode({ field: 'Paid', op: 'checked' }, 'checkbox', col('Paid'))), '(Paid,eq,true)')
  assert.equal(code(condNode({ field: 'Name', op: 'empty' }, 'text', col('Name'))), '(Name,is,blank)')
  // a day reaches one day further each way: the browser cuts it to the day here
  assert.equal(code(condNode({ field: 'Due', op: 'is', value: '2026-12-29' }, 'date', col('Due'), NOW)), '(Due,gte,exactDate,2026-12-28)~and(Due,lt,exactDate,2026-12-31)')
  assert.equal(code(condNode({ field: 'Due', op: 'before', value: '2026-12-29' }, 'date', col('Due'), NOW)), '(Due,lt,exactDate,2026-12-30)')
  assert.equal(code(condNode({ field: 'Due', op: 'within', value: 'today' }, 'date', col('Due'), NOW)), '(Due,gte,exactDate,2026-12-15)~and(Due,lt,exactDate,2026-12-18)')
  // a date on its own is the same day everywhere: asked exactly
  const day = { title: 'Day', uidt: 'Date' }
  assert.equal(code(condNode({ field: 'Day', op: 'is', value: '2026-12-29' }, 'date', day, NOW)), '(Day,gte,exactDate,2026-12-29)~and(Day,lt,exactDate,2026-12-30)')
  assert.equal(code(condNode({ field: 'Day', op: 'after', value: '2026-12-29' }, 'date', day, NOW)), '(Day,gte,exactDate,2026-12-30)')
  assert.equal(code(condNode({ field: 'Day', op: 'onbefore', value: '2026-12-29' }, 'date', day, NOW)), '(Day,lt,exactDate,2026-12-30)')
  assert.equal(code(condNode({ field: 'Day', op: 'within', value: 'today' }, 'date', day, NOW)), '(Day,gte,exactDate,2026-12-16)~and(Day,lt,exactDate,2026-12-17)')
  // a phone number typed in a "contains" filter is also looked for by its last four digits, together or with one break in them
  assert.equal(code(condNode({ field: 'Phone', op: 'contains', value: '085 123 4567' }, 'text', col('Phone'))),
    '((Phone,like,085 123 4567)~or(Phone,like,4567)~or(Phone,like,4 567)~or(Phone,like,4-567)~or(Phone,like,45 67)~or(Phone,like,45-67)~or(Phone,like,456 7)~or(Phone,like,456-7))')
  // "07700 900 123" is found by 07700900123
  assert.ok(whereMatches(condNode({ field: 'Phone', op: 'contains', value: '07700900123' }, 'text', col('Phone')), { Phone: '07700 900 123' }))
  // a % at either end would be read by NocoDB as "anything here", which asks for less: only the text itself is asked
  assert.equal(likeText('50%'), '50')
  assert.equal(likeText('%'), '')
  assert.equal(code(condNode({ field: 'Name', op: 'contains', value: '50% off' }, 'text', col('Name'))), '(Name,like,off)')
  assert.equal(condNode({ field: 'Name', op: 'contains', value: '%' }, 'text', col('Name')), null)
  assert.equal(condNode({ field: 'Name', op: 'ncontains', value: '50%' }, 'text', col('Name')), null)
})

test('the question says when it asks for more than the filters mean, so its count is only “about”', () => {
  const box = [{ field: 'Box', op: 'is', value: 'Box A' }, 'select']
  assert.equal(barNode([box], false, COLS, NOW).wide, undefined)
  assert.equal(barNode([box, [{ field: 'Qty', op: 'gt', value: '2' }, 'number']], false, COLS, NOW).wide, undefined)
  assert.equal(barNode([[{ field: 'Day', op: 'is', value: 'today' }, 'date']], false, [...COLS, { title: 'Day', uidt: 'Date' }], NOW).wide, undefined)
  assert.equal(barNode([[{ field: 'Due', op: 'is', value: 'today' }, 'date']], false, COLS, NOW).wide, true)         // a date with a time
  assert.equal(barNode([[{ field: 'Name', op: 'is', value: 'paid' }, 'text']], false, COLS, NOW).wide, true)        // asked as "contains"
  assert.equal(barNode([box, [{ field: 'Tags', op: 'hasnone', values: ['x'] }, 'multi']], false, COLS, NOW).wide, true)   // one filter can't be asked
  assert.equal(barNode([[{ field: 'Phone', op: 'contains', value: '085 123 4567' }, 'text']], false, COLS, NOW).wide, true)
  assert.equal(barNode([[{ field: 'Name', op: 'isnt', value: 'smith' }, 'text']], false, COLS, NOW).wide, true)      // capitals may count there
  // adding a filter that can't be asked leaves the question as it was, but no longer exact
  const plus = barNode([box, [{ field: 'Tags', op: 'hasnone', values: ['x'] }, 'multi']], false, COLS, NOW)
  assert.deepEqual(plus.node, barNode([box], false, COLS, NOW).node)
})

test('a phone number typed in a search with very many text fields asks only the phone fields by their last digits', () => {
  const many = [...Array.from({ length: 9 }, (_, i) => ({ title: `Note ${i}`, uidt: 'LongText' })), { title: 'Mobile', uidt: 'SingleLineText' }]
  const asked = code(searchNode('085 123 4567', many))
  assert.ok(asked.includes('(Mobile,like,45 67)'))
  assert.ok(!asked.includes('(Note 0,like,45 67)'))
  assert.ok(asked.includes('(Note 0,like,085 123 4567)'))
})

test('the filters together: every one, or any one; what the database can’t be asked is left to the browser', () => {
  const a = [{ field: 'Box', op: 'is', value: 'Box A' }, 'select'], b = [{ field: 'Name', op: 'contains', value: 'mug' }, 'text'], no = [{ field: 'Tags', op: 'hasnone', values: ['x'] }, 'multi']
  assert.equal(code(barNode([a, b], false, COLS, NOW).node), '(Box,eq,Box A)~and(Name,like,mug)')
  assert.equal(code(barNode([a, b], true, COLS, NOW).node), '((Box,eq,Box A)~or(Name,like,mug))')
  assert.equal(code(barNode([a, no], false, COLS, NOW).node), '(Box,eq,Box A)')     // "all": the others still narrow
  assert.equal(barNode([a, no], true, COLS, NOW).node, undefined)                    // "any": narrowing would lose rows
  assert.deepEqual(barNode([], false, COLS, NOW), {})
  // a table without the field: its records count as empty there
  const few = COLS.filter((c) => c.title !== 'Box')
  assert.deepEqual(barNode([a], false, few, NOW), { none: true })
  assert.deepEqual(barNode([[{ field: 'Box', op: 'empty' }, 'select']], false, few, NOW), {})
  assert.equal(code(barNode([a, b], true, few, NOW).node), '(Name,like,mug)')
  // two dates picked by hand are two conditions that must both hold, also when any one filter is enough
  const span = [{ field: 'Due', op: 'within', value: '2026-12-01..2026-12-05' }, 'date']
  assert.equal(code(barNode([span, a], true, COLS, NOW).node), '(((Due,gte,exactDate,2026-11-30)~and(Due,lt,exactDate,2026-12-07))~or(Box,eq,Box A))')
})

test('the search box: one of the shown text fields holds it; a number is also an order number; a second try leaves formulas out', () => {
  const shown = COLS.filter((c) => ['Id', 'Name', 'Phone', 'Label', 'Due', 'Qty'].includes(c.title))
  assert.equal(code(searchNode('mug', shown)), '((Name,like,mug)~or(Phone,like,mug)~or(Label,like,mug))')
  assert.equal(code(searchNode('mug', shown, true)), '((Name,like,mug)~or(Phone,like,mug))')
  // a bare order number is not asked as a phone number (that would bring back every text holding its last four digits)
  assert.equal(code(searchNode(' 104512 ', shown, true)), '((Id,eq,104512)~or(Name,like,104512)~or(Phone,like,104512)~or(Qty,eq,104512))')
  assert.equal(phoneAsk('104512'), undefined)
  assert.equal(phoneAsk('0851234567'), '851234567')
  assert.equal(phoneAsk('+44 7700 900123'), '7700900123')
  // a phone number is looked for in every plain text field, whatever it is called
  const tails = (f) => ['4567', '4 567', '4-567', '45 67', '45-67', '456 7', '456-7'].map((x) => `(${f},like,${x})`).join('~or')
  assert.equal(code(searchNode('085 123 4567', [COLS[1], COLS[2]])), `((Name,like,085 123 4567)~or${tails('Name')}~or(Phone,like,085 123 4567)~or${tails('Phone')})`)
  // a linked record is looked for by its name, a price by its number; neither in the careful second try
  const more = [{ title: 'Dept', uidt: 'LinkToAnotherRecord' }, { title: 'Price', uidt: 'Decimal' }, { title: 'Name', uidt: 'SingleLineText' }]
  assert.equal(code(searchNode('12.50', more)), '((Dept,like,12.50)~or(Price,eq,12.50)~or(Name,like,12.50))')
  assert.equal(code(searchNode('12.50', more, true)), '(Name,like,12.50)')
  assert.equal(code(searchNode('50%', more, true)), '(Name,like,50)')
  assert.equal(searchNode('  ', shown), undefined)
  assert.equal(searchNode('mug', [COLS[5], COLS[8]]), undefined)   // nothing to ask: no text field is shown
  // the same question finds the row in demo data
  assert.ok(whereMatches(searchNode('harb', shown), { Name: 'Harbour mugs' }))
  assert.ok(!whereMatches(searchNode('hill', shown), { Name: 'Harbour mugs' }))
})

test('“is any of” on a formula field is asked one choice at a time, also in an element’s own filters', () => {
  const marked = markDateFilters([{ field: 'Label', op: 'anyof', values: ['a', 'b'] }, { field: 'Box', op: 'anyof', values: ['Box A', 'Box B'] }], COLS)
  assert.equal(filtersWhere(marked, undefined, NOW), '((Label,eq,a)~or(Label,eq,b))~and(Box,in,Box A,Box B)')
})

test('one more condition is joined to the filters with “and”, for NocoDB and for Postgres', () => {
  const extra = { t: 'or', kids: [{ t: 'cond', field: 'Name', op: 'like', value: 'mug' }, { t: 'cond', field: 'Phone', op: 'like', value: 'mug' }] }
  assert.equal(filtersWhere([{ field: 'Box', op: 'eq', value: 'Box A' }], undefined, NOW, true, extra), '((Name,like,mug)~or(Phone,like,mug))~and(Box,eq,Box A)')
  assert.equal(filtersWhere([{ field: 'Box', op: 'eq', value: 'Box A' }], undefined, NOW, false, extra), '(Box,eq,Box A)~and((Name,like,mug)~or(Phone,like,mug))')
  assert.equal(filtersWhere([], undefined, NOW, true, extra), '((Name,like,mug)~or(Phone,like,mug))')
  assert.equal(filtersWhere([], '(Qty,gt,2)', NOW, true, extra), '((Name,like,mug)~or(Phone,like,mug))~and(Qty,gt,2)')
})

test('a bar chart of a date field has one bar per day, in date order', () => {
  const rows = [{ At: '2026-12-15 09:00:01+00:00' }, { At: '2026-12-14 12:00:00+00:00' }, { At: '2026-12-15 09:00:02+00:00' }, { At: '' }]
  const g = chartGroups(rows, 'At', { uidt: 'DateTime' }, NOW)
  assert.deepEqual(g.map(([k, rs]) => [k, rs.length]), [['Mon 14 Dec', 1], ['Tue 15 Dec', 2], ['(empty)', 1]])
  // an element sorted newest first keeps that order
  assert.deepEqual(chartGroups(rows, 'At', { uidt: 'DateTime' }, NOW, true).map(([k]) => k), ['Tue 15 Dec', 'Mon 14 Dec', '(empty)'])
  // other fields group as before, in the order their values come
  assert.deepEqual(chartGroups([{ S: 'b' }, { S: 'a' }, { S: 'b' }], 'S', { uidt: 'SingleSelect' }).map(([k, rs]) => [k, rs.length]), [['b', 2], ['a', 1]])
})

test('a tile’s filter that a list’s own filter rules out is said in words; such choices are not offered in the filters', () => {
  const fixed = [{ field: 'Status', op: 'eq', value: 'Submitting' }]
  assert.match(clashText({ field: 'Status', op: 'eq', value: 'Waiting' }, fixed), /only shows Status = Submitting.*nothing here can match Status = Waiting/)
  assert.equal(clashText({ field: 'Status', op: 'eq', value: 'Submitting' }, fixed), undefined)
  assert.equal(clashText({ field: 'Stage', op: 'eq', value: 'Waiting' }, fixed), undefined)
  assert.match(clashText({ field: 'Status', op: 'eq', value: 'Done' }, [{ field: 'Status', op: 'noneof', values: ['Done'] }]), /never shows Status = Done/)
  assert.deepEqual(openChoices(['Draft', 'Check', 'Done'], 'Stage', [{ field: 'Stage', op: 'anyof', values: ['Check', 'Done'] }, { field: 'Stage', op: 'neq', value: 'Done' }]), ['Check'])
  assert.deepEqual(openChoices(['Draft', 'Check'], 'Stage', [{ field: 'Other', op: 'eq', value: 'x' }]), ['Draft', 'Check'])
  assert.deepEqual(openChoices(['Draft', 'Check'], 'Stage', undefined), ['Draft', 'Check'])
  // a record with several choices can hold others beside the ones the list asks for: nothing is left out
  assert.deepEqual(openChoices(['Urgent', 'Fragile'], 'Tags', [{ field: 'Tags', op: 'anyof', values: ['Urgent'] }], 'multi'), ['Urgent', 'Fragile'])
})

test('an order number typed in a search is not found in dates or amounts by its digits', () => {
  assert.ok(!textHas('2026-12-03', '261203'))
  assert.ok(!textHas('2026-12-03 10:00:00+00:00', '261203'))
  assert.ok(!textHas('1,045.12', '104512'))
  assert.ok(!textHas('sat 19 dec 2026, 12:00', '192026'))
  assert.ok(textHas('order 261203', '261203'))
  assert.ok(textHas('(085) 123-4567', '0851234567'))
  // dates and amounts as other places write them
  for (const shown of ['sat, dec 19, 2026, 12:03 pm', '-€2,612.03', '2,612.03 kg', '12:30:00', 'w/c 15 dec 2025', '19.12.2026, 12:03'])
    for (const typed of ['261203', '123000', '152025', '192026', '191220']) assert.ok(!textHas(shown, typed), `${shown} / ${typed}`)
  // a note that only starts with a date, and numbers written with dots or dashes, are still phone numbers
  assert.ok(textHas('03/12/26 rang, call back on 085 123 4567', '0851234567'))
  assert.ok(textHas('2026-12-03 call 085 123 4567', '0851234567'))
  for (const stored of ['0851-23-4567', '085.1234567', '085.123.4567']) assert.ok(textHas(stored, '0851234567'), stored)
})

test('the smallest and largest of very many rows are still worked out', () => {
  const rows = Array.from({ length: 200000 }, (_, i) => ({ n: i }))
  assert.equal(aggregate(rows, 'min', 'n'), 0)
  assert.equal(aggregate(rows, 'max', 'n'), 199999)
  assert.equal(aggregate([], 'max', 'n'), 0)
})

test('a calendar asks for the entries of the weeks on screen: those that start in them, or started earlier and have not ended', () => {
  const cols = [{ title: 'Start', uidt: 'DateTime' }, { title: 'End', uidt: 'Date' }]
  const starts = { field: 'Start', op: 'gte', value: '2026-11-17', date: true }
  const f = markDateFilters([{ field: '', op: 'eq', any: [starts, { field: 'End', op: 'gte', value: '2026-11-17', date: true }] }, { field: 'Start', op: 'lte', value: '2027-01-14', date: true }], cols)
  assert.equal(filtersWhere(f, undefined, NOW), '((Start,gte,exactDate,2026-11-17)~or(End,gte,exactDate,2026-11-17))~and(Start,lt,exactDate,2027-01-15)')
})

test('a chart of every row asks only for the fields it uses', () => {
  const block = { id: 'b', type: 'bar', title: '', span: 6, config: { groupBy: 'Box', field: 'Qty', agg: 'sum', filterBar: [{ field: 'Name' }] } }
  assert.deepEqual(wideFields(block, COLS, ['Due']), ['Id', 'Name', 'Box', 'Due', 'Qty'])
  assert.equal(wideFields({ ...block, config: { ...block.config, allowFilters: true } }, COLS), undefined)
  // choosing another field to group by is a reason to read the rows again
  assert.notEqual(wideFieldsKey(block), wideFieldsKey({ ...block, config: { ...block.config, groupBy: 'Name' } }))
  assert.notEqual(wideFieldsKey(block), wideFieldsKey({ ...block, config: { ...block.config, field: undefined } }))
  assert.equal(wideFieldsKey(block), wideFieldsKey({ ...block, config: { ...block.config, limit: 5 } }))
  assert.equal(wideFields(block, [{ title: 'Id', pk: true }, { title: 'Box (old)' }, { title: 'Box' }].map((c) => (c.title === 'Box (old)' ? { ...c } : c)), ['Box (old)']), undefined)
})
