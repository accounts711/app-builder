// Layout schema v1: the JSON stored in NocoDB and rendered by the React app.
export type BlockType = 'grid' | 'kanban' | 'gallery' | 'number' | 'bar' | 'text' | 'button' | 'divider' | 'calendar' | 'supersum' | 'review' | 'form'
export type Agg = 'count' | 'sum' | 'avg' | 'min' | 'max'

export type FilterOp = 'eq' | 'neq' | 'like' | 'gt' | 'lt' | 'gte' | 'lte' | 'blank' | 'notblank'
export const FILTER_OPS: FilterOp[] = ['eq', 'neq', 'like', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank']
/** Plain-English labels shown in the UI; the stored value stays the NocoDB operator. */
export const OP_LABELS: Record<FilterOp, string> = {
  eq: 'is', neq: 'is not', like: 'contains', gt: 'is greater than', lt: 'is less than',
  gte: 'is at least', lte: 'is at most', blank: 'is empty', notblank: 'is not empty',
}

/** A rule a record must meet for an "update" button to work on it. */
export interface ButtonCondition { field: string; op: 'is' | 'isnt' | 'empty' | 'nempty'; value?: string }

/**
 * A button on each row / in the record popup. By default it sends the row's data to an n8n webhook.
 * With kind 'update' it changes the record itself instead (sets fixed values on some fields), with no workflow.
 */
export interface ActionButton {
  kind?: 'n8n' | 'update'    // default n8n
  connectionId?: string      // which n8n instance (default = the default n8n connection)
  id: string
  label: string
  webhook: string            // n8n webhook path, e.g. /webhook/abc-123 (host comes from N8N_URL). Empty for update buttons.
  set?: { field: string; value: string }[]   // update: the fields to change and their new values ("today" works for date fields)
  roles?: Who[]              // update: who may press it besides admins: roles and/or named people (the server checks)
  onlyWhen?: ButtonCondition // update: only works on records that meet this
  color?: string
  confirm?: string           // if set, asks this question before sending
  inGrid?: boolean           // default true
  inRecord?: boolean         // default true
}

/** One element placed on the record popup's 12-column grid (Airtable-style). */
export interface RecordItem {
  id: string
  kind: 'field' | 'button' | 'text' | 'divider' | 'image' | 'history' // history = the record's edit history, shown like a chat
  field?: string
  buttonId?: string
  label?: string
  hideLabel?: boolean
  imageMode?: 'thumbs' | 'carousel' | 'hero'   // field holding pictures: how to show them
  text?: string                                // text element; {Field name} is replaced by the record's value
  size?: 'small' | 'normal' | 'large' | 'title'
  bold?: boolean
  align?: 'left' | 'center' | 'right'
  color?: string
  url?: string                                 // image element: picture address
  nocodb?: boolean                             // history element: also show changes made in NocoDB itself (shows NocoDB users' emails)
  x: number; y: number; w: number; h: number   // grid cells: x 0..11, w 1..12, rows of fixed height
}

export interface RecordField { field: string; label?: string; span?: 1 | 2; hidden?: boolean }
export interface RecordLayout {
  titleField?: string        // big heading of the popup
  columns?: 1 | 2            // field grid columns
  showEmpty?: boolean        // show fields with no value (default true)
  fields?: RecordField[]     // legacy simple list; ignored when `items` is set
  items?: RecordItem[]       // drag-and-drop grid layout
}
/** Operators for the filters people can change (they depend on the field type, like Airtable). */
export type CondOp =
  | 'contains' | 'ncontains' | 'is' | 'isnt' | 'empty' | 'nempty'
  | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'
  | 'anyof' | 'noneof' | 'hasany' | 'hasall' | 'hasnone'
  | 'before' | 'after' | 'onbefore' | 'onafter' | 'within'
  | 'checked' | 'unchecked'
/** A control shown at the top of a block so the person viewing it can filter. */
export interface BarFilter {
  id?: string
  field: string
  label?: string
  op?: CondOp                // starting operator (default depends on the field type)
  lockOp?: boolean           // true = viewers cannot change the operator
  changeField?: boolean      // true = viewers can switch which field this filter works on
  fieldChoices?: string[]    // the fields they can switch between (empty = all fields)
  value?: string             // starting value
  values?: string[]          // starting values for "any of" style operators
  kind?: 'select' | 'text'   // legacy (older apps): select = "is", text = "contains"
}

export interface Filter { field: string; op: FilterOp; value?: string }
export interface Sort { field: string; dir: 'asc' | 'desc' }

export type CellFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'badge' | 'checkbox'
export interface GridColumn {
  field: string
  label?: string
  width?: number             // px; omitted = auto
  align?: 'left' | 'center' | 'right'
  format?: CellFormat
  decimals?: number
  prefix?: string
  suffix?: string
  bold?: boolean
  hidden?: boolean
  imgSize?: 'small' | 'medium' | 'large'   // attachment columns: thumbnail size
  readOnly?: boolean         // when the block allows editing: keep this column locked
}
export interface CondRule { field: string; op: FilterOp; value?: string; bg?: string; fg?: string; wholeRow?: boolean }
export interface GridStyle {
  density?: 'compact' | 'normal' | 'comfortable'
  striped?: boolean
  borders?: 'none' | 'rows' | 'all'
  showHeader?: boolean
  showRowNumbers?: boolean
  stickyHeader?: boolean
  headerBg?: string
  headerFg?: string
  rowBg?: string
  stripeBg?: string
  textColor?: string
  fontSize?: number
  radius?: number
  maxHeight?: number
  pageSize?: number          // 0 = no pagination
  search?: boolean
  rowClick?: 'detail' | 'none'
}

export interface BlockConfig {
  actions?: ActionButton[]   // n8n automation buttons
  actionsPos?: 'first' | 'last'   // grid: where the Actions column sits (default last)
  recordViewId?: string      // use a saved popup view (AppLayout.popupViews) instead of `record`
  refreshSec?: number        // live updates: undefined = instant (the server tells us; its rate is set per connection), a number = check that often, 0 = off
  button?: ActionButton      // 'button' block: the page-level button
  align?: 'left' | 'center' | 'right'   // 'button' block alignment
  sendFrom?: string          // 'button' block: id of a block whose visible rows are sent along
  filterBar?: BarFilter[]    // viewer-facing filters above the block
  editable?: boolean         // people may edit records (double-click a value)
  editRoles?: Who[]          // which roles and named people may edit (admins always can)
  editFields?: string[]      // fields editable in the block itself (grid cells). Missing = every editable field except `readOnly` columns (older apps)
  popupEditFields?: string[] // fields editable in the record popup. Missing = same as editFields
  history?: boolean          // record review: show each record's edit history (who changed what) on the side, like a chat
  historyNocodb?: boolean    // ...and also the changes made in NocoDB itself
  editStyle?: 'plain' | 'box' // record popup: 'box' = editable values look like text boxes and open with one click (default plain: double-click)
  allowFilters?: boolean     // viewers may add their own filter conditions
  allowFilterFields?: string[] // which fields they may filter by (empty = all)
  imageFit?: 'cover' | 'contain' // gallery / kanban pictures
  record?: RecordLayout      // layout of the record popup (grid / kanban / gallery)
  columns?: GridColumn[]     // grid: ordered columns with per-column options
  style?: GridStyle          // grid: look and feel
  rules?: CondRule[]         // grid: conditional formatting
  css?: string               // custom CSS for this block (nested under the block, so you can write `.grid th { ... }`)
  filters?: Filter[]         // AND-combined, applied by NocoDB (where=)
  sort?: Sort                // applied by NocoDB (sort=)
  fields?: string[]          // grid: visible columns (by column title)
  groupBy?: string           // kanban / bar: field to group by
  titleField?: string        // kanban / gallery card title
  imageField?: string        // gallery: attachment field
  subtitleFields?: string[]  // kanban / gallery secondary lines
  agg?: Agg                  // number / bar
  field?: string             // number / bar: field to aggregate (not needed for count)
  text?: string              // text block body
  limit?: number             // max rows fetched
  calendar?: CalendarConfig  // calendar block: one or more tables shown on one calendar
  supersum?: SuperSumConfig  // super sum block: a calculation across figures from one or more tables
  form?: FormConfig          // form block: people add records to the table
  review?: ReviewConfig      // record review block: a list of records from one or more tables on the left, the chosen record on the right
}

// ---------- super sum ----------
export type FigAgg = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct'
/** One figure: a single number worked out from a table (it can be used in the formula by its name). */
export interface SSFigure {
  id: string
  name: string               // how the formula refers to it: letters, numbers and _ (e.g. income)
  label?: string             // shown under the result when "Show workings" is on
  connectionId?: string
  tableId?: string
  viewId?: string
  agg: FigAgg
  field?: string             // the field to summarise (not needed to count rows)
  rowExpr?: string           // optional formula worked out for every row, e.g. [Qty] * [Price], used instead of `field`
  filters?: Filter[]         // point-and-click filters (AND)
  where?: string             // filter code in NocoDB's where language, added with ~and
  limit?: number             // most rows read (default 1000, up to 5000)
}
export type SSOp = '+' | '-' | '*' | '/'
export type SSNode = { k: 'fig'; name: string } | { k: 'num'; value: number } | { k: 'group'; terms: SSTerm[] }
/** One step of a point-and-click formula: an operator (not on the first step) and what it applies to. */
export interface SSTerm { op?: SSOp; node: SSNode }
export interface SSColorRule { op: 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'neq'; value: number; color: string }
export interface SuperSumConfig {
  figures: SSFigure[]
  mode?: 'builder' | 'code'  // how the formula is written
  terms?: SSTerm[]           // the point-and-click formula
  code?: string              // the formula as code, e.g. (income - costs) / income * 100
  format?: 'number' | 'currency' | 'percent' | 'compact'
  decimals?: number
  prefix?: string
  suffix?: string
  caption?: string           // line under the number (defaults to the element title)
  showWorkings?: boolean     // list each figure and its value under the result
  fallback?: string          // shown when it cannot be worked out, e.g. dividing by zero (default —)
  color?: string             // colour of the number
  colors?: SSColorRule[]     // colour the number by its value; the first rule that matches wins
}

// ---------- form ----------
/** One field of a form (the field names a column of the block's table). */
export interface FormField {
  id: string
  field: string              // the column's title
  label?: string             // shown above the field (default: the column title)
  help?: string              // small text under the field
  placeholder?: string
  required?: boolean         // must be filled in (a tick box must be ticked)
  default?: string           // the starting value. For a date, `today` means the day the form is opened.
  span?: 1 | 2               // in a two-column form: 2 = full width
  hidden?: boolean           // not shown: every new record gets `default` for this field (the server applies it)
}
export interface FormConfig {
  fields: FormField[]
  roles?: Who[]              // which roles and named people may add records (admins always can)
  columns?: 1 | 2
  intro?: string             // text above the fields
  submitLabel?: string       // default "Add record"
  successMessage?: string    // default "Saved."
}

// ---------- record review ----------
/** One of the (up to five) badges under each record in the list: filled in when the record matches, hollow when it does not. */
export interface ReviewBadge {
  id: string
  icon: string               // a key of BADGE_ICONS (review-icons.tsx)
  emoji?: string             // a custom emoji: used instead of `icon` when set. Shown in full colour when filled in, greyed out when not.
  label: string              // shown on hover and next to the badge in the detail panel
  color?: string             // colour of the badge when it is filled in
  match?: 'all' | 'any'      // filled when ALL of `when` match (default) or when ANY does
  when: Filter[]             // conditions on the record. No conditions = the badge is not used and is hidden.
}
/** One table shown in the list on the left. */
export interface ReviewSource {
  id: string
  label: string              // name in the legend and the section heading
  connectionId?: string
  tableId?: string
  viewId?: string
  filters?: Filter[]
  titleField?: string
  titleTemplate?: string     // e.g. "{Customer} · {Item}" (overrides titleField)
  subtitleFields?: string[]  // small lines under the title
  imageField?: string        // attachment field: first picture shown as a thumbnail
  sort?: Sort                // order within this table's section (default: the table's own order)
  color?: string             // the accent colour in the legend and the list
  badges: ReviewBadge[]      // the five badge slots
  record?: RecordLayout      // this table's own record view for the panel on the right (designed with the popup layout editor)
  actions?: ActionButton[]   // n8n buttons the record view can place
  editable?: boolean         // people may edit this table's records in the record panel (double-click a value)
  editRoles?: Who[]          // which roles and named people may edit (admins always can)
  editFields?: string[]      // the fields that may be edited. Nothing is editable until fields are ticked.
  editStyle?: 'plain' | 'box' // 'box' = editable values in the record panel look like text boxes and open with one click
  recordViewId?: string      // OR a saved popup layout shared with other elements (wins over `record`)
  limit?: number             // most rows loaded (default 300, up to 1000)
}
export interface ReviewConfig {
  sources: ReviewSource[]
  search?: boolean           // search box above the list (default on)
  legend?: boolean           // table chips above the list (default on)
  allowHide?: boolean        // chips can be clicked to hide/show a table (default on)
  listWidth?: number         // px width of the list column (default 320)
  height?: number            // px height of the whole block (default 560)
  fill?: boolean             // true = as tall as the screen (like a full-page record review)
  badgeLabels?: boolean      // show each badge's name next to it in the detail panel (default on)
}

// ---------- calendar ----------
/** Where a colour comes from. `auto` (text only) picks black/white for contrast; `same` (border only) reuses the fill. */
export type CalColorMode = 'auto' | 'none' | 'same' | 'fixed' | 'field' | 'option'
export interface CalColor {
  mode: CalColorMode
  color?: string                  // fixed: one colour
  field?: string                  // field: the entry's own colour is stored in this field (#hex, rgb(), or a colour name). option: the field whose value picks the colour
  map?: Record<string, string>    // option: value -> colour
}
/** Overrides applied to entries that match (later rules win). */
export interface CalRule { field: string; op: FilterOp; value?: string; fill?: string; border?: string; text?: string }
/** One table shown on the calendar. */
export interface CalSource {
  id: string
  label: string                   // this calendar's name (a nickname only the builder can set); starts as the table's own name
  allowHide?: boolean             // people may hide/show this calendar from the legend (default true; needs the block's switch on as well)
  connectionId?: string
  tableId?: string
  viewId?: string
  filters?: Filter[]
  startField?: string             // date or date-time
  endField?: string               // optional end date (multi-day entries)
  titleField?: string
  titleTemplate?: string          // e.g. "{Customer} · {Item}" (overrides titleField)
  detailFields?: string[]         // extra lines in the tooltip and agenda
  fill: CalColor
  fillStyle?: 'solid' | 'soft' | 'outline'
  border: CalColor
  borderWidth?: number            // px, default 1
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double'
  borderSide?: 'all' | 'left'     // left = a coloured bar down the left edge
  text: CalColor
  bold?: boolean
  rules?: CalRule[]
  recordViewId?: string           // saved popup layout used when an entry is clicked
  limit?: number                  // newest N rows fetched (default 500)
}
export interface CalendarConfig {
  sources: CalSource[]
  view?: 'month' | 'week' | 'agenda'
  weekStart?: 0 | 1               // 0 = Sunday, 1 = Monday (default)
  showWeekends?: boolean          // default true
  legend?: boolean                // default true
  allowHide?: boolean             // people may hide/show calendars from the legend (missing = on, so older apps work as before; new calendar blocks start with it off)
  maxPerDay?: number              // month view: entries shown before "+N more" (default 4)
  showTime?: boolean              // show the start time on date-time entries (default true)
  radius?: number                 // corner radius of entries
}

export interface Block {
  connectionId?: string      // which NocoDB connection the data comes from (default = the default connection)
  id: string
  type: BlockType
  title: string
  span: number               // 1..12 columns
  tableId?: string
  viewId?: string            // optional NocoDB view: inherits that view's own filters/sorts
  config: BlockConfig
}

export type PageRole = 'supervisor' | 'floor'
/** One entry of an audience list: a whole role, or one named person as 'user:sam'. A person gets in if their role OR their name is on the list. */
export type Who = PageRole | `user:${string}`

/** A portal page: your own HTML (served by an n8n webhook, or pasted in) shown in a sandbox. */
export interface PortalConfig {
  source?: 'n8n' | 'html'    // where the HTML comes from (default n8n)
  connectionId?: string      // the n8n credentials used to fetch the page and for every call it makes
  path?: string              // the webhook path that serves the page, e.g. portal-for-managers
  html?: string              // the page itself, when source is html
  calls?: string[]           // workflows the page may call: "sling-employees", or a prefix like "sling-*". Nothing else gets through.
  allowTest?: boolean        // also allow /webhook-test/ addresses
  scripts?: string[]         // outside script hosts the page may load (default: cdnjs, jsDelivr, unpkg)
  sendUser?: boolean         // tell n8n who is asking, signed (default on)
}
export interface Page {
  id: string
  name: string
  group?: string             // side bar heading this page sits under (pages with the same heading are shown together; missing = no heading)
  roles?: Who[]              // who can see this page: roles and/or named people (missing = everyone who can open the app). Admins always see every page.
  blocks: Block[]            // elements on the page (empty on a portal page)
  portal?: PortalConfig      // set = this is a portal page, not a page of elements
}

/** A named record-popup layout that any block can use. Buttons it places are snapshotted in `actions`. */
export interface PopupView {
  id: string
  name: string
  layout: RecordLayout
  actions?: ActionButton[]
}

export interface AppLayout {
  version: number            // layout format (see LAYOUT_VERSION in portable.ts): older ones are brought up to date when opened
  name: string
  color?: string             // interface colour, shown in the nav and on the app card
  icon?: string              // emoji shown next to the name
  access?: Who[]             // who can open this app: exactly these roles and people, whatever apps they were given in Settings (missing = the apps given to each person there; empty = admins only)
  idleMinutes?: number       // a screen left untouched this long times out and stops checking for updates (missing = 5, 0 = never)
  pages: Page[]
  popupViews?: PopupView[]   // saved popup layouts, reusable across blocks and pages
}

/** What the server stores per app. `layout` is the PUBLISHED version; `draft` is saved-but-not-live work. */
export interface AppRow {
  rowId?: number
  layout: AppLayout
  draft?: AppLayout
  published?: boolean        // false = never published (only admins can see it)
  /** Set when opening: what was brought up to date or repaired in an older design (not saved with it). */
  upgrade?: { from: number; newer: boolean; notes: string[] }
}
export type SaveMode = 'draft' | 'publish' | 'discard'

export interface TableMeta {
  id: string
  title: string
}

export interface ViewMeta { id: string; title: string; type: number }

export interface ColumnMeta {
  title: string
  uidt: string
  pk?: boolean
  options?: string[]         // choices of a single/multi select field
}

export type NcRecord = Record<string, unknown>

/** Layouts saved by a newer builder can hold element types this one has never heard of: those are kept, not drawn. */
export const isKnownBlockType = (t: unknown): t is BlockType => typeof t === 'string' && Object.prototype.hasOwnProperty.call(BLOCK_LABELS, t)
export const BLOCK_LABELS: Record<BlockType, string> = {
  grid: 'Grid',
  kanban: 'Kanban',
  gallery: 'Gallery',
  number: 'Number',
  bar: 'Bar chart',
  text: 'Text',
  button: 'Button',
  divider: 'Divider',
  calendar: 'Calendar',
  supersum: 'Super sum',
  review: 'Record review',
  form: 'Form',
}
