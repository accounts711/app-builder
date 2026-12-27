// Available times: which times each weekday has, which are blocked on a day, and the rows a change writes. The same rules as the
// builder's times-core.ts (server/test/times.test.mjs compares the two).

/** Minutes after midnight of a clock time ("14:30", "2:30 pm", "14:30:00", "2pm"); undefined for anything else. */
export function clockOf(v) {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap])\.?m?\.?$|^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/i.exec(String(v ?? '').trim())
  if (!m) return undefined
  const min = Number(m[2] ?? m[5] ?? 0)
  let h = Number(m[1] ?? m[4])
  if (min > 59 || h > 23 || (m[3] && (h > 12 || h < 1))) return undefined
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)
  return h * 60 + min
}
/** Two ways of writing one time are the same time: "9:00", "09:00:00" and "9am". Anything else is compared by its words. */
export function timeKey(v) {
  const s = v.trim(), at = /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/.exec(s), c = clockOf(at ? at[1] : s)
  return c !== undefined ? 'm' + c : s.toLowerCase().replace(/\s+/g, ' ')
}
/** By the clock; times written another way ("10:00 - 11:00") by the first time in them, then by their words. */
const orderKey = (v) => { const k = timeKey(v), c = k[0] === 'm' && /^m\d+$/.test(k) ? Number(k.slice(1)) : clockOf(/^\S+(?:\s*[ap]m)?/i.exec(v.trim())?.[0] ?? ''); return c ?? 9999 }
export const byTime = (a, b) => orderKey(a) - orderKey(b) || (a < b ? -1 : a > b ? 1 : 0)
/** The times in one value: "10:00, 10:30", a list with a line each, a dropdown with several choices, or ["10:00"]. Each once. */
export function splitTimes(v) {
  let list = Array.isArray(v) ? v : []
  if (typeof v === 'string') {
    if (/^\s*\[/.test(v)) { try { const j = JSON.parse(v); if (Array.isArray(j)) list = j } catch { /* not a list after all */ } }
    if (!list.length) list = v.split(/[,;|\n]+/)
  }
  const seen = new Set()
  return list.map((x) => String(x ?? '').trim()).filter((x) => { const k = timeKey(x); return x !== '' && !/^\[\s*\]$/.test(x) && !seen.has(k) && !!seen.add(k) })
}
/** How a table writes several times in one value, learned from the rows it has. */
export function joinerOf(values) {
  let sep = ', '
  for (const v of values) {
    if (typeof v !== 'string') continue
    if (/^\s*\[/.test(v)) return (t) => JSON.stringify(t)
    const m = /\S(\s*[,;|\n]\s*)\S/.exec(v)
    if (m) { sep = m[1]; break }
  }
  return (t) => t.join(sep)
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
/** The weekdays a value names (0 = Sunday): "Monday", "Mon, Tue", "Weekdays", or a number with 1 = Monday and 7 or 0 = Sunday. */
export function weekdaysOf(v) {
  const out = new Set()
  for (const p of (Array.isArray(v) ? v : String(v ?? '').split(/[,;|/\n]+/)).map((x) => String(x).trim().toLowerCase())) {
    if (/^[0-7]$/.test(p)) out.add(Number(p) % 7)
    else if (p.startsWith('weekday')) [1, 2, 3, 4, 5].forEach((d) => out.add(d))
    else if (p.startsWith('weekend')) [0, 6].forEach((d) => out.add(d))
    else if (/^(every ?day|daily|all)$/.test(p)) [0, 1, 2, 3, 4, 5, 6].forEach((d) => out.add(d))
    else { const i = DAYS.indexOf(p.slice(0, 3)); if (i >= 0) out.add(i) }
  }
  return [...out]
}
/** The times of each weekday, in order. */
export function patternOf(rows, dayField, timeField) {
  const out = DAYS.map(() => [])
  for (const r of rows) for (const d of weekdaysOf(r[dayField])) for (const t of splitTimes(r[timeField])) if (!out[d].some((x) => timeKey(x) === timeKey(t))) out[d].push(t)
  return out.map((l) => l.sort(byTime))
}
export const weekdayOf = (day) => new Date(day + 'T00:00:00Z').getUTCDay()
/** The day in a date value ("2026-11-09"); undefined when it is not one. */
export function dayOf(v) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|\+00:?00)?)?$/.exec(String(v ?? '').trim())
  return m && !Number.isNaN(Date.parse(m[1])) ? m[1] : undefined
}

/** What is blocked, by day. A row with a date and no times is a day that was opened again. `unread`: rows whose date is not one. */
export function blockedOf(rows, b, pk) {
  const days = new Map()
  let unread = 0
  for (const r of rows) {
    const day = dayOf(r[b.dateField ?? '']), times = splitTimes(r[b.timeField ?? '']), reason = String((b.reasonField ? r[b.reasonField] : '') ?? '').trim()
    if (!day) { if (times.length) unread++; continue }
    const d = days.get(day) ?? { rows: [], times: [], reason: '' }
    d.rows.push({ key: r[pk], times, reason })
    for (const t of times) if (!d.times.some((x) => timeKey(x) === timeKey(t))) d.times.push(t)
    if (times.length && !d.reason) d.reason = reason
    d.times.sort(byTime)
    days.set(day, d)
  }
  return { days, unread }
}
export function dayState(pattern, blocked) {
  if (!pattern.length) return 'closed'
  const off = new Set(blocked.map(timeKey)), n = pattern.filter((t) => off.has(timeKey(t))).length
  return n === 0 ? 'open' : n === pattern.length ? 'blocked' : 'part'
}
export const sameTimes = (a, b) => { const x = new Set(a.map(timeKey)), y = new Set(b.map(timeKey)); return x.size === y.size && [...x].every((k) => y.has(k)) }

/** One day as it should be. `seen` = the times that were blocked on the screen it was changed on. */
/**
 * The rows that change to make a day so. Never deletes one: a row whose times are taken away stays, empty, and is used again the
 * next time that day is blocked.
 */
export function planDay(c, now, shape) {
  const want = [...c.times].sort(byTime), done = new Set(), wanted = new Set(want.map(timeKey))
  const rows = (now?.rows ?? []).map((r) => ({ r, keep: r.times.filter((t) => { const k = timeKey(t); return wanted.has(k) && !done.has(k) && !!done.add(k) }) }))
  const left = want.filter((t) => !done.has(timeKey(t))), make = []
  if (shape === 'time') for (const t of left) { const free = rows.find((x) => !x.keep.length); if (free) free.keep = [t]; else make.push([t]) }
  else if (left.length) { const one = rows.find((x) => x.keep.length) ?? rows[0]; if (one) one.keep = [...one.keep, ...left].sort(byTime); else make.push(left) }
  return [
    ...rows.filter((x) => !sameTimes(x.keep, x.r.times) || (x.keep.length > 0 && x.r.reason !== c.reason)).map((x) => ({ day: c.day, key: x.r.key, times: x.keep, reason: x.keep.length ? c.reason : '', was: x.r })),
    ...make.map((times) => ({ day: c.day, times, reason: c.reason })),
  ]
}

const list = (v) => (Array.isArray(v) ? v.filter((f) => f && typeof f === 'object') : [])
/** The fields the weekly table's filters look at. */
export const filterFields = (filters) => list(filters).flatMap((f) => (Array.isArray(f.any) ? filterFields(f.any) : typeof f.field === 'string' && f.field ? [f.field] : []))
/** Does a weekly row pass its table's filters? As the page reads them; a filter on dates or numbers is left to the page. */
export function passes(row, filters) {
  const text = (v) => (v == null ? '' : Array.isArray(v) ? v.map(text).join(', ') : String(v))
  const one = (f) => {
    if (Array.isArray(f.any)) { const any = list(f.any); return !any.length || any.some(one) }
    if (!f.field || f.date) return true
    const raw = row[f.field], s = text(raw), blank = s === '' || s === '[]' || s === '{}', on = raw === true || raw === 1 || raw === '1' || raw === 'true'
    const among = () => (Array.isArray(f.values) ? f.values : []).some((v) => v === s || (Array.isArray(raw) && raw.map(text).includes(v)))
    switch (f.op) {
      case 'eq': return !f.value || s === String(f.value)
      case 'neq': return !f.value || s !== String(f.value)
      case 'like': return s.toLowerCase().includes(String(f.value ?? '').toLowerCase())
      case 'blank': return blank
      case 'notblank': return !blank
      case 'checked': return on
      case 'unchecked': return !on
      case 'anyof': return !f.values?.length || among()
      case 'noneof': return !among()
      default: return true
    }
  }
  return list(filters).every(one)
}
