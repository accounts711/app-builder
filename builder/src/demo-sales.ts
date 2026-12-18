// The demo app's sales tables for "Chart over time" (ported from the approved mockup): one table per department, each with
// its own field names and awkward types (text dates, text money, cents, price × quantity), plus the old system's single
// table that holds every department until the department tables started 18 months ago. About 800 days, seeded, so the
// same every time for the same day. Values are written as NocoDB sends them (DateTime "YYYY-MM-DD HH:MM:SS+00:00").
// (No relative runtime imports except other pure files: the tests run this file straight from the TypeScript source.)
import type { ColumnMeta, NcRecord } from './types'
import { addMonthsClamp, guessFieldMap, type FieldMap } from './timechart-core.ts'

export interface DemoSalesTable { id: string; title: string; columns: ColumnMeta[]; rows: NcRecord[] }

const DAY = 86400000, HOUR = 3600000
const DEPTS = ['Classes', 'Workshops', 'Open studio', 'Events', 'Gift vouchers']
const PRICES = [25, 45, 15, 30, 50]
type FT = 'datetime' | 'date' | 'text' | 'currency' | 'decimal' | 'number' | 'select'
const UIDT: Record<FT, string> = { datetime: 'DateTime', date: 'Date', text: 'SingleLineText', currency: 'Currency', decimal: 'Decimal', number: 'Number', select: 'SingleSelect' }
const TABLE_DEFS: { id: string; name: string; fields: [string, FT, string[]?][] }[] = [
  { id: 'class_bookings', name: 'Class bookings', fields: [['Booked on', 'datetime'], ['Price paid', 'currency'], ['Places', 'number'], ['Class', 'select', ['Wheel basics', 'Intermediate wheel', 'Handbuilding']], ['Booked via', 'select', ['Online', 'Front desk']]] },
  { id: 'workshop_tickets', name: 'Workshop tickets', fields: [['Sold at', 'datetime'], ['Ticket price', 'decimal'], ['Quantity', 'number'], ['Workshop', 'text'], ['Channel', 'select', ['Online', 'Desk']]] },
  { id: 'open_studio_passes', name: 'Open studio passes', fields: [['Date', 'date'], ['Fee', 'currency']] },
  { id: 'event_tickets', name: 'Event tickets', fields: [['Purchase date', 'text'], ['Total', 'text'], ['Tickets', 'number'], ['Event', 'text'], ['Source', 'select', ['Website', 'Box office']]] },
  { id: 'gift_vouchers', name: 'Gift vouchers', fields: [['Issued', 'datetime'], ['Value', 'currency'], ['Sold by', 'select', ['Online', 'Desk']]] },
  { id: 'old_ticket_sales', name: 'All ticket sales (old system)', fields: [['Sold', 'datetime'], ['Department', 'select', DEPTS], ['Amount', 'currency'], ['Tickets', 'number']] },
]
/** The demo tables' ids, in order. */
export const DEMO_SALES_IDS = TABLE_DEFS.map((d) => d.id)

function mulberry32(a: number) {
  return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
function poisson(lam: number, rnd: () => number) { if (lam <= 0) return 0; const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= rnd() } while (p > L); return k - 1 }
function sod(t: number) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
function addDays(t: number, n: number) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() }
const pad2 = (n: number) => String(n).padStart(2, '0')
/** A moment as NocoDB sends a DateTime / CreatedTime value: "2026-12-18 14:05:09+00:00". */
export const ncDateTime = (t: number) => new Date(t).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '+00:00')
const localYmd = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }

/**
 * The six demo tables (five departments + the old mixed table), ~800 days up to `now`. Each row has Id and CreatedAt like
 * NocoDB rows. 12 event rows have a purchase date nobody can read; ~300 older class bookings were "imported" on one afternoon
 * 5 months ago (their CreatedAt is that day); the old table's rows were all entered on the day the department tables started.
 */
export function demoSalesTables(now: Date | number): DemoSalesTable[] {
  const nowMs = typeof now === 'number' ? now : +now
  const rnd = mulberry32(0x5EED2026)
  const today0 = sod(nowMs), first = addDays(today0, -800)
  // the department tables started on the 1st of the month 18 months ago; everything before is in the old system's single table
  const c18 = new Date(addMonthsClamp(today0, -18)), cutover = new Date(c18.getFullYear(), c18.getMonth(), 1).getTime()
  const RATE = [7, 3.4, 6, 2.2, 1.5]                       // average sales a day per department
  const WDM = [1.55, 0.12, 0.8, 0.9, 1.0, 1.25, 1.85]      // Sun..Sat: weekends busy, Mondays closed-ish
  const DESK_H = [[10, 11, 12, 13, 14, 17, 18, 19], [10, 11, 13, 14, 15], [10, 11, 12, 13, 14, 15, 16, 17], [16, 17, 18, 19, 20], [11, 12, 13, 14, 15, 16]]
  const ONLINE_H = [7, 8, 9, 10, 11, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 20, 21, 21, 22, 23]
  const CLASS_NAMES = ['Wheel basics', 'Intermediate wheel', 'Handbuilding']
  const WORKSHOPS: [string, number][] = [['Raku firing day', 55], ['Glaze lab', 40], ['Throwing bigger pots', 45], ['Family clay morning', 35]]
  const EVENTS = ['Late night throwing', 'Pottery and pizza', 'Kiln opening', 'Winter market']
  // raw values first (times as ms), turned into NocoDB values at the end
  const raw: Record<string, { row: Record<string, unknown>; created: number }[]> = Object.fromEntries(TABLE_DEFS.map((d) => [d.id, []]))
  const push = (id: string, row: Record<string, unknown>, created: number) => { raw[id].push({ row, created }) }
  for (let day = first; day <= today0; day = addDays(day, 1)) {
    const d = new Date(day), y = d.getFullYear(), mo = d.getMonth(), dom = d.getDate(), dow = d.getDay()
    const holiday = (mo === 11 && (dom === 25 || dom === 26)) || (mo === 0 && dom === 1)
    const shut = rnd() < 0.012                                 // a few empty days
    if (holiday || shut) continue
    const growth = Math.pow(1.08, -(today0 - day) / (365.25 * DAY))   // ~8% a year
    const noise = 0.8 + 0.4 * rnd()
    for (let k = 0; k < 5; k++) {
      let lam = RATE[k] * WDM[dow] * growth * noise
      if (mo === 11) lam *= k === 4 ? 3.2 : 1.4; else if (mo === 10) lam *= k === 4 ? 1.6 : 1.1; else if (mo === 0) lam *= 0.85
      if (k === 0 && (mo === 6 || mo === 7)) lam *= 0.45; else if (k === 0 && mo === 5) lam *= 0.8   // summer dip for Classes
      if (k === 3 && mo >= 9) lam *= 1.3
      const n = poisson(lam, rnd)
      for (let i = 0; i < n; i++) {
        const isOnline = rnd() < (k === 4 ? 0.85 : 0.58)
        const hrs = isOnline ? ONLINE_H : DESK_H[k]
        const h = hrs[Math.floor(rnd() * hrs.length)]
        const t = new Date(y, mo, dom, h, Math.floor(rnd() * 60), Math.floor(rnd() * 60)).getTime()
        const u = rnd(), pick = rnd()
        const tickets = k === 4 ? (u < 0.75 ? 1 : 2) : u < 0.55 ? 1 : u < 0.8 ? 2 : u < 0.92 ? 3 : 4
        if (t > nowMs) continue
        const created = t + (isOnline ? Math.floor(rnd() * 90) * 1000 : 0)
        if (day < cutover) { push('old_ticket_sales', { 'Sold': t, 'Department': DEPTS[k], 'Amount': tickets * PRICES[k], 'Tickets': tickets }, cutover + 10 * HOUR + i * 1000); continue }
        switch (k) {
          case 0: push('class_bookings', { 'Booked on': t, 'Price paid': tickets * 25, 'Places': tickets, 'Class': CLASS_NAMES[pick < 0.5 ? 0 : pick < 0.8 ? 1 : 2], 'Booked via': isOnline ? 'Online' : 'Front desk' }, created); break
          case 1: { const w = WORKSHOPS[Math.floor(pick * WORKSHOPS.length)]; push('workshop_tickets', { 'Sold at': t, 'Ticket price': w[1], 'Quantity': tickets, 'Workshop': w[0], 'Channel': isOnline ? 'Online' : 'Desk' }, created); break }
          case 2: for (let p = 0; p < tickets; p++) push('open_studio_passes', { 'Date': sod(t), 'Fee': 15 }, created); break   // one row per pass
          case 3: {
            const amt = tickets * 30, text = `${pad2(dom)}/${pad2(mo + 1)}/${y} ${pad2(new Date(t).getHours())}:${pad2(new Date(t).getMinutes())}`
            const total = pick < 0.04 ? amt.toFixed(2).replace('.', ',') : pick < 0.08 ? String(amt) : '€' + amt.toFixed(2)   // typed by hand: a few without the € sign
            push('event_tickets', { 'Purchase date': text, 'Total': total, 'Tickets': tickets, 'Event': EVENTS[Math.floor(pick * 1000) % EVENTS.length], 'Source': isOnline ? 'Website' : 'Box office' }, created); break
          }
          default: push('gift_vouchers', { 'Issued': t, 'Value': tickets * 5000, 'Sold by': isOnline ? 'Online' : 'Desk' }, created)   // stored in cents
        }
      }
    }
  }
  // 12 event rows have a purchase date nobody can read
  const ev = raw.event_tickets, BAD = ['TBC', 'see email', '', 'next Friday']
  for (let p = 0, guard = 0; p < 12 && ev.length > 50 && guard < 5000; guard++) { const r = Math.floor(rnd() * ev.length); if (/^\d/.test(String(ev[r].row['Purchase date']))) { ev[r].row['Purchase date'] = BAD[p % 4]; p++ } }
  // ~300 older class bookings were imported in bulk on one afternoon 5 months ago: their Created date is the import day
  const imp = new Date(addMonthsClamp(today0, -5)), importAt = new Date(imp.getFullYear(), imp.getMonth(), imp.getDate(), 14, 5).getTime()
  const cb = raw.class_bookings, oldCut = addDays(today0, -240)
  let C = 0
  while (C < cb.length && (cb[C].row['Booked on'] as number) < oldCut) C++
  const picked = new Uint8Array(C)
  for (let p = 0; p < 300 && C > 600;) { const r = Math.floor(rnd() * C); if (picked[r]) continue; picked[r] = 1; cb[r].created = importAt + p * 1500; p++ }
  // as NocoDB sends them
  return TABLE_DEFS.map((def) => {
    const columns: ColumnMeta[] = [{ title: 'Id', uidt: 'ID', pk: true }]
    for (const [title, ft, options] of def.fields) columns.push(options ? { title, uidt: UIDT[ft], options: [...options] } : { title, uidt: UIDT[ft] })
    columns.push({ title: 'CreatedAt', uidt: 'CreatedTime' })
    const rows = raw[def.id].map(({ row, created }, i) => {
      const out: NcRecord = { Id: i + 1 }
      for (const [title, ft] of def.fields) {
        const v = row[title]
        out[title] = ft === 'datetime' ? ncDateTime(v as number) : ft === 'date' ? localYmd(v as number) : v
      }
      out.CreatedAt = ncDateTime(created)
      return out
    })
    return { id: def.id, title: def.name, columns, rows }
  })
}

/**
 * The demo app's "Matching fields": automatic guesses, most already checked by the owner; two are still "Guessed — check"
 * (the event tickets' text date and the gift vouchers' money in cents), and gift vouchers are not tickets.
 */
export function demoSalesFieldMap(tables: DemoSalesTable[], connectionId?: string): FieldMap {
  const fm = guessFieldMap(tables.map((t) => ({ connectionId, tableId: t.id, title: t.title, columns: t.columns, sample: t.rows })))
  for (const tm of fm.tables) {
    for (const [key, cell] of Object.entries(tm.cells)) {
      if (cell.guessed && !((tm.tableId === 'event_tickets' && key === 'date') || (tm.tableId === 'gift_vouchers' && key === 'money'))) delete cell.guessed
    }
    delete tm.deptGuessed
    if (tm.tableId === 'gift_vouchers') tm.cells = { ...tm.cells, tickets: { how: 'none' } }   // the owner said: vouchers are not tickets
    tm.confirmed = !Object.values(tm.cells).some((c) => c.guessed)
  }
  return fm
}
