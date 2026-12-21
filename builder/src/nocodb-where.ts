// Filter code written the way NocoDB's REST API (v1/v2) actually reads it, and checked by reading it back the same way.
//
// NocoDB reads `where` with a simple bracket matcher, not a full grammar. It looks for the first "((" (or "(~"), takes it to
// the matching "))", and reads the text before it, inside it and after it on their own. That has sharp edges:
//  - A condition must never get an extra pair of brackets: ((A))~or((B)) is "Invalid filter format.". A group is written
//    once: ((A)~or(B)).
//  - Two groups straight after each other fail: ((A)~or(B))~and((C)~or(D)). The text between them ("~and") is read as a
//    condition. An ordinary condition between them is fine: ((A)~or(B))~and(X)~and((C)~or(D)).
//  - "~not" in front of a condition means "and not"; it has no place in an "or" list after its first item.
//  - There is no escaping. A value holding "((", "(~", "~or(", "~and(", "~not(", or a ")" that meets another ")", moves the
//    brackets, and a comma splits an "in" / "anyof" list.
// So the code is written from a tree in a safe order, then read back with the same rules NocoDB uses (readNocoWhere) and
// compared with what was meant. If NocoDB would read something else, a plain error is raised instead of sending it.
// Pure: no imports at run time, so tests load it directly. (Postgres connections read the same code with server/where.mjs,
// which accepts all of this too.)
import type { WhereNode } from './where.ts'

/** A filter that cannot be sent to NocoDB as written; `where` is the code it would have been, for the editor. */
export class FilterCodeError extends Error {
  where?: string
  constructor(message: string, where?: string) { super(message); this.name = 'FilterCodeError'; this.where = where }
}

type Cond = Extract<WhereNode, { t: 'cond' }>

const condText = (c: Cond) => `(${c.field},${c.op}${c.sub ? ',' + c.sub : ''}${c.value !== '' ? ',' + c.value : c.sub ? '' : ','})`

/**
 * The same tree with nested "and in and" / "or in or" flattened, one-item lists unwrapped and every "not" moved onto single
 * conditions (not (A or B) = not A and not B). NocoDB reads "not" in front of a whole group differently before and after
 * version 2026.09.1, so it is never sent that way.
 */
export function simplify(n: WhereNode): WhereNode {
  if (n.t === 'cond') return n
  if (n.t === 'not') {
    const k = simplify(n.kid)
    if (k.t === 'cond') return { t: 'not', kid: k }
    if (k.t === 'not') return k.kid
    return simplify({ t: k.t === 'and' ? 'or' : 'and', kids: k.kids.map((x): WhereNode => ({ t: 'not', kid: x })) })
  }
  const kids: WhereNode[] = []
  for (const k of n.kids.map(simplify)) (k.t === n.t ? kids.push(...k.kids) : kids.push(k))
  return kids.length === 1 ? kids[0] : { t: n.t, kids }
}

type Item = { kind: 'c' | 'n' | 'g'; text: string }

function list(n: Extract<WhereNode, { t: 'and' | 'or' }>): string {
  const conds: Item[] = [], groups: Item[] = []
  for (const k of n.kids) {
    if (k.t === 'cond') conds.push({ kind: 'c', text: condText(k) })
    else if (k.t === 'not' && k.kid.t === 'cond') {
      if (n.t === 'or') throw new FilterCodeError('“is not” / “none of” can’t be one of several “or” choices in NocoDB. Turn it round (for example “is any of” the other choices), or move it out of the “or” group.')
      conds.push({ kind: 'n', text: condText(k.kid) })
    } else if (k.t === 'not') throw new FilterCodeError('“not” in front of a group can’t be sent to NocoDB.')   // simplify() never leaves one
    else groups.push({ kind: 'g', text: `(${list(k)})` })
  }
  // Groups may not touch with "~and" / "~or" between them: an ordinary condition goes between any two of them. In an "and"
  // list, groups left over sit side by side with nothing between, ((A)~or(B))((C)~or(D)), which NocoDB reads as "and" (every
  // version; a group starting "(~" must come after the others). "Not" conditions go first: after a group NocoDB needs "~not("
  // but the Postgres reader (server/where.mjs) needs "~and~not(", and at the start both read the same.
  const nots = conds.filter((c) => c.kind === 'n'), plain = conds.filter((c) => c.kind === 'c')
  if (n.t === 'or' && groups.length > plain.length + 1) throw new FilterCodeError('NocoDB can’t read this many grouped choices in one “or” list. Simplify the group.')
  groups.sort((a, b) => Number(a.text.startsWith('(~')) - Number(b.text.startsWith('(~')))
  const order: (Item & { side?: boolean })[] = [...nots]
  for (let i = 0; i < groups.length; i++) {
    order.push(i > 0 && order[order.length - 1]?.kind === 'g' ? { ...groups[i], side: true } : groups[i])
    if (plain.length && i < groups.length - 1) order.push(plain.shift()!)
  }
  order.push(...plain)
  return order.map((it, i) => {
    if (it.kind === 'n') return (i === 0 ? '~not' : '~and~not') + it.text
    return (i === 0 || it.side ? '' : `~${n.t}`) + it.text
  }).join('')
}

/** The tree as NocoDB filter code (not checked; see nocoWhere). */
export function writeNocoWhere(node: WhereNode): string {
  const n = simplify(node)
  if (n.t === 'cond') return condText(n)
  if (n.t === 'not') return '~not' + condText(n.kid as Cond)   // simplify() leaves "not" only on single conditions
  return n.t === 'or' ? `(${list(n)})` : list(n)   // an "or" on its own is kept in one bracket, so it never mixes with what NocoDB adds
}

// ------------------------------------- reading it back the way NocoDB does -------------------------------------

type Read = { group: true; op: string; kids: Read[] } | { group: false; op: string; field: string; cmp: string; value: string | undefined }

/** NocoDB's v1/v2 `where` reading, as a tree of groups and conditions each with its joining word (and / or / not / ''). */
export function readNocoWhere(str: string): Read[] {
  if (!str) return []
  let open = str.indexOf('((')
  if (open === -1) open = str.indexOf('(~')
  if (open === -1) return str === '~not' ? [] : conditions(str)
  let close = str.indexOf('))')
  for (let next = open; (next = str.substring(0, close).indexOf('((', next + 1)) !== -1;) close = str.indexOf('))', close + 1)
  if (close === -1) throw new FilterCodeError('a bracket is not closed')
  const tilde = str.lastIndexOf('~', open)
  const op = tilde !== -1 ? str.substring(tilde + 1, open) : ''
  return [...readNocoWhere(str.substring(0, open)), { group: true, op, kids: readNocoWhere(str.substring(open + 1, close + 1)) }, ...readNocoWhere(str.substring(close + 2))]
}

function conditions(str: string): Read[] {
  return str.split(/(?=~(?:or(?:not)?|and(?:not)?|not)\()/).map((s) => {
    const m = s.match(/(?:~(and|or|not))?\((.*?),(\w+),(.*)\)/) ?? s.match(/(?:~(and|or|not))?\((.*?),(\w+)\)/)
    if (!m || !m[2]) throw new FilterCodeError(`“${s.slice(0, 40)}” is not a condition`)
    return { group: false as const, op: m[1] ?? '', field: m[2], cmp: m[3], value: m[4] }
  })
}

/** What a read-back list means, as the same kind of tree as the one written (siblings must all join the same way). */
function meaning(items: Read[]): WhereNode {
  const nodes = items.map((it): WhereNode => {
    if (it.group && it.op === 'not') throw new FilterCodeError('“not” in front of a group means different things in different NocoDB versions')
    const n: WhereNode = it.group ? meaning(it.kids) : { t: 'cond', field: it.field, op: it.cmp, value: it.value ?? '' }
    return it.op === 'not' ? { t: 'not', kid: n } : n
  })
  if (nodes.length === 1) return nodes[0]
  const joins = new Set(items.slice(1).map((it) => (it.op === 'not' ? 'and' : it.op || 'and')))
  if (joins.size !== 1) throw new FilterCodeError('“and” and “or” are mixed in one list')
  return { t: [...joins][0] as 'and' | 'or', kids: nodes }
}

/** A tree as one comparable string: the order of "and" / "or" items does not matter. */
function key(n: WhereNode): string {
  if (n.t === 'cond') return `(${n.field}|${n.op}|${n.sub ? n.sub + (n.value !== '' ? ',' + n.value : '') : n.value})`
  if (n.t === 'not') return `!${key(n.kid)}`
  return `${n.t}[${n.kids.map(key).sort().join(' ')}]`
}

/**
 * The tree as NocoDB filter code that NocoDB is known to read the same way. Throws FilterCodeError (with the code) when the
 * filters can't be written so, e.g. two "or" groups with nothing between them, or a value that moves NocoDB's brackets.
 */
export function nocoWhere(node: WhereNode): string {
  const n = simplify(node)
  // A lone "or" is sent in one bracket; if a value's ")" would upset that, without it (NocoDB keeps the filter code in a
  // group of its own, apart from a view's filters, either way).
  if (n.t === 'or' && nocoProblem(writeNocoWhere(n), n)) { const bare = list(n); if (!nocoProblem(bare, n)) return bare }
  const code = writeNocoWhere(n)
  let back: WhereNode
  try { back = simplify(meaning(readNocoWhere(code))) } catch (e) {
    throw new FilterCodeError(`NocoDB would not read this filter correctly (${(e as Error).message}). Values with brackets or “~” can upset it.`, code)
  }
  if (key(back) !== key(n)) throw new FilterCodeError('NocoDB would read this filter differently from what is set, so it was not sent. A value with brackets, “~” or commas can cause this.', code)
  return code
}

/** Is this hand-written code read by NocoDB as it is? (Undefined = yes.) */
export function nocoProblem(code: string, meant: WhereNode): string | undefined {
  try {
    const back = simplify(meaning(readNocoWhere(code)))
    return key(back) === key(simplify(meant)) ? undefined : 'NocoDB would read this code differently'
  } catch (e) { return (e as Error).message }
}
