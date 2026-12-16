// Pure helpers for "duplicate" buttons (copies of a record, or extra days in a table of their own). Types only at run time,
// so tests can load this file. The server has the same money guess and field rules (server/duplicate.mjs); keep them in step.
// Days are written 'YYYY-MM-DD' and mean the day on the viewer's own calendar.
import type { ActionButton, ColumnMeta, DaysSetup, DuplicateSetup, NcRecord } from './types'

export const MAX_COPIES = 60
const NAME_UIDTS = ['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber']
const DATE_UIDTS = ['Date', 'DateTime']

export const isDuplicate = (b: ActionButton) => b.kind === 'duplicate'
export const nameColumns = (cols: ColumnMeta[]) => cols.filter((c) => !c.pk && NAME_UIDTS.includes(c.uidt))
export const dateColumns = (cols: ColumnMeta[]) => cols.filter((c) => !c.pk && DATE_UIDTS.includes(c.uidt))

/** Timestamps the database keeps for itself: never offered as the date to pick, nor guessed as the name. */
const bookkeeping = (title: string) => /^(created|updated|modified|last ?modified)[ _]?(at|on|time|date|by)?$/i.test(title.trim())

/** The fields a new button starts with: the likeliest name and date of the table. The builder can change both. */
export function defaultSetup(cols: ColumnMeta[]): DuplicateSetup {
  const names = nameColumns(cols).filter((c) => !bookkeeping(c.title)), dates = dateColumns(cols).filter((c) => !bookkeeping(c.title))
  return {
    nameField: (names.find((c) => /name|title/i.test(c.title)) ?? names[0])?.title,
    dateField: (dates.find((c) => /start|date|when/i.test(c.title)) ?? dates[0])?.title,
    moveFields: [],
  }
}

/** What is wrong with the button's choice of fields, in words; undefined when it can be used. */
export function setupProblem(s: DuplicateSetup | undefined, cols: ColumnMeta[]): string | undefined {
  if (!s?.nameField || !s.dateField) return 'This button needs a name field and a date field. Choose them in the builder.'
  for (const f of [s.nameField, s.dateField, ...(s.moveFields ?? [])]) if (!cols.some((c) => c.title === f)) return `This button uses “${f}”, which is not in the table any more.`
  return undefined
}

// ---------- money ----------
const words = (t: string) => t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ')
const MONEY = /(price|\bsales?\b|revenue|\bcosts?\b|\bfees?\b|\bpaid\b|payment|\bamount\b|deposit|balance|income|profit|\bvat\b|\btax\b|takings|invoice|[€£$])/i
const TOTAL = /\btotals?\b/i
const COUNTED = /(attend|seat|people|person|guest|booking|count|qty|quantity|number|\bno\b|student|place|space|hour|day|session)/i
/** A first guess, used until the builder has ticked the money fields. ("Total attendees" is a count, not money.) */
export function looksLikeMoney(c: ColumnMeta): boolean {
  if (c.uidt === 'Currency') return true
  const w = words(c.title)
  return MONEY.test(w) || (TOTAL.test(w) && !COUNTED.test(w))
}

/** The record's money fields: the ones ticked on the button, or the guess. Never the key, the name or a date the button sets. */
export function moneyFields(s: DuplicateSetup | undefined, cols: ColumnMeta[]): string[] {
  const set = new Set([s?.nameField, s?.dateField, ...(s?.moveFields ?? [])])
  const ticked = s?.money ?? cols.filter(looksLikeMoney).map((c) => c.title)
  return cols.filter((c) => !c.pk && !set.has(c.title) && ticked.includes(c.title)).map((c) => c.title)
}

// ---------- extra days in a table of their own ----------
const COMPUTED = ['ID', 'AutoNumber', 'Formula', 'Rollup', 'Lookup', 'Links', 'LinkToAnotherRecord', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'Order', 'Button', 'QrCode', 'Barcode', 'ForeignKey']
const NUMBERS = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year']
export const linkColumns = (cols: ColumnMeta[]) => cols.filter((c) => !c.pk && ['Number', 'Decimal', 'SingleLineText', 'LongText', 'ForeignKey'].includes(c.uidt))

/** Can a value of one kind of field go into another? */
export function fits(from: string, to: string): boolean {
  if (COMPUTED.includes(from) || COMPUTED.includes(to)) return false
  if (from === to) return true
  if (to === 'SingleLineText' || to === 'LongText') return [...NAME_UIDTS, 'SingleSelect', ...NUMBERS, 'Checkbox', 'Date', 'DateTime'].includes(from)
  if (to === 'SingleSelect') return NAME_UIDTS.includes(from)
  if (NAME_UIDTS.includes(to)) return NAME_UIDTS.includes(from)
  if (NUMBERS.includes(to)) return NUMBERS.includes(from)
  return to === 'DateTime' && from === 'Date'
}

export const dayTargets = (d: DaysSetup, dayCols: ColumnMeta[]) => dayCols.filter((c) => !c.pk && !COMPUTED.includes(c.uidt) && !/^((created|updated)[ _]?(at|by)|nc[ _]?order)$/i.test(c.title) && ![d.linkField, d.nameField, d.dateField].includes(c.title))
export const sourcesFor = (target: ColumnMeta, mainCols: ColumnMeta[], money: string[]) => mainCols.filter((c) => !c.pk && !money.includes(c.title) && fits(c.uidt, target.uidt))

const lax = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/** Columns of the new table that have a same-named field on the record are connected to it to start with. */
export function autoConnect(d: DaysSetup, mainCols: ColumnMeta[], dayCols: ColumnMeta[], money: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const t of dayTargets(d, dayCols)) { const same = sourcesFor(t, mainCols, money).find((c) => lax(c.title) === lax(t.title)); if (same) out[t.title] = same.title }
  return out
}

/** The likeliest link, name and date columns of a table chosen for extra days. */
export function guessDays(dayCols: ColumnMeta[]): Pick<DaysSetup, 'linkField' | 'nameField' | 'dateField'> {
  const links = linkColumns(dayCols).filter((c) => !bookkeeping(c.title))
  const link = links.find((c) => /main|event|parent|record|link/i.test(c.title) && !/name|title/i.test(c.title)) ?? links.find((c) => c.uidt === 'Number')
  const names = nameColumns(dayCols).filter((c) => c.title !== link?.title && !bookkeeping(c.title)), dates = dateColumns(dayCols).filter((c) => !bookkeeping(c.title))
  return { linkField: link?.title, nameField: (names.find((c) => /name|title/i.test(c.title)) ?? names[0])?.title, dateField: (dates.find((c) => /date|day|start|when/i.test(c.title)) ?? dates[0])?.title }
}

// ---------- days ----------
const pad = (n: number) => String(n).padStart(2, '0')
export const dayText = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const dayDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d) }
export const addDays = (day: string, n: number) => { const d = dayDate(day); return dayText(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)) }
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)

/** A stored date or date-time: its day on the viewer's calendar and, for a date-time, the time on their clock ("10:30"). */
export function whenOf(value: unknown): { day: string; time?: string } | undefined {
  const s = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { day: s }
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return undefined
  const d = new Date(s.replace(' ', 'T'))
  return Number.isNaN(+d) ? undefined : { day: dayText(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** The days of a month laid out in weeks that start on Monday; blanks (undefined) pad the first week. `month` is 0 for January. */
export function monthDays(year: number, month: number): (string | undefined)[] {
  const blanks = (new Date(year, month, 1).getDay() + 6) % 7
  const count = new Date(year, month + 1, 0).getDate()
  return [...Array<undefined>(blanks).fill(undefined), ...Array.from({ length: count }, (_, i) => dayText(new Date(year, month, i + 1)))]
}

// ---------- the chosen copies ----------
export interface Copy { date: string; name: string }

/** Clicking a day adds a copy for it (named like the original) or takes that day's copy away. Kept in date order. */
export function toggleDay(copies: Copy[], date: string, name: string): Copy[] {
  if (copies.some((c) => c.date === date)) return copies.filter((c) => c.date !== date)
  if (copies.length >= MAX_COPIES) return copies
  return [...copies, { date, name }].sort((a, b) => a.date.localeCompare(b.date))
}

export const ready = (copies: Copy[]) => copies.length > 0 && copies.every((c) => c.name.trim() !== '')

// ---------- demo mode (the builder without a server) ----------
function moved(value: unknown, days: number): unknown {
  const s = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return addDays(s, days)
  const when = whenOf(s)
  if (!when) return value
  const d = new Date(s.replace(' ', 'T'))
  d.setDate(d.getDate() + days)
  return /(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? d.toISOString() : `${dayText(d)}${s.slice(10)}`
}

/** The extra-day row the server would add, for the sample data. */
export function dayRow(main: NcRecord, key: unknown, s: DuplicateSetup, connect: Record<string, string>, copy: Copy): NcRecord {
  const d = s.days!
  const from = whenOf(main[s.dateField!])
  const out: NcRecord = { [d.linkField!]: key, [d.nameField!]: copy.name.trim(), [d.dateField!]: copy.date }
  for (const [to, field] of Object.entries(connect)) {
    if (!field) continue
    const v = main[field]
    out[to] = v && from && (s.moveFields ?? []).includes(field) ? moved(v, daysBetween(from.day, copy.date)) : v
  }
  return out
}

/** What the server does, done to a sample row: the sample data has no server to ask. */
export function copyRow(row: NcRecord, setup: DuplicateSetup, copy: Copy): NcRecord {
  const out: NcRecord = { ...row }
  const from = whenOf(row[setup.dateField!])?.day
  out[setup.nameField!] = copy.name.trim()
  out[setup.dateField!] = from ? moved(row[setup.dateField!], daysBetween(from, copy.date)) : copy.date
  if (from) for (const f of setup.moveFields ?? []) if (row[f] && f !== setup.dateField) out[f] = moved(row[f], daysBetween(from, copy.date))
  return out
}
