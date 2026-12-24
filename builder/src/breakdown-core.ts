// A super sum split by a column: how much each department adds, its share, and its own change. Everything is worked out from the
// rows the tile has read already, with the tile's own formula on each group's rows, so ratios are right for each group too.
// Free of React so it can be tested on its own; the tile draws it (Breakdown.tsx).
import { deltaWords } from './delta-core.ts'
import { formulaCode, calc, figureValue, findFigure, formatResult, FIGURE_LIMIT, FIGURE_LIMIT_MAX, parse } from './supersum-core.ts'
import type { Ast } from './supersum-core.ts'
import { deltaResult, tileCurrency, usedFigures } from './supersum-dates-core.ts'
import type { DeltaPlan } from './supersum-dates-core.ts'
import type { BreakdownPart, DateScope, SSFigure, SuperSumConfig } from './types'

type Row = Record<string, unknown>
type Rows = Record<string, Row[]>
export const SPLIT_PARTS: BreakdownPart[] = ['amount', 'share', 'change']
export const SPLIT_MAX = 8

/** The settings with every default filled in, read loosely (a design can be written by hand). Undefined = no split. */
export interface Split { by: string; items: { value: string; label?: string }[]; rest?: string; show: BreakdownPart[]; bars: boolean; sort: 'value' | 'items'; hideZero: boolean; max: number; pages: Map<string, string> }
export const splitKey = (s: string) => s.trim().toLowerCase()
export function readSplit(cfg: Pick<SuperSumConfig, 'breakdown'>): Split | undefined {
  const b = cfg.breakdown as unknown as Record<string, unknown> | undefined
  if (!b || typeof b !== 'object' || typeof b.by !== 'string' || !b.by.trim()) return undefined
  const seen = new Set<string>(), show = SPLIT_PARTS.filter((p) => Array.isArray(b.show) && b.show.includes(p)), max = Math.floor(Number(b.max))
  const items = (Array.isArray(b.items) ? b.items : []).flatMap((x: unknown) => {
    const o = (x && typeof x === 'object' ? x : { value: x }) as { value?: unknown; label?: unknown }, value = ['string', 'number'].includes(typeof o.value) ? String(o.value).trim() : ''
    if (!value || seen.has(splitKey(value))) return []
    seen.add(splitKey(value))
    return [{ value, ...(typeof o.label === 'string' && o.label.trim() ? { label: o.label.trim() } : {}) }]
  })
  const pages = b.linkPage && typeof b.linkPage === 'object' ? Object.entries(b.linkPage).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]) : []
  return {
    by: b.by.trim(), items, ...(typeof b.rest === 'string' && b.rest.trim() ? { rest: b.rest.trim() } : {}), show: show.length ? show : SPLIT_PARTS, bars: b.bars !== false,
    sort: b.sort === 'items' ? 'items' : 'value', hideZero: b.hideZero !== false, max: max > 0 ? max : SPLIT_MAX, pages: new Map(pages.map(([k, v]) => [splitKey(k), v])),
  }
}
/** "department": what one line is, for the sentences around the list. */
export function splitNoun(by: string): string {
  const s = by.replace(/[_-]+/g, ' ').trim().toLowerCase().replace(/ (name|title|id)$/, '')
  return /^(business|dept|departments?|business unit)$/.test(s) ? 'department' : /^[\p{L} ]{2,24}$/u.test(s) ? s : 'group'
}

// ---------- can the lines be added up? ----------
/** A plain sum (or count) of rows, a fixed number, or neither: only plain sums give lines that add up to the headline. */
function adds(a: Ast, figs: SSFigure[]): 'sum' | number | undefined {
  switch (a.t) {
    case 'num': return a.v
    case 'var': { const f = findFigure(figs, a.name); return f && (f.agg === 'sum' || f.agg === 'count') ? 'sum' : undefined }
    case 'un': { const x = a.op === '-' ? adds(a.a, figs) : undefined; return typeof x === 'number' ? -x : x }
    case 'bin': {
      const x = adds(a.a, figs), y = adds(a.b, figs)
      if (x === undefined || y === undefined) return undefined
      if (typeof x === 'number' && typeof y === 'number') return a.op === '+' ? x + y : a.op === '-' ? x - y : a.op === '*' ? x * y : a.op === '/' && y ? x / y : undefined
      if (a.op === '+' || a.op === '-') return (x === 'sum' || x === 0) && (y === 'sum' || y === 0) ? 'sum' : undefined
      if (a.op === '*') return x === 'sum' && y === 'sum' ? undefined : 'sum'
      return a.op === '/' && x === 'sum' && typeof y === 'number' && y ? 'sum' : undefined
    }
    case 'call': {
      const v = a.args.map((x) => adds(x, figs))
      if (a.fn === 'coalesce') return v[0] === 'sum' && v.every((x) => x === 'sum' || x === 0) ? 'sum' : undefined
      if (a.fn === 'div') return v[0] === 'sum' && typeof v[1] === 'number' && v[1] ? 'sum' : undefined
      return a.fn === 'round' && v[0] === 'sum' ? 'sum' : undefined
    }
  }
}
const divides = (a: Ast): boolean => (a.t === 'bin' ? a.op === '/' || divides(a.a) || divides(a.b) : a.t === 'un' ? divides(a.a) : a.t === 'call' ? a.fn === 'div' || a.fn === 'pct' || a.args.some(divides) : false)
/** 'sum': the lines add up to the headline. 'rate': each line is its own ratio or average. 'own': any other number of its own. */
export function splitKind(cfg: SuperSumConfig): 'sum' | 'rate' | 'own' {
  try {
    const ast = parse(formulaCode(cfg))
    return adds(ast, cfg.figures) === 'sum' ? 'sum' : divides(ast) || usedFigures(cfg).some((f) => f.agg === 'avg') ? 'rate' : 'own'
  } catch { return 'own' }
}

// ---------- the groups ----------
/** What a cell says: a text, a choice, or the title of a linked record. Two of them make a group of their own, so nothing counts twice. */
function groupText(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(groupText).filter(Boolean).join(', ')
  if (typeof v !== 'object') return String(v).trim()
  const o = v as Row, t = o.title ?? o.name ?? o.Title ?? o.Name ?? Object.entries(o).find(([k, x]) => typeof x === 'string' && x && !/^id$/i.test(k))?.[1]
  return t == null ? '' : String(t).trim()
}
interface Group { value: string; now: Rows; before: Rows }
function groupsOf(by: string, figs: SSFigure[], rows: Rows, earlier: Rows): Map<string, Group> {
  const out = new Map<string, Group>()
  const put = (side: 'now' | 'before', from: Rows) => {
    for (const f of figs) for (const r of from[f.id] ?? []) {
      const value = groupText(r[by]), k = splitKey(value)
      let g = out.get(k)
      if (!g) { g = { value, now: Object.fromEntries(figs.map((x) => [x.id, []])), before: Object.fromEntries(figs.map((x) => [x.id, []])) }; out.set(k, g) }
      g[side][f.id].push(r)
    }
  }
  put('now', rows); put('before', earlier)
  return out
}
/** Several groups as one ("everything else"). */
const merged = (gs: Group[], figs: SSFigure[]): Group => {
  const side = (s: 'now' | 'before') => Object.fromEntries(figs.map((f) => [f.id, gs.flatMap((g) => g[s][f.id])]))
  return { value: '', now: side('now'), before: side('before') }
}
/** The values in the rows read so far, the most rows first (what the settings offer to tick). */
export function splitValues(by: string, rows: Rows): string[] {
  const n = new Map<string, { value: string; n: number }>()
  for (const list of Object.values(rows)) for (const r of list) { const value = groupText(r[by]), k = splitKey(value); if (!k) continue; const h = n.get(k); if (h) h.n++; else n.set(k, { value, n: 1 }) }
  return [...n.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)).map((x) => x.value)
}

// ---------- the lines ----------
export interface SplitLine {
  key: string; label: string
  /** What the rows of this line say in the column ('' = blank); undefined when the line is several values together. */
  value?: string
  rest?: boolean
  amount?: string; share?: string; change?: { text: string; tone: 'good' | 'bad' | 'neutral' }
  bar?: number               // 0 to 100
  warn?: string              // shown instead of the amount: two currencies
  spoken: string             // the whole line as one sentence
  page?: string
}
export interface SplitResult { lines: SplitLine[]; missing?: string; note?: string; problem?: string }
export interface SplitInput {
  rows: Rows; earlier?: Rows       // by figure id; `earlier` = the days the change is compared with, once they are read
  plan?: DeltaPlan; scope?: DateScope
  total: number                    // the headline
  sign?: string                    // the tile's own currency sign
  failed?: string[]                // figures that could not be read
}
const cut = (f: SSFigure, rows: Row[] | undefined) => (rows?.length ?? 0) >= Math.min(f.limit ?? FIGURE_LIMIT, FIGURE_LIMIT_MAX)

export function splitLines(cfg: SuperSumConfig, input: SplitInput): SplitResult | undefined {
  const s = readSplit(cfg)
  if (!s) return undefined
  const { rows, earlier, plan, scope, total, failed = [] } = input
  const figs = usedFigures(cfg), noun = splitNoun(s.by)
  const bare = figs.find((f) => (rows[f.id]?.length ?? 0) > 0 && !rows[f.id].some((r) => s.by in r))
  if (bare) return { lines: [], problem: `The split is not shown: the table of “${bare.label || bare.name}” has no “${s.by}” column.` }

  // a figure without dates counts the same on both sides, as in the tile's own change
  const read = (f: SSFigure) => plan?.reads.some((r) => r.id === f.id)
  const old = earlier && Object.fromEntries(figs.map((f) => [f.id, read(f) ? earlier[f.id] ?? [] : rows[f.id] ?? []]))
  const groups = groupsOf(s.by, figs, rows, old ?? {})
  const empty = (value: string): Group => ({ ...merged([], figs), value })
  const amount = (side: Rows) => calc(cfg, Object.fromEntries(figs.map((f) => [f.id, !f.tableId || failed.includes(f.id) ? NaN : figureValue(f, side[f.id]).value]))).value
  const mixed = !!tileCurrency(cfg, rows)?.mixed
  // round() on every line can lose what the headline has (three times 400 in thousands): then the lines are not parts of it
  let kind = splitKind(cfg)
  if (kind === 'sum' && Number.isFinite(total) && /\bround\s*\(/i.test(formulaCode(cfg))) {
    const all = [...groups.values()].reduce((a, g) => a + (amount(g.now) || 0), 0)
    if (Math.abs(all - total) > Math.abs(total) / 100) kind = 'own'
  }
  // some rows, or a whole figure, were not read: the tile says no change then, and neither does a line
  const compares = !failed.length && !!old && !!plan?.windows && !figs.some((f) => cut(f, rows[f.id]) || cut(f, old[f.id]))
  const withShare = kind === 'sum' && !mixed && Number.isFinite(total) && total > 0
  const zero = (n: number) => !Number.isFinite(n) || n === 0

  const line = (g: Group, label: string, key: string, more: Partial<SplitLine>): SplitLine & { n: number; sign: string; none: boolean } => {
    const cur = tileCurrency(cfg, g.now), sign = cur ? (cur.none ? input.sign ?? '' : cur.sign) : undefined
    const n = amount(g.now), look = sign === undefined ? cfg : { ...cfg, prefix: sign }, words: string[] = []
    const out: SplitLine = { key, label, spoken: '', ...more }
    const shareOf = withShare && s.show.includes('share')
    if (cur?.mixed) { out.warn = cur.mixed; words.push(cur.mixed) }
    else {
      if (s.show.includes('amount') || (!shareOf && !(s.show.includes('change') && compares))) { out.amount = formatResult(n, look); words.push(out.amount) }
      const pct = (n / total) * 100
      if (shareOf && Number.isFinite(pct)) { out.share = pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct) < 0 ? '−' : ''}${Math.round(Math.abs(pct))}%`; words.push(`${out.share.replace('<', 'less than ')} of the total`) }
      if (withShare && s.bars) out.bar = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
      const d = s.show.includes('change') && compares ? deltaResult({ ...cfg, delta: { ...cfg.delta, show: 'percent' } }, scope, plan!, g.now, g.before, sign) : null
      if (d && 'delta' in d) {
        const same = /^No change/.test(d.delta.text)
        out.change = { text: same ? '0%' : d.delta.text, tone: d.delta.tone }
        words.push(d.delta.isNew ? `new: nothing${d.missing ? ' to compare with' : ''} in ${plan!.windows!.phrase}` : `${deltaWords(d.delta.text)} on ${plan!.windows!.phrase}`)
      }
    }
    out.spoken = `${label}: ${words.join(', ')}`
    return { ...out, n, sign: sign ?? '', none: zero(n) && !cur?.mixed && (!old || zero(amount(g.before))) }
  }

  const listed = s.items.length ? s.items.map((i) => { const k = splitKey(i.value), g = groups.get(k); return { k, label: i.label ?? i.value, g: g ?? empty(i.value) } })
    : [...groups].filter(([k]) => k).map(([k, g]) => ({ k, label: g.value, g }))
  const known = new Set(listed.map((x) => x.k)), left = [...groups].filter(([k]) => !known.has(k)), onlyBlank = left.every(([k]) => !k)
  let lines = listed.map(({ k, label, g }) => line(g, label, k, { value: g.value, ...(s.pages.has(k) ? { page: s.pages.get(k) } : {}) }))
  if (s.hideZero) lines = lines.filter((l) => !l.none)
  if (s.sort === 'value') {
    // largest first; amounts in two currencies are not measured against each other, so each currency stays together
    const signs = [...new Set(lines.map((l) => l.sign))], size = (l: { n: number }) => (Number.isFinite(l.n) ? l.n : -Infinity)
    lines = lines.map((l, i) => ({ l, i })).sort((a, b) => (mixed ? signs.indexOf(a.l.sign) - signs.indexOf(b.l.sign) : 0) || (size(a.l) === size(b.l) ? a.i - b.i : size(b.l) - size(a.l))).map((x) => x.l)
  }
  let missing: string | undefined
  if (left.length) {
    const g = merged(left.map(([, x]) => x), figs), l = line(g, s.rest ?? '', ' rest', { rest: true, ...(onlyBlank ? { value: '' } : {}) })
    if (s.rest) { if (!s.hideZero || !l.none) lines.push(l) }
    else if (kind === 'sum') {
      const text = formatResult(l.n, tileCurrency(cfg, g.now) ? { ...cfg, prefix: l.sign } : cfg), where = onlyBlank ? `rows with no ${noun}` : 'rows not listed here'
      if (l.warn) missing = `Not shown: ${where}, in more than one currency`
      else if (!zero(l.n) && /[1-9]/.test(text)) missing = `Not shown: ${text} in ${where}`
    }
  }
  const note = kind === 'sum' || !lines.length ? undefined : kind === 'rate' ? `Each ${noun}’s own rate` : `Each ${noun}’s own number: they don’t add up to the total`
  return { lines: lines.map(({ n: _n, sign: _s, none: _z, ...l }) => l), ...(missing ? { missing } : {}), ...(note ? { note } : {}) }
}
