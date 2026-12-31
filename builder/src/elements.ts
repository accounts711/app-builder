import { uid } from './data'
import { canFollow } from './datescope-core'
import type { Block, BlockType, ColumnMeta } from './types'
import { BLOCK_LABELS } from './types'

export interface ElementInfo { type: BlockType; desc: string; glyph: string }

/** The "Add element" menu, grouped like Airtable's. */
export const ELEMENT_GROUPS: { title: string; items: ElementInfo[] }[] = [
  { title: 'Data', items: [
    { type: 'grid', desc: 'Rows and columns from a table', glyph: '▦' },
    { type: 'kanban', desc: 'Cards grouped by a field', glyph: '☷' },
    { type: 'gallery', desc: 'Cards with pictures', glyph: '▣' },
    { type: 'number', desc: 'A count, sum or average', glyph: '#' },
    { type: 'bar', desc: 'Bars grouped by a field', glyph: '▮' },
    { type: 'calendar', desc: 'Dates from one or more tables, colour coded', glyph: '▦' },
    { type: 'supersum', desc: 'A KPI worked out from figures in one or more tables', glyph: 'Σ' },
    { type: 'review', desc: 'Step through records from several tables, with status badges', glyph: '☰' },
    { type: 'timeline', desc: 'Records as bars over the days of a week or two', glyph: '⟷' },
    { type: 'summary', desc: 'A sentence written from real figures, such as “Orders are up 12%”', glyph: '¶' },
    { type: 'relatedlist', desc: 'Rows that each open to the rows linked to them, such as a session and its people', glyph: '≡' },
    { type: 'alert', desc: 'A banner shown only when a number says so', glyph: '⚠' },
    { type: 'timechart', desc: 'Sales or anything else over days, weeks and months, with last year to compare', glyph: '📈' },
  ] },
  { title: 'Input', items: [
    { type: 'times', desc: 'A calendar to block days and single times against a weekly pattern', glyph: '🕒' },
    { type: 'form', desc: 'Let people add records to a table', glyph: '✎' },
  ] },
  { title: 'Design', items: [
    { type: 'text', desc: 'Headings, notes and callouts (Markdown)', glyph: 'T' },
    { type: 'divider', desc: 'A line between sections', glyph: '―' },
    { type: 'button', desc: 'Trigger an n8n automation', glyph: '⚡' },
    { type: 'notes', desc: 'A sticky note only editors see', glyph: '🗒' },
  ] },
]

const NO_TABLE: BlockType[] = ['text', 'button', 'divider', 'calendar', 'supersum', 'review', 'notes', 'timechart', 'summary', 'alert', 'times']

/** `dated`: the page has a date range, so a new element that can follow it does. */
export function newBlock(type: BlockType, tableId?: string, dated = false): Block {
  const b = plainBlock(type, tableId)
  return dated && canFollow(type) ? { ...b, config: { ...b.config, dateScope: { mode: 'page' }, dateNote: true } } : b
}
function plainBlock(type: BlockType, tableId?: string): Block {
  return {
    id: uid(), type, title: BLOCK_LABELS[type],
    config: type === 'button' ? { button: { id: uid(), label: 'Run automation', webhook: '' } } : type === 'calendar' ? { calendar: { sources: [], allowHide: false, search: true } } : type === 'supersum' ? { supersum: { figures: [], mode: 'builder', terms: [] } } : type === 'review' ? { review: { sources: [] } } : type === 'form' ? { form: { fields: [], roles: ['supervisor'] } } : type === 'timeline' ? { timeline: { days: 7, weekStart: 1 } } : type === 'timechart' ? { timechart: { sources: [] } } : type === 'summary' ? { summary: { figures: [] } } : type === 'alert' ? { alert: { figures: [], showWhen: [] } } : type === 'times' ? { times: { weekly: {}, blocked: { shape: 'day' }, roles: ['supervisor'] } } : type === 'relatedlist' ? { related: { paths: [], fields: [] }, open: 'first-upcoming', finishedLast: true } : type === 'text' ? { markdown: true } : type === 'notes' ? { text: 'A note for whoever edits this app. People using the app never see it.', markdown: true } : {},
    span: type === 'divider' || type === 'text' || type === 'calendar' || type === 'review' || type === 'timeline' || type === 'timechart' || type === 'notes' || type === 'summary' || type === 'alert' || type === 'times' || type === 'relatedlist' ? 12 : type === 'number' || type === 'button' || type === 'supersum' ? 3 : 6,
    tableId: NO_TABLE.includes(type) ? undefined : tableId,
  }
}

export interface Template { id: string; label: string; desc: string; glyph: string }
export const TEMPLATES: Template[] = [
  { id: 'blank', label: 'Blank', desc: 'Start from an empty page', glyph: '▫' },
  { id: 'list', label: 'List', desc: 'A searchable grid of records', glyph: '▤' },
  { id: 'kanban', label: 'Kanban', desc: 'Cards in columns by status', glyph: '☷' },
  { id: 'gallery', label: 'Gallery', desc: 'Cards with pictures', glyph: '▣' },
  { id: 'dashboard', label: 'Dashboard', desc: 'Numbers, a chart and a grid', glyph: '◫' },
]

/** Pre-filled pages, like Airtable's table layouts. Picks sensible fields from the table's columns. */
export function buildTemplate(id: string, tableId: string | undefined, cols: ColumnMeta[]): Block[] {
  if (id === 'blank' || !tableId) return []
  const plain = cols.filter((c) => !c.pk && !c.system)
  const select = plain.find((c) => c.uidt === 'SingleSelect')?.title
  const title = plain.find((c) => c.uidt === 'SingleLineText')?.title ?? plain[0]?.title
  const image = plain.find((c) => c.uidt === 'Attachment')?.title
  const numeric = plain.filter((c) => ['Number', 'Decimal', 'Currency', 'Percent'].includes(c.uidt)).map((c) => c.title)
  const mk = (type: BlockType, title_: string, span: number, config: Block['config'] = {}): Block =>
    ({ ...newBlock(type, tableId), title: title_, span, config })

  if (id === 'list') return [mk('grid', 'Records', 12, { style: { search: true, pageSize: 25, density: 'comfortable' } })]
  if (id === 'kanban') return [mk('kanban', 'Board', 12, { groupBy: select ?? title, titleField: title })]
  if (id === 'gallery') return [mk('gallery', 'Gallery', 12, { imageField: image, titleField: title })]
  const out: Block[] = [mk('number', 'Total records', 3, { agg: 'count' })]
  if (numeric[0]) {
    out.push(mk('number', `Total ${numeric[0]}`, 3, { agg: 'sum', field: numeric[0] }))
    out.push(mk('number', `Average ${numeric[0]}`, 3, { agg: 'avg', field: numeric[0] }))
  }
  if (select) out.push(mk('bar', `By ${select}`, 12, { groupBy: select, agg: 'count' }))
  out.push(mk('grid', 'Records', 12, { style: { search: true, pageSize: 10 } }))
  return out
}

export const COLORS = ['#166ee1', '#0e9aa7', '#2f9e44', '#d4a017', '#e8590c', '#e03131', '#c2255c', '#7048e8', '#495057']
export const ICONS = ['📋', '📊', '🗂️', '🏺', '🧾', '📦', '👥', '🛒', '📅', '✅', '🔧', '💬']
