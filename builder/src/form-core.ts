// The form block's logic, free of React so it can be tested on its own.
// (No relative runtime imports: the tests run this file straight from the TypeScript source.)
import type { FormConfig, FormField } from './types'

interface Col { title: string; uidt: string; pk?: boolean; options?: string[] }

/** Column types a form can fill in. The server accepts exactly the same ones. */
export const FORM_TYPES = new Set(['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'SingleSelect'])
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])
const INTEGERS = new Set(['Number', 'Rating', 'Year'])

export const isFormColumn = (c: Col) => !c.pk && FORM_TYPES.has(c.uidt)

export type Widget = 'text' | 'email' | 'url' | 'tel' | 'longtext' | 'number' | 'checkbox' | 'date' | 'select'
export function widgetOf(c: Col): Widget {
  switch (c.uidt) {
    case 'LongText': return 'longtext'
    case 'Email': return 'email'
    case 'URL': return 'url'
    case 'PhoneNumber': return 'tel'
    case 'Checkbox': return 'checkbox'
    case 'Date': return 'date'
    case 'SingleSelect': return 'select'
    default: return NUMBERS.has(c.uidt) ? 'number' : 'text'
  }
}
export const stepOf = (c: Col) => (INTEGERS.has(c.uidt) ? '1' : 'any')

const rid = () => Math.random().toString(36).slice(2, 9)
export const newFormField = (col: Col): FormField => ({ id: rid(), field: col.title })
export const labelOf = (f: FormField) => (f.label?.trim() || f.field)

const pad = (n: number) => String(n).padStart(2, '0')
export const todayISO = (now: Date = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

/** What each shown field starts with: its default (a date can start as `today`), a tick box starts unticked. */
export function initialValues(form: FormConfig | undefined, cols: Col[], now: Date = new Date()): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col) continue
    const d = (f.default ?? '').trim()
    if (col.uidt === 'Checkbox') out[f.field] = /^(true|1|yes|y|checked|on)$/i.test(d)
    else if (col.uidt === 'Date') out[f.field] = /^today$/i.test(d) ? todayISO(now) : d
    else out[f.field] = d
  }
  return out
}

const emptyValue = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')

/** Problems with what was typed, by field, in plain words. (The server checks again.) */
export function validate(form: FormConfig | undefined, cols: Col[], values: Record<string, string | boolean>): Record<string, string> {
  const errs: Record<string, string> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col) continue
    const v = values[f.field]
    const name = labelOf(f)
    if (col.uidt === 'Checkbox') { if (f.required && v !== true) errs[f.field] = `${name} must be ticked.`; continue }
    if (emptyValue(v)) { if (f.required) errs[f.field] = `${name} is required.`; continue }
    const s = String(v).trim()
    if (NUMBERS.has(col.uidt)) {
      if (!Number.isFinite(Number(s))) errs[f.field] = `${name} must be a number.`
      else if (INTEGERS.has(col.uidt) && !Number.isInteger(Number(s))) errs[f.field] = `${name} must be a whole number.`
    } else if (col.uidt === 'Date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) errs[f.field] = `${name} must be a date.`
    } else if (col.uidt === 'Email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) errs[f.field] = `${name} must be an email address.`
    } else if (col.uidt === 'SingleSelect' && col.options?.length && !col.options.includes(s)) {
      errs[f.field] = `${name}: choose one of the options.`
    }
  }
  return errs
}

/** What is sent: only the shown fields that have something in them (hidden fields are added by the server). */
export function valuesToSend(form: FormConfig | undefined, cols: Col[], values: Record<string, string | boolean>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col) continue
    const v = values[f.field]
    if (col.uidt === 'Checkbox') out[f.field] = v === true
    else if (!emptyValue(v)) out[f.field] = typeof v === 'string' ? v.trim() : v
  }
  return out
}

/** Fields of the form whose column no longer exists (shown as a warning to whoever builds it). */
export const missingFields = (form: FormConfig | undefined, cols: Col[]) =>
  (form?.fields ?? []).filter((f) => !cols.some((c) => c.title === f.field)).map((f) => f.field)
