import { CAL_PALETTE, newSource } from './calendar'
import { uid } from './data'
import { LAYOUT_VERSION } from './portable'
import { DEMO, demoSales } from './demo'
import { demoSalesFieldMap } from './demo-sales'
import type { FieldMap, TimeChartConfig } from './timechart-core'
import { USUAL_RULES } from './date-basis-core'
import { newBlock } from './elements'
import { fiveBadges, newReviewSource } from './review-core'
import { newFormField } from './form-core'
import type { ActionButton, AppLayout, BarFilter, Block, BlockConfig, BlockType, CalSource, ColumnMeta, Filter, FormField, Page, RecordItem, ReviewBadge, ReviewSource, SSFigure, SuperSumConfig, SummaryFigure, TileConfig } from './types'

/**
 * A ready-made "Feature demos" app: one page per feature, each with a short "try this" note,
 * built from whichever table you pick (fields are chosen from its columns).
 */
export function buildShowcase(tableId: string, tableName: string, cols: ColumnMeta[]): AppLayout {
  const plain = cols.filter((c) => !c.pk && !c.system)
  const by = (uidt: string[]) => plain.filter((c) => uidt.includes(c.uidt))
  const text = by(['SingleLineText', 'LongText', 'Email', 'URL', 'PhoneNumber'])
  const title = (text[0] ?? plain[0])?.title ?? ''
  const selects = by(['SingleSelect'])
  const select = selects[0]
  const multi = by(['MultiSelect'])[0]
  const nums = by(['Number', 'Decimal', 'Currency', 'Percent'])
  const date = by(['Date', 'DateTime'])[0]
  const image = by(['Attachment'])[0]
  const who = text.find((c) => c.title !== title)?.title

  const hook = '/webhook/demo-test'
  const sendBtn: ActionButton = { id: uid(), label: 'Send to n8n', webhook: hook, color: '#2f9e44', inGrid: true, inRecord: true }
  const confirmBtn: ActionButton = { id: uid(), label: 'Mark as done', webhook: hook, color: '#166ee1', confirm: 'Send this record to n8n?', inGrid: true, inRecord: true }

  // A button that changes the record itself (no n8n): sets the dropdown to its last choice, so pressing it visibly does something.
  const lastChoice = select?.options?.[select.options.length - 1]
  const updateBtn: ActionButton | undefined = select && lastChoice
    ? { id: uid(), kind: 'update', label: `Set ${select.title} to ${lastChoice}`, webhook: '', set: [{ field: select.title, value: lastChoice }], roles: ['supervisor', 'floor'], color: '#7048e8', inGrid: true, inRecord: true }
    : undefined
  const withUpdate = (...list: ActionButton[]) => (updateBtn ? [updateBtn, ...list] : list)

  const mk = (type: BlockType, t: string, span: number, config: BlockConfig = {}): Block => ({ ...newBlock(type, tableId), title: t, span, config })
  const note = (body: string): Block => ({ ...newBlock('text'), config: { text: body } })
  const page = (name: string, ...blocks: Block[]): Page => ({ id: uid(), name, blocks })
  const missing = (what: string) => note(`This table has no ${what}, so this page is limited. Try the demo with a table that has one.`)

  // ---- a popup layout that uses every kind of element ----
  const popup = (withHistory = false): RecordItem[] => {
    const items: RecordItem[] = []
    let y = 0
    const add = (it: Omit<RecordItem, 'id' | 'x' | 'y'> & { x?: number }) => { items.push({ id: uid(), x: 0, y, ...it }); y += it.h }
    add({ kind: 'text', text: title ? `{${title}}` : 'Record', size: 'title', w: 12, h: 1 })
    if (who) add({ kind: 'text', text: `Belongs to {${who}}`, size: 'normal', color: '#667085', w: 12, h: 1 })
    const top = y
    if (image) { items.push({ id: uid(), kind: 'field', field: image.title, imageMode: 'carousel', x: 0, y: top, w: 6, h: 4 }); }
    let fy = top
    for (const c of [select, nums[0], date].filter(Boolean) as ColumnMeta[]) {
      items.push({ id: uid(), kind: 'field', field: c.title, x: image ? 6 : 0, y: fy, w: image ? 6 : 12, h: 1 }); fy++
    }
    items.push({ id: uid(), kind: 'divider', x: image ? 6 : 0, y: fy, w: image ? 6 : 12, h: 1 }); fy++
    items.push({ id: uid(), kind: 'button', buttonId: sendBtn.id, x: image ? 6 : 0, y: fy, w: 6, h: 1 })
    if (updateBtn) { fy++; items.push({ id: uid(), kind: 'button', buttonId: updateBtn.id, x: image ? 6 : 0, y: fy, w: 6, h: 1 }) }
    y = Math.max(y, image ? top + 4 : fy + 1, fy + 1)
    items.push({ id: uid(), kind: 'text', text: 'Edit this layout in the block\'s “Record popup layout” → Edit layout.', size: 'small', color: '#667085', w: 12, x: 0, y, h: 1 })
    if (withHistory) items.push({ id: uid(), kind: 'history', x: 0, y: y + 1, w: 12, h: 6 })
    return items
  }

  // ---- filters that cover each field type that exists ----
  const filters = (): BarFilter[] => {
    const f: BarFilter[] = []
    if (select) f.push({ id: uid(), field: select.title, op: select.options?.length ? 'anyof' : 'is' })
    if (multi) f.push({ id: uid(), field: multi.title, op: 'hasany' })
    if (nums[0]) f.push({ id: uid(), field: nums[0].title, op: 'gte' })
    if (date) f.push({ id: uid(), field: date.title, op: 'within', value: '', label: `${date.title} (within…)` })
    if (title) f.push({ id: uid(), field: title, op: 'contains', label: 'Search in', changeField: true }) // people can switch which field it searches
    if (image) f.push({ id: uid(), field: image.title, op: 'nempty', label: 'Has pictures' })
    return f
  }

  const pages: Page[] = []

  // 1. Start here
  pages.push(page('Start here',
    note(`Feature demos built from the “${tableName}” table. Each page on the left shows one feature, with a note on what to try. Switch to Edit (top right) to see how any block is set up, and tell me what to change.`),
    note('Pages: Grid · Kanban · Gallery · Dashboard · Filters · Record popup · Buttons · Calendar · Styling. The little green dot on a block means it is checking for live updates.'),
  ))

  // 2. Grid
  const gridCols = plain.slice(0, 8).map((c) => ({
    field: c.title,
    ...(c.uidt === 'SingleSelect' ? { format: 'badge' as const } : {}),
    ...(['Number', 'Decimal', 'Currency', 'Percent'].includes(c.uidt) ? { align: 'right' as const, format: 'number' as const, decimals: 0 } : {}),
    ...(c.uidt === 'Attachment' ? { imgSize: 'medium' as const } : {}),
    ...(c.title === title ? { bold: true } : {}),
  }))
  pages.push(page('Grid',
    note('Try: type in the search box · click a row to open its record · change page with the arrows · look at the coloured highlight rule and (if the table has pictures) the photo thumbnails, then click one for the full-size viewer.'),
    mk('grid', 'Styled grid', 12, {
      columns: gridCols,
      style: { search: true, pageSize: 8, striped: true, density: 'comfortable', showRowNumbers: true, headerBg: '#eef2f7' },
      rules: select?.options?.length ? [{ field: select.title, op: 'eq', value: select.options[1] ?? select.options[0], bg: '#fff3bf', wholeRow: true }] : [],
      actions: withUpdate(sendBtn), actionsPos: 'last',
    }),
  ))

  // 3. Kanban
  pages.push(page('Kanban',
    note('Try: cards are grouped by a single-select field · cards show a cover picture when the table has one · click a card to open its popup · use the card button.'),
    select
      ? mk('kanban', 'Board', 12, { groupBy: select.title, titleField: title, subtitleFields: [nums[0]?.title, who].filter(Boolean) as string[], imageField: image?.title, record: { titleField: title, items: popup() }, actions: withUpdate(sendBtn) })
      : missing('single-select field to group by'),
  ))

  // 4. Gallery
  pages.push(page('Gallery',
    note('Try: the number badge on a card shows how many pictures it has · cards without a picture show a blank frame · the button on each card sends that record to n8n · click a card for the popup with the picture carousel.'),
    image
      ? mk('gallery', 'Photo gallery', 12, { imageField: image.title, titleField: title, subtitleFields: [select?.title, who].filter(Boolean) as string[], record: { titleField: title, items: popup() }, actions: [sendBtn, confirmBtn] })
      : missing('picture (Attachment) field'),
  ))

  // 5. Dashboard
  const dash: Block[] = [note('Try: the numbers and chart update when the data changes (leave this page open and edit a record in NocoDB).')]
  dash.push(mk('number', 'Total records', 3, { agg: 'count' }))
  if (nums[0]) {
    dash.push(mk('number', `Total ${nums[0].title}`, 3, { agg: 'sum', field: nums[0].title }))
    dash.push(mk('number', `Average ${nums[0].title}`, 3, { agg: 'avg', field: nums[0].title }))
    dash.push(mk('number', `Largest ${nums[0].title}`, 3, { agg: 'max', field: nums[0].title }))
  }
  if (select) dash.push(mk('bar', `Records by ${select.title}`, 6, { groupBy: select.title, agg: 'count' }))
  if (select && nums[0]) dash.push(mk('bar', `${nums[0].title} by ${select.title}`, 6, { groupBy: select.title, agg: 'sum', field: nums[0].title }))
  pages.push(page('Dashboard', ...dash))

  // 6. Filters
  pages.push(page('Filters',
    note('Try: change the operator on each filter (is any of, ≥, is within…) · pick values · press “+ Filter” to add your own condition on any field · Reset clears everything. Operators change with the field type, like Airtable. The “Search in” filter lets people switch the field it works on, not just the operator.'),
    mk('grid', 'Filterable grid', 12, {
      filterBar: filters(), allowFilters: true,
      style: { pageSize: 10, density: 'comfortable' },
      columns: plain.slice(0, 8).map((c) => ({ field: c.title, ...(c.uidt === 'Attachment' ? { imgSize: 'small' as const } : {}) })),
    }),
  ))

  // 7. Record popup
  pages.push(page('Record popup',
    note('Try: click any row. The popup has a heading with a merged value, a picture carousel, fields, a divider, a button and small text. In Edit, open “Record popup layout” → “Edit layout” and drag things around, add a Heading, Text, Divider or Picture.'),
    mk('grid', 'Click a row', 12, {
      columns: plain.slice(0, 6).map((c) => ({ field: c.title })),
      style: { pageSize: 8 },
      record: { titleField: undefined, items: popup() }, actions: withUpdate(sendBtn),
    }),
  ))

  // 7b. Editing
  pages.push(page('Editing',
    note('Try: columns marked ✎ can be edited (you choose which ones in the block’s “Editing” section; here Item, Status and Total in the table, and only Status in the popup). Click a dropdown, or double-click any other value, to change it (Enter saves, Esc cancels). A dotted outline and a pencil show what is editable. Double-click also works inside the record popup, which ends with an Edit history panel: change a Status there and it appears as a message. Checkboxes, dropdowns and dates get the right kind of editor. In Edit, the “Editing” section also sets who may edit. Real databases also need “Allow editing” switched on for the connection in Settings.'),
    mk('grid', 'Editable records', 12, {
      columns: plain.slice(0, 7).map((c) => ({ field: c.title, ...(c.uidt === 'SingleSelect' ? { format: 'badge' as const } : {}), ...(c.uidt === 'Attachment' ? { imgSize: 'small' as const } : {}) })),
      style: { pageSize: 8, search: true },
      editable: true, editRoles: ['supervisor', 'floor'],
      // You choose exactly which fields are editable: here the table allows several, the record popup only the status.
      editFields: [title, select?.title, nums[0]?.title].filter(Boolean) as string[],
      popupEditFields: [select?.title].filter(Boolean) as string[],
      record: { titleField: title, items: popup(true) }, // this popup ends with an Edit history (chat) element
    }),
  ))

  // 8. Buttons (change the record, or send it to n8n)
  const gridBlock = mk('grid', 'Rows (with a button on every row)', 12, {
    columns: plain.slice(0, 5).map((c) => ({ field: c.title })),
    style: { pageSize: 6 }, actions: withUpdate(sendBtn, confirmBtn), actionsPos: 'first',
  })
  const pageButton = { ...newBlock('button'), title: 'Page button', span: 4, config: { button: { id: uid(), label: 'Send all rows above to n8n', webhook: hook, color: '#e8590c' }, sendFrom: gridBlock.id, align: 'left' as const } }
  pages.push(page('Buttons',
    note(`Try: ${updateBtn ? `the purple button changes the record right here, with no workflow (it sets ${select?.title} to “${lastChoice}”; open Edit → Buttons to see how it is made) · ` : ''}press a green or blue row button (“Mark as done” asks first) to send the row to n8n · press the orange page button to send every row currently shown in the grid. In this demo the n8n buttons send nothing. To use real automations, open the block in Edit and paste your n8n webhook URL in a Buttons → n8n button.`),
    gridBlock, pageButton,
  ))

  // 9. Calendar: several tables on one calendar, colour coded
  if (date) {
    const statuses = select?.options ?? []
    const sources: CalSource[] = [
      newSource(0, {
        label: tableName, tableId, startField: date.title, titleTemplate: title ? `{${title}}${who ? ` · {${who}}` : ''}` : undefined,
        fill: select ? { mode: 'option', field: select.title, map: Object.fromEntries(statuses.map((s, i) => [s, CAL_PALETTE[i % CAL_PALETTE.length]])) } : { mode: 'fixed', color: '#2563eb' },
        fillStyle: 'soft', border: { mode: 'same' }, borderStyle: 'dashed', borderWidth: 2,
        detailFields: [select?.title, ...(nums[0] ? [nums[0].title] : [])].filter(Boolean) as string[],
      }),
    ]
    if (DEMO && tableId === 'orders') {
      sources[0].startField = 'Collect by'
      sources[0].label = 'Orders to collect'
      sources.push(newSource(1, {
        label: 'Classes', tableId: 'classes', startField: 'Starts', endField: 'Ends', titleTemplate: '{Class}', detailFields: ['Teacher', 'Room', 'Type'],
        fill: { mode: 'field', field: 'Colour' }, fillStyle: 'solid', border: { mode: 'field', field: 'Border colour' }, borderWidth: 3, borderSide: 'all',
        rules: [{ field: 'Teacher', op: 'blank', fill: '#6b7280', border: '#111827' }],
      }))
    }
    pages.push(page('Calendar',
      note(DEMO && tableId === 'orders'
        ? 'Try: two tables on one calendar. “Orders to collect” are coloured by Status (soft fill, dashed border). “Classes” take their own fill and border colour from fields on each row. Search for a customer or a class: matches in other months are listed too, and a tap goes to that day. Switch Month / Week / Agenda, click a legend entry to hide a table, click an entry to open it, and look at the multi-day Raku weekend. In Edit, open the block to see every colour option.'
        : 'Try: Month / Week / Agenda, click an entry to open it. In Edit, select the block to add another table and change fill, border and text colours.'),
      { ...newBlock('calendar'), title: 'Combined calendar', config: { calendar: { sources, view: 'month', weekStart: 1, legend: true, search: true } } },
    ))
  }

  // 9b. A front desk page: tiles that go to a part, an alert, a list of sessions with the people under each, and blocked times
  if (DEMO && tableId === 'orders') {
    const people = mk('relatedlist', 'People attending', 7, {
      accent: '#7c3aed', titleTemplate: '{Class}', headLead: '{Starts|time}', headSub: '{Starts|date}', lineFields: ['Teacher', 'Room'], startField: 'Starts', open: 'first-upcoming', finishedLast: true, countLabel: 'people', placesField: 'Places', soonMin: 30, headNote: '{lists class/classes} · {count person/people}', editable: true, editRoles: ['supervisor', 'floor'],
      related: {
        paths: [[{ linkField: 'Attendees', tableId: 'members' }]], fields: ['Name', 'Plan'], groupBy: 'Party', groupHeading: '{name} · {count} people', expandable: true, people: { title: '{Name}', under: '{list:Plan}', openWords: 'Check in one at a time' }, sort: [{ field: 'Name', dir: 'asc' }],
        action: { label: 'Check in', groupLabel: 'Check in all {count}', restLabel: 'Check in the rest', doneLabel: 'Checked in', progress: '{done} of {count} checked in', doneWhen: { field: 'Arrived', op: 'eq', value: 'Yes' }, set: { Arrived: 'Yes' }, undo: { Arrived: 'No' } },
        second: { label: 'No show', confirm: 'Mark {names} as a no show? Only do this once the class has started and they haven’t arrived.', doneLabel: 'No show', doneWhen: { field: 'Arrived', op: 'eq', value: 'No show' }, set: { Arrived: 'No show' }, undo: { Arrived: 'No' } },
      },
    })
    people.tableId = 'classes'
    const ready = mk('grid', 'Being made and ready', 5, { accent: '#1f4fd1', headNote: '{count order/orders} · {unique:Customer|customer/customers}', filters: [{ field: 'Status', op: 'neq', value: 'Collected' }], groupBy: 'Customer', groupHeading: '{name}', cards: { photo: 'Photo', title: '#{Id} {Item}', lines: 'collect by {Collect by|date}', groupLead: '{earliest:Collect by|date}', groupNote: '{count order/orders}' }, columns: [{ field: 'Item' }, { field: 'Photo', imgSize: 'small' }, { field: 'Collect by' }],
      actions: [{ id: uid(), kind: 'update', look: 'dropdown', label: 'Status', webhook: '', roles: ['supervisor', 'floor'], prompts: [{ field: 'Status', options: [{ value: 'To make', color: '#b45309' }, { value: 'Firing', color: '#ea580c' }, { value: 'Ready', label: '✓ Ready', color: '#16a34a' }, { value: 'Collected', label: 'Collected', color: '#64748b', confirm: 'Mark this order as collected?' }] }] }] })
    const find = { ...mk('grid', 'Find many', 5, { accent: '#c2410c', paste: { fields: ['Id'], label: 'Paste many numbers' }, toolsPanel: true, filterBar: [{ field: 'Customer', op: 'contains', lockOp: true }], startHidden: { filters: [{ field: 'Status', op: 'eq', value: 'Collected' }], label: 'Show collected ones too' }, columns: [{ field: 'Id' }, { field: 'Item' }, { field: 'Status' }] }), under: true }
    const desk = page('Front desk',
      { ...mk('alert', '', 12), config: { alert: { figures: [{ id: 'fd1', name: 'ready', tableId: 'orders', agg: 'count', filters: [{ field: 'Status', op: 'eq', value: 'Ready' }] }], showWhen: [{ figure: 'ready', count: 'gt', value: 0 }], template: '{ready} orders are ready and waiting', tone: 'warning' } } })
    const tile = (caption: string, to: Block, color: string, table: string | undefined, filters: Filter[], more: Partial<TileConfig>): Block => ({ ...mk('number', '', 6, { agg: 'count', filters, accent: color, tile: { caption, color, align: 'left', goto: { pageId: desk.id, blockId: to.id }, ...more } }), tableId: table })
    const notReady: Filter = { field: 'Status', op: 'neq', value: 'Ready' }
    desk.blocks.push(tile('People booked', people, '#7c3aed', undefined, [], { from: { blockId: people.id, what: 'count' }, sub: { text: '{lists class/classes} · next at {next}', empty: 'nobody booked' } }), tile('Orders on the go', ready, '#1f4fd1', 'orders', [{ field: 'Status', op: 'neq', value: 'Collected' }], { sub: { text: '{count order/orders} not ready (tap to see)', filters: [notReady], empty: 'all ready', warn: true }, goto: { pageId: desk.id, blockId: ready.id, filter: notReady, only: true } }), people, ready, find)
    desk.search = { enabled: true, placeholder: 'Name, number or class' }
    desk.oneRow = true
    desk.print = { enabled: true, breaks: 'lists' }
    pages.push(desk)
    // cards with the questions right on them: pick, press, next
    pages.push(page('Cards', mk('grid', 'Put away', 12, {
      filters: [{ field: 'Status', op: 'neq', value: 'Collected' }], columns: [{ field: 'Item' }], style: { search: true, pageSize: 20 },
      cards: { photo: 'Photo', photoSize: 'medium', title: '#{Id} {Item}', lines: '{Customer} · ordered {Ordered|date}', pill: 'Status' },
      actions: [
        { id: uid(), kind: 'update', label: 'Move', webhook: '', look: 'inline', roles: ['supervisor', 'floor'], color: '#7c3aed', prompts: [{ field: 'Status', label: 'Pick a stage', required: true, options: ['To make', 'Firing', 'Ready'] }] },
        { id: uid(), kind: 'update', label: 'Paid', webhook: '', shape: 'outline', color: '#166534', roles: ['supervisor', 'floor'], set: [{ field: 'Paid', value: 'true' }] },
      ],
    })))
    pages.push(page('Block times', { ...newBlock('times'), title: 'Pick-up times', config: { times: { weekly: { tableId: 'pickup_times', dayField: 'Day', timeField: 'Times' }, blocked: { tableId: 'pickup_blocked', shape: 'day', dateField: 'Date', timeField: 'Times', reasonField: 'Reason' }, daysAhead: 30, roles: ['supervisor'] } } }))
  }

  // 9a. Record review: records from several tables in a list, the chosen one on the right, five badges per record
  {
    const badge = (icon: string, label: string, color: string, when: Filter[], match: 'all' | 'any' = 'all', emoji?: string): ReviewBadge => ({ id: uid(), icon, label, color, match, when, emoji })
    const item = (p: Partial<RecordItem> & Pick<RecordItem, 'kind' | 'x' | 'y' | 'w' | 'h'>): RecordItem => ({ id: uid(), ...p })
    const slots = (list: ReviewBadge[]) => fiveBadges(list)
    let sources: ReviewSource[]
    if (DEMO && tableId === 'orders') {
      sources = [
        newReviewSource(0, {
          label: 'Orders', tableId: 'orders', titleTemplate: '{Item} · {Customer}', subtitleFields: ['Status', 'Collect by'], imageField: 'Photo', sort: { field: 'Collect by', dir: 'asc' },
          editable: true, editRoles: ['supervisor'], editFields: ['Status', 'Total', 'Customer', 'Collect by'], editStyle: 'box',
          // a designed record view for the panel on the right (made with the same drag-and-drop editor as the record popup)
          record: { items: [
            item({ kind: 'text', text: '{Item} for {Customer}', size: 'title', x: 0, y: 0, w: 12, h: 1 }),
            item({ kind: 'field', field: 'Status', x: 0, y: 1, w: 4, h: 1 }),
            item({ kind: 'field', field: 'Total', x: 4, y: 1, w: 4, h: 1 }),
            item({ kind: 'field', field: 'Collect by', x: 8, y: 1, w: 4, h: 1 }),
            item({ kind: 'field', field: 'Photo', label: 'Photos', imageMode: 'hero', x: 0, y: 2, w: 12, h: 5 }),
          ] },
          badges: slots([
            badge('check', 'Ready', '#16a34a', [{ field: 'Status', op: 'eq', value: 'Ready' }], 'all', '✅'),
            badge('flame', 'In the kiln', '#ea580c', [{ field: 'Status', op: 'eq', value: 'Firing' }], 'all', '🔥'),
            badge('camera', 'Has a photo', '#2563eb', [{ field: 'Photo', op: 'notblank' }]),
            badge('dollar', 'Over 30', '#ca8a04', [{ field: 'Total', op: 'gte', value: '30' }]),
            badge('clock', 'Overdue', '#dc2626', [{ field: 'Collect by', op: 'lt', value: 'today' }, { field: 'Status', op: 'neq', value: 'Collected' }], 'all', '⏰'),
          ]),
        }),
        newReviewSource(1, {
          label: 'Classes', tableId: 'classes', titleField: 'Class', subtitleFields: ['Teacher', 'Room'], sort: { field: 'Starts', dir: 'asc' },
          badges: slots([
            badge('user', 'Has a teacher', '#16a34a', [{ field: 'Teacher', op: 'notblank' }]),
            badge('star', 'Workshop', '#9333ea', [{ field: 'Type', op: 'eq', value: 'Workshop' }]),
            badge('calendar', 'Runs over several days', '#2563eb', [{ field: 'Ends', op: 'notblank' }]),
            badge('flag', 'Outdoors', '#ea580c', [{ field: 'Room', op: 'eq', value: 'Yard' }]),
            badge('clock', 'Already happened', '#6b7280', [{ field: 'Starts', op: 'lt', value: 'today' }]),
          ]),
        }),
        newReviewSource(2, {
          label: 'Members', tableId: 'members', titleField: 'Name', subtitleFields: ['Plan'], imageField: 'Photo',
          badges: slots([
            badge('star', 'Annual plan', '#ca8a04', [{ field: 'Plan', op: 'eq', value: 'Annual' }]),
            badge('camera', 'Has a photo', '#2563eb', [{ field: 'Photo', op: 'notblank' }]),
          ]),
        }),
      ]
    } else {
      const opts = select?.options ?? []
      const when = (icon: string, label: string, color: string, f?: Filter) => (f ? badge(icon, label, color, [f]) : undefined)
      const list = [
        opts[0] && select ? when('check', opts[0], '#16a34a', { field: select.title, op: 'eq', value: opts[0] }) : undefined,
        opts[1] && select ? when('flag', opts[1], '#ea580c', { field: select.title, op: 'eq', value: opts[1] }) : undefined,
        image ? when('camera', 'Has a picture', '#2563eb', { field: image.title, op: 'notblank' }) : undefined,
        nums[0] ? when('dollar', `Has ${nums[0].title}`, '#ca8a04', { field: nums[0].title, op: 'notblank' }) : undefined,
        date ? when('clock', 'In the past', '#dc2626', { field: date.title, op: 'lt', value: 'today' }) : undefined,
      ].filter((b): b is ReviewBadge => !!b)
      sources = [newReviewSource(0, {
        label: tableName, tableId, titleField: title || undefined, subtitleFields: [select?.title, who].filter(Boolean) as string[], imageField: image?.title,
        badges: slots(list),
      })]
    }
    pages.push(page('Record review',
      note(DEMO && tableId === 'orders'
        ? 'Try: records from three tables in one list. Click a record to see it in full on the right, then use the ‹ › buttons or the ↑ ↓ keys to step through them. The five round badges under each record are filled in (coloured) when its data matches and hollow when it does not: “Overdue” is lit when the collect-by date has passed and the order is not collected. Search across every table, and click a table chip to hide it. Orders has its own designed record view (drag and drop, like the record popup) and uses emoji badges, which are greyed out when they do not apply. Orders can also be edited: its editable values look like text boxes, so click Status, Total or Collect by in the record panel and watch the badges change as you save. In Edit, select the block: each table has a record view to design and five badge slots, each with a picture or your own emoji, a colour and conditions.'
        : 'Try: click a record, then step through with ‹ › or ↑ ↓. The round badges under each record are filled in when its data matches. In Edit, select the block to add more tables and set the conditions for each of the five badges.'),
      { ...newBlock('review'), title: 'Record review', config: { history: true, review: { sources, height: 600, listWidth: 340 } } },
    ))
  }

  // 9a2. Form: people add records to the table
  {
    const fields: FormField[] = []
    const add = (name: string | undefined, extra: Partial<FormField> = {}) => {
      const col = plain.find((c) => c.title === name)
      if (col) fields.push({ ...newFormField(col), ...extra })
    }
    if (DEMO && tableId === 'orders') {
      add('Customer', { required: true, help: 'Who is the order for?', placeholder: 'e.g. Aoife' })
      add('Item', { required: true })
      add('Total', { help: 'In euro' })
      add('Ordered', { default: 'today' })
      add('Collect by')
      add('Status', { hidden: true, default: 'To make' })
    } else {
      add(title, { required: true })
      if (who) add(who)
      if (select) add(select.title)
      if (nums[0]) add(nums[0].title)
      if (date) add(date.title, { default: 'today' })
    }
    pages.push(page('Form',
      note(DEMO && tableId === 'orders'
        ? 'Try: leave Customer empty and press “Add order” to see the checks, then fill it in and add an order. A green message confirms it and the form clears, ready for the next one. Status is a hidden field: every new order is saved as “To make” without anyone choosing it. Then open the Grid page to find your new order. In Edit, select the form to choose its fields, make them required, hide or pre-fill them, and say who may add records.'
        : 'Try: fill in the fields and press the button. In Edit, select the form to choose its fields, make them required, hide or pre-fill them, and say who may add records.'),
      { ...newBlock('form', tableId), title: DEMO && tableId === 'orders' ? 'New order' : 'Add a record', span: 8, config: { form: { fields, roles: ['supervisor'], columns: 2, submitLabel: DEMO && tableId === 'orders' ? 'Add order' : 'Add record', successMessage: 'Saved. Add the next one whenever you are ready.', intro: 'Fields marked * are required.' } } },
    ))
  }

  // 9b. Super sum: KPIs worked out from figures (even from different tables)
  {
    const fig = (name: string, extra: Partial<SSFigure>): SSFigure => ({ id: uid(), name, tableId, agg: 'count', ...extra })
    const ss = (t: string, config: SuperSumConfig, span = 3): Block => ({ ...newBlock('supersum'), title: t, span, config: { supersum: config } })
    const blocks: Block[] = [note('Try: each number is worked out from “figures” (one number from a table, such as a sum or a count) combined by a formula. In Edit, select one to see the figures and the point-and-click formula builder, then press “Edit as code →” to see the same formula as text. Figures can come from different tables, use point-and-click filters or filter code, and the formula can use functions like div(), pct() and if(). Dividing by zero shows a dash, never a wrong number.')]
    const n0 = nums[0]?.title
    if (n0) {
      blocks.push(ss('Average value', {
        figures: [fig('total', { agg: 'sum', field: n0, label: `Total ${n0}` }), fig('rows', { label: 'Records' })],
        mode: 'builder', terms: [{ node: { k: 'fig', name: 'total' } }, { op: '/', node: { k: 'fig', name: 'rows' } }],
        format: 'currency', caption: `Average ${n0} per record`, showWorkings: true,
      }))
    }
    if (select?.options && select.options.length > 1) {
      const [o1, o2] = select.options
      blocks.push(ss('Share done', {
        figures: [
          fig('done', { where: `((${select.title},eq,${o1})~or(${select.title},eq,${o2}))`, label: `${o1} or ${o2}` }),
          fig('everything', { label: 'All records' }),
        ],
        mode: 'code', code: 'pct(done, everything)', format: 'percent', decimals: 1, caption: `${o1} or ${o2}, as a share of all`,
        colors: [{ op: 'lt', value: 40, color: '#dc2626' }, { op: 'gte', value: 70, color: '#16a34a' }], showWorkings: true,
      }))
    }
    if (n0) {
      blocks.push(ss('Total incl. VAT', {
        figures: [fig('gross', { agg: 'sum', rowExpr: `[${n0}] * 1.23`, label: `${n0} × 1.23` })],
        mode: 'code', code: 'gross', format: 'currency', caption: 'A formula worked out for every row, then added up',
      }))
    }
    if (DEMO && tableId === 'orders') {
      blocks.push(ss('Orders per class', {
        figures: [
          fig('orders', { label: 'Orders' }),
          fig('classes', { tableId: 'classes', where: '(Type,in,Wheel,Glaze)', label: 'Wheel and glaze classes' }),
        ],
        mode: 'code', code: 'div(orders, classes, 0)', decimals: 1, caption: 'Two tables in one formula', showWorkings: true,
      }, 6))
    }
    pages.push(page('Super sum', ...blocks))
  }

  // 9c. Charts over time: sales from the five department tables (and the old system's one) over days, weeks and months.
  // Demo only: it needs the demo's sales tables and their shared "Matching fields".
  let fieldMap: FieldMap | undefined
  if (DEMO && tableId === 'orders') {
    const sales = demoSales()
    fieldMap = demoSalesFieldMap(sales)
    const all = sales.map((t) => ({ id: t.id, tableId: t.id }))
    const depts = all.filter((s) => s.tableId !== 'old_ticket_sales')
    const pad = (n: number) => String(n).padStart(2, '0')
    const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const now = new Date(), sep1 = new Date(now.getFullYear() - (now.getMonth() < 8 ? 1 : 0), 8, 1)
    const tc = (t: string, span: number, config: Omit<TimeChartConfig, 'sources'> & { sources?: TimeChartConfig['sources'] }): Block =>
      ({ ...newBlock('timechart'), title: t, span, config: { timechart: { sources: all, periodAuto: false, ...config } } })
    pages.push(page('Charts over time',
      note('Try: point at a chart to see every department’s figure for that week, click a department in the legend to focus it (its line from last year shows as dashes), and switch Day / Week / Month above a chart. In Edit, select a chart to describe it in a sentence (“weekly takings by department vs last year”), pick a quick start, or change any setting. “Matching fields…” shows how each table’s own field names and types (text dates, money in cents, price × quantity) are matched to “Sale date” and “Money”: two guesses there still say “Guessed — check”.'),
      tc('Departments compared, weekly', 12, { sources: depts, measure: { agg: 'sum', common: 'money' }, range: 'last12w', period: 'week', splitBy: 'department', lines: 'overlay', totalLine: false, compare: 'lastYear', compareFocusOnly: true, focus: 'Classes', compareStyle: 'dashed', chartType: 'line' }),
      tc('Share of takings by department', 7, { sources: depts, measure: { agg: 'sum', common: 'money' }, range: 'last12m', period: 'month', splitBy: 'department', lines: 'overlay', showAs: 'share', compare: 'none', chartType: 'line', viewerPeriod: false }),
      tc('Growth since September (index)', 5, { sources: depts, measure: { agg: 'sum', common: 'money' }, range: 'custom', from: ymd(sep1), to: ymd(now), period: 'week', splitBy: 'department', lines: 'overlay', showAs: 'index', compare: 'none', chartType: 'line', viewerPeriod: false, viewerCompare: false }),
      tc('Takings this month vs last month', 7, { measure: { agg: 'sum', common: 'money' }, range: 'thisMonth', period: 'day', compare: 'prev', compareStyle: 'dashed', cumulative: true, chartType: 'line' }),
      tc('Busiest days of the week', 5, { measure: { agg: 'count' }, range: 'last3m', period: 'weekday', compare: 'none', chartType: 'bars', viewerPeriod: false }),
    ))
  }

  // 9d. Results: one date range for the whole page, the change on every tile, and charts that read a table's own columns
  if (DEMO && tableId === 'orders') {
    const src = (shop?: string) => [{ id: 'r', tableId: 'shop_results', dateField: 'Period Start', ...(shop ? { filters: [{ field: 'Shop', op: 'eq' as const, value: shop }] } : {}) }]
    const dated = { dateScope: { mode: 'page' as const, field: 'Period Start' } }
    const harbour = [{ field: 'Shop', op: 'eq' as const, value: 'Harbour' }]
    const orders = (match?: string) => ({ tableId: 'shop_orders', dateField: 'Order Date', columns: ['Order Date', 'Customer', 'Item', 'Amount', 'Class Date'], ...(match ? { match } : { filters: harbour }) })
    const more = (b: Block, config: Block['config']): Block => ({ ...b, config: { ...b.config, ...config } })
    const fig = (id: string, field: string, f: Partial<SummaryFigure>): SummaryFigure => ({ id, name: id, tableId: 'shop_results', agg: 'sum', field, filters: harbour, ...f })
    const tile = (t: string, code: string, fields: string[], more: Partial<SuperSumConfig>): Block => ({ ...newBlock('supersum'), title: t, span: 3, config: { ...dated, supersum: {
      figures: fields.map((f) => ({ id: f, name: f.toLowerCase().replace(/ /g, '_'), tableId: 'shop_results', agg: 'sum' as const, field: f, filters: [{ field: 'Shop', op: 'eq' as const, value: 'Harbour' }] })), mode: 'code', code, delta: { against: 'prev' }, ...more } } })
    const all = (t: string, code: string, fields: string[], more: Partial<SuperSumConfig>): Block => { const b = tile(t, code, fields, more), s = b.config.supersum!; return { ...b, span: 6, config: { ...b.config, supersum: { ...s, figures: s.figures.map(({ filters: _one, ...f }) => f) } } } }
    const chart = (t: string, span: number, config: TimeChartConfig): Block => ({ ...newBlock('timechart'), title: t, span, config: { ...dated, timechart: { periodAuto: false, period: 'week', ...config } } })
    const deps = [{ id: 'd', tableId: 'department_results', dateField: 'Date' }]
    const money = (id: string, label: string, field: string) => ({ id, label, agg: 'sum' as const, field, format: 'currency' as const, currency: 'EUR' as const, decimals: 0 })
    pages.push({ ...page('Results',
      note('Try: change the dates at the top, or step back and forward with the ‹ › arrows beside them. Every tile, chart and list below follows them, and the address keeps your choice so you can share it. Today is not finished, so it is never part of a change. Click a number, a point on a chart or a line of the list to see the orders behind it. In Edit, “Page” → “Duplicate this page…” makes the same page for the other shop.'),
      { ...newBlock('summary'), title: 'Harbour in a sentence', config: { ...dated, sources: ['Shop till', 'Ads account'], summary: { figures: [fig('orders', 'Orders', { goodWhen: 'up' }), fig('sales', 'Sales', { format: 'currency', currency: 'auto', decimals: 0, goodWhen: 'up' }), fig('ads', 'Ad Spend', { format: 'currency', currency: 'auto', decimals: 0 })],
        template: 'Harbour took {orders} orders, {dir(orders)} {pct(orders)} on {before}. Sales are {dir(sales)} {pct(sales)} at {sales}, with {ads} spent on ads.' } } },
      more(tile('Sales, Harbour', 'sales', ['Sales'], { format: 'currency', currency: 'auto', decimals: 0, spark: { period: 'day', points: 14 } }), { drill: orders(), sources: ['Shop till'], dateNote: 'Counted on the day the order was made' }),
      more(tile('Orders, Harbour', 'orders', ['Orders'], { delta: { against: 'prev', show: 'both' }, spark: { period: 'week', points: 8 } }), { drill: orders() }),
      tile('Ad cost per order', 'div(ad_spend, orders, 0)', ['Ad Spend', 'Orders'], { format: 'currency', currency: 'auto', decimals: 2, delta: { against: 'prev', goodWhen: 'down' }, statusDot: true, colors: [{ op: 'lte', value: 3, color: '#2f9e44', label: 'On target' }, { op: 'lte', value: 5, color: '#f59f00', label: 'A little high' }, { op: 'gt', value: 5, color: '#e03131', label: 'Too high' }] }),
      more({ ...tile('Online shop sales', 'sales', ['Sales'], { format: 'currency', currency: 'auto' }) }, { supersum: { figures: [{ id: 'sales', name: 'sales', tableId: 'shop_results', agg: 'sum', field: 'Sales', filters: [{ field: 'Shop', op: 'eq', value: 'Online' }] }], mode: 'code', code: 'sales', format: 'currency', currency: 'auto' }, emptyState: 'Not connected yet', sources: [{ name: 'Online shop', status: 'pending' }] }),
      // the number split by a column: the lines add up to it. A ratio gives each shop its own rate, without shares
      more(all('Orders in every shop', 'orders', ['Orders'], { breakdown: { by: 'Shop', rest: 'Everything else' } }), { drill: { ...orders('Shop') } }),
      all('Orders per staff hour', 'div(orders, staff_hours)', ['Orders', 'Staff Hours'], { decimals: 2, showWorkings: 'builder', breakdown: { by: 'Shop' } }),
      more(chart('Wages as a share of sales, Harbour', 12, { sources: src('Harbour'), range: 'last12w', period: 'day', measures: [
        { id: 'hours', label: 'Staff hours', agg: 'sum', field: 'Staff Hours', hidden: true }, { id: 'sales', label: 'Sales', agg: 'sum', field: 'Sales', format: 'currency', hidden: true },
        { id: 'share', label: 'Wages ÷ sales', agg: 'sum', expr: 'pct(hours * 24, sales)', format: 'percent', decimals: 0, goodWhen: 'down', smooth: { type: 'movingAverage', window: 7 } },
        { id: 'rota', agg: 'sum', placeholder: { label: 'Rota app', note: 'not connected yet' } }],
      targets: [{ measure: 'share', value: 30, label: 'Target 30%' }] }), { drill: orders() }),
      { ...newBlock('calendar'), title: 'Good and quiet days, Harbour', config: { calendar: { sources: [], mode: 'heat', heat: { tableId: 'shop_results', dateField: 'Period Start', valueField: 'Sales', filters: harbour, format: 'currency', currency: 'auto', decimals: 0, sublabel: '{Orders} orders' } } } },
      chart('Ads and orders, Harbour', 12, { sources: src('Harbour'), subtitle: 'What was spent on ads each week, and the orders that came in.', measures: [
        { id: 'ads', label: 'Ad spend', agg: 'sum', field: 'Ad Spend', format: 'currency' }, { id: 'orders', label: 'Orders', agg: 'sum', field: 'Orders', format: 'number', decimals: 0 }],
      pointDelta: { against: 'prevPoint', labels: 'last' } }),
      // these two go by the day of the class, and say so
      { ...newBlock('number'), title: 'Classes in these dates, Harbour', tableId: 'shop_orders', span: 4, config: { dateScope: { mode: 'page', field: 'Class Date' }, dateNote: true, filters: harbour, agg: 'sum', field: 'Amount', limit: 5000, tile: { caption: 'paid for classes held', format: 'currency', currency: 'auto', decimals: 0 }, drill: { ...orders(), dateField: 'Class Date' } } },
      { ...newBlock('bar'), title: 'Classes in these dates, by shop', tableId: 'shop_orders', span: 8, config: { dateScope: { mode: 'page', field: 'Class Date' }, dateNote: true, groupBy: 'Shop', agg: 'sum', field: 'Amount', limit: 5000, tile: { format: 'currency', currency: 'auto', decimals: 0 } } },
      chart('Sales in both shops', 6, { sources: src(), measures: [{ id: 'sales', label: 'Sales', agg: 'sum', field: 'Sales', format: 'currency' }] }),
      more(chart('Orders by shop', 6, { sources: src(), splitBy: 'field:Shop', measures: [{ id: 'orders', label: 'Orders', agg: 'sum', field: 'Orders', format: 'number', decimals: 0 }], pointDelta: { against: 'samePointLastYear', labels: 'last' } }), { drill: orders('Shop') }),
      more(chart('Sales by department', 12, { sources: deps, splitBy: 'field:Department', measures: [money('sales', 'Sales', 'Sales')], compare: 'prev', compareFocusOnly: true, lines: 'overlay', viewerCompare: true, viewerPeriod: true, maxGroups: 5, legendOrder: 'size', splitExclude: ['Shared costs'], labels: { 'Wheel classes for beginners': 'Wheel' }, autoSummary: true }),
        { dateScope: { mode: 'page', field: 'Date' }, drill: { tableId: 'department_results', dateField: 'Date', match: 'Department', columns: ['Date', 'Department', 'Sales', 'Costs', 'Bookings'] } }),
      more(chart('Up or down on the weeks before, Harbour', 6, { sources: src('Harbour'), measures: [money('sales', 'Sales', 'Sales')], compare: 'prev', showAs: 'difference', viewerCompare: true }), { drill: orders() }),
      more(chart('Sales against costs', 6, { sources: deps, measures: [money('sales', 'Sales', 'Sales'), { ...money('costs', 'Costs', 'Costs'), goodWhen: 'down' }], gapFill: { a: 'sales', b: 'costs', good: 'aAbove' } }), { dateScope: { mode: 'page', field: 'Date' } }),
      more(chart('Sales minus costs, by department', 12, { sources: deps, splitBy: 'field:Department', measures: [{ ...money('sales', 'Sales', 'Sales'), hidden: true }, { ...money('costs', 'Costs', 'Costs'), hidden: true }, { id: 'left', label: 'Left', agg: 'sum', expr: 'sales - costs', format: 'currency', decimals: 0 }], maxGroups: 8, startShown: 3, legendOrder: 'size', splitExclude: ['Shared costs'], labels: { 'Wheel classes for beginners': 'Wheel' } }), { dateScope: { mode: 'page', field: 'Date' } }),
      { ...newBlock('grid'), title: 'Day by day', tableId: 'shop_results', span: 12, config: { ...dated, drill: orders('Shop'), columns: [{ field: 'Period Start' }, { field: 'Shop' }, { field: 'Sales', format: 'currency', currency: 'auto' }, { field: 'Ad Spend', format: 'currency', currency: 'auto' }, { field: 'Orders' }], style: { pageSize: 10 } } },
    ), dateRange: { enabled: true, default: 'last12w', compare: 'prev', note: USUAL_RULES } })
  }

  // 10. Styling
  pages.push(page('Styling',
    note('Try: in Edit, select any block and open “Custom CSS”. This page uses it to give blocks a tint, rounded corners and a bigger heading. Text and Divider elements are on the “+ Add element” menu.'),
    { ...newBlock('text'), config: { text: 'A heading made with a Text element', css: 'font-size: 28px; font-weight: 700; .text-block { font-size: 28px; font-weight: 700; }' } },
    { ...newBlock('divider'), config: {} },
    mk('grid', 'Tinted grid', 6, { columns: plain.slice(0, 4).map((c) => ({ field: c.title })), style: { pageSize: 5, headerBg: '#ffe8cc', headerFg: '#7c2d12' }, css: 'background: #fff7ed; border-radius: 20px; border-color: #fdba74;' }),
    mk('number', 'Big number', 3, { agg: 'count', css: 'background: #166ee1; color: #fff; .stat-l { color: #dbeafe; } .stat-v { font-size: 56px; }' }),
    mk('number', 'Another', 3, { agg: 'count', css: 'background: #2f9e44; color: #fff; .stat-l { color: #d3f9d8; }' }),
  ))

  // Side bar headings: the pages are grouped so the list stays short (click a heading to fold it).
  const sections: Record<string, string> = {
    Grid: 'Ways to show data', Kanban: 'Ways to show data', Gallery: 'Ways to show data', Calendar: 'Ways to show data', 'Record review': 'Ways to show data',
    'Record popup': 'Working with records', Editing: 'Working with records', Buttons: 'Working with records', Form: 'Working with records',
    Dashboard: 'Numbers and filters', 'Super sum': 'Numbers and filters', 'Charts over time': 'Numbers and filters', Results: 'Numbers and filters', Filters: 'Numbers and filters',
  }
  for (const p of pages) if (sections[p.name]) p.group = sections[p.name]

  return { version: LAYOUT_VERSION, name: 'Feature demos', color: '#7048e8', icon: '🧪', pages, ...(fieldMap ? { fieldMap } : {}) }
}
