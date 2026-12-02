import { cellText } from './data'
import type { BarFilter, CondOp, ColumnMeta, NcRecord } from './types'

/** Like Airtable, the operators on offer depend on what kind of field is being filtered. */
export type FieldKind = 'text' | 'number' | 'select' | 'multi' | 'date' | 'checkbox' | 'attachment'
export type InputKind = 'none' | 'text' | 'number' | 'date' | 'one' | 'many' | 'preset'
export interface OpDef { op: CondOp; label: string; input: InputKind }

export function kindOf(uidt?: string): FieldKind {
  switch (uidt) {
    case 'Number': case 'Decimal': case 'Currency': case 'Percent': case 'Rating': case 'Duration': case 'Year': case 'ID': case 'AutoNumber': return 'number'
    case 'SingleSelect': return 'select'
    case 'MultiSelect': return 'multi'
    case 'Date': case 'DateTime': case 'CreatedTime': case 'LastModifiedTime': case 'Time': return 'date'
    case 'Checkbox': return 'checkbox'
    case 'Attachment': return 'attachment'
    default: return 'text'
  }
}

const EMPTY: OpDef[] = [{ op: 'empty', label: 'is empty', input: 'none' }, { op: 'nempty', label: 'is not empty', input: 'none' }]
export const OPS: Record<FieldKind, OpDef[]> = {
  text: [
    { op: 'contains', label: 'contains', input: 'text' }, { op: 'ncontains', label: 'does not contain', input: 'text' },
    { op: 'is', label: 'is', input: 'text' }, { op: 'isnt', label: 'is not', input: 'text' }, ...EMPTY,
  ],
  number: [
    { op: 'eq', label: '=', input: 'number' }, { op: 'neq', label: '≠', input: 'number' },
    { op: 'gt', label: '>', input: 'number' }, { op: 'gte', label: '≥', input: 'number' },
    { op: 'lt', label: '<', input: 'number' }, { op: 'lte', label: '≤', input: 'number' }, ...EMPTY,
  ],
  select: [
    { op: 'is', label: 'is', input: 'one' }, { op: 'isnt', label: 'is not', input: 'one' },
    { op: 'anyof', label: 'is any of', input: 'many' }, { op: 'noneof', label: 'is none of', input: 'many' }, ...EMPTY,
  ],
  multi: [
    { op: 'hasany', label: 'has any of', input: 'many' }, { op: 'hasall', label: 'has all of', input: 'many' },
    { op: 'hasnone', label: 'has none of', input: 'many' }, ...EMPTY,
  ],
  date: [
    { op: 'is', label: 'is', input: 'date' }, { op: 'before', label: 'is before', input: 'date' }, { op: 'after', label: 'is after', input: 'date' },
    { op: 'onbefore', label: 'is on or before', input: 'date' }, { op: 'onafter', label: 'is on or after', input: 'date' },
    { op: 'within', label: 'is within', input: 'preset' }, ...EMPTY,
  ],
  checkbox: [{ op: 'checked', label: 'is checked', input: 'none' }, { op: 'unchecked', label: 'is not checked', input: 'none' }],
  attachment: EMPTY,
}

export const DATE_PRESETS: { id: string; label: string }[] = [
  { id: 'today', label: 'today' }, { id: 'yesterday', label: 'yesterday' }, { id: 'tomorrow', label: 'tomorrow' },
  { id: 'past_week', label: 'the past week' }, { id: 'past_month', label: 'the past month' }, { id: 'past_year', label: 'the past year' },
  { id: 'next_week', label: 'the next week' }, { id: 'next_month', label: 'the next month' }, { id: 'next_year', label: 'the next year' },
  { id: 'this_month', label: 'this month' },
]

export const opDef = (kind: FieldKind, op?: CondOp): OpDef => OPS[kind].find((o) => o.op === op) ?? OPS[kind][0]
export const defaultOp = (kind: FieldKind): CondOp => OPS[kind][0].op

/** The operator a bar filter starts with (older saved apps only had kind: select | text). */
export function startOp(b: BarFilter, kind: FieldKind): CondOp {
  const want: CondOp | undefined = b.op ?? (b.kind === 'text' ? 'contains' : b.kind === 'select' ? 'is' : undefined)
  return OPS[kind].some((o) => o.op === want) ? want! : defaultOp(kind)
}

export interface Cond { field: string; op: CondOp; value?: string; values?: string[] }

/** Conditions that still need a value don't filter anything (so a half-built filter doesn't hide every row). */
export function isActive(c: Cond, kind: FieldKind): boolean {
  const inp = opDef(kind, c.op).input
  if (inp === 'none') return true
  if (inp === 'many') return (c.values?.length ?? 0) > 0
  return (c.value ?? '').trim() !== ''
}

// ---- value helpers ----
const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)
const items = (v: unknown): string[] => (Array.isArray(v) ? v.map(cellText) : cellText(v).split(',').map((x) => x.trim())).filter(Boolean)
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
function toDay(v: unknown): Date | undefined {
  const s = String(v ?? '').trim()
  if (!s) return undefined
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s)
  return Number.isNaN(+d) ? undefined : day(d)
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate())
function presetRange(id: string, now = new Date()): [Date, Date] | undefined {
  const t = day(now)
  switch (id) {
    case 'today': return [t, t]
    case 'yesterday': return [addDays(t, -1), addDays(t, -1)]
    case 'tomorrow': return [addDays(t, 1), addDays(t, 1)]
    case 'past_week': return [addDays(t, -7), t]
    case 'past_month': return [addMonths(t, -1), t]
    case 'past_year': return [addMonths(t, -12), t]
    case 'next_week': return [t, addDays(t, 7)]
    case 'next_month': return [t, addMonths(t, 1)]
    case 'next_year': return [t, addMonths(t, 12)]
    case 'this_month': return [new Date(t.getFullYear(), t.getMonth(), 1), new Date(t.getFullYear(), t.getMonth() + 1, 0)]
  }
}

export function matches(row: NcRecord, c: Cond, kind: FieldKind): boolean {
  const v = row[c.field]
  if (c.op === 'empty') return empty(v)
  if (c.op === 'nempty') return !empty(v)
  const txt = cellText(v).trim().toLowerCase()
  const val = (c.value ?? '').trim().toLowerCase()
  const vals = (c.values ?? []).map((x) => x.toLowerCase())

  switch (c.op) {
    case 'contains': return txt.includes(val)
    case 'ncontains': return !txt.includes(val)
    case 'is':
      if (kind === 'date') { const a = toDay(v), b = toDay(c.value); return !!a && !!b && +a === +b }
      return txt === val
    case 'isnt': return txt !== val
    case 'anyof': return vals.includes(txt)
    case 'noneof': return !vals.includes(txt)
    case 'hasany': { const it = items(v).map((x) => x.toLowerCase()); return vals.some((x) => it.includes(x)) }
    case 'hasall': { const it = items(v).map((x) => x.toLowerCase()); return vals.every((x) => it.includes(x)) }
    case 'hasnone': { const it = items(v).map((x) => x.toLowerCase()); return !vals.some((x) => it.includes(x)) }
    case 'eq': case 'neq': case 'gt': case 'gte': case 'lt': case 'lte': {
      if (empty(v)) return c.op === 'neq'
      const n = Number(v), x = Number(c.value)
      if (Number.isNaN(n) || Number.isNaN(x)) return false
      return c.op === 'eq' ? n === x : c.op === 'neq' ? n !== x : c.op === 'gt' ? n > x : c.op === 'gte' ? n >= x : c.op === 'lt' ? n < x : n <= x
    }
    case 'before': case 'after': case 'onbefore': case 'onafter': {
      const a = toDay(v), b = toDay(c.value)
      if (!a || !b) return false
      return c.op === 'before' ? a < b : c.op === 'after' ? a > b : c.op === 'onbefore' ? a <= b : a >= b
    }
    case 'within': {
      const a = toDay(v), r = presetRange(c.value ?? '')
      return !!a && !!r && a >= r[0] && a <= r[1]
    }
    case 'checked': return v === true || v === 1 || v === '1' || v === 'true'
    case 'unchecked': return !(v === true || v === 1 || v === '1' || v === 'true')
  }
}

/** Choices to offer for a select-like field: the field's own options, else what appears in the loaded rows. */
export function choices(col: ColumnMeta | undefined, field: string, rows: NcRecord[]): string[] {
  if (col?.options?.length) return col.options
  const set = new Set<string>()
  for (const r of rows) for (const x of items(r[field])) set.add(x)
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}
