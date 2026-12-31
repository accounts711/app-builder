// The form block's logic, free of React so it can be tested on its own.
// (No relative runtime imports: the tests run this file straight from the TypeScript source.)
import type { FormConfig, FormField } from './types'

interface Col { title: string; uidt: string; pk?: boolean; system?: boolean; options?: string[]; linkTo?: string }

/** Link fields: NocoDB calls them LinkToAnotherRecord (older) or Links. (Same rule as isLinkType in types.ts, repeated here so this file stays import free.) */
const isLink = (uidt: string) => uidt === 'LinkToAnotherRecord' || uidt === 'Links'

/** Column types a form can fill in. The server accepts exactly the same ones. */
export const FORM_TYPES = new Set(['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber', 'Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year', 'Checkbox', 'Date', 'DateTime', 'Time', 'SingleSelect', 'MultiSelect', 'Attachment', 'LinkToAnotherRecord', 'Links'])
const NUMBERS = new Set(['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'])
const INTEGERS = new Set(['Number', 'Rating', 'Year'])

export const isFormColumn = (c: Col) => !c.pk && !c.system && FORM_TYPES.has(c.uidt)

/**
 * What a form holds for one field while it is being filled in: text for most fields, true/false for a tick box, the files chosen
 * (not yet uploaded) for a picture field, and the key of the chosen record for a link field.
 */
export type FormValue = string | boolean | FormFile[]
/** The part of a browser File the form logic needs (so tests can pass plain objects). */
export interface FormFile { name: string; size?: number; type?: string }
/** What is sent for a picture field: the id of an upload made just before. */
export interface UploadRef { upload: string }
export type SentValue = string | boolean | UploadRef

export type Widget = 'text' | 'email' | 'url' | 'tel' | 'longtext' | 'number' | 'checkbox' | 'date' | 'datetime' | 'time' | 'select' | 'multi' | 'files' | 'link'
export function widgetOf(c: Col): Widget {
  switch (c.uidt) {
    case 'LongText': return 'longtext'
    case 'Email': return 'email'
    case 'URL': return 'url'
    case 'PhoneNumber': return 'tel'
    case 'Checkbox': return 'checkbox'
    case 'Date': return 'date'
    case 'DateTime': return 'datetime'
    case 'Time': return 'time'
    case 'SingleSelect': return 'select'
    case 'MultiSelect': return 'multi'   // held and sent as "A,B"
    case 'Attachment': return 'files'
    default: return isLink(c.uidt) ? 'link' : NUMBERS.has(c.uidt) ? 'number' : 'text'
  }
}
export const stepOf = (c: Col) => (INTEGERS.has(c.uidt) ? '1' : 'any')
/** Fields that can take a scanned barcode / QR code: plain text and numbers. */
export const canScan = (w: Widget) => w === 'text' || w === 'number'

const rid = () => Math.random().toString(36).slice(2, 9)
export const newFormField = (col: Col): FormField => ({ id: rid(), field: col.title })
export const labelOf = (f: FormField) => (f.label?.trim() || f.field)

const pad = (n: number) => String(n).padStart(2, '0')
export const todayISO = (now: Date = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
/** The moment as a datetime-local input wants it: the device's own clock, minutes only (2026-11-11T09:00). */
export const localDateTime = (d: Date = new Date()) => `${todayISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`

/**
 * A stored date-time (ISO with a zone, or NocoDB's "2026-11-09 14:30:00+00:00", or wall-clock text with no zone) as the
 * datetime-local input shows it, in the device's time zone. Anything unreadable shows as empty.
 */
export function toDateTimeLocal(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  const s = String(v).trim()
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} /.test(s) ? s.replace(' ', 'T') : s)
  if (Number.isNaN(t)) return ''
  return localDateTime(new Date(t))
}
/** What the typed local date-time is sent as: the exact moment, ISO with its zone (what the server expects). Empty stays empty. */
export function fromDateTimeLocal(s: string): string | null {
  const t = s.trim()
  if (!t) return null
  const ms = Date.parse(t)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}
/** A stored time of day ("13:00:00") as a time input shows it ("13:00"). A default like "1pm" or "now" is read too. */
export function toTimeInput(v: unknown, now: Date = new Date()): string {
  if (v === null || v === undefined || v === '') return ''
  const s = String(v).trim().toLowerCase().replace(/\s+/g, '')
  if (s === 'now') return `${pad(now.getHours())}:${pad(now.getMinutes())}`
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2}(?:\.\d+)?)?(am|pm|a|p)?$/.exec(s) || /^(\d{2})(\d{2})(am|pm|a|p)?$/.exec(s)
  if (!m || (!m[2] && !m[3])) return ''
  let h = Number(m[1]); const min = Number(m[2] || 0), ap = m[3]
  if (ap) { if (h < 1 || h > 12) return ''; if (ap[0] === 'p' && h < 12) h += 12; if (ap[0] === 'a' && h === 12) h = 0 }
  return h > 23 || min > 59 ? '' : `${pad(h)}:${pad(min)}`
}
const isLocalDateTime = (s: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s) && !Number.isNaN(Date.parse(s))

/** The key a link field value points at: NocoDB gives an object ({ Id, Title }), a list of them, or just the key. */
export function linkKey(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (Array.isArray(v)) return v.length ? linkKey(v[0]) : null
  if (typeof v === 'object') { const o = v as Record<string, unknown>; const k = o.Id ?? o.id ?? o.key; return k === undefined || k === null ? null : String(k) }
  return typeof v === 'number' || typeof v === 'string' ? String(v) : null
}
/** The name shown for a linked record (its display field), falling back to the key. */
export function linkTitle(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (Array.isArray(v)) return v.map(linkTitle).filter(Boolean).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const shown = Object.entries(o).find(([k, x]) => !['Id', 'id', 'key'].includes(k) && (typeof x === 'string' || typeof x === 'number') && String(x) !== '')
    return String(shown ? shown[1] : linkKey(v) ?? '')
  }
  return String(v)
}

/** What each shown field starts with: its default (a date can start as `today`, a date-time as `now`), a tick box starts unticked, pictures start as none. */
export function initialValues(form: FormConfig | undefined, cols: Col[], now: Date = new Date()): Record<string, FormValue> {
  const out: Record<string, FormValue> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col || !isFormColumn(col)) continue
    const d = (f.default ?? '').trim()
    if (col.uidt === 'Checkbox') out[f.field] = /^(true|1|yes|y|checked|on)$/i.test(d)
    else if (col.uidt === 'Date') out[f.field] = /^(today|now)$/i.test(d) ? todayISO(now) : d
    else if (col.uidt === 'DateTime') out[f.field] = /^(now|today)$/i.test(d) ? localDateTime(now) : d ? toDateTimeLocal(d) : ''
    else if (col.uidt === 'Time') out[f.field] = toTimeInput(d, now)
    else if (col.uidt === 'Attachment') out[f.field] = []
    else out[f.field] = d
  }
  return out
}

const emptyValue = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0)

/** Problems with what was typed, by field, in plain words. (The server checks again.) */
export function validate(form: FormConfig | undefined, cols: Col[], values: Record<string, FormValue>): Record<string, string> {
  const errs: Record<string, string> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col || !isFormColumn(col)) continue   // (see skippedFields)
    const v = values[f.field]
    const name = labelOf(f)
    if (col.uidt === 'Checkbox') { if (f.required && v !== true) errs[f.field] = `${name} must be ticked.`; continue }
    if (emptyValue(v)) { if (f.required) errs[f.field] = col.uidt === 'Attachment' ? `${name}: add at least one picture or file.` : `${name} is required.`; continue }
    if (col.uidt === 'Attachment') { if (!Array.isArray(v)) errs[f.field] = `${name}: choose the files again.`; continue }
    const s = String(v).trim()
    if (NUMBERS.has(col.uidt)) {
      if (!Number.isFinite(Number(s))) errs[f.field] = `${name} must be a number.`
      else if (INTEGERS.has(col.uidt) && !Number.isInteger(Number(s))) errs[f.field] = `${name} must be a whole number.`
    } else if (col.uidt === 'Date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) errs[f.field] = `${name} must be a date.`
    } else if (col.uidt === 'DateTime') {
      if (!isLocalDateTime(s)) errs[f.field] = `${name} must be a date and time.`
    } else if (col.uidt === 'Time') {
      if (!toTimeInput(s)) errs[f.field] = `${name} must be a time.`
    } else if (col.uidt === 'Email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) errs[f.field] = `${name} must be an email address.`
    } else if (col.uidt === 'SingleSelect' && col.options?.length && !col.options.includes(s)) {
      errs[f.field] = `${name}: choose one of the options.`
    } else if (col.uidt === 'MultiSelect' && col.options?.length && s.split(',').some((x) => !col.options!.includes(x.trim()))) {
      errs[f.field] = `${name}: choose from the options.`
    } else if (isLink(col.uidt) && !/^[\w-]{1,64}$/.test(s)) {
      errs[f.field] = `${name}: choose a record from the list.`
    }
  }
  return errs
}

/** The picture fields that have files waiting to be uploaded before the record can be saved. */
export const pendingUploads = (form: FormConfig | undefined, cols: Col[], values: Record<string, FormValue>): { field: string; files: FormFile[] }[] =>
  (form?.fields ?? []).filter((f) => !f.hidden && cols.find((c) => c.title === f.field)?.uidt === 'Attachment')
    .map((f) => ({ field: f.field, files: values[f.field] })).filter((x): x is { field: string; files: FormFile[] } => Array.isArray(x.files) && x.files.length > 0)

/**
 * What is sent: only the shown fields that have something in them (hidden fields are added by the server). A date-time goes as
 * the exact moment with its zone; a picture field goes as the id of the upload the form made first (`uploads`, by field); a link
 * field goes as the key of the chosen record.
 */
export function valuesToSend(form: FormConfig | undefined, cols: Col[], values: Record<string, FormValue>, uploads: Record<string, string> = {}): Record<string, SentValue> {
  const out: Record<string, SentValue> = {}
  for (const f of form?.fields ?? []) {
    if (f.hidden) continue
    const col = cols.find((c) => c.title === f.field)
    if (!col || !isFormColumn(col)) continue
    const v = values[f.field]
    if (col.uidt === 'Checkbox') out[f.field] = v === true
    else if (col.uidt === 'Attachment') { if (uploads[f.field]) out[f.field] = { upload: uploads[f.field] } }
    else if (emptyValue(v) || Array.isArray(v)) continue
    else if (col.uidt === 'DateTime') { const iso = fromDateTimeLocal(String(v)); if (iso) out[f.field] = iso }
    else out[f.field] = typeof v === 'string' ? v.trim() : v
  }
  return out
}

/** Fields of the form whose column no longer exists (shown as a warning to whoever builds it). */
export const missingFields = (form: FormConfig | undefined, cols: Col[]) =>
  (form?.fields ?? []).filter((f) => !cols.some((c) => c.title === f.field)).map((f) => f.field)

/**
 * Fields of the form that cannot work: gone from the table, or of a kind a form cannot fill in (people, formulas). They are left out
 * when a record is added. `stops`: the form cannot do without it (required, or it has a fixed value), so nothing can be added until
 * an admin changes the form. The server decides the same way.
 */
export const skippedFields = (form: FormConfig | undefined, cols: Col[]): { field: string; label: string; why: 'gone' | 'kind'; stops: boolean }[] =>
  (cols.length ? form?.fields ?? [] : []).flatMap((f) => {
    const col = cols.find((c) => c.title === f.field)
    return col && isFormColumn(col) ? [] : [{ field: f.field, label: labelOf(f), why: col ? 'kind' as const : 'gone' as const, stops: !!f.required || (!!f.hidden && !!f.default?.trim()) }]
  })
