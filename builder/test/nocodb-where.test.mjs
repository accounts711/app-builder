// Filter code as NocoDB's REST API (v1/v2) reads it. NocoDB reads `where` with a bracket matcher that rejects forms
// any normal parser accepts (see src/nocodb-where.ts). These tests pin the forms down and check, for many random filter
// lists, that what is sent is read the same way by NocoDB's rules, by the builder's own reader and by the Postgres reader.
import test from 'node:test'
import assert from 'node:assert/strict'
import { filtersWhere, filterMatches, markDateFilters } from '../src/filter-core.ts'
import { FilterCodeError, readNocoWhere, nocoWhere } from '../src/nocodb-where.ts'
import { parseWhere, whereMatches } from '../src/where.ts'
import { parseWhere as serverParse } from '../../server/where.mjs'

const reads = (s) => { try { readNocoWhere(s); return true } catch { return false } }
const NOW = new Date(2026, 11, 21)
const G = (...any) => ({ field: '', op: 'eq', any })
const S = (field, value, op = 'eq') => ({ field, op, value })

test('NocoDB reading: the forms it rejects and the ones it takes', () => {
  // known from NocoDB's source (filterHelpers_old.ts): a condition in two pairs of brackets, and two groups side by side
  assert.equal(reads('(((A,eq,1))~or((B,eq,2)))'), false)
  assert.equal(reads('((A,eq,1)~or(B,eq,2))~and((C,eq,3)~or(D,eq,4))'), false)
  assert.equal(reads('((A,eq,1))~and((B,eq,2))'), false)
  assert.equal(reads('((A,eq,1)~or(B,eq,2))~and~not(C,eq,3)'), false)
  assert.equal(reads('(A,eq,((x)'), false)
  // and what it takes
  assert.equal(reads('((A,eq,1)~or(B,eq,2))'), true)
  assert.equal(reads('((A,eq,1)~or(B,eq,2))~and(C,eq,3)'), true)
  assert.equal(reads('((A,eq,1)~or(B,eq,2))~and(X,eq,0)~and((C,eq,3)~or(D,eq,4))'), true)
  assert.equal(reads('~not(C,eq,3)~and((A,eq,1)~or(B,eq,2))'), true)
  assert.equal(reads('((T,eq,a)~or((D,gte,exactDate,2026-12-21)~and(D,lt,exactDate,2026-12-22)))'), true)
})

test('an "any of these" group with "is any of" and an emoji in a choice', () => {
  const filters = [G({ field: 'Stage', op: 'anyof', values: ['Step One | Failed 💀', 'Step Two | Failed'] }, S('Support', 'NOT ASSIGNED YET'))]
  const cols = [{ title: 'Stage', uidt: 'SingleSelect' }, { title: 'Support', uidt: 'SingleLineText' }]
  const code = filtersWhere(markDateFilters(filters, cols), undefined, NOW)
  assert.equal(code, '((Stage,in,Step One | Failed 💀,Step Two | Failed)~or(Support,eq,NOT ASSIGNED YET))')
  assert.equal(reads(code), true)
  // with another filter beside it, the group comes first and the plain filter after it
  assert.equal(filtersWhere([...filters, S('Item', 'Mug')], undefined, NOW), '((Stage,in,Step One | Failed 💀,Step Two | Failed)~or(Support,eq,NOT ASSIGNED YET))~and(Item,eq,Mug)')
})

test('choices: exact for single choices; NocoDB\'s "has any of" for multiple choice; a comma in a choice is asked for on its own', () => {
  assert.equal(filtersWhere([{ field: 'Stage', op: 'anyof', values: ['Red', 'Blue'] }]), '(Stage,in,Red,Blue)')   // "Red" never matches "Red, glazed"
  assert.equal(filtersWhere([{ field: 'Stage', op: 'noneof', values: ['Red'] }]), '(Stage,neq,Red)')
  const ch = (op, values) => filtersWhere([{ field: 'Tags', op, values, multi: true }])
  assert.equal(ch('anyof', ['a', 'b']), '(Tags,anyof,a,b)')
  assert.equal(ch('noneof', ['a', 'b']), '(Tags,nanyof,a,b)')
  assert.equal(ch('anyof', ['Red, glazed', 'b']), '((Tags,eq,Red, glazed)~or(Tags,eq,b))')
  assert.equal(ch('noneof', ['Red, glazed', 'b']), '(Tags,neq,Red, glazed)~and(Tags,neq,b)')
})

test('Postgres connections get the plain forms their reader takes, with hand-written code added as it is', () => {
  const pg = (f, code) => filtersWhere(f, code, NOW, false)
  assert.equal(pg([G(S('A', '1'), S('B', '2')), G(S('C', '3'), S('D', '4'))]), '((A,eq,1)~or(B,eq,2))~and((C,eq,3)~or(D,eq,4))')
  assert.equal(pg([{ field: 'Stage', op: 'noneof', values: ['a', 'b'] }]), '~not(Stage,in,a,b)')
  assert.equal(pg([S('Item', 'Mug')], '(Status,eq,a)~or~not(Item,eq,b)'), '((Item,eq,Mug))~and((Status,eq,a)~or~not(Item,eq,b))')
  for (const f of [[G(S('A', '1'), S('B', '2')), G(S('C', '3'), S('D', '4'))], [G({ field: 'D', op: 'eq', value: 'today', date: true }, { field: 'D', op: 'eq', value: 'tomorrow', date: true })]]) {
    assert.doesNotThrow(() => serverParse(pg(f)))
  }
  assert.equal(filtersWhere([{ field: 'Item', op: 'noneof', values: ['a', 'b'] }]), '(Item,neq,a)~and(Item,neq,b)')
})

test('filters plus hand-written code are joined so NocoDB reads them; code alone that NocoDB reads goes as it is', () => {
  assert.equal(filtersWhere([S('Item', 'Mug')], '(Support,eq,x)'), '(Item,eq,Mug)~and(Support,eq,x)')
  assert.equal(filtersWhere([S('Item', 'Mug')], '(Support,eq,x)~or(Qty,gt,2)'), '((Support,eq,x)~or(Qty,gt,2))~and(Item,eq,Mug)')
  assert.equal(filtersWhere([], '(Status,eq,Ready)~and(Qty,gt,2)'), '(Status,eq,Ready)~and(Qty,gt,2)')
  // code NocoDB would reject on its own is written again in a form it reads
  assert.equal(filtersWhere([], '((Status,eq,Ready)~or(Status,eq,Firing))~and~not(Item,like,mug)'), '~not(Item,like,mug)~and((Status,eq,Ready)~or(Status,eq,Firing))')
})

test('what can\'t be sent is refused with the code, never sent to mean something else', () => {
  const refused = (filters, code) => { try { filtersWhere(filters, code, NOW); return undefined } catch (e) { assert.ok(e instanceof FilterCodeError, e.message); return e } }
  assert.ok(refused([S('Item', '((x')]).where.includes('((x'))
  assert.ok(refused([S('Item', 'a~or(b')]))
  assert.equal(refused([S('Item', 'Pot (large)'), S('Qty', '1', 'gt')]), undefined)   // brackets in a value are fine on their own…
  assert.ok(refused([G(S('Item', 'Pot (large)'), S('Support', 'x')), S('Qty', '1', 'gt')]))   // …but inside a group the ")" moves NocoDB's brackets
  assert.equal(filtersWhere([G(S('Item', 'Pot (large)'), S('Support', 'x'))]), '(Item,eq,Pot (large))~or(Support,eq,x)')   // a lone "or" can go without its bracket
  // two "or" groups with nothing to put between them sit side by side, which NocoDB (and both readers here) take as "and"
  const two = filtersWhere([G(S('A', '1'), S('B', '2')), G(S('C', '3'), S('D', '4'))])
  assert.equal(two, '((A,eq,1)~or(B,eq,2))((C,eq,3)~or(D,eq,4))')
  assert.equal(reads(two), true)
  assert.deepEqual(parseWhere(two), serverParse(two))
  assert.equal(parseWhere(two).t, 'and')
  // only after a real group: a missing "~and" after a single condition is still a mistake
  assert.throws(() => parseWhere('(A,eq,1)(B,eq,2)'))
  assert.throws(() => parseWhere('~not(A,eq,1)(B,eq,2)'))
  assert.throws(() => serverParse('~not(A,eq,1)(B,eq,2)'))
  // the server keeps a value's leading space (a builder filter on " Celadon" means that), typed code in the browser drops it
  assert.equal(serverParse('(Glaze,eq, Celadon)').value, ' Celadon')
  assert.equal(parseWhere('(Glaze, eq, Celadon)').value, 'Celadon')
  // with one ordinary filter they go
  assert.equal(filtersWhere([G(S('A', '1'), S('B', '2')), G(S('C', '3'), S('D', '4')), S('E', '5')]), '((A,eq,1)~or(B,eq,2))~and(E,eq,5)~and((C,eq,3)~or(D,eq,4))')
  // "none of" can't be an "or" choice in NocoDB
  assert.ok(refused([], '(A,eq,1)~or~not(B,eq,2)'))   // NocoDB would read it as "A and not B"
  // code this builder can't read is sent alone as it is, but never glued to filters (an "or" in it could reach past them)
  assert.equal(filtersWhere([], '(Notes,blank)~or(Status,eq,x)'), '(Notes,blank)~or(Status,eq,x)')
  assert.ok(refused([S('Total', '1', 'gt')], '(Notes,blank)~or(Status,eq,x)'))
  // spaces after the commas: rewritten without them, so the value is "Ready", not " Ready"
  assert.equal(filtersWhere([], '(Status, eq, Ready)'), '(Status,eq,Ready)')
})

// ---------------------------------------------- random filter lists ----------------------------------------------

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) }
const FIELDS = ['Item', 'Status', 'Qty', 'Due']
const WORDS = ['a', 'b', 'Mug', 'x y', 'Pot (large)', 'R&D', '💀', 'A | B', 'z~z', 'Red, glazed']
function randFilter(r, depth = 0) {
  const pick = (a) => a[Math.floor(r() * a.length)]
  if (depth === 0 && r() < 0.25) return G(...Array.from({ length: 1 + Math.floor(r() * 3) }, () => randFilter(r, 1)))
  const field = pick(FIELDS)
  if (field === 'Due') return { field, op: pick(['eq', 'neq', 'lt', 'gte', 'within']), value: pick(['today', 'days_ago:3', 'past_7', 'this_week', '2026-12-24']), date: true }
  const op = pick(['eq', 'neq', 'gt', 'blank', 'notblank', 'anyof', 'noneof', 'like'])
  if (op === 'anyof' || op === 'noneof') return { field, op, values: Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(WORDS)), multi: field === 'Status' || undefined }
  if (op === 'gt') return { field: 'Qty', op, value: String(Math.floor(r() * 5)) }
  return { field, op, value: pick(WORDS) }
}
function randRow(r) {
  const pick = (a) => a[Math.floor(r() * a.length)]
  const day = new Date(2026, 11, 10 + Math.floor(r() * 20))
  return { Item: r() < 0.15 ? null : pick(WORDS), Status: r() < 0.15 ? null : pick(WORDS), Qty: Math.floor(r() * 6), Due: r() < 0.15 ? null : `${day.getFullYear()}-12-${String(day.getDate()).padStart(2, '0')}` }
}

test('random filter lists: sent only when NocoDB, the builder and Postgres all read them as meant', () => {
  const r = rng(20261221)
  let sent = 0, refused = 0
  for (let i = 0; i < 4000; i++) {
    const filters = Array.from({ length: 1 + Math.floor(r() * 4) }, () => randFilter(r))
    // "like" and a value holding a comma are compared a little differently by the demo rows; leave those out of the row check
    let code
    try { code = filtersWhere(filters, undefined, NOW) } catch (e) { assert.ok(e instanceof FilterCodeError, e.stack); refused++; continue }
    if (!code) continue
    sent++
    assert.equal(reads(code), true, code)
    assert.doesNotThrow(() => serverParse(code), code)            // Postgres connections
    const tree = parseWhere(code)                                 // the builder's own reader
    const plain = !JSON.stringify(filters).match(/"like"|Red, glazed|multi/)
    if (!plain) continue
    for (let k = 0; k < 12; k++) {
      const row = randRow(r)
      const want = filters.every((f) => filterMatches(row, f, NOW))
      assert.equal(whereMatches(tree, row, NOW), want, `${code}\n${JSON.stringify(row)}`)
    }
  }
  assert.ok(sent > 3000, `sent ${sent}`)
  assert.ok(refused < 400, `refused ${refused}`)
})

test('"not" is moved onto single conditions: NocoDB reads "not" before a group differently from version 2026.09.1', () => {
  assert.equal(filtersWhere([], '~not((A,eq,1)~or(B,eq,2))~and(C,eq,3)'), '~not(A,eq,1)~and~not(B,eq,2)~and(C,eq,3)')
  // not (A and B) is "not A or not B", which NocoDB can't take: refused in plain words rather than sent to mean something else
  assert.throws(() => filtersWhere([S('C', '3')], '~not((A,eq,1)~and(B,eq,2))'), FilterCodeError)
})

test('nocoWhere refuses a tree NocoDB would read differently', () => {
  const or = (value) => ({ t: 'or', kids: [{ t: 'cond', field: 'A', op: 'eq', value }, { t: 'cond', field: 'B', op: 'eq', value: '1' }] })
  assert.equal(nocoWhere(or('x))')), '(A,eq,x)))~or(B,eq,1)')   // read right without the outer bracket, so sent that way
  assert.throws(() => nocoWhere(or('a~or(b')), FilterCodeError)
  assert.throws(() => nocoWhere({ t: 'and', kids: [or('((x'), { t: 'cond', field: 'C', op: 'eq', value: '1' }] }), FilterCodeError)
})
