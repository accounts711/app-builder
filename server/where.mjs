// "Filter code": the `where` language NocoDB expects, e.g.
//   (Status,eq,Ready)~and((Total,gt,20)~or(Item,like,mug))
// This is the Postgres side of it (the browser has the same parser in builder/src/where.ts; keep them in step).
// Rules: conditions are (Field,operator,value); groups are wrapped in brackets and joined with ~and / ~or;
// ~not negates a bracket; mixing ~and with ~or needs brackets so there is never any doubt about the order.

export const WHERE_OPS = ['eq', 'neq', 'not', 'gt', 'ge', 'gte', 'lt', 'le', 'lte', 'like', 'nlike', 'is', 'isnot', 'in', 'btw', 'nbtw', 'allof', 'anyof', 'nallof', 'nanyof']
export const DATE_SUBS = ['today', 'tomorrow', 'yesterday', 'oneWeekAgo', 'oneWeekFromNow', 'oneMonthAgo', 'oneMonthFromNow', 'daysAgo', 'daysFromNow', 'exactDate']
const SUB_OPS = ['eq', 'neq', 'not', 'gt', 'ge', 'gte', 'lt', 'le', 'lte']

const WORDS = ['blank', 'notblank', 'null', 'notnull', 'empty', 'notempty', 'checked', 'notchecked']

export class WhereError extends Error {}

/** `noco`: read exactly as NocoDB does. Its words may stand alone, (Field,blank); a space that it does not take is an error; and conditions side by side come back as they
 * stand ('row', with what joins each to the one before), as ~and then goes before ~or, like in SQL. */
export function parseWhere(src, noco) {
  const s = String(src ?? '').trim()
  let i = 0
  const fail = (m) => { throw new WhereError(`${m} (at character ${i + 1})`) }
  const ws = () => { while (!noco && i < s.length && /\s/.test(s[i])) i++ }

  function expr() {
    const kids = [term()], joins = []
    let op
    for (;;) {
      ws()
      // Two brackets side by side, ((A)~or(B))((C)~or(D)), mean "and", as NocoDB reads them (the builder sends that form
      // when two "or" groups have no ordinary filter to go between them).
      const prev = kids[kids.length - 1]
      const side = s[i] === '(' && (prev.t === 'and' || prev.t === 'or' || (prev.t === 'not' && prev.kid.t !== 'cond'))   // only after a real group
      const m = side ? 'and' : s.startsWith('~and', i) ? 'and' : s.startsWith('~or', i) ? 'or' : undefined
      if (!m) break
      if (op && op !== m && !noco) fail('Use brackets when mixing ~and and ~or, like ((A)~or(B))~and(C)')
      op = m
      if (!side) i += m === 'and' ? 4 : 3
      joins.push(s.startsWith('~not', i) ? 'and' : m) // (NocoDB reads ~or~not as ~and~not)
      kids.push(term())
    }
    if (noco && kids.length > 1) return { t: 'row', kids, joins }
    return kids.length === 1 ? kids[0] : { t: op, kids }
  }

  function term() {
    ws()
    let not = false
    if (s.startsWith('~not', i)) { not = true; i += 4; ws() }
    if (s[i] !== '(') fail('Expected "("')
    i++; ws()
    let node
    if (s[i] === '(' || s.startsWith('~not', i)) {
      node = expr(); ws()
      if (s[i] !== ')') fail('Expected ")"')
      i++
    } else node = cond()
    return not ? { t: 'not', kid: node } : node
  }

  function cond() {
    let depth = 0, j = i
    for (; j < s.length; j++) {
      if (s[j] === '(') depth++
      else if (s[j] === ')') { if (depth === 0) break; depth-- }
    }
    if (j >= s.length) fail('Missing a closing ")"')
    const body = s.slice(i, j)
    const a = body.indexOf(','), b = body.indexOf(',', a + 1)
    if (a < 0) fail('A condition needs three parts: (Field,operator,value)')
    if (noco && (/\n/.test(body) || /^\s|\s$/.test(body.slice(0, a)))) fail('NocoDB does not read this')
    const field = body.slice(0, a).trim()
    const op = noco ? (b < 0 ? body.slice(a + 1) : body.slice(a + 1, b)) : (b < 0 ? body.slice(a + 1) : body.slice(a + 1, b)).trim()
    let value = b < 0 ? '' : body.slice(b + 1)   // kept as written (the browser copy drops spaces after the comma in typed code)
    if (!field) fail('A condition is missing its field name')
    if (noco && (WORDS.includes(op) || op === 'isWithin' || b < 0)) {
      if (!WORDS.includes(op) && op !== 'isWithin' && !WHERE_OPS.includes(op)) fail(`Unknown operator "${op}"`)
      const w = op === 'isWithin' && value.match(/^(\w*)(?:,([\s\S]*))?$/)
      i = j + 1
      return w ? { t: 'cond', field, op, value: w[2] ?? '', sub: w[1] || undefined } : { t: 'cond', field, op, value, bare: b < 0 }
    }
    if (!WHERE_OPS.includes(op)) fail(`Unknown operator "${op}". Use one of: ${WHERE_OPS.join(', ')}`)
    if (b < 0 && op !== 'eq' && op !== 'neq') fail(`"${field},${op}" needs a value: (${field},${op},value)`)
    let sub
    const m = value.match(/^(today|tomorrow|yesterday|oneWeekAgo|oneWeekFromNow|oneMonthAgo|oneMonthFromNow|daysAgo|daysFromNow|exactDate)(?:,([\s\S]*))?$/)
    if (m && SUB_OPS.includes(op)) { sub = m[1]; value = m[2] ?? '' }
    i = j + 1
    return sub ? { t: 'cond', field, op, value, sub } : { t: 'cond', field, op, value }
  }

  if (!s) fail('The filter is empty')
  if (noco && /\)\)~(and|or)(\(\(|~not)|\(~not/.test(s)) fail('NocoDB does not read groups joined like this') // (it takes them side by side: ((A)~or(B))((C)~or(D)))
  const node = expr()
  ws()
  if (i < s.length) fail('Unexpected text after the filter')
  return node
}

const p2 = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
/** "today", "daysAgo,3", "exactDate,2025-01-31" ... as a YYYY-MM-DD date. */
export function resolveDate(sub, arg, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  switch (sub) {
    case 'today': return ymd(d)
    case 'tomorrow': d.setDate(d.getDate() + 1); return ymd(d)
    case 'yesterday': d.setDate(d.getDate() - 1); return ymd(d)
    case 'oneWeekAgo': d.setDate(d.getDate() - 7); return ymd(d)
    case 'oneWeekFromNow': d.setDate(d.getDate() + 7); return ymd(d)
    case 'oneMonthAgo': d.setMonth(d.getMonth() - 1); return ymd(d)
    case 'oneMonthFromNow': d.setMonth(d.getMonth() + 1); return ymd(d)
    case 'daysAgo': d.setDate(d.getDate() - (Number(arg) || 0)); return ymd(d)
    case 'daysFromNow': d.setDate(d.getDate() + (Number(arg) || 0)); return ymd(d)
    case 'exactDate': return String(arg ?? '').trim().slice(0, 10)
  }
  return String(arg ?? '')
}
