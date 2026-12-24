// The demo's "Shop results" table: one row per shop per day, two shops in two currencies, for the page date range, the change on
// tiles and charts that read a table's columns directly. Invented numbers, seeded, so the same every time for the same day.
import type { ColumnMeta, NcRecord } from './types'

export const DEMO_RESULTS = {
  id: 'shop_results', title: 'Shop results',
  columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Period Start', uidt: 'Date' }, { title: 'Shop', uidt: 'SingleSelect', options: ['Harbour', 'Hillside'] }, { title: 'Currency', uidt: 'SingleSelect', options: ['EUR', 'GBP'] },
    { title: 'Sales', uidt: 'Decimal' }, { title: 'Ad Spend', uidt: 'Decimal' }, { title: 'Orders', uidt: 'Number' }, { title: 'Staff Hours', uidt: 'Decimal' },
  ] as ColumnMeta[],
}
/** The single orders behind the last weeks of "Shop results": they add up to it, so a click on a number finds its rows. */
export const DEMO_ORDERS = {
  id: 'shop_orders', title: 'Shop orders',
  columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Order Date', uidt: 'Date' }, { title: 'Customer', uidt: 'SingleLineText', pv: true }, { title: 'Shop', uidt: 'SingleSelect', options: ['Harbour', 'Hillside'] },
    { title: 'Item', uidt: 'SingleLineText' }, { title: 'Amount', uidt: 'Decimal' }, { title: 'Currency', uidt: 'SingleSelect', options: ['EUR', 'GBP'] }, { title: 'Class Date', uidt: 'Date' },
  ] as ColumnMeta[],
}
export function demoOrders(results: NcRecord[], days = 120): NcRecord[] {
  let s = 4711
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
  const out: NcRecord[] = [], who = ['Aoife', 'Ciarán', 'Niamh', 'Seán', 'Orla', 'Tadhg', 'Maeve', 'Fionn'], what = ['Wheel class', 'Hand building', 'Gift card', 'Glaze set']
  for (const r of results.slice(-days * 2)) {
    const n = Number(r.Orders), cents = Math.round(Number(r.Sales) * 100), each = Math.floor(cents / Math.max(1, n)), [y, m, d] = String(r['Period Start']).split('-').map(Number)
    for (let i = 0; i < n; i++) {
      const c = new Date(y, m - 1, d + 3 + Math.floor(rnd() * 25))
      out.push({ Id: out.length + 1, 'Order Date': r['Period Start'], Customer: `${who[Math.floor(rnd() * who.length)]} ${'BCDKLMNOR'[Math.floor(rnd() * 9)]}.`, Shop: r.Shop, Item: what[Math.floor(rnd() * what.length)], Amount: (i === n - 1 ? cents - each * (n - 1) : each) / 100, Currency: r.Currency, 'Class Date': `${c.getFullYear()}-${pad(c.getMonth() + 1)}-${pad(c.getDate())}` })
    }
  }
  return out
}
/** One row per department per day, eight of them and one that is no department, for the chart with a button for each. */
export const DEMO_DEPARTMENTS = {
  id: 'department_results', title: 'Department results',
  columns: [
    { title: 'Id', uidt: 'ID', pk: true }, { title: 'Date', uidt: 'Date' }, { title: 'Department', uidt: 'SingleSelect', options: ['Wheel classes for beginners', 'Hand building', 'Glazing studio', 'Kids’ clubs', 'Open studio', 'Gift cards', 'Clay and tools shop', 'Private groups', 'Shared costs'] },
    { title: 'Sales', uidt: 'Decimal' }, { title: 'Costs', uidt: 'Decimal' }, { title: 'Bookings', uidt: 'Number' },
  ] as ColumnMeta[],
}
export function demoDepartments(now: Date, days = 460): NcRecord[] {
  let s = 815
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
  const names = (DEMO_DEPARTMENTS.columns[2].options ?? []) as string[], base = [370, 270, 215, 165, 130, 100, 75, 55, 9], rows: NcRecord[] = []
  for (let n = days; n >= 0; n--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n), date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    names.forEach((name, i) => {
      const sales = Math.round(base[i] * (1 + (days - n) / days / (i % 3 === 1 ? -4 : 2)) * (0.6 + rnd() * 0.8))
      rows.push({ Id: rows.length + 1, Date: date, Department: name, Sales: sales, Costs: Math.round(base[i] * (i === 8 ? 8 : 0.95) * (0.7 + rnd() * 0.6)), Bookings: Math.round(sales / 30) })
    })
  }
  return rows
}
const pad = (n: number) => String(n).padStart(2, '0')
export function demoResults(now: Date, days = 800): NcRecord[] {
  let s = 20261222
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
  const rows: NcRecord[] = [], WD = [1.2, 0.5, 0.8, 0.9, 1, 1.3, 1.6]
  for (let n = days; n >= 0; n--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n), date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const season = 1 + 0.35 * Math.cos(((d.getMonth() - 11) / 12) * 2 * Math.PI), grow = 1 + (days - n) / days / 2
    for (const [shop, cur, base, price] of [['Harbour', 'EUR', 14, 48], ['Hillside', 'GBP', 7, 41]] as const) {
      const ads = Math.round((base * 3 + rnd() * base * 2) * (0.8 + 0.4 * season) * 100) / 100
      const orders = Math.round(base * WD[d.getDay()] * season * grow * (0.7 + rnd() * 0.6))
      rows.push({ Id: rows.length + 1, 'Period Start': date, Shop: shop, Currency: cur, Sales: Math.round(orders * price * (0.85 + rnd() * 0.3) * 100) / 100, 'Ad Spend': ads, Orders: orders, 'Staff Hours': Math.round((6 + orders / 4) * 2) / 2 })
    }
  }
  return rows
}
