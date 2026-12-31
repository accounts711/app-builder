// The calculation side of "Super sum": a small, safe formula language (no eval), figures worked out from rows,
// and number formatting. No React and no relative runtime imports, so it can be tested straight in Node.
import type { SSFigure, SSNode, SSTerm, SuperSumConfig } from './types'

type Row = Record<string, unknown>

export class FormulaError extends Error {
  pos?: number
  constructor(message: string, pos?: number) { super(message); this.pos = pos }
}

// ---------------------------------------- tokens ----------------------------------------
interface Tok { k: 'num' | 'id' | 'op' | 'end'; v: string; pos: number; quoted?: boolean }

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    const num = src.slice(i).match(/^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/)
    if (num) { out.push({ k: 'num', v: num[0], pos: i }); i += num[0].length; continue }
    const id = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/)
    if (id) { out.push({ k: 'id', v: id[0], pos: i }); i += id[0].length; continue }
    if (ch === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) throw new FormulaError('A “[” is missing its closing “]”', i)
      const name = src.slice(i + 1, j).trim()
      if (!name) throw new FormulaError('Empty [ ]', i)
      out.push({ k: 'id', v: name, pos: i, quoted: true }); i = j + 1; continue
    }
    const two = src.slice(i, i + 2)
    if (['<=', '>=', '==', '!=', '<>', '&&', '||'].includes(two)) { out.push({ k: 'op', v: two, pos: i }); i += 2; continue }
    if ('+-*/%^<>=!(),'.includes(ch)) { out.push({ k: 'op', v: ch, pos: i }); i++; continue }
    throw new FormulaError(`Unexpected “${ch}”`, i)
  }
  out.push({ k: 'end', v: '', pos: src.length })
  return out
}

// ---------------------------------------- parser ----------------------------------------
export type Ast =
  | { t: 'num'; v: number }
  | { t: 'var'; name: string }
  | { t: 'un'; op: '-' | '!'; a: Ast }
  | { t: 'bin'; op: string; a: Ast; b: Ast }
  | { t: 'call'; fn: string; args: Ast[] }

/** name -> [fewest, most] values it takes */
const FUNCS: Record<string, [number, number]> = {
  abs: [1, 1], round: [1, 2], floor: [1, 1], ceil: [1, 1], sqrt: [1, 1], pow: [2, 2], sign: [1, 1],
  min: [1, 99], max: [1, 99], if: [3, 3], coalesce: [1, 99], div: [2, 3], pct: [2, 2], clamp: [3, 3],
}
export const FUNCTION_HELP: { name: string; help: string }[] = [
  { name: 'if(test, then, else)', help: 'if(margin < 20, 0, margin)' },
  { name: 'div(a, b, fallback)', help: 'a ÷ b, or the fallback (default: nothing) when b is 0' },
  { name: 'pct(a, b)', help: 'a as a percentage of b: pct(collected, orders)' },
  { name: 'coalesce(a, b, …)', help: 'the first one that has a value' },
  { name: 'round(x, places)', help: 'round(income / orders, 2)' },
  { name: 'min / max(a, b, …)', help: 'smallest / largest' },
  { name: 'abs, floor, ceil, sqrt, pow, sign, clamp', help: 'clamp(x, 0, 100)' },
]
const WORD_OPS: Record<string, string> = { and: '&&', or: '||', not: '!' }

export function parse(src: string): Ast {
  const toks = tokenize(src)
  let p = 0
  const peek = () => toks[p]
  const isOp = (v: string) => peek().k === 'op' && peek().v === v
  const isWord = (w: string) => peek().k === 'id' && !peek().quoted && peek().v.toLowerCase() === w
  const need = (v: string, why: string) => { if (!isOp(v)) throw new FormulaError(why, peek().pos); p++ }

  function or(): Ast { let a = and(); while (isOp('||') || isWord('or')) { p++; a = { t: 'bin', op: '||', a, b: and() } } return a }
  function and(): Ast { let a = eq(); while (isOp('&&') || isWord('and')) { p++; a = { t: 'bin', op: '&&', a, b: eq() } } return a }
  function eq(): Ast {
    let a = rel()
    while (['==', '=', '!=', '<>'].some(isOp)) { const op = toks[p++].v; a = { t: 'bin', op: op === '=' ? '==' : op === '<>' ? '!=' : op, a, b: rel() } }
    return a
  }
  function rel(): Ast {
    let a = add()
    while (['<', '>', '<=', '>='].some(isOp)) { const op = toks[p++].v; a = { t: 'bin', op, a, b: add() } }
    return a
  }
  function add(): Ast { let a = mul(); while (isOp('+') || isOp('-')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: mul() } } return a }
  function mul(): Ast { let a = unary(); while (isOp('*') || isOp('/') || isOp('%')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: unary() } } return a }
  function unary(): Ast {
    if (isOp('-')) { p++; return { t: 'un', op: '-', a: unary() } }
    if (isOp('+')) { p++; return unary() }
    if (isOp('!') || isWord('not')) { p++; return { t: 'un', op: '!', a: unary() } }
    return power()
  }
  function power(): Ast { const a = primary(); if (isOp('^')) { p++; return { t: 'bin', op: '^', a, b: unary() } } return a }
  function primary(): Ast {
    const t = peek()
    if (t.k === 'num') { p++; return { t: 'num', v: Number(t.v) } }
    if (t.k === 'id') {
      p++
      if (!t.quoted && toks[p].k === 'op' && toks[p].v === '(') {
        const fn = t.v.toLowerCase()
        const spec = FUNCS[fn]
        if (!spec) throw new FormulaError(`There is no function called “${t.v}”. Try ${Object.keys(FUNCS).join(', ')}`, t.pos)
        p++
        const args: Ast[] = []
        if (!isOp(')')) { for (;;) { args.push(or()); if (isOp(',')) { p++; continue } break } }
        need(')', `“${t.v}(” is missing its closing “)”`)
        if (args.length < spec[0] || args.length > spec[1]) throw new FormulaError(`${fn}() takes ${spec[0] === spec[1] ? spec[0] : `${spec[0]} to ${spec[1] === 99 ? 'any number of' : spec[1]}`} value${spec[1] === 1 ? '' : 's'}, not ${args.length}`, t.pos)
        return { t: 'call', fn, args }
      }
      if (!t.quoted && WORD_OPS[t.v.toLowerCase()]) throw new FormulaError(`“${t.v}” is not allowed here`, t.pos)
      return { t: 'var', name: t.v }
    }
    if (isOp('(')) { p++; const a = or(); need(')', 'A “(” is missing its closing “)”'); return a }
    if (t.k === 'end') throw new FormulaError('The formula ends too soon', t.pos)
    throw new FormulaError(`Unexpected “${t.v}”`, t.pos)
  }

  if (!src.trim()) throw new FormulaError('Add something to the formula')
  const ast = or()
  if (peek().k !== 'end') throw new FormulaError(`Unexpected “${peek().v}”`, peek().pos)
  return ast
}

export function namesIn(a: Ast, into = new Set<string>()): Set<string> {
  if (a.t === 'var') into.add(a.name)
  else if (a.t === 'un') namesIn(a.a, into)
  else if (a.t === 'bin') { namesIn(a.a, into); namesIn(a.b, into) }
  else if (a.t === 'call') a.args.forEach((x) => namesIn(x, into))
  return into
}

const truthy = (n: number) => !Number.isNaN(n) && n !== 0

/** Works the formula out. `vars` gives a value for a name, NaN when it has no value yet, or undefined when there is no such name. */
export function evaluate(a: Ast, vars: (name: string) => number | undefined): number {
  switch (a.t) {
    case 'num': return a.v
    case 'var': {
      const v = vars(a.name)
      if (v === undefined) throw new FormulaError(`There is nothing called “${a.name}”`)
      return v
    }
    case 'un': { const x = evaluate(a.a, vars); return a.op === '-' ? -x : truthy(x) ? 0 : 1 }
    case 'bin': {
      if (a.op === '&&') return truthy(evaluate(a.a, vars)) && truthy(evaluate(a.b, vars)) ? 1 : 0
      if (a.op === '||') return truthy(evaluate(a.a, vars)) || truthy(evaluate(a.b, vars)) ? 1 : 0
      const x = evaluate(a.a, vars), y = evaluate(a.b, vars)
      switch (a.op) {
        case '+': return x + y
        case '-': return x - y
        case '*': return x * y
        case '/': return y === 0 ? NaN : x / y
        case '%': return y === 0 ? NaN : x % y
        case '^': return Math.pow(x, y)
        case '<': return x < y ? 1 : 0
        case '>': return x > y ? 1 : 0
        case '<=': return x <= y ? 1 : 0
        case '>=': return x >= y ? 1 : 0
        case '==': return x === y ? 1 : 0
        case '!=': return x !== y ? 1 : 0
      }
      return NaN
    }
    case 'call': {
      if (a.fn === 'if') return truthy(evaluate(a.args[0], vars)) ? evaluate(a.args[1], vars) : evaluate(a.args[2], vars) // only the chosen side is worked out
      if (a.fn === 'coalesce') { for (const x of a.args) { const v = evaluate(x, vars); if (!Number.isNaN(v)) return v } return NaN }
      if (a.fn === 'div') { const d = evaluate(a.args[1], vars); return d === 0 || Number.isNaN(d) ? (a.args[2] ? evaluate(a.args[2], vars) : NaN) : evaluate(a.args[0], vars) / d }
      const v = a.args.map((x) => evaluate(x, vars))
      switch (a.fn) {
        case 'abs': return Math.abs(v[0])
        case 'floor': return Math.floor(v[0])
        case 'ceil': return Math.ceil(v[0])
        case 'sqrt': return v[0] < 0 ? NaN : Math.sqrt(v[0])
        case 'sign': return Math.sign(v[0])
        case 'pow': return Math.pow(v[0], v[1])
        case 'min': return v.some(Number.isNaN) ? NaN : Math.min(...v)
        case 'max': return v.some(Number.isNaN) ? NaN : Math.max(...v)
        case 'pct': return v[1] === 0 ? NaN : (v[0] / v[1]) * 100
        case 'clamp': return Math.min(Math.max(v[0], v[1]), v[2])
        case 'round': { const d = Math.max(0, Math.min(10, Math.round(v[1] ?? 0))); const f = 10 ** d; return Math.round((v[0] + Number.EPSILON) * f) / f }
      }
      return NaN
    }
  }
}

// ---------------------------------------- names ----------------------------------------
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
const RESERVED = new Set(['and', 'or', 'not'])
export const validName = (n: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !RESERVED.has(n.toLowerCase())
/** "Total income (€)" -> total_income */
export function slugName(label: string): string {
  let s = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!s || /^\d/.test(s)) s = 'figure' + (s ? '_' + s : '')
  return RESERVED.has(s) ? s + '_1' : s
}
export function uniqueName(base: string, taken: string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()))
  if (!lower.has(base.toLowerCase())) return base
  let n = 2
  while (lower.has(`${base}_${n}`.toLowerCase())) n++
  return `${base}_${n}`
}
/** Which figure a name in the formula means: exact name, then ignoring case, then by its label. */
export function findFigure(figs: SSFigure[], name: string): SSFigure | undefined {
  return figs.find((f) => f.name === name)
    ?? figs.find((f) => f.name.toLowerCase() === name.toLowerCase())
    ?? figs.find((f) => f.label && squash(f.label) === squash(name))
    ?? figs.find((f) => squash(f.name) === squash(name))
}

// ---------------------------------------- the point-and-click formula ----------------------------------------
const ident = (n: string) => (validName(n) ? n : `[${n}]`)
export function nodeToCode(n: SSNode): string {
  if (n.k === 'fig') return n.name ? ident(n.name) : '0'
  if (n.k === 'num') return Number.isFinite(n.value) ? String(n.value) : '0'
  return '(' + termsToCode(n.terms) + ')'
}
export function termsToCode(terms: SSTerm[]): string {
  return terms.map((t, i) => (i > 0 ? ` ${t.op ?? '+'} ` : '') + nodeToCode(t.node)).join('')
}
export const OP_SYMBOL: Record<string, string> = { '+': '+', '-': '−', '*': '×', '/': '÷' }

/** The formula as code, from whichever way it is being written. */
export const formulaCode = (cfg: Pick<SuperSumConfig, 'mode' | 'terms' | 'code'>): string =>
  (cfg.mode === 'code' ? cfg.code ?? '' : termsToCode(cfg.terms ?? [])).trim()

export interface Calc { value: number; error?: string; code: string }
/** The result for given figure values (keyed by figure id). value is NaN when it cannot be worked out. */
export function calc(cfg: SuperSumConfig, values: Record<string, number | undefined>): Calc {
  const code = formulaCode(cfg)
  const figs = cfg.figures ?? []
  try {
    const ast = parse(code)
    const bad = [...namesIn(ast)].find((n) => !findFigure(figs, n))
    if (bad) return { value: NaN, code, error: `There is no figure called “${bad}”` }
    const v = evaluate(ast, (name) => { const f = findFigure(figs, name); return f ? values[f.id] ?? NaN : undefined })
    return { value: Number.isFinite(v) ? v : NaN, code }
  } catch (e) {
    return { value: NaN, code, error: e instanceof FormulaError ? e.message : 'The formula could not be worked out' }
  }
}

/** For the inspector: null when fine, otherwise a plain message (including unknown figure names). */
export function checkFormula(code: string, figs: SSFigure[]): string | null {
  try {
    const bad = [...namesIn(parse(code))].find((n) => !findFigure(figs, n))
    return bad ? `There is no figure called “${bad}”. Add it under Figures, or check the spelling.` : null
  } catch (e) { return e instanceof FormulaError ? e.message : 'The formula is not valid.' }
}

// ---------------------------------------- figures ----------------------------------------
const cellStr = (v: unknown): string => {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(cellStr).join(', ')
  if (typeof v === 'object') { const o = v as Record<string, unknown>; return String(o.title ?? o.name ?? JSON.stringify(v)) }
  return String(v)
}
/** A cell as a number: 12, "12.50", "€1,200"; blanks and words are NaN (so they are skipped, not counted as 0). */
export function toNum(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v == null) return NaN
  const s = String(v).trim().replace(/[,\s€$£]/g, '')
  return s === '' ? NaN : Number(s)
}

/** Can a name in a formula mean this field? (The exact name wins, then one that differs only in capitals, then in spaces and signs.) */
export const sameName = (field: string, name: string): boolean => field === name || field.toLowerCase() === name.toLowerCase() || squash(field) === squash(name)

/** Works out one row's value for a per-row formula such as [Qty] * [Price]. */
export function rowValue(ast: Ast, row: Row): number {
  const keys = Object.keys(row)
  try {
    return evaluate(ast, (name) => {
      const key = keys.find((k) => k === name) ?? keys.find((k) => k.toLowerCase() === name.toLowerCase()) ?? keys.find((k) => squash(k) === squash(name))
      return key === undefined ? undefined : toNum(row[key])
    })
  } catch { return NaN }
}

export interface FigureResult { value: number; rows: number; used: number; truncated: boolean; error?: string }
export const FIGURE_LIMIT = 1000
export const FIGURE_LIMIT_MAX = 5000

export function figureValue(fig: SSFigure, rows: Row[]): FigureResult {
  const limit = Math.min(fig.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX)
  const base = { rows: rows.length, truncated: rows.length >= limit }
  const fail = (error: string): FigureResult => ({ ...base, value: NaN, used: 0, error })
  let nums: number[] = []
  if (fig.rowExpr?.trim()) {
    let ast: Ast
    try { ast = parse(fig.rowExpr) } catch (e) { return fail(`Per-row formula: ${(e as Error).message}`) }
    const probe = rows[0]
    if (probe) {
      try { evaluate(ast, (n) => (Object.keys(probe).some((k) => k.toLowerCase() === n.toLowerCase() || squash(k) === squash(n)) ? 0 : undefined)) }
      catch (e) { return fail(`Per-row formula: ${(e as Error).message.replace('nothing called', 'no field called')}`) }
    }
    nums = rows.map((r) => rowValue(ast, r)).filter((n) => !Number.isNaN(n))
  } else if (fig.field) {
    if (fig.agg === 'distinct') {
      const seen = new Set(rows.map((r) => cellStr(r[fig.field!]).trim().toLowerCase()).filter(Boolean))
      return { ...base, value: seen.size, used: seen.size }
    }
    if (fig.agg === 'count') {
      const n = rows.filter((r) => cellStr(r[fig.field!]).trim() !== '').length
      return { ...base, value: n, used: n }
    }
    nums = rows.map((r) => toNum(r[fig.field!])).filter((n) => !Number.isNaN(n))
  } else if (fig.agg === 'count') return { ...base, value: rows.length, used: rows.length }
  else return fail(fig.agg === 'distinct' ? 'Choose the field to count different values of' : 'Choose the field to add up')

  if (fig.agg === 'count') return { ...base, value: nums.length, used: nums.length }
  if (fig.agg === 'distinct') { const n = new Set(nums).size; return { ...base, value: n, used: n } }
  const used = nums.length
  switch (fig.agg) {
    case 'sum': return { ...base, value: nums.reduce((a, b) => a + b, 0), used }
    case 'avg': return { ...base, value: used ? nums.reduce((a, b) => a + b, 0) / used : NaN, used }
    case 'min': return { ...base, value: used ? Math.min(...nums) : NaN, used }
    case 'max': return { ...base, value: used ? Math.max(...nums) : NaN, used }
  }
  return fail('Unknown summary')
}

export const AGG_LABEL: Record<string, string> = {
  count: 'Count', sum: 'Sum', avg: 'Average', min: 'Smallest', max: 'Largest', distinct: 'Different values',
}

// ---------------------------------------- showing the result ----------------------------------------
export function formatResult(n: number, cfg: Pick<SuperSumConfig, 'format' | 'decimals' | 'prefix' | 'suffix' | 'fallback'>): string {
  if (!Number.isFinite(n)) return cfg.fallback?.trim() || '—'
  const fmt = cfg.format ?? 'number'
  const d = cfg.decimals
  let body: string
  if (fmt === 'compact') body = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: d ?? 1 }).format(Math.abs(n))
  else {
    const dec = d ?? (fmt === 'currency' ? 2 : undefined)
    body = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: dec ?? 0, maximumFractionDigits: dec ?? 2 })
  }
  const prefix = cfg.prefix ?? (fmt === 'currency' ? '€' : '')
  const suffix = (fmt === 'percent' ? '%' : '') + (cfg.suffix ?? '')
  return (n < 0 && Math.abs(n) >= 0.5 * 10 ** -(d ?? 2) ? '−' : '') + prefix + body + suffix
}

/** A colour as CSS knows it: “amber” is a word people use, but not one a browser has. */
export const colorName = (c: string): string => (/^amber$/i.test(c.trim()) ? '#f59f00' : c)
export function colorFor(n: number, cfg: Pick<SuperSumConfig, 'color' | 'colors'>): string | undefined {
  if (Number.isFinite(n)) {
    for (const r of cfg.colors ?? []) {
      const hit = r.op === 'lt' ? n < r.value : r.op === 'lte' ? n <= r.value : r.op === 'gt' ? n > r.value : r.op === 'gte' ? n >= r.value : r.op === 'eq' ? n === r.value : n !== r.value
      if (hit && r.color) return colorName(r.color)
    }
  }
  return cfg.color
}

/** When a figure is renamed, its uses in the formula follow. Only whole names are changed, never part of another word. */
export function renameInCode(code: string, from: string, to: string): string {
  let toks: Tok[]
  try { toks = tokenize(code) } catch { return code }
  let out = '', last = 0
  for (const t of toks) {
    if (t.k !== 'id' || t.v !== from) continue
    const end = t.quoted ? t.pos + from.length + 2 : t.pos + from.length
    out += code.slice(last, t.pos) + ident(to)
    last = end
  }
  return out + code.slice(last)
}

/** The same, for the point-and-click formula. */
export function renameInTerms(terms: SSTerm[], from: string, to: string): SSTerm[] {
  const node = (n: SSNode): SSNode => n.k === 'fig' ? (n.name === from ? { ...n, name: to } : n) : n.k === 'group' ? { ...n, terms: renameInTerms(n.terms, from, to) } : n
  return terms.map((t) => ({ ...t, node: node(t.node) }))
}
