import type { ColumnMeta, NcRecord, TableMeta } from './types'
import { DEMO_DEPARTMENTS, DEMO_ORDERS, DEMO_RESULTS, demoDepartments, demoOrders, demoResults } from './demo-results'
import { demoSalesTables } from './demo-sales'
import type { DemoSalesTable } from './demo-sales'

// Used when the URL has ?demo, so the builder works without a NocoDB connection.
export const DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo')

export const demoTables: TableMeta[] = [
  { id: 'orders', title: 'Orders' },
  { id: 'members', title: 'Members' },
  { id: 'classes', title: 'Classes' },
  { id: 'pickup_times', title: 'Weekly pick-up times' },
  { id: 'pickup_blocked', title: 'Blocked pick-up times' },
]

export const demoColumns: Record<string, ColumnMeta[]> = {
  orders: [
    { title: 'Id', uidt: 'ID', pk: true },
    { title: 'Item', uidt: 'SingleLineText' },
    { title: 'Status', uidt: 'SingleSelect', options: ['To make', 'Firing', 'Ready', 'Collected'] },
    { title: 'Total', uidt: 'Decimal' },
    { title: 'Customer', uidt: 'SingleLineText' },
    { title: 'Photo', uidt: 'Attachment' },
    { title: 'Paid', uidt: 'Checkbox' },
    { title: 'Ordered', uidt: 'Date' },
    { title: 'Collect by', uidt: 'Date' },
  ],
  classes: [
    { title: 'Id', uidt: 'ID', pk: true },
    { title: 'Class', uidt: 'SingleLineText' },
    { title: 'Teacher', uidt: 'SingleLineText' },
    { title: 'Starts', uidt: 'DateTime' },
    { title: 'Ends', uidt: 'Date' },
    { title: 'Type', uidt: 'SingleSelect', options: ['Wheel', 'Glaze', 'Handbuilding', 'Open studio', 'Workshop'] },
    { title: 'Colour', uidt: 'SingleLineText' },
    { title: 'Border colour', uidt: 'SingleLineText' },
    { title: 'Room', uidt: 'SingleLineText' },
    { title: 'Places', uidt: 'Number' },
    { title: 'Attendees', uidt: 'Links', id: 'demo_cls_att', linkTo: 'members', linkType: 'mm' },
  ],
  pickup_times: [
    { title: 'Id', uidt: 'ID', pk: true },
    { title: 'Day', uidt: 'SingleLineText' },
    { title: 'Times', uidt: 'LongText' },
  ],
  pickup_blocked: [
    { title: 'Id', uidt: 'ID', pk: true },
    { title: 'Date', uidt: 'Date' },
    { title: 'Times', uidt: 'LongText' },
    { title: 'Reason', uidt: 'SingleLineText' },
  ],
  members: [
    { title: 'Id', uidt: 'ID', pk: true },
    { title: 'Name', uidt: 'SingleLineText' },
    { title: 'Plan', uidt: 'SingleSelect', options: ['Monthly', 'Annual'] },
    { title: 'Party', uidt: 'SingleLineText' },
    { title: 'Arrived', uidt: 'SingleSelect', options: ['No', 'Yes', 'No show'] },
    { title: 'Photo', uidt: 'Attachment' },
    { title: 'Website', uidt: 'URL' },
    { title: 'Picture link', uidt: 'SingleLineText' },
    { title: 'Classes', uidt: 'Links', id: 'demo_mem_cls', linkTo: 'classes', linkType: 'mm' },
    { title: 'Orders', uidt: 'Links', id: 'demo_mem_ord', linkTo: 'orders', linkType: 'hm' },
  ],
}

/** Fake pottery photos (SVG pots on coloured backgrounds) so picture fields can be tried offline. */
function pot(kind: number, hue: number, title: string) {
  const bg = `hsl(${hue} 45% 82%)`, fg = `hsl(${(hue + 20) % 360} 55% 38%)`, shade = `hsl(${(hue + 20) % 360} 55% 28%)`
  const shapes = [
    `<path d="M120 90 h160 l-18 170 q-62 22 -124 0z" fill="${fg}"/><ellipse cx="200" cy="90" rx="80" ry="14" fill="${shade}"/><path d="M280 120 q50 10 14 70" fill="none" stroke="${fg}" stroke-width="14"/>`,
    `<path d="M90 120 q0 150 110 150 q110 0 110 -150z" fill="${fg}"/><ellipse cx="200" cy="120" rx="110" ry="16" fill="${shade}"/>`,
    `<path d="M170 60 h60 q10 50 60 110 q20 80 -90 100 q-110 -20 -90 -100 q50 -60 60 -110z" fill="${fg}"/><ellipse cx="200" cy="60" rx="30" ry="8" fill="${shade}"/>`,
    `<ellipse cx="200" cy="190" rx="150" ry="34" fill="${fg}"/><ellipse cx="200" cy="182" rx="108" ry="20" fill="${shade}"/>`,
  ]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${bg}"/>${shapes[kind % 4]}<ellipse cx="200" cy="278" rx="120" ry="8" fill="rgba(0,0,0,.12)"/></svg>`
  return { title, mimetype: 'image/svg+xml', url: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg) }
}
const photos = (i: number, name: string) => Array.from({ length: 1 + (i % 3) }, (_, k) => pot(i + k, (i * 47 + k * 40) % 360, `${name} ${k + 1}.jpg`))

const status = ['To make', 'Firing', 'Ready', 'Collected']
// Demo "views" are just fixed filters so the view picker is testable offline.
export const demoViewFilter: Record<string, (r: NcRecord) => boolean> = {
  v2: (r) => r.Status === 'Firing',
}

/** Classes around today: each has its own fill and border colour in the row itself, and a few run over several days. */
function demoClasses(): NcRecord[] {
  const day = (n: number, hh = 0, mm = 0) => {
    const d = new Date(); d.setDate(d.getDate() + n); d.setHours(hh, mm, 0, 0)
    const p = (x: number) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(hh)}:${p(mm)}:00`
  }
  const date = (n: number) => day(n).slice(0, 10)
  const t = [
    ['Wheel basics', 'Orla', 0, 10, 0, 'Wheel', '#2563eb', '#1e3a8a', 'Studio A'],
    ['Glaze lab', 'Seán', 1, 14, 30, 'Glaze', '#16a34a', '#14532d', 'Studio B'],
    ['Handbuilding', 'Niamh', 2, 18, 0, 'Handbuilding', '#ea580c', '#7c2d12', 'Studio A'],
    ['Open studio', '', 3, 9, 0, 'Open studio', '#6b7280', '#374151', 'Main room'],
    ['Wheel: intermediate', 'Orla', 4, 18, 30, 'Wheel', '#2563eb', '#1e3a8a', 'Studio A'],
    ['Raku weekend', 'Seán', 6, 10, 0, 'Workshop', '#dc2626', '#fbbf24', 'Yard'],
    ['Kids clay club', 'Aoife', 7, 16, 0, 'Handbuilding', '#db2777', '#831843', 'Studio B'],
    ['Glaze lab', 'Seán', 8, 14, 30, 'Glaze', '#16a34a', '#14532d', 'Studio B'],
    ['Wheel basics', 'Orla', 9, 10, 0, 'Wheel', '#2563eb', '#1e3a8a', 'Studio A'],
    ['Open studio', '', 10, 9, 0, 'Open studio', '#6b7280', '#374151', 'Main room'],
    ['Teacher training', 'Orla', 12, 11, 0, 'Workshop', '#9333ea', '#4c1d95', 'Studio A'],
    ['Handbuilding', 'Niamh', -2, 18, 0, 'Handbuilding', '#ea580c', '#7c2d12', 'Studio A'],
    ['Wheel basics', 'Orla', -5, 10, 0, 'Wheel', '#2563eb', '#1e3a8a', 'Studio A'],
    ['Glaze lab', 'Seán', -7, 14, 30, 'Glaze', '#16a34a', '#14532d', 'Studio B'],
    ['No colour set (uses the table colour)', 'Aoife', 5, 12, 0, 'Open studio', '', '', 'Main room'],
  ] as const
  const rows: NcRecord[] = t.map((x, i) => ({
    Id: i + 1, Class: x[0], Teacher: x[1], Starts: day(x[2], x[3], x[4]), Ends: null, Type: x[5], Colour: x[6], 'Border colour': x[7], Room: x[8], Places: 4 + (i % 3) * 2,
  }))
  // multi-day: the raku weekend and teacher training
  rows[5].Ends = date(8)
  rows[10].Ends = date(13)
  return rows
}

export const demoRows: Record<string, NcRecord[]> = {
  orders: Array.from({ length: 14 }, (_, i) => ({
    Id: i + 1,
    Item: ['Mug', 'Bowl', 'Vase', 'Plate'][i % 4],
    Status: status[i % 4],
    Total: 18 + (i % 5) * 7,
    Customer: ['Aoife', 'Ciarán', 'Niamh', 'Seán'][i % 4],
    Photo: i % 5 === 4 ? null : photos(i, ['Mug', 'Bowl', 'Vase', 'Plate'][i % 4]),
    Paid: i % 3 !== 0,
    Ordered: new Date(Date.now() - i * 4 * 86400000).toISOString().slice(0, 10),
    'Collect by': new Date(Date.now() + (i * 2 - 6) * 86400000).toISOString().slice(0, 10),
  })),
  classes: demoClasses(),
  pickup_times: [
    ...['Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((d, i) => ({ Id: i + 1, Day: d, Times: '11:00, 11:30, 12:00, 16:00, 16:30' })),
    { Id: 5, Day: 'Saturday', Times: '10:00, 10:30, 11:00' },
  ],
  pickup_blocked: [3, 9, 16].map((n, i) => ({ Id: i + 1, Date: new Date(Date.now() + n * 86400000).toISOString().slice(0, 10), Times: ['11:00, 11:30', '16:00, 16:30', ''][i], Reason: ['Kiln repair', 'Short of staff', ''][i] })),
  members: ['Aoife', 'Ciarán', 'Niamh', 'Seán', 'Orla'].map((n, i) => ({
    Id: i + 1, Name: n, Plan: i % 2 ? 'Monthly' : 'Annual', Party: ['Ciarán’s booking', 'Ciarán’s booking', 'Ciarán’s booking', 'Seán’s booking', 'Seán’s booking'][i], Arrived: 'No', Photo: photos(i + 2, n),
    // web links: a page (shown as a short link) and a picture address (shown as the picture itself)
    Website: `https://example.com/members/${i + 1}`,
    'Picture link': i === 4 ? '' : `https://picsum.photos/seed/pottery-${i + 1}/400/300.jpg`,
  })),
}

/**
 * Demo links (NocoDB shows a "many" link field as a count; the records come from its links API): each class has two or three
 * members attending, each member the orders with their name as customer.
 */
const attendeesOf = (classId: number) => [1, 2, 3, 4, 5].filter((m) => (classId + m) % 5 < (classId % 2 ? 3 : 2))
const DEMO_LINK_TARGETS: Record<string, (key: unknown) => NcRecord[]> = {
  demo_cls_att: (k) => attendeesOf(Number(k)).map((m) => demoRows.members[m - 1]),
  demo_mem_cls: (k) => demoRows.classes.filter((c) => attendeesOf(Number(c.Id)).includes(Number(k))),
  demo_mem_ord: (k) => demoRows.orders.filter((o) => o.Customer === demoRows.members[Number(k) - 1]?.Name),
}
/** The records a demo record is linked to, with only the fields asked for (all of them when none are named). */
export function demoLinked(colId: string, key: unknown, fields?: string[]): NcRecord[] {
  const rows = DEMO_LINK_TARGETS[colId]?.(key) ?? []
  return rows.map((r) => (fields?.length ? Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }))
}
for (const c of demoRows.classes) c.Attendees = attendeesOf(Number(c.Id)).length
for (const m of demoRows.members) { m.Classes = demoLinked('demo_mem_cls', m.Id).length; m.Orders = demoLinked('demo_mem_ord', m.Id).length }

// The sales tables of the "Charts over time" showcase page (about 18,000 rows over 800 days): only made in demo mode, and only
// once, so the real app never builds them.
let sales: DemoSalesTable[] | undefined
/** The demo sales tables (empty outside demo mode). */
export function demoSales(): DemoSalesTable[] {
  if (!DEMO) return []
  if (!sales) {
    sales = demoSalesTables(new Date())
    demoTables.push({ id: DEMO_RESULTS.id, title: DEMO_RESULTS.title }); demoColumns[DEMO_RESULTS.id] = DEMO_RESULTS.columns; demoRows[DEMO_RESULTS.id] = demoResults(new Date())
    demoTables.push({ id: DEMO_ORDERS.id, title: DEMO_ORDERS.title }); demoColumns[DEMO_ORDERS.id] = DEMO_ORDERS.columns; demoRows[DEMO_ORDERS.id] = demoOrders(demoRows[DEMO_RESULTS.id])
    demoTables.push({ id: DEMO_DEPARTMENTS.id, title: DEMO_DEPARTMENTS.title }); demoColumns[DEMO_DEPARTMENTS.id] = DEMO_DEPARTMENTS.columns; demoRows[DEMO_DEPARTMENTS.id] = demoDepartments(new Date())
    for (const t of sales) {
      if (!demoTables.some((x) => x.id === t.id)) demoTables.push({ id: t.id, title: t.title })
      demoColumns[t.id] = t.columns
      demoRows[t.id] = t.rows
    }
  }
  return sales
}
demoSales()
