// Layout schema v1: the JSON stored in NocoDB and rendered by the React app.
import type { LinkDisplay } from './link-core'
import type { FieldMap, TcRange, TimeChartConfig } from './timechart-core'
/** How editing a value starts: a double-click (a single click opens the record) or one click. */
export type EditClick = 'single' | 'double'
export type BlockType = 'grid' | 'kanban' | 'gallery' | 'number' | 'bar' | 'text' | 'button' | 'divider' | 'calendar' | 'supersum' | 'review' | 'form' | 'timeline' | 'notes' | 'timechart' | 'summary' | 'relatedlist' | 'alert' | 'times'
export type Agg = 'count' | 'sum' | 'avg' | 'min' | 'max'

/**
 * Operators of a fixed filter (and of grid rules, badges and calendar rules). The first nine are NocoDB's own; the rest are
 * turned into NocoDB filter code by filter-core.ts: `within` (a date preset such as today or the next 7 days), `checked` /
 * `unchecked` (tick boxes), `anyof` / `noneof` (several choices, in `values`).
 */
export type FilterOp = 'eq' | 'neq' | 'like' | 'gt' | 'lt' | 'gte' | 'lte' | 'blank' | 'notblank' | 'within' | 'checked' | 'unchecked' | 'anyof' | 'noneof'
export const FILTER_OPS: FilterOp[] = ['eq', 'neq', 'like', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank', 'within', 'checked', 'unchecked', 'anyof', 'noneof']
/** Plain-English labels shown in the UI; the stored value stays the NocoDB operator. */
export const OP_LABELS: Record<FilterOp, string> = {
  eq: 'is', neq: 'is not', like: 'contains', gt: 'is greater than', lt: 'is less than',
  gte: 'is at least', lte: 'is at most', blank: 'is empty', notblank: 'is not empty',
  within: 'is within', checked: 'is ticked', unchecked: 'is not ticked', anyof: 'is any of', noneof: 'is none of',
}
/** Operators that take no value. */
export const NO_VALUE_OPS: FilterOp[] = ['blank', 'notblank', 'checked', 'unchecked']

/** A rule a record must meet for an "update" button to work on it. */
export interface ButtonCondition { field: string; op: 'is' | 'isnt' | 'empty' | 'nempty'; value?: string }

/**
 * What a "duplicate" button makes. Without `days`: copies of the record, every field as it is except the name, the picked date,
 * the dates that move, and money fields (left empty unless the person ticks them). With `days`: rows in a separate table, one
 * per day, that point back to the record; money never goes there.
 */
export interface DuplicateSetup {
  nameField?: string         // each copy gets its own name here (starts as the original's)
  dateField?: string         // the date or date-time the person picks on the calendar
  moveFields?: string[]      // other dates that move by the same number of days (an end date, a deadline)
  money?: string[]           // fields holding money. Missing = guessed from their names until the builder ticks them
  days?: DaysSetup           // set: add rows for extra days to a table of their own instead of copying the record
}

/** One question of a button that asks several. An answer left as it was is not written. */
export interface ButtonPrompt {
  field: string
  label?: string                       // the question (missing = the field's name)
  options?: (string | PromptOption)[]  // the only answers allowed (missing = whatever the field takes)
  required?: boolean
  requiredWhen?: PromptRule            // needed only when this holds, e.g. a box when Stage is In Storage
  scan?: boolean                       // a button that scans a barcode into it (text and number fields)
}
export interface PromptOption {
  value: string
  from?: string[]                      // only offered when the field holds one of these now
  label?: string                       // what a dropdown button shows instead of the value
  color?: string                       // its colour there (missing = the colour of the field's choice)
  confirm?: string                     // asked before saving when this is chosen, e.g. "The customer gets an email. Go on?"
}
export interface PromptRule { field: string; op: 'eq' | 'neq' | 'empty' | 'nempty'; value?: string }

/** The table of extra days (made in the database by its owner) and how it connects to the record it is filled from. */
export interface DaysSetup {
  connectionId?: string      // the same database as the record's table
  tableId?: string
  linkField?: string         // column there that gets the main record's number
  nameField?: string
  dateField?: string
  connect?: Record<string, string>   // column there -> field of the main record copied into it, per day
  locked?: boolean           // true: the person adding days cannot change `connect`
}

/** Calendar entries that point at a main record (extra days of an event): which of its fields to show, read live. */
export interface LinkedRecord {
  linkField?: string         // column of the calendar's table holding the main record's number
  connectionId?: string      // the same database as the calendar's table
  tableId?: string           // the main table
  fields?: string[]          // the only fields of it that are ever shown
}

/**
 * A button on each row / in the record popup. By default it sends the row's data to an n8n webhook.
 * With kind 'update' it changes the record itself instead (sets fixed values on some fields), with no workflow.
 * With kind 'duplicate' it copies the record once per day the person picks, each copy with its own name.
 */
export interface ActionButton {
  kind?: 'n8n' | 'update' | 'duplicate' | 'copy'   // default n8n. copy = make one new record from chosen fields of this one (no calendar)
  connectionId?: string      // which n8n instance (default = the default n8n connection)
  id: string
  label: string
  webhook: string            // n8n webhook path, e.g. /webhook/abc-123 (host comes from N8N_URL). For update buttons: also call this workflow with the record after the change (optional)
  set?: { field: string; value: string }[]   // update / copy: the fields to change and their new values ("today" works for date fields, "now" for date-time fields)
  copy?: DuplicateSetup      // duplicate: which fields change on a copy
  copyFields?: string[]      // copy: the fields taken from this record (the rest start empty, then `set` is applied)
  prompt?: { field: string; label?: string }   // update: ask the person for a value when pressed, and write it to this field
  prompts?: ButtonPrompt[]   // update: ask several questions in one window and write all the answers in one go (used instead of `prompt`)
  look?: 'dropdown' | 'inline'   // update with questions. dropdown = coloured, showing the first question's field as it is now; choosing saves straight away. inline = the questions stand beside the button instead of in a window
  shape?: 'outline' | 'pill' | 'outline-pill'   // how the button is drawn (missing = filled, square corners)
  then?: 'next'              // update: afterwards move the record popup on to the next record
  roles?: Who[]              // update, duplicate, copy: who may press it besides admins: roles and/or named people (the server checks)
  onlyWhen?: ButtonCondition // update, duplicate, copy: only works on records that meet this
  conditions?: ButtonCondition[]   // more rules: every one of them must hold as well (AND)
  color?: string
  confirm?: string           // if set, asks this question before sending
  inGrid?: boolean           // default true
  inRecord?: boolean         // default true
  inBulk?: boolean           // in the bar that appears when people tick several records. Missing = same as inGrid (older apps)
}

/** One element placed on the record popup's 12-column grid (Airtable-style). */
export interface RecordItem {
  id: string
  kind: 'field' | 'button' | 'text' | 'divider' | 'image' | 'history' | 'group' | 'spacer' | 'related' // history = edit history like a chat; group = a box (with a title) other elements sit in; spacer = empty room; related = a small table of records from another table that belong to this one
  field?: string
  buttonId?: string
  label?: string
  hideLabel?: boolean
  imageMode?: 'thumbs' | 'carousel' | 'hero'   // field holding pictures: how to show them
  links?: LinkDisplay                            // a field holding web links: pictures and links (default), always pictures, or plain text
  text?: string                                // text element; {Field name} is replaced by the record's value
  size?: 'small' | 'normal' | 'large' | 'title' | 'xl'   // xl: extra large, for the heading field of a popup
  bold?: boolean
  italic?: boolean
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'center' | 'bottom'          // where the content sits inside a tall element
  color?: string                               // text colour (a field's value, a text element)
  fill?: string                                // background colour of the element's box
  frame?: 'none' | 'line' | 'card' | 'accent' | 'top' | 'pill'   // box style; accent / top = a colour bar (in `accent`); groups default to card
  accent?: string                              // colour of the bar
  labelColor?: string                          // a field's label colour
  labelCaps?: boolean                          // a field's label in small capitals
  group?: string                               // id of the group box this element sits in (moves with it)
  url?: string                                 // image element: picture address
  nocodb?: boolean                             // history element: also show changes made in NocoDB itself (shows NocoDB users' emails)
  related?: RelatedSetup                       // related element: which records, which columns
  x: number; y: number; w: number; h: number   // grid cells: x 0..11, w 1..12, rows of fixed height
}

/** One step along a link: the link field (in the table reached so far) and the table it leads to (so the server lets people read it). */
export interface RelatedHop { linkField: string; tableId?: string }
/**
 * A "Related records" element: the rows of another table that belong to this record, reached by following link fields. Each path
 * is a list of steps (1 step: Attendees; 2 steps: a session's listings, then each listing's Attendees). Several paths are merged,
 * so a record linked to several tables can list them all; fields that a table does not have are left empty.
 */
/**
 * The button of a related list, such as "Check in": it writes fixed values to one row, or to every row of a group, and takes them
 * back with Undo. It works for the people who may edit in the list.
 */
export interface RelatedAction {
  label: string              // "Check in"
  groupLabel?: string        // on a group; {count} = its rows ("Check in all {count}")
  restLabel?: string         // on a group where some are done ("Check in the rest"); {count} = how many are left
  doneLabel?: string         // instead of the button once done ("Checked in")
  progress?: string          // beside a group: "{done} of {count} checked in"
  doneWhen: Filter           // a row this holds for is done
  set: Record<string, string>; undo?: Record<string, string>   // field -> value ("now" and "today" work for dates)
  color?: string             // the button's colour (default green)
  confirm?: string           // asked before it is pressed (not before Undo); {names} = who it is for
  notBefore?: string         // a date field of the record the list belongs to: the button works from that day on
  /** One record of a second table changes with each row; both are saved or neither. */
  alsoUpdate?: {
    tableId?: string
    match: Record<string, string>   // its field -> what it must be, from the row: { "Ticket Code": "{Barcode}" }
    onlyFrom?: string[]             // only when the first field of `set` is one of these now
    set: Record<string, string>; undo?: Record<string, string>
  }
}
/** Linked rows drawn as people or parties. Words are templates (heading-core.ts); `under`, `side` and `each` may hold several lines. */
export interface PeopleLook {
  title?: string             // the bold name (missing = the first column); a group's own with several rows
  under?: string             // small lines under the name
  side?: string              // lines in a column of their own, e.g. price and order
  each?: string              // small lines under each one's name once a group is opened
  notes?: string[]           // fields shown as a yellow note when there is something in them
  openWords?: string         // the words that open a group (default "Show each one")
}
export interface RelatedSetup {
  paths: RelatedHop[][]
  fields: string[]           // columns shown, in order
  sort?: Sort[]              // first wins, then the next
  filters?: Filter[]         // only rows that match all of them (e.g. Ticket Status is not Cancelled)
  recordViewId?: string      // saved popup layout opened (on top) when a row is clicked; missing = all of its fields
  showCount?: boolean        // "(12)" after the element's name
  limit?: number             // most rows shown (default 200)
  editFields?: string[]      // fields people may change right in the list (needs editing on in this popup, for the same people)
  title?: string             // the element's name above the list (missing = no name row)
  groupBy?: string           // rows with the same value here sit together under a heading (one party, one order)
  groupHeading?: string      // what that heading says (heading-core.ts); missing = the value itself
  searchFields?: string[]    // fields a page's search looks through besides the columns shown
  expandable?: boolean       // a group of several rows is one line that opens to its rows; a group of one is just its row
  action?: RelatedAction     // a button on every row and on every group
  second?: RelatedAction     // a smaller second button on each person ("No show"), beside the first; a group's line has only the first
  people?: PeopleLook        // the rows as people (a name, how many, small lines, the button at the right) instead of a table
  countBy?: { step: number; field: string; issued?: string }   // how many: this number field added up over the records at a step of the path (0 = the first), never less than the rows listed. `issued` = the field beside it with how many there were before any refund: linked rows the filters leave out that the count has not taken off yet are then taken off
}
export interface RecordField { field: string; label?: string; span?: 1 | 2; hidden?: boolean }
/** A picture field shown as a thumbnail beside the record's fields (stacks above them when the space is narrow). */
export interface SidePhoto {
  field: string                           // an Attachment field; its first picture is the thumbnail, the rest a small strip
  side?: 'left' | 'right'                 // default left
  size?: 'small' | 'medium' | 'large'     // default medium
  fit?: 'cover' | 'contain'               // cover = fill the square (crops), contain = whole picture; default cover
}
export interface RecordLayout {
  titleField?: string        // big heading of the popup
  sidePhoto?: SidePhoto      // a picture field as a thumbnail on the side of the fields
  headerButtons?: boolean    // the popup's buttons sit beside the heading in a sticky header (default on, like Airtable); off = where the layout places them
  width?: 'normal' | 'wide'  // how wide the popup opens (wide ≈ 760px, for related records tables)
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

/**
 * One fixed filter. `value` holds the text / number / date, or the preset id for `within`; `values` the choices for `anyof` /
 * `noneof`. A filter with `any` is instead a group: the record passes when ANY of those filters matches (OR), and `field` / `op`
 * are ignored. Filters in a list are combined with AND.
 */
/** `date`: the field is a date, so the value is compared as a day (an exact date, or a relative one such as "today"). */
export interface Filter { field: string; op: FilterOp; value?: string; values?: string[]; any?: Filter[]; date?: boolean; /** set per query, not saved: the field is a multiple-choice field */ multi?: boolean; /** set per query, not saved: a formula, lookup or rollup field */ computed?: boolean }
export interface Sort { field: string; dir: 'asc' | 'desc' }

export type CellFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'badge' | 'checkbox'
/** A money value's currency: a fixed one, or 'auto' = each row's own, read from its currency field (default "Currency"). */
export type CurrencyChoice = 'EUR' | 'GBP' | 'USD' | 'auto'
/** How a date column reads: 'day' = Mon 14 Dec, 'week' = w/c 14 Dec. Missing = as before. */
export type DateLook = 'day' | 'week'
export interface GridColumn {
  field: string
  label?: string
  width?: number             // px; omitted = auto
  align?: 'left' | 'center' | 'right'
  format?: CellFormat
  currency?: CurrencyChoice  // format 'currency': whose sign is shown (missing = the prefix, as before)
  currencyField?: string     // currency 'auto': the field holding each row's currency (default "Currency")
  dateLook?: DateLook        // format 'date'
  decimals?: number
  prefix?: string
  suffix?: string
  bold?: boolean
  hidden?: boolean
  imgSize?: 'small' | 'medium' | 'large'   // attachment columns (and picture links): thumbnail size
  links?: LinkDisplay                       // a column holding web links: pictures and links (default), always pictures, or plain text
  readOnly?: boolean         // when the block allows editing: keep this column locked
}
export interface CondRule { field: string; op: FilterOp; value?: string; values?: string[]; bg?: string; fg?: string; wholeRow?: boolean }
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
  fillHeight?: boolean       // as tall as the window allows (a list-only page); maxHeight is then ignored
  pageSize?: number          // 0 = no pagination
  search?: boolean
  rowClick?: 'detail' | 'none'
  freezeFirst?: boolean      // keep the first column in view when scrolling sideways
}

/** A number tile's look: caption, colour, icon, colour by value, and where a click goes. */
export interface TileConfig {
  caption?: string           // line under the number (default: "count", "sum of Price", ...)
  color?: string             // colour of the number
  align?: 'left'             // the number and its words start at the left, with a bold caption (default: in the middle)
  icon?: string              // an emoji shown beside the number
  colors?: SSColorRule[]     // colour the number by its value; the first rule that matches wins
  statusDot?: boolean        // a small dot in the matching rule's colour, with what it means in words
  format?: 'number' | 'currency' | 'percent' | 'compact'
  decimals?: number
  prefix?: string
  suffix?: string
  currency?: CurrencyChoice  // format 'currency': whose sign is shown (missing = the prefix, as before). 'auto' never adds two currencies
  currencyField?: string     // 'auto': the field with each row's currency (default "Currency")
  from?: { blockId: string; what: ListFigure; more?: { blockId: string }[] }   // the number comes from a related list on the same page, so the two always agree (`more` = other lists added to it)
  sub?: TileSub              // a second, smaller line under the caption
  goto?: { pageId: string; filter?: Filter; blockId?: string; only?: boolean /* the filter counts for `blockId` alone */ }   // clicking the tile opens this page (and goes to the element `blockId` on it); the filter is applied to its blocks that have that field
}

/** What a tile can take from a related list: everyone counted, the parents, and how many the list's button has done or still to do. */
export type ListFigure = 'count' | 'lists' | 'done' | 'left'
/** A tile's second line. `filters` narrow the tile's own rows for it ("not marked ready"); `empty` is said when none are left. */
export interface TileSub { text: string; filters?: Filter[]; empty?: string; warn?: boolean }

/** A timeline element: records of one table laid out as bars over days (a week or two at a time). */
export interface TimelineConfig {
  startField?: string        // date or date-time
  endField?: string          // optional: the bar runs to this date (same day when missing)
  titleField?: string
  titleTemplate?: string     // e.g. "{Customer} · {Item}" (overrides titleField)
  groupField?: string        // one row of the timeline per value of this field (missing = one row per record)
  colorField?: string        // a single-select field whose option colours fill the bars
  color?: string             // fixed bar colour when there is no colour field
  days?: 7 | 14 | 30         // how many days are shown at once (default 7)
  weekStart?: 0 | 1          // 0 = Sunday, 1 = Monday (default)
}

/** A grid's rows as cards. Words are templates (heading-core.ts); `lines` and `groupSub` may hold several lines. */
export interface CardLook {
  photo?: string; photoSize?: 'small' | 'medium' | 'large'   // a picture field, at the left
  title?: string             // the bold words (missing = the first column)
  lines?: string             // smaller lines under it
  pill?: string              // a field shown as a coloured label beside the title
  tag?: string               // a field shown as a dark label at the right, e.g. the storage box
  across?: number            // how many side by side when there is room, 1 to 4
  groupLead?: string; groupSub?: string; groupNote?: string   // a grouped card's top: words at the left (a time), small lines under the heading, words at the right (default the count)
}

export interface BlockConfig {
  cards?: CardLook           // grid: rows are cards instead of a table
  toolsPanel?: boolean       // lists: the filters, the box for many numbers and the tick box for hidden rows sit together in one panel
  headLead?: string          // relatedlist: large words at the left of each heading ("{Starts At|time}"); the heading is then laid out in three parts
  headSub?: string           // relatedlist: small words under those ("to {Ends At|time}")
  actions?: ActionButton[]   // n8n automation buttons
  actionsPos?: 'first' | 'last'   // grid: where the Actions column sits (default last)
  recordViewId?: string      // use a saved popup view (AppLayout.popupViews) instead of `record`
  height?: number            // px: board, gallery, timeline, bar chart (scroll inside), calendar (day height), chart over time (drawing). See height-core.ts
  refreshSec?: number        // live updates: undefined = instant (the server tells us; its rate is set per connection), a number = check that often, 0 = off
  button?: ActionButton      // 'button' block: the page-level button
  align?: 'left' | 'center' | 'right'   // 'button' block alignment
  sendFrom?: string          // 'button' block: id of a block whose visible rows are sent along
  filterBar?: BarFilter[]    // viewer-facing filters above the block
  editable?: boolean         // people may edit records (double-click a value, or one click: editClick; dropdowns always one click)
  editRoles?: Who[]          // which roles and named people may edit (admins always can)
  editFields?: string[]      // fields editable in the block itself (grid cells). Missing = every editable field except `readOnly` columns (older apps)
  popupEditFields?: string[] // fields editable in the record popup. Missing = same as editFields
  history?: boolean          // record review: show each record's edit history (who changed what) on the side, like a chat
  historyNocodb?: boolean    // ...and also the changes made in NocoDB itself
  editStyle?: 'plain' | 'box' // record popup: 'box' = editable values look like text boxes and open with one click (default plain: double-click)
  editClick?: EditClick      // how editing starts, in table cells and the record popup: 'double' (default) or 'single' click
  checkPairs?: boolean       // an end may not be saved before its start (fields named “Start…” / “End…”, “From” / “To”)
  allowFilters?: boolean     // viewers may add their own filter conditions
  filterMatch?: 'all' | 'any' // filters people can change: rows must match all of them (AND, the default) or any one (OR)
  filterMatchLocked?: boolean // true = people cannot switch between all and any (default: they can)
  allowFilterFields?: string[] // which fields they may filter by (empty = all)
  imageFit?: 'cover' | 'contain' // gallery / kanban pictures
  record?: RecordLayout      // layout of the record popup (grid / kanban / gallery)
  columns?: GridColumn[]     // grid: ordered columns with per-column options
  style?: GridStyle          // grid: look and feel
  rules?: CondRule[]         // grid: conditional formatting
  dateScope?: DateScope      // which dates this element shows: the page's date range, its own, or none (missing = as before: no date condition)
  css?: string               // custom CSS for this block (nested under the block, so you can write `.grid th { ... }`)
  filters?: Filter[]         // AND-combined, applied by NocoDB (where=)
  sort?: Sort                // applied by NocoDB (sort=)
  fields?: string[]          // grid: visible columns (by column title)
  groupBy?: string           // kanban / bar: field to group by. grid / gallery: rows are shown in collapsible groups by this field
  laneOrder?: string[]       // kanban: the order of the columns (values not listed come after, in the order they appear)
  hiddenLanes?: string[]     // kanban: values whose column is not shown
  moveSet?: { field: string; value: string }[]   // kanban: also set when a card is moved to another column, like a button's `set` ("now", "today" or a fixed value)
  related?: RelatedSetup     // relatedlist: the rows listed under each parent row
  titleTemplate?: string     // relatedlist: a parent's heading, e.g. "{Start Time} · {Title}" (heading-core.ts)
  lineFields?: string[]      // relatedlist: fields of the parent written under its heading
  open?: 'none' | 'first' | 'first-upcoming' | 'all'   // relatedlist: which parents are open to begin with (default none)
  finishedLast?: boolean     // relatedlist: what is over moves to the end
  startField?: string        // relatedlist: when a parent starts (default: the date field of its dates)
  endField?: string          // relatedlist: when it ends (default: the "End…" field that goes with a "Start…" one, else `lasts` minutes after the start)
  lasts?: number             // relatedlist: minutes, when there is no end field (default 120)
  sameHeading?: boolean      // relatedlist: parents with the same heading are shown as one
  countLabel?: string        // relatedlist: the word after the count beside a heading, e.g. "people"
  placesField?: string       // relatedlist: a number field of the parent with how many there is room for: "9 of 12" and a bar
  gapNote?: string           // relatedlist: said when the count is higher than the rows listed, e.g. "{missing ticket/tickets} without a name here"
  soonMin?: number           // relatedlist: shown as on now this many minutes before it starts (default 0)
  headNote?: string          // written at the right of the element's name: "{count piece/pieces} · {unique:Email|customer/customers}" (heading-core.ts)
  alert?: AlertConfig        // alert: a banner shown only when its figures say so
  times?: TimesConfig        // times: the calendar people block days and times in
  accent?: string            // the element's own colour: its heading bar, or the edge of a number tile
  groupFallback?: string     // grid / gallery: rows with nothing in the group-by field are grouped by this field instead
  groupHeading?: string      // grid / gallery: what a group's heading says, e.g. "{name} · {count} pieces · from {earliest:Collection Time|time}" (heading-core.ts)
  paste?: PasteSearch        // grid / kanban / gallery / timeline: a box to paste many numbers in
  startHidden?: StartHidden  // grid / kanban / gallery / timeline: rows not shown until a box is ticked (or their number is pasted)
  pageSearch?: boolean       // false = the search box at the top of the page leaves this element alone
  searchFields?: string[]    // fields the searches look through besides the ones shown
  printBreak?: boolean       // starts on a new sheet when the page is printed
  printHide?: boolean        // left out when the page is printed
  bulk?: boolean             // grid / kanban / gallery: people can tick several records and press a button for all of them
  titleField?: string        // kanban / gallery card title
  imageField?: string        // gallery: attachment field, or a field holding picture links
  subtitleFields?: string[]  // kanban / gallery secondary lines
  agg?: Agg                  // number / bar
  field?: string             // number / bar: field to aggregate (not needed for count)
  tile?: TileConfig          // number: caption, colour, icon, colour rules, click-through. bar: how its numbers are written
  text?: string              // text / notes block body
  markdown?: boolean         // text block: the body is Markdown (headings, bold, lists, links). Missing = plain text (older apps)
  callout?: 'info' | 'warning' | 'success'   // text block: shown as a coloured callout box
  limit?: number             // max rows fetched
  calendar?: CalendarConfig  // calendar block: one or more tables shown on one calendar
  timeline?: TimelineConfig  // timeline block: bars over days from the block's table
  supersum?: SuperSumConfig  // super sum block: a calculation across figures from one or more tables
  form?: FormConfig          // form block: people add records to the table
  review?: ReviewConfig      // record review block: a list of records from one or more tables on the left, the chosen record on the right
  summary?: SummaryConfig    // summary block: a sentence written from real figures
  drill?: DrillConfig        // chart, tile, super sum and grid: a click lists the rows behind that number, for the same dates
  sources?: SourceTag[]      // where the numbers come from: small labels under the title
  dateNote?: boolean | string // says under the title which date the element goes by: true = the names of its date fields, or your own words
  emptyState?: string        // number and super sum: shown instead of the number while its tables have no rows, e.g. "Not connected yet"
  timechart?: TimeChartConfig // chart over time block: sales (or anything) from one or more tables over days, weeks and months (see timechart-core.ts)
}

/** One test of an alert: a figure, by name, compared with a number. */
export interface AlertTest { figure: string; count: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'; value: number }
/**
 * A banner that shows only when its figures say so. `template` holds the figures by name: "Closed today, but {people} people are
 * booked". `texts`: other words for when a test of their own holds (the first that does wins).
 */
export interface AlertConfig {
  figures: SSFigure[]
  showWhen: AlertTest[]
  match?: 'any' | 'all'      // default any
  template?: string
  texts?: { when: AlertTest; template: string }[]
  tone?: 'danger' | 'warning' | 'info' | 'success'   // default danger
}
/** A table of the available times editor: where the weekly times are, or where blocked ones are kept. */
export interface TimesWeekly { connectionId?: string; tableId?: string; dayField?: string; timeField?: string; filters?: Filter[] }
export interface TimesBlocked {
  connectionId?: string; tableId?: string
  shape?: 'time' | 'day'     // one row per blocked time, or one row per day holding all its blocked times (default day)
  dateField?: string; timeField?: string
  reasonField?: string       // a note only staff see
}
export interface TimesConfig {
  weekly: TimesWeekly
  blocked: TimesBlocked
  daysAhead?: number         // how far ahead customers can book (default 30)
  roles?: Who[]              // who may block and open times (admins always can)
  webhook?: string; webhookConnectionId?: string   // called by the server after every save (rebuilds the website's times)
}

/** Paste many numbers: exact matches in any of these fields, capitals or not; the ones not found are listed. */
export interface PasteSearch { fields: string[]; label?: string; placeholder?: string }
/** Rows that pass all of these filters start hidden, behind a tick box. */
export interface StartHidden { filters: Filter[]; label?: string }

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
  dateField?: string         // this figure's own date field, when it differs from the element's dateScope.field
  dateScope?: 'previous' | 'none'   // 'previous' = read the comparison dates instead; 'none' = every date (missing = the element's dates)
}
export type SSOp = '+' | '-' | '*' | '/'
export type SSNode = { k: 'fig'; name: string } | { k: 'num'; value: number } | { k: 'group'; terms: SSTerm[] }
/** One step of a point-and-click formula: an operator (not on the first step) and what it applies to. */
export interface SSTerm { op?: SSOp; node: SSNode }
export interface SSColorRule { op: 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'neq'; value: number; color: string; label?: string /* said beside the status dot, e.g. "On target" */ }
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
  showWorkings?: boolean | 'builder'   // list each figure and its value under the result ('builder' = only in Edit)
  fallback?: string          // shown when it cannot be worked out, e.g. dividing by zero (default —)
  color?: string             // colour of the number
  colors?: SSColorRule[]     // colour the number by its value; the first rule that matches wins
  statusDot?: boolean        // a small dot in the matching rule's colour beside the number, with what it means in words
  spark?: SparkConfig        // a tiny line of the same number over its last finished days, weeks or months (needs a date field)
  delta?: DeltaConfig        // the change against an earlier period, under the number (needs dates: BlockConfig.dateScope)
  currency?: CurrencyChoice  // format 'currency': the sign shown. Rows in two currencies are never added together: a warning shows instead
  currencyField?: string     // the field holding each row's currency (default "Currency")
  breakdown?: BreakdownConfig // how much each department (or shop, channel…) adds, listed under the number
}
/** The number split by a column of the rows it is made from. Nothing more is read for it. Only `by` is needed. */
export interface BreakdownConfig {
  by: string                 // the column (text, a choice, or a linked record's title)
  items?: { value: string; label?: string }[]   // which values are listed, in this order (missing = every value in the rows)
  rest?: string              // one line for the rows whose value isn't listed or is blank (missing = left out, and said underneath)
  show?: BreakdownPart[]     // what a line shows (missing = all three)
  bars?: boolean             // a bar behind each line, as long as its share (missing = yes; never for a ratio)
  sort?: 'value' | 'items'   // largest first (missing), or the order given
  hideZero?: boolean         // leave out lines that are 0 or blank now and before (missing = yes)
  max?: number               // lines shown before "Show all" (missing = 8)
  linkPage?: Record<string, string>   // value -> id of the page a click on its line opens, on the same dates
}
export type BreakdownPart = 'amount' | 'share' | 'change'

/** A tile's small line: the last `points` finished days, weeks or months. */
export interface SparkConfig { period?: 'day' | 'week' | 'month'; points?: number }

// ---------- the rows behind a number ----------
/** What a click on a point, a tile or a row lists: the rows of a table whose `dateField` falls in that period. */
export interface DrillConfig {
  connectionId?: string
  tableId?: string
  viewId?: string
  dateField?: string         // which date decides whether a row belongs to the period (it is said on screen)
  filters?: Filter[]
  columns?: string[]         // the columns listed, in order (missing = the table's first ones)
  limit?: number             // most rows listed (default 200, up to 1000)
  match?: string             // a column here that must equal what was clicked: the line's name (a chart split into lines or currencies), or the same column of a grid's row
  recordViewId?: string      // saved popup layout opened when a listed row is clicked
  rowDate?: string           // grid: the row's own date column (missing = the grid's date field)
  rowPeriod?: 'day' | 'week' | 'month'   // grid: how long one row covers (default day)
}
/** Where numbers come from. 'pending' = not connected yet: greyed. */
export type SourceTag = string | { name: string; status?: 'pending' }

// ---------- summary in words ----------
/** One number a summary can speak about: a figure like a super sum's, and how it is written. */
export interface SummaryFigure extends SSFigure {
  format?: 'number' | 'currency' | 'percent' | 'compact'
  decimals?: number
  currency?: CurrencyChoice
  currencyField?: string
  goodWhen?: 'up' | 'down'   // colours the words for this number (missing = no colour)
}
export interface SummaryConfig {
  figures: SummaryFigure[]
  template?: string          // "Orders are {dir(orders)} {pct(orders)} on {before}." (see summary-core.ts)
  against?: 'prev' | 'lastYear'   // what the changes are measured against (missing = what the page compares with, else prev)
}

// ---------- dates across a page ----------
/** A date range people can change at the top of a page; elements with dateScope.mode 'page' follow it. */
export interface PageDateRange {
  enabled: boolean
  default?: TcRange          // the range a page opens on (default last12w)
  from?: string; to?: string // YYYY-MM-DD, for default 'custom' (to = the last day, included)
  presets?: TcRange[]        // the choices offered (missing = the usual ones)
  compare?: 'none' | 'prev' | 'lastYear'   // what "previous" means for figures that read the comparison dates (default prev)
  note?: string              // a line under the dates: how this page counts
  step?: boolean             // ‹ › arrows beside the dates (missing = yes)
  look?: 'day'               // one day at a time: the day in large words, arrows, a date box and Today (missing = ranges)
  stepBy?: 'week' | 'month' | 'auto'   // what an arrow moves by (missing or 'auto' = the length of the range picked)
}
/** Which dates an element shows. 'page' = the page's date range; 'fixed' = its own `range` (none set = every date); 'none' = never dated. */
export interface DateScope {
  mode: 'page' | 'fixed' | 'none'
  field?: string             // the date field the condition is on (a chart uses its own date field; a calendar only opens on the month)
  range?: TcRange; from?: string; to?: string   // mode 'fixed'
}
/** The change against an earlier period. Only finished days count, on both sides. */
export interface DeltaConfig {
  against?: 'none' | 'prev' | 'lastYear'   // missing = what the page compares with (PageDateRange.compare)
  show?: 'percent' | 'amount' | 'both'     // default percent
  goodWhen?: 'up' | 'down'                 // colours follow this, the arrow follows the real direction (default up)
  neutralBand?: number                     // changes smaller than this % are grey with no arrow (default 0)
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
  default?: string           // the starting value. For a date, `today` means the day the form is opened; for a date-time, `now`.
  span?: 1 | 2               // in a two-column form: 2 = full width
  hidden?: boolean           // not shown: every new record gets `default` for this field (the server applies it)
  camera?: boolean           // picture fields: on a phone, open the camera straight away
  scan?: boolean             // number / text fields: offer a barcode / QR scanner button
  notBefore?: string         // date, date-time and time fields: another field of this form (same type) this one must not be before. The server checks it too.
}
export interface FormConfig {
  checkPairs?: boolean       // an end may not be saved before its start (fields named “Start…” / “End…”, “From” / “To”)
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
  imageField?: string        // attachment field (or picture links): first picture shown as a thumbnail
  sort?: Sort                // order within this table's section (default: the table's own order)
  color?: string             // the accent colour in the legend and the list
  badges: ReviewBadge[]      // the five badge slots
  record?: RecordLayout      // this table's own record view for the panel on the right (designed with the popup layout editor)
  actions?: ActionButton[]   // n8n buttons the record view can place
  editable?: boolean         // people may edit this table's records in the record panel (double-click a value)
  editRoles?: Who[]          // which roles and named people may edit (admins always can)
  editFields?: string[]      // the fields that may be edited. Nothing is editable until fields are ticked.
  editStyle?: 'plain' | 'box' // 'box' = editable values in the record panel look like text boxes and open with one click
  editClick?: EditClick      // 'single' = one click starts editing (default double-click; dropdowns always one)
  checkPairs?: boolean       // an end may not be saved before its start (fields named “Start…” / “End…”, “From” / “To”)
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
/** A heat calendar: one number per day, coloured by how it compares with what is usual for that day. */
export interface HeatConfig {
  connectionId?: string
  tableId?: string
  viewId?: string
  dateField?: string
  valueField?: string
  filters?: Filter[]
  scale?: 'redGreen' | 'blueOrange'             // default redGreen; blueOrange can be told apart by colour-blind people
  compare?: 'sameWeekday' | 'rolling' | 'fixed' // against the same weekday (default), every recent day, or fixed amounts
  window?: number                               // how many weeks back "usual" looks (default 8)
  min?: number; max?: number                    // compare 'fixed': the lowest and highest amounts of the scale
  goodWhen?: 'up' | 'down'                      // 'down' turns the colours round, for costs (default up)
  format?: 'currency' | 'number' | 'percent' | 'compact'
  decimals?: number
  currency?: CurrencyChoice
  currencyField?: string
  label?: string                                // the text in a day (default "{value}")
  sublabel?: string                             // a smaller line, e.g. "{Orders Made} orders"
  recordViewId?: string                         // saved popup layout opened when a day is clicked
}
export interface CalSource {
  id: string
  label: string                   // this calendar's name (a nickname only the builder can set); starts as the table's own name
  allowHide?: boolean             // people may hide/show this calendar from the legend (default true; needs the block's switch on as well)
  startHidden?: boolean           // hidden when the page opens; people show it from the legend (only where they may hide/show it)
  connectionId?: string
  tableId?: string
  viewId?: string
  filters?: Filter[]
  startField?: string             // date or date-time
  endField?: string               // optional end date (multi-day entries)
  titleField?: string
  titleTemplate?: string          // e.g. "{Customer} · {Item}" (overrides titleField)
  detailFields?: string[]         // extra lines in the tooltip and agenda
  searchFields?: string[]         // fields a search looks through besides the title and details (missing = phones, emails, booking and order numbers)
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
  actions?: ActionButton[]        // buttons in the popup of this table's entries
  linked?: LinkedRecord           // these rows point at a main record: show some of its details
  editable?: boolean              // people may edit this table's records in the entry popup (same rules as a grid block's popup)
  editRoles?: Who[]               // which roles and named people may edit (admins always can)
  editFields?: string[]           // the fields that may be edited. Nothing is editable until fields are ticked.
  editStyle?: 'plain' | 'box'     // 'box' = editable values look like text boxes and open with one click
  editClick?: EditClick           // 'single' = one click starts editing (default double-click; dropdowns always one)
  checkPairs?: boolean            // an end may not be saved before its start (fields named “Start…” / “End…”, “From” / “To”)
}
export interface CalendarConfig {
  sources: CalSource[]
  mode?: 'entries' | 'heat'       // 'heat' = one number per day, coloured against what is usual (missing = entries, as before)
  heat?: HeatConfig
  view?: 'month' | 'week' | 'agenda'
  weekStart?: 0 | 1               // 0 = Sunday, 1 = Monday (default)
  showWeekends?: boolean          // default true
  legend?: boolean                // default true
  search?: boolean                // a search box on the calendar (missing = none, so older apps look as before; new calendars start with it)
  allowHide?: boolean             // people may hide/show calendars from the legend (missing = on, so older apps work as before; new calendar blocks start with it off)
  maxPerDay?: number              // month view: entries shown before "+N more" (default 4; 0 = all)
  weekMaxPerDay?: number          // week view: the same (missing = as month view; 0 = all)
  weekChip?: 'compact' | 'two' | 'card'   // week view entries: one line (default), title on two lines, or a card with the details
  weekText?: 'normal' | 'large'   // week view text size
  showTime?: boolean              // show the start time on date-time entries (default true)
  radius?: number                 // corner radius of entries
}

export interface Block {
  connectionId?: string      // which NocoDB connection the data comes from (default = the default connection)
  id: string
  type: BlockType
  title: string
  span: number               // 1..12 columns
  newRow?: boolean           // starts a new row on the page (drawn from column 1), so the rows arranged by drag and drop stay put
  under?: boolean            // sits below the element before it, in the same column (that element's width counts)
  sensitive?: boolean        // people see only its title until they enter their PIN, on every visit to the page (sensitive-core.ts)
  locked?: boolean           // never saved: set by the server when it sends a sensitive element without its settings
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
  sensitive?: boolean        // asks for the person's PIN every time they open the page (see also AppLayout.sensitiveSections)
  locked?: boolean           // never saved: set by the server when it sends a sensitive page without what is on it
  blocks: Block[]            // elements on the page (empty on a portal page)
  portal?: PortalConfig      // set = this is a portal page, not a page of elements
  dateRange?: PageDateRange  // a date range at the top of the page that its elements follow (missing = none)
  search?: PageSearch        // one search box at the top that filters every list on the page (missing = none)
  print?: PagePrint          // a Print button for the page (missing = none)
  oneRow?: boolean           // the dates and the search box share one row that stays in view
}
export interface PageSearch { enabled: boolean; placeholder?: string }
/** `breaks`: where a new sheet starts: before each list ('lists'), or only before elements with `printBreak` ('marked', the default). */
export interface PagePrint { enabled: boolean; breaks?: 'lists' | 'marked'; label?: string }

/** A named record-popup layout that any block can use. Buttons it places are snapshotted in `actions`. */
export interface PopupView {
  id: string
  name: string
  layout: RecordLayout
  actions?: ActionButton[]
}

/** An app's own look. Every colour is a CSS colour (free hex); fonts are names from FONT_CHOICES (theme.ts) or any Google Font family. */
export interface AppTheme {
  bg?: string                // page background
  panel?: string             // blocks, side bar and popups
  border?: string            // lines around panels
  primary?: string           // buttons, links, the active page (defaults to `color`)
  accent?: string            // a second highlight colour (badges, tiles)
  text?: string
  muted?: string             // secondary text
  headingFont?: string
  bodyFont?: string
  radius?: number            // corner radius of panels and buttons, px
  logo?: string              // picture address shown in the side bar above the app name
  mode?: 'light' | 'dark' | 'auto'   // dark mode: auto follows the device (default light)
  stackOnPhone?: boolean     // every element takes the full width on narrow screens (default on)
}

export interface AppLayout {
  version: number            // layout format (see LAYOUT_VERSION in portable.ts): older ones are brought up to date when opened
  name: string
  color?: string             // interface colour, shown in the nav and on the app card
  icon?: string              // emoji shown next to the name (also what older screens show when there is a picture)
  iconImage?: string         // a picture instead of the emoji: a small PNG, as a data address (app-icon-core.ts)
  iconPlain?: boolean        // the picture without the app's colour behind it
  theme?: AppTheme           // the app's own colours, fonts, corners and logo
  access?: Who[]             // who can open this app: exactly these roles and people, whatever apps they were given in Settings (missing = the apps given to each person there; empty = admins only)
  idleMinutes?: number       // a screen left untouched this long times out and stops checking for updates (missing = 5, 0 = never)
  pages: Page[]
  sensitiveSections?: string[] // side bar sections whose pages all ask for a PIN (names in lower case)
  popupViews?: PopupView[]   // saved popup layouts, reusable across blocks and pages
  departmentColours?: Record<string, string>   // one colour per department (hex, by its name), the same on every chart
  fieldMap?: FieldMap        // "Matching fields": how each table's fields map to shared ones (sale date, money…), used by every chart over time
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
  base?: string              // the NocoDB base (project) this table is in, when the connection holds several
  baseTitle?: string
}

export interface ViewMeta { id: string; title: string; type: number }

export interface ColumnMeta {
  title: string
  uidt: string
  pk?: boolean
  system?: boolean           // NocoDB's own bookkeeping (nc_order, keys behind links …): in no automatic list of fields, only where someone chose it by name
  id?: string                // NocoDB column id (needed to set link fields)
  options?: string[]         // choices of a single/multi select field
  colors?: Record<string, string>   // choice -> colour, as set in NocoDB
  linkTo?: string            // link fields: the id of the table they point at
  linkType?: string          // link fields: bt (one), oo (one), hm / mm (many)
}
/** Link fields: NocoDB calls them LinkToAnotherRecord (older) or Links. */
export const isLinkType = (uidt?: string) => uidt === 'LinkToAnotherRecord' || uidt === 'Links'

export type NcRecord = Record<string, unknown>

/** Layouts saved by a newer builder can hold element types this one has never heard of: those are kept, not drawn. */
export const isKnownBlockType = (t: unknown): t is BlockType => typeof t === 'string' && Object.prototype.hasOwnProperty.call(BLOCK_LABELS, t)
export const BLOCK_LABELS: Record<BlockType, string> = {
  relatedlist: 'Related list',
  alert: 'Alert',
  times: 'Available times',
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
  timeline: 'Timeline',
  notes: 'Editor notes',
  timechart: 'Chart over time', 
  summary: 'Summary in words',
}
