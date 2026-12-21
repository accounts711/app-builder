// "Filter code": the `where` language NocoDB expects, e.g.
//   (Status,eq,Ready)~and((Total,gt,20)~or(Item,like,mug))
// Browser copy of server/where.mjs (keep them in step). Also used to try filter code on the demo data and to check it as you type.
// Rules: conditions are (Field,operator,value); groups are wrapped in brackets and joined with ~and / ~or;
// ~not negates a bracket; mixing ~and with ~or needs brackets so there is never any doubt about the order.

export const WHERE_OPS = ['eq', 'neq', 'not', 'gt', 'ge', 'gte', 'lt', 'le', 'lte', 'like', 'nlike', 'is', 'isnot', 'in', 'btw', 'nbtw', 'allof', 'anyof', 'nallof', 'nanyof']
export const DATE_SUBS = ['today', 'tomorrow', 'yesterday', 'oneWeekAgo', 'oneWeekFromNow', 'oneMonthAgo', 'oneMonthFromNow', 'daysAgo', 'daysFromNow', 'exactDate']
const SUB_OPS = ['eq', 'neq', 'not', 'gt', 'ge', 'gte', 'lt', 'le', 'lte']

export type WhereNode =
  | { t: 'cond'; field: string; op: string; value: string; sub?: string }
  | { t: 'and' | 'or'; kids: WhereNode[] }
  | { t: 'not'; kid: WhereNode }

export class WhereError extends Error {}

export function parseWhere(src: unknown): WhereNode {
  const s = String(src ?? '').trim()
  let i = 0
  const fail = (m: string): never => { throw new WhereError(`${m} (at character ${i + 1})`) }
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++ }

  function expr(): WhereNode {
    const kids = [term()]
    let op: 'and' | 'or' | undefined
    for (;;) {
      ws()
      // Two brackets side by side, ((A)~or(B))((C)~or(D)), mean "and", as NocoDB reads them (the builder sends that form
      // when two "or" groups have no ordinary filter to go between them).
      const prev = kids[kids.length - 1]
      const side = s[i] === '(' && (prev.t === 'and' || prev.t === 'or' || (prev.t === 'not' && prev.kid.t !== 'cond'))   // only after a real group
      const m = side ? 'and' : s.startsWith('~and', i) ? 'and' : s.startsWith('~or', i) ? 'or' : undefined
      if (!m) break
      if (op && op !== m) fail('Use brackets when mixing ~and and ~or, like ((A)~or(B))~and(C)')
      op = m
      if (!side) i += m === 'and' ? 4 : 3
      kids.push(term())
    }
    return kids.length === 1 ? kids[0] : { t: op!, kids }
  }

  function term(): WhereNode {
    ws()
    let not = false
    if (s.startsWith('~not', i)) { not = true; i += 4; ws() }
    if (s[i] !== '(') fail('Expected "("')
    i++; ws()
    let node: WhereNode
    if (s[i] === '(' || s.startsWith('~not', i)) {
      node = expr(); ws()
      if (s[i] !== ')') fail('Expected ")"')
      i++
    } else node = cond()
    return not ? { t: 'not', kid: node } : node
  }

  function cond(): WhereNode {
    let depth = 0, j = i
    for (; j < s.length; j++) {
      if (s[j] === '(') depth++
      else if (s[j] === ')') { if (depth === 0) break; depth-- }
    }
    if (j >= s.length) fail('Missing a closing ")"')
    const body = s.slice(i, j)
    const a = body.indexOf(','), b = body.indexOf(',', a + 1)
    if (a < 0) fail('A condition needs three parts: (Field,operator,value)')
    const field = body.slice(0, a).trim()
    const op = (b < 0 ? body.slice(a + 1) : body.slice(a + 1, b)).trim()
    // Typed code "(Status, eq, Ready)" means Ready, not " Ready" (the builder then sends it without the space). The server
    // copy keeps values as written: it reads what the builder sends, where a leading space can be part of the value.
    let value = b < 0 ? '' : body.slice(b + 1).replace(/^\s+/, '')
    if (!field) fail('A condition is missing its field name')
    if (!WHERE_OPS.includes(op)) fail(`Unknown operator "${op}". Use one of: ${WHERE_OPS.join(', ')}`)
    if (b < 0 && op !== 'eq' && op !== 'neq') fail(`"${field},${op}" needs a value: (${field},${op},value)`)
    let sub: string | undefined
    const m = value.match(/^(today|tomorrow|yesterday|oneWeekAgo|oneWeekFromNow|oneMonthAgo|oneMonthFromNow|daysAgo|daysFromNow|exactDate)(?:,([\s\S]*))?$/)
    if (m && SUB_OPS.includes(op)) { sub = m[1]; value = m[2] ?? '' }
    i = j + 1
    return sub ? { t: 'cond', field, op, value, sub } : { t: 'cond', field, op, value }
  }

  if (!s) fail('The filter is empty')
  const node = expr()
  ws()
  if (i < s.length) fail('Unexpected text after the filter')
  return node
}

const p2 = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
/** "today", "daysAgo,3", "exactDate,2025-01-31" ... as a YYYY-MM-DD date. */
export function resolveDate(sub: string, arg: string, now = new Date()): string {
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

// ---------------------------------------- demo data: run filter code on rows ----------------------------------------
const text = (v: unknown): string => {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(text).join(',')
  if (typeof v === 'object') { const o = v as Record<string, unknown>; return String(o.title ?? o.name ?? JSON.stringify(v)) }
  return String(v)
}
const isNum = (s: string) => s.trim() !== '' && !Number.isNaN(Number(s))
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}/.test(s)
const list = (s: string) => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)

function cmp(a: string, b: string): number {
  if (isNum(a) && isNum(b)) return Number(a) - Number(b)
  if (isDay(a) && isDay(b)) { const x = a.slice(0, 10), y = b.slice(0, 10); return x < y ? -1 : x > y ? 1 : 0 }
  return a.toLowerCase().localeCompare(b.toLowerCase())
}

function condMatches(n: Extract<WhereNode, { t: 'cond' }>, row: Record<string, unknown>): boolean {
  const raw = row[n.field]
  const v = text(raw)
  const val = n.sub ? resolveDate(n.sub, n.value) : n.value
  const blank = v === '' || v === '[]' || v === '{}'
  switch (n.op) {
    case 'is': case 'isnot': {
      const w = val.trim().toLowerCase()
      const r = w === 'blank' || w === 'empty' ? blank : w === 'notblank' || w === 'notempty' ? !blank : w === 'null' ? raw == null : w === 'notnull' ? raw != null
        : w === 'true' || w === 'checked' ? (raw === true || raw === 1 || v === 'true' || v === '1') : w === 'false' || w === 'notchecked' ? !(raw === true || raw === 1 || v === 'true' || v === '1') : false
      return n.op === 'is' ? r : !r
    }
    case 'eq': return cmp(v, val) === 0 && !(blank && val !== '')
    case 'neq': case 'not': return !(cmp(v, val) === 0 && !(blank && val !== ''))
    case 'gt': return !blank && cmp(v, val) > 0
    case 'ge': case 'gte': return !blank && cmp(v, val) >= 0
    case 'lt': return !blank && cmp(v, val) < 0
    case 'le': case 'lte': return !blank && cmp(v, val) <= 0
    case 'like': return v.toLowerCase().includes(val.replace(/%/g, '').toLowerCase())
    case 'nlike': return !v.toLowerCase().includes(val.replace(/%/g, '').toLowerCase())
    case 'in': return list(val).includes(v.trim().toLowerCase())
    case 'btw': case 'nbtw': {
      const [lo, hi] = val.split(',').map((x) => x.trim())
      const r = !blank && cmp(v, lo ?? '') >= 0 && cmp(v, hi ?? '') <= 0
      return n.op === 'btw' ? r : !r
    }
    case 'allof': case 'anyof': case 'nallof': case 'nanyof': {
      const have = list(v), want = list(val)
      const all = want.every((x) => have.includes(x)), any = want.some((x) => have.includes(x))
      return n.op === 'allof' ? all : n.op === 'anyof' ? any : n.op === 'nallof' ? !all : !any
    }
  }
  return false
}

export function whereMatches(n: WhereNode, row: Record<string, unknown>): boolean {
  if (n.t === 'cond') return condMatches(n, row)
  if (n.t === 'not') return !whereMatches(n.kid, row)
  return n.t === 'and' ? n.kids.every((k) => whereMatches(k, row)) : n.kids.some((k) => whereMatches(k, row))
}

/** Every field name the filter code mentions. */
export function whereFields(n: WhereNode): string[] {
  if (n.t === 'cond') return [n.field]
  if (n.t === 'not') return whereFields(n.kid)
  return n.kids.flatMap(whereFields)
}
export const whereCount = (n: WhereNode): number => (n.t === 'cond' ? 1 : n.t === 'not' ? whereCount(n.kid) : n.kids.reduce((a, k) => a + whereCount(k), 0))

/** For the inspector: null when the code is fine (or empty), otherwise a plain message. */
export function checkWhere(src: string | undefined, known?: string[]): string | null {
  if (!src?.trim()) return null
  try {
    const tree = parseWhere(src)
    if (known?.length) {
      const set = new Set(known.map((k) => k.toLowerCase()))
      const missing = whereFields(tree).filter((f) => !set.has(f.toLowerCase()))
      if (missing.length) return `No field called “${missing[0]}” in this table.`
    }
    return null
  } catch (e) { return e instanceof WhereError ? e.message : 'Not valid filter code.' }
}
