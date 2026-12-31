// "Duplicate" buttons. Two kinds: copies of a record (each with its own name and date), or "extra days" rows in a separate
// table that point back to the main record. Either way financial information stays on the original, so reports count it once.
// Pure helpers only (no database here): what the page may ask for, which fields the button names, and the date arithmetic.
export const MAX_COPIES = 60
export const NAME_UIDTS = ['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber']
export const DATE_UIDTS = ['Date', 'DateTime']

const bad = (message) => Object.assign(new Error(message), { status: 400 })

// ---------- days and times ----------
/** '2026-12-07' moved by n days. */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s

/** The time zone of the person pressing the button ("Europe/Dublin"), so a 10:00 class stays at 10:00 across a clock change. */
export function safeZone(zone) {
  if (typeof zone === 'string' && zone.length <= 64 && /^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(zone)) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return zone } catch { /* not a zone */ }
  }
  return 'UTC'
}

/** What a clock in `zone` shows at this instant, written as if it were UTC (so the difference is the zone's offset). */
function clockAt(ms, zone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
}
const offsetAt = (ms, zone) => clockAt(ms, zone) - Math.floor(ms / 1000) * 1000

/** The instant at which a clock in `zone` shows this day and time. */
function instantAt(day, h, mi, s, zone) {
  const wall = Date.parse(`${day}T00:00:00Z`) + ((h * 60 + mi) * 60 + s) * 1000
  const first = wall - offsetAt(wall, zone)
  return wall - offsetAt(first, zone)
}

const STAMP = /^(\d{4}-\d{2}-\d{2})([T ])(\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i
function parseStamp(value) {
  const m = String(value ?? '').trim().match(STAMP)
  if (!m) return undefined
  const [, day, sep, h, mi, s = '00', frac = '', off] = m
  let instant
  if (off) {
    const o = off.toUpperCase() === 'Z' ? 0 : (off[0] === '-' ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(3).replace(':', '') || 0))
    instant = Date.parse(`${day}T${h}:${mi}:${s}Z`) - o * 60000
    if (Number.isNaN(instant)) return undefined
  }
  return { day, sep, h, mi, s, frac, instant }
}
const stampText = (ms, sep = ' ') => `${new Date(ms).toISOString().slice(0, 19).replace('T', sep)}+00:00`

/** The calendar day of a stored date or date-time, as the person in `zone` sees it. Undefined when there is none. */
export function dayOf(value, zone) {
  const s = String(value ?? '').trim()
  if (isDay(s)) return s
  const p = parseStamp(s)
  if (!p) return undefined
  return p.instant === undefined ? p.day : new Date(clockAt(p.instant, zone)).toISOString().slice(0, 10)
}

/** A stored date or date-time moved by whole days, keeping the time on the clock. Anything unreadable is left alone. */
export function shiftValue(value, days, zone) {
  const s = String(value ?? '').trim()
  if (isDay(s)) return addDays(s, days)
  const p = parseStamp(s)
  if (!p) return value
  if (p.instant === undefined) return `${addDays(p.day, days)}${p.sep}${p.h}:${p.mi}:${p.s}${p.frac}` // no time zone stored: just the day changes
  if (!days) return value
  const clock = new Date(clockAt(p.instant, zone))
  const day = addDays(clock.toISOString().slice(0, 10), days)
  return stampText(instantAt(day, clock.getUTCHours(), clock.getUTCMinutes(), clock.getUTCSeconds(), zone), p.sep)
}

/** The main date of a copy: the chosen day, at the original's time of day (midnight when the original had no date). */
export function valueOnDay(original, chosen, uidt, zone) {
  const from = dayOf(original, zone)
  if (from) return shiftValue(original, daysBetween(from, chosen), zone)
  return uidt === 'Date' ? chosen : stampText(instantAt(chosen, 0, 0, 0, zone))
}

// ---------- what was asked for ----------
/** Only a day and a name are ever taken from the page for each copy; anything else it sends is ignored. */
export function readCopies(copies) {
  if (!Array.isArray(copies) || !copies.length) throw bad('Pick at least one day.')
  if (copies.length > MAX_COPIES) throw bad(`At most ${MAX_COPIES} copies at a time.`)
  return copies.map((c) => {
    const date = String(c?.date ?? ''), name = typeof c?.name === 'string' ? c.name.trim() : ''
    if (!isDay(date)) throw bad('Each copy needs a day, like 2026-12-07.')
    if (!name) throw bad('Give every copy a name.')
    if (name.length > 2000) throw bad('That name is too long.')
    return { date, name }
  })
}

/** The fields the button names, checked against the table as it is now. */
export function readSetup(button, cols) {
  const s = button?.copy ?? {}
  if (!s.nameField || !s.dateField) throw bad('This button needs a name field and a date field. Choose them in the builder.')
  const find = (field) => {
    const col = cols.find((c) => c.name === field)
    if (!col) throw bad(`The button uses “${field}”, which is not in the table any more.`)
    if (col.pk) throw bad(`“${field}” numbers the records, so a button cannot set it.`)
    return col
  }
  const name = find(s.nameField), date = find(s.dateField)
  if (!NAME_UIDTS.includes(name.uidt)) throw bad(`“${s.nameField}” is not a text field, so it cannot hold the name.`)
  if (!DATE_UIDTS.includes(date.uidt)) throw bad(`“${s.dateField}” is not a date field.`)
  const move = [...new Set(Array.isArray(s.moveFields) ? s.moveFields : [])]
    .filter((f) => typeof f === 'string' && f && f !== s.dateField && f !== s.nameField)
    .map((f) => { const col = find(f); if (!DATE_UIDTS.includes(col.uidt)) throw bad(`“${f}” is not a date field.`); return col })
  return { name, date, move }
}

// ---------- money ----------
const words = (t) => String(t).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ')
const MONEY = /(price|\bsales?\b|revenue|\bcosts?\b|\bfees?\b|\bpaid\b|payment|\bamount\b|deposit|balance|income|profit|\bvat\b|\btax\b|takings|invoice|[€£$])/i
const TOTAL = /\btotals?\b/i
const COUNTED = /(attend|seat|people|person|guest|booking|count|qty|quantity|number|\bno\b|student|place|space|hour|day|session)/i
/** A first guess, used until the builder has ticked the money fields themselves. ("Total attendees" is a count, not money.) */
export function looksLikeMoney(name, uidt) {
  if (uidt === 'Currency') return true
  const w = words(name)
  return MONEY.test(w) || (TOTAL.test(w) && !COUNTED.test(w))
}

/** The record's money fields: the ones ticked on the button, or the guess. Never the key, the name or a date the button sets. */
export function moneyFields(copy, cols) {
  const set = new Set([copy?.nameField, copy?.dateField, ...(copy?.moveFields ?? [])])
  const ticked = Array.isArray(copy?.money) ? copy.money : cols.filter((c) => looksLikeMoney(c.name, c.uidt)).map((c) => c.name)
  return cols.filter((c) => !c.pk && !set.has(c.name) && ticked.includes(c.name)).map((c) => c.name)
}

/** The money fields the person ticked in the warning to copy anyway: only ones the warning listed. */
export function readKeep(keep, money) {
  if (keep === undefined) return []
  if (!Array.isArray(keep) || keep.some((f) => !money.includes(f))) throw bad('Only the money fields listed in the warning can be ticked.')
  return [...new Set(keep)]
}

// ---------- extra days in a table of their own ----------
/** Column kinds a database or NocoDB works out or fills in itself. */
const COMPUTED = new Set(['ID', 'AutoNumber', 'Formula', 'Rollup', 'Lookup', 'Links', 'LinkToAnotherRecord', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'Order', 'Button', 'QrCode', 'Barcode', 'ForeignKey'])
const NUMBERS = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year']
const LINK_UIDTS = ['Number', 'Decimal', 'SingleLineText', 'LongText', 'ForeignKey']
const bookkeeping = (name) => /^((created|updated)[ _]?(at|by)|nc[ _]?order)$/i.test(name)

/** Can a value of one kind of field go into another? */
export function fits(from, to) {
  if (COMPUTED.has(from) || COMPUTED.has(to)) return false
  if (from === to) return true
  if (to === 'SingleLineText' || to === 'LongText') return [...NAME_UIDTS, 'SingleSelect', ...NUMBERS, 'Checkbox', 'Date', 'DateTime'].includes(from)
  if (to === 'SingleSelect') return NAME_UIDTS.includes(from)
  if (NAME_UIDTS.includes(to)) return NAME_UIDTS.includes(from)
  if (NUMBERS.includes(to)) return NUMBERS.includes(from)
  return to === 'DateTime' && from === 'Date'
}

/** The same for two columns. Postgres keeps pictures as text, and an empty column of them still looks like text (`base` is what it really holds). */
export function columnFits(from, to) {
  if (to.uidt === 'Attachment' && from.uidt !== 'Attachment') return false
  const kind = (c) => (c.uidt === 'Attachment' && c.base) || c.uidt
  return fits(kind(from), kind(to))
}

/** The link, name and date columns of the new table, as the button names them. */
export function readDays(days, dayCols) {
  if (!days?.linkField || !days.nameField || !days.dateField) throw bad('Choose the link, name and date columns of the new table in the builder.')
  const find = (field) => {
    const col = dayCols.find((c) => c.name === field)
    if (!col) throw bad(`The new table has no column “${field}” any more.`)
    if (col.pk) throw bad(`“${field}” numbers the rows of the new table, so a button cannot set it.`)
    return col
  }
  const link = find(days.linkField), name = find(days.nameField), date = find(days.dateField)
  if (new Set([link.name, name.name, date.name]).size !== 3) throw bad('The link, name and date must be three different columns.')
  if (!LINK_UIDTS.includes(link.uidt)) throw bad(`“${link.name}” cannot hold the main record's number. Use a number field.`)
  if (!NAME_UIDTS.includes(name.uidt)) throw bad(`“${name.name}” is not a text field, so it cannot hold the name.`)
  if (!DATE_UIDTS.includes(date.uidt)) throw bad(`“${date.name}” is not a date field.`)
  return { link, name, date }
}

/** The other columns of the new table that a day row can take a value in. */
export const dayTargets = (days, dayCols) => dayCols.filter((c) => !c.pk && !COMPUTED.has(c.uidt) && !bookkeeping(c.name) && ![days.linkField, days.nameField, days.dateField].includes(c.name))

/**
 * Which column of the new table gets which field of the main record. What the person chose (`asked`) is used unless the
 * builder locked the connections. A money field can never be connected.
 */
export function readConnect(days, mainCols, dayCols, money, asked) {
  const wanted = asked !== undefined && !days.locked ? asked : days.connect ?? {}
  if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted)) throw bad('The connections between the tables are unreadable.')
  const targets = dayTargets(days, dayCols)
  const out = []
  for (const [to, from] of Object.entries(wanted)) {
    if (!from) continue
    const t = targets.find((c) => c.name === to)
    if (!t) throw bad(`“${to}” in the new table cannot be filled in.`)
    const f = mainCols.find((c) => c.name === from)
    if (!f || f.pk) throw bad(`“${from}” is not a field of this record that can be connected.`)
    if (money.includes(f.name)) throw bad(`“${from}” is financial information, which stays on the main record.`)
    if (!columnFits(f, t)) throw bad(`“${from}” cannot go into “${to}”: they hold different kinds of value.`)
    out.push({ to: t, from: f })
  }
  return out
}

/** The date a day row gets: the chosen day, with the main record's time of day when both hold times. */
function dayValue(original, chosen, fromUidt, toUidt, zone) {
  if (toUidt === 'Date') return chosen
  return fromUidt === 'DateTime' && dayOf(original, zone) ? valueOnDay(original, chosen, 'DateTime', zone) : stampText(instantAt(chosen, 0, 0, 0, zone))
}

/** The rows to send to NocoDB for the new table: a link to the main record, the name, the date and the connected fields. */
export function nocoDays(setup, days, connect, original, key, copies, zone) {
  const from = dayOf(original?.[setup.date.name], zone)
  const moving = new Set(setup.move.map((c) => c.name))
  return copies.map(({ date, name }) => {
    const rec = {
      [days.link.name]: NUMBERS.includes(days.link.uidt) || days.link.uidt === 'ForeignKey' ? Number(key) : String(key),
      [days.name.name]: name,
      [days.date.name]: dayValue(original?.[setup.date.name], date, setup.date.uidt, days.date.uidt, zone),
    }
    for (const c of connect) {
      let v = original?.[c.from.name]
      if (v === undefined) continue
      if (v && from && moving.has(c.from.name)) v = shiftValue(v, daysBetween(from, date), zone)
      rec[c.to.name] = c.from.uidt === 'Attachment' && Array.isArray(v) ? v.map(bareFile) : v
    }
    return rec
  })
}

// ---------- NocoDB ----------
/** Column kinds NocoDB works out or fills in itself (or that tie other records to this one): a copy must not send them. */
const NOCO_OWN = new Set(['ID', 'AutoNumber', 'Formula', 'Rollup', 'Lookup', 'Links', 'LinkToAnotherRecord', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'Order', 'Button', 'QrCode', 'Barcode'])
export const nocoLeavesOut = (c) => !!(c.pk || c.ai || NOCO_OWN.has(c.uidt) || (c.system && c.uidt !== 'ForeignKey'))
const bareFile = (f) => (f && typeof f === 'object' ? Object.fromEntries(Object.entries(f).filter(([k]) => !['signedPath', 'signedUrl', 'thumbnails'].includes(k))) : f)

/** The records to send to NocoDB: the original's own values, with the name, the date and the ticked dates changed. */
export function nocoCopies(metaCols, original, setup, copies, zone, leaveOut = []) {
  const base = {}
  for (const c of metaCols) {
    if (nocoLeavesOut(c) || leaveOut.includes(c.title) || original?.[c.title] === undefined) continue
    const v = original[c.title]
    base[c.title] = c.uidt === 'Attachment' && Array.isArray(v) ? v.map(bareFile) : v
  }
  const from = dayOf(original?.[setup.date.name], zone)
  return copies.map(({ date, name }) => {
    const rec = { ...base, [setup.name.name]: name, [setup.date.name]: valueOnDay(original?.[setup.date.name], date, setup.date.uidt, zone) }
    if (from) for (const m of setup.move) if (original?.[m.name]) rec[m.name] = shiftValue(original[m.name], daysBetween(from, date), zone)
    return rec
  })
}
