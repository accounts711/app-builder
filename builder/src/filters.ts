import { cellText } from './data.ts'
import { presetRange, resolveDay } from './filter-core.ts'
import { parseDateTime } from './format-core.ts'
import { textHas } from './search-core.ts'

/** The people's bar always called today + the next 7 days "next_week" (fixed filters use that id for the calendar week). */
export const barPeriod = (id?: string) => (id === 'next_week' ? 'next_wk' : id ?? '')
const periodOf = (id: string) => presetRange(barPeriod(id))
import type { BarFilter, CondOp, ColumnMeta, Filter, NcRecord } from './types'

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

// Date values ("today", "one week ago", "number of days from now", an exact date) and "is within" periods come from
// filter-core.ts, so the filters people change and the fixed filters a designer sets mean the same thing.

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
  if (inp === 'date') return !!resolveDay(c.value)       // "number of days ago" needs its number
  if (inp === 'preset') return !!periodOf(c.value ?? '')
  return (c.value ?? '').trim() !== ''
}

// ---- value helpers ----
const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0)
const items = (v: unknown): string[] => (Array.isArray(v) ? v.map(cellText) : cellText(v).split(',').map((x) => x.trim())).filter(Boolean)
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
/**
 * The day a value falls on, here. A date and time with its zone (as the database sends them: 2026-07-01 23:30:00+00:00) is the
 * day it is on this screen, the one the list shows, not the first ten characters (the day in UTC).
 */
function toDay(v: unknown): Date | undefined {
  const s = String(v ?? '').trim()
  if (!s) return undefined
  const at = parseDateTime(s)
  if (at) return day(at.date)
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s)
  return Number.isNaN(+d) ? undefined : day(d)
}
export function matches(row: NcRecord, c: Cond, kind: FieldKind): boolean {
  const v = row[c.field]
  if (c.op === 'empty') return empty(v)
  if (c.op === 'nempty') return !empty(v)
  const txt = cellText(v).trim().toLowerCase()
  const val = (c.value ?? '').trim().toLowerCase()
  const vals = (c.values ?? []).map((x) => x.toLowerCase())

  switch (c.op) {
    case 'contains': return textHas(txt, val)   // (a phone number typed as digits finds it however it is spaced)
    case 'ncontains': return !textHas(txt, val)
    case 'is':
      if (kind === 'date') { const a = toDay(v), b = toDay(resolveDay(c.value)); return !!a && !!b && +a === +b }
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
      const a = toDay(v), b = toDay(resolveDay(c.value))
      if (!a || !b) return false
      return c.op === 'before' ? a < b : c.op === 'after' ? a > b : c.op === 'onbefore' ? a <= b : a >= b
    }
    case 'within': {
      // the period's first day, up to (not including) the day after its last
      const a = toDay(v), r = periodOf(c.value ?? '')
      return !!a && !!r && a >= toDay(r[0])! && a < toDay(r[1])!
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

// ---- a list's own (fixed) filters, as far as they pin one field to some values ----
/** The values a list's fixed filters leave open for a field: `only` these, and none of `never`. (Only plain "is" / "any of" / "is not" / "none of" count.) */
function pinned(field: string, fixed: Filter[] | undefined): { only?: Set<string>; never: Set<string> } {
  let only: Set<string> | undefined
  const never = new Set<string>()
  for (const f of fixed ?? []) {
    if (f.any || f.field !== field || f.date) continue
    const vals = f.op === 'eq' && f.value != null && f.value !== '' ? [f.value] : f.op === 'anyof' && f.values?.length ? f.values : undefined
    if (vals) only = new Set(only ? vals.filter((v) => only!.has(v)) : vals)
    if (f.op === 'neq' && f.value) never.add(f.value)
    if (f.op === 'noneof') for (const v of f.values ?? []) never.add(v)
  }
  return { only, never }
}
/** The choices worth offering in a filter: without the ones the list's own filters rule out (they could only ever give an empty list). */
export function openChoices(options: string[], field: string, fixed: Filter[] | undefined, kind?: FieldKind): string[] {
  if (kind === 'multi') return options   // a record with several choices can hold others beside the ones the list asks for
  const { only, never } = pinned(field, fixed)
  if (!only && !never.size) return options
  const left = options.filter((o) => (!only || only.has(o)) && !never.has(o))
  return left.length ? left : options
}
/**
 * Why a filter handed over by a tile can never match a list: both pin the same field, to different values. In plain words, or
 * undefined when they can both be true (or it can't be told).
 */
export function clashText(incoming: Filter | undefined, fixed: Filter[] | undefined): string | undefined {
  if (!incoming || incoming.any || incoming.date) return undefined
  const asks = incoming.op === 'eq' && incoming.value ? [incoming.value] : incoming.op === 'anyof' && incoming.values?.length ? incoming.values : undefined
  if (!asks) return undefined
  const { only, never } = pinned(incoming.field, fixed)
  if (asks.some((v) => (!only || only.has(v)) && !never.has(v))) return undefined
  const said = only?.size ? `only shows ${incoming.field} = ${[...only].join(' or ')}` : `never shows ${incoming.field} = ${asks.join(' or ')}`
  return `This list ${said}, so nothing here can match ${incoming.field} = ${asks.join(' or ')}.`
}
