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
