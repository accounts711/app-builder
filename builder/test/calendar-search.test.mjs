import test from 'node:test'
import assert from 'node:assert/strict'
import { inOrder, rowHit, searchedFields, searchTries, usualFields, withFound, wordsOf } from '../src/calendar-search-core.ts'
import { whereMatches } from '../src/where.ts'
import { normalizeBlock } from '../src/normalize-core.ts'
import { layoutProblems } from '../../server/layout-check.mjs'

const cols = [
  { title: 'Id', uidt: 'ID', pk: true }, { title: 'Customer', uidt: 'SingleLineText' }, { title: 'Item', uidt: 'SingleLineText' },
  { title: 'Mobile', uidt: 'SingleLineText' }, { title: 'Booking No', uidt: 'Number' }, { title: 'Contact', uidt: 'Email' },
  { title: 'Private note', uidt: 'LongText' }, { title: 'Starts', uidt: 'DateTime' }, { title: 'Stage', uidt: 'SingleSelect' },
]
const src = { titleTemplate: '{Customer} · {Item}', detailFields: ['Stage'] }
const names = (s, c = cols) => searchedFields(s, c).map((x) => x.title)
const row = { Id: 7, Customer: 'Seán Murphy', Item: 'Blue mug', Mobile: '+353 85 123 4567', 'Booking No': 10412, Contact: 'sean@example.com', 'Private note': 'gift', Starts: '2026-12-19T12:00:00Z', Stage: 'Ready' }
const hit = (...texts) => rowHit(row, searchedFields(src, cols), 'Seán Murphy · Blue mug', texts)

test('phones, emails and booking numbers are searched until fields are ticked by hand', () => {
  assert.deepEqual(usualFields(cols), ['Mobile', 'Booking No', 'Contact'])
  assert.deepEqual(names(src), ['Customer', 'Item', 'Mobile', 'Booking No', 'Contact', 'Stage'])
  assert.deepEqual(names({ ...src, searchFields: [] }), ['Customer', 'Item', 'Stage'])
  assert.deepEqual(names({ ...src, searchFields: ['Private note', 'Gone'] }), ['Customer', 'Item', 'Private note', 'Stage'])
  assert.deepEqual(names({ searchFields: [] }), ['Customer'])   // no title chosen: the first text field, as the entry shows
  assert.deepEqual(usualFields([{ title: 'Border colour', uidt: 'SingleLineText' }, { title: 'Preference', uidt: 'SingleLineText' }, { title: 'Hotel', uidt: 'SingleLineText' }]), [])
})

test('every word must be somewhere in the entry; phones and lists of numbers stay whole', () => {
  assert.deepEqual(wordsOf('  sean   blue · mug '), ['sean', 'blue', 'mug'])
  assert.deepEqual(wordsOf('085 123 4567'), ['085 123 4567'])
  assert.deepEqual(wordsOf('10412, 10413'), ['10412, 10413'])
  assert.deepEqual(wordsOf('  '), [])
  for (const t of ['sean mug', 'MUG murphy', 'Seán Murphy · Blue', '085 123 4567', '0851234567', '#10412', '10412, 99', 'sean@example', 'ready']) assert.equal(hit(t), true, t)
  for (const t of ['sean bowl', 'gift', '99999', '086 123 4567', '--']) assert.equal(hit(t), false, t)
})

test('the calendar’s own box and the page’s box both count', () => {
  assert.equal(hit('sean', 'mug'), true)
  assert.equal(hit('sean', 'bowl'), false)
  assert.equal(hit('', '  '), true)
})

test('the database is asked for every word, and never for less than the entry check lets through', () => {
  const look = searchedFields(src, cols)
  for (const t of ['sean mug', 'murphy', '085 123 4567', '10412', 'ready']) {
    const tries = searchTries([t], look)
    assert.ok(tries.length, t)
    assert.equal(whereMatches(tries[0], row), true, t)
  }
  assert.equal(whereMatches(searchTries(['murphy bowl'], look)[0], row), false)
  assert.equal(whereMatches(searchTries(['murphy', 'bowl'], look)[0], row), false)
  // the second try leaves out what the database works out itself
  const f = [{ title: 'Name', uidt: 'SingleLineText' }, { title: 'Full', uidt: 'Formula' }]
  const [a, b] = searchTries(['kiln'], f).map((x) => JSON.stringify(x))
  assert.ok(a.includes('Full') && !b.includes('Full') && b.includes('Name'))
  assert.deepEqual(searchTries(['kiln'], [{ title: 'Day', uidt: 'Date' }]), [])
  assert.deepEqual(searchTries(['', '--'], look), [])
})

test('finds from other months join the ones on screen, each record once', () => {
  const near = [{ Id: 1, n: 'fresh' }], far = [{ Id: '1', n: 'old' }, { Id: 2 }]
  assert.deepEqual(withFound(near, far, 'Id'), [{ Id: 1, n: 'fresh' }, { Id: 2 }])
  assert.equal(withFound(near, [], 'Id'), near)
  assert.equal(withFound(near, far, undefined), near)
  assert.equal(withFound([], far, undefined), far)
})

test('what is still to come first, the soonest on top, then the latest of what is over', () => {
  const d = (n) => new Date(2026, 11, n), e = (id, a, b = a) => ({ id, start: d(a), lastDay: d(b) })
  const { next, past } = inOrder([e('a', 1), e('b', 30), e('c', 20), e('d', 10, 18), e('e', 12)], d(18))
  assert.deepEqual(next.map((x) => x.id), ['d', 'c', 'b'])
  assert.deepEqual(past.map((x) => x.id), ['e', 'a'])
})

test('a damaged list of fields to search is dropped when drawn and refused when saved', () => {
  const s = { id: 's', label: 'S', fill: { mode: 'fixed' }, border: { mode: 'none' }, text: { mode: 'auto' }, searchFields: 'Mobile' }
  const block = { id: 'b', type: 'calendar', title: 'Cal', span: 12, config: { calendar: { sources: [s], search: true } } }
  const out = normalizeBlock(block)
  assert.equal(out.config.calendar.sources[0].searchFields, undefined)
  assert.equal(out.config.calendar.search, true)
  const layout = (b) => ({ pages: [{ id: 'p', name: 'P', blocks: [b] }] })
  assert.match(layoutProblems(layout(block)).join(' '), /calendar\.sources\[0\]\.searchFields/)
  block.config.calendar.sources = [{ ...s, searchFields: ['Mobile'] }]
  assert.deepEqual(layoutProblems(layout(block)), [])
})
