// The "Chart over time" element's logic, free of React and the DOM so it can be tested on its own (ported from the
// approved mockup mockups/time-charts.html): the settings and the app's shared field map ("Matching fields"), time
// ranges and periods, comparisons, adding up rows from several tables, formatting, and the summary sentence.
// Everything is in local time ("studio time"); every function takes `now`, nothing reads the clock.
// (Relative runtime imports name the .ts file: the tests run this file straight from the TypeScript source.)
import { deltaOf, deltaWords } from './delta-core.ts'
import type { Delta } from './delta-core.ts'
import { currencyCode, currencySign } from './currency-core.ts'
import { evaluate, namesIn, parse } from './supersum-core.ts'
import type { Ast } from './supersum-core.ts'
import type { ColumnMeta, CurrencyChoice, Filter, NcRecord } from './types'

// ======================================== types ========================================
export type TcRange = 'today' | 'last7' | 'last28' | 'last30' | 'thisWeek' | 'lastWeek' | 'last12w' | 'thisMonth' | 'lastMonth' | 'last3m' | 'thisYear' | 'last12m' | 'custom'
/** What custom dates are made of when the page's ‹ › arrows picked them. */
export type TcStep = 'day' | 'week' | 'month' | 'year'
export type TcPeriod = 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year' | 'weekday' | 'hourOfDay'
export type TcCompare = 'none' | 'prev' | 'lastYear' | 'both'
export type TcCompareStyle = 'dashed' | 'dotted' | 'faded'
export type TcChartType = 'auto' | 'line' | 'bars' | 'stacked' | 'table'
export type TcShowAs = 'amount' | 'share' | 'index' | 'difference' | 'differencePct'
/** Shades the space between two of the chart's numbers: green where it is good (`aAbove`: a over b), red where it is not. */
export interface TcGapFill { a: string; b: string; good?: 'aAbove' | 'bAbove' }
/** Buttons: the biggest first, by name, or in the lines' own order. */
export type TcOrder = 'size' | 'az' | 'fixed'
export type TcLines = 'overlay' | 'small' | 'auto'
export type TcPartial = 'mark' | 'hide' | 'normal'
export type TcAgg = 'sum' | 'count' | 'avg'
export type TcDateFormat = 'dmy' | 'ymd' | 'mdy'
export interface TcMeasure { agg: TcAgg; common?: string }
/** departments: for a mixed table (department taken from a field), only these values. */
export interface TcSource {
  id: string; connectionId?: string; tableId: string; departments?: string[]
  filters?: Filter[]          // only rows that match (all of them), asked of the database, like a grid's filters
  dateField?: string          // charts with `measures`: this table's date column (missing = the matched Sale date)
}
/** One number a chart draws, read straight from a column of its table (`field`), or through "Matching fields" (`common`). */
export interface TcMeasureItem {
  id: string; label?: string
  agg: TcAgg; field?: string; common?: string          // neither is needed to count rows
  format?: 'currency' | 'number' | 'percent' | 'hours' | 'compact'
  currency?: CurrencyChoice; currencyField?: string    // 'auto' (the default for money) = each row's own; a line per currency, never added together
  decimals?: number
  axis?: 'left' | 'right'                              // missing = left, or right when its unit differs from the first line's
  color?: string
  expr?: string                                        // worked out from the chart's other numbers, by their ids: pct(wages, sales). From each period's totals, never from averages of ratios
  hidden?: boolean                                     // only feeds an `expr`: no line of its own
  goodWhen?: 'up' | 'down'                             // this number's own "good news" for the change at each point (missing = pointDelta.goodWhen)
  smooth?: { type: 'movingAverage'; window: number }   // drawn as the average of the last `window` points, its own values faint behind
  placeholder?: { label: string; note?: string }       // a source that isn't connected yet: greyed in the legend, draws nothing
}
/** A horizontal line at a value. `measure` = the number it is for (its scale and unit); missing = the chart's first. */
export interface TcTarget { measure?: string; value: number; label?: string; style?: 'dashed' | 'dotted' | 'solid'; color?: string }
/** The change shown at points and in the hover box. Unfinished and cut-short periods never get one. */
export interface TcPointDelta { against: 'prevPoint' | 'samePointLastYear'; show?: 'percent' | 'amount' | 'both'; labels?: 'none' | 'last' | 'all'; goodWhen?: 'up' | 'down' }
export interface TimeChartConfig {
  sources: TcSource[]
  measure?: TcMeasure                       // common = a FieldMap common key ('money', 'tickets', custom…); count needs none
  range?: TcRange; from?: string; to?: string   // from/to 'YYYY-MM-DD' for custom
  step?: TcStep                             // custom dates that are whole weeks, months or years (the page's ‹ › arrows): never saved in a chart
  period?: TcPeriod; periodAuto?: boolean
  splitBy?: 'none' | 'department' | string  // string = a common key of kind 'choice' (e.g. 'channel'), or 'field:<field>' of a one-table chart
  lines?: TcLines
  compare?: TcCompare
  compareStyle?: TcCompareStyle
  compareFocusOnly?: boolean; focus?: string
  chartType?: TcChartType
  showAs?: TcShowAs
  gapFill?: TcGapFill
  maxGroups?: number                        // most lines of a split before the smallest go into “Other” (2–15, missing = 6)
  splitExclude?: string[]                   // values of the split that aren't a department ('' = rows with none): one dotted grey line, still in the total
  labels?: Record<string, string>           // short names: value -> what it is called on this chart
  legendOrder?: TcOrder                     // the order of the buttons (missing = 'fixed', the lines' own order)
  startShown?: number                       // only the biggest N lines are shown until someone taps the others (missing = all)
  autoSummary?: boolean                     // a sentence under the title, written from the numbers
  viewerDates?: boolean                     // staff can pick other dates on the page (missing = as viewerPeriod)
  linkPage?: string | Record<string, string>   // “See the rows” opens this page (or one per value) on the clicked dates
  totalLine?: boolean; weekStart?: 0 | 1   // 1 = Monday (default)
  partial?: TcPartial; cumulative?: boolean; zeros?: boolean; maxLines?: number
  viewerPeriod?: boolean; viewerCompare?: boolean; viewerLines?: boolean
  describe?: string; refreshSec?: number
  /** 'created' = the row's Created date instead of the matched Sale date (the mockup's "Date field"). */
  dateField?: 'sale' | 'created'
  // ----- all optional: a chart saved without them draws exactly as before -----
  measures?: TcMeasureItem[]                // one or more numbers on one chart (replaces `measure`)
  headline?: { show: boolean; measure?: string; agg?: 'sum' | 'avg'; label?: string }   // the big number in the corner
  subtitle?: string | false                 // the author's own sentence instead of the generated one (false = none). `describe` is the "Describe your chart" box
  showBasedOn?: boolean                     // false = no "Based on 156 sales…" line
  legend?: { hideZero?: boolean; hideBlank?: boolean }   // lines split by a field: leave out those with nothing in the range / with no name (both on)
  pointDelta?: TcPointDelta
  targets?: TcTarget[]
}
export type TcKind = 'date' | 'money' | 'number' | 'choice' | 'label'
export interface TcCommon { key: string; label: string; kind: TcKind; values?: string[]; builtIn?: boolean }
export interface TcCell { how: 'field' | 'calc' | 'each' | 'none'; field?: string; /** a column picked on a chart itself: a tick counts as 1, a looked-up value may come as a list of one */ column?: boolean; qty?: string; format?: TcDateFormat; cents?: boolean; values?: Record<string, string>; guessed?: boolean }
export interface TcTableMap {
  connectionId?: string; tableId: string
  name: string; color: string               // department name + hex colour when the whole table is one department
  title?: string                            // the table's own name (for notes: "Class bookings left out: …")
  deptField?: string                        // set = department taken from this field (mixed table)
  deptGuessed?: boolean                     // deptField was guessed, not checked
  deptColors?: Record<string, string>       // colours for field-derived departments
  createdField?: string                     // the table's Created date field (CreatedTime), for dateField 'created'
  cells: Record<string, TcCell>             // common key → how it is read
  confirmed?: boolean
}
export interface FieldMap { common: TcCommon[]; tables: TcTableMap[] }
/** Staff quick controls on the page (never saved). focus: undefined = the design's, '' = none. */
export interface ViewerState { period?: TcPeriod; compare?: TcCompare; focus?: string; hidden?: string[]; focusOnly?: boolean; /** the difference from the comparison, instead of both lines */ diff?: boolean; /** the lines inside “Other” each drawn on their own */ openOther?: boolean; order?: TcOrder }

/** The fixed checking intervals a chart may use (seconds); none = instant updates pushed by the server. */
export const TC_REFRESH_SECONDS: readonly number[] = [30, 60, 300]
/** Settings with no default of their own: missing means "as before". */
type TcExtra = 'measures' | 'headline' | 'subtitle' | 'showBasedOn' | 'legend' | 'pointDelta' | 'targets' | 'gapFill' | 'maxGroups' | 'splitExclude' | 'labels' | 'legendOrder' | 'startShown' | 'autoSummary' | 'viewerDates' | 'linkPage'
export const DEFAULT_TC: Required<Omit<TimeChartConfig, 'sources' | 'from' | 'to' | 'step' | 'focus' | 'describe' | 'refreshSec' | 'measure' | TcExtra>> = {
  range: 'last12w', period: 'week', periodAuto: true, splitBy: 'none', lines: 'overlay', compare: 'none', compareStyle: 'dashed',
  compareFocusOnly: true, chartType: 'auto', showAs: 'amount', totalLine: false, weekStart: 1, partial: 'mark', cumulative: false,
  zeros: true, maxLines: 5, viewerPeriod: true, viewerCompare: true, viewerLines: true, dateField: 'sale',
}
export const DEFAULT_MEASURE: TcMeasure = { agg: 'sum', common: 'money' }
/** A config with every default filled in (what tcConfig returns). */
export type TcFull = typeof DEFAULT_TC & Pick<TimeChartConfig, TcExtra> & { sources: TcSource[]; measure: TcMeasure; from?: string; to?: string; step?: TcStep; focus?: string; describe?: string; refreshSec?: number }

// ======================================== words and options (wording exactly as the mockup) ========================================
const DAY = 86400000, HOUR = 3600000
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export interface TcOpt<T> { value: T; label: string }
const opts = <T extends string | number>(list: [T, string][]): TcOpt<T>[] => list.map(([value, label]) => ({ value, label }))
const labels = <T extends string | number>(list: TcOpt<T>[]) => Object.fromEntries(list.map((o) => [o.value, o.label])) as Record<T, string>

/** Department colours: stored as hex; `dark` is the brighter one for dark mode. */
export const TC_PALETTE = [
  { key: 'blue', label: 'Blue', hex: '#166ee1', dark: '#4d94f5' },
  { key: 'orange', label: 'Orange', hex: '#e8590c', dark: '#e8632a' },
  { key: 'green', label: 'Green', hex: '#2f9e44', dark: '#2f9e44' },
  { key: 'purple', label: 'Purple', hex: '#7048e8', dark: '#9775fa' },
  { key: 'pink', label: 'Pink', hex: '#c2255c', dark: '#f06595' },
  { key: 'teal', label: 'Teal', hex: '#0c8599', dark: '#22a9bf' },
]
/** Colours for more lines than the palette has. All twelve, in this order, were checked for colour-blind readers on light and on dark. */
export const TC_MORE_COLORS = [
  { hex: '#a06800', dark: '#b98a1f' }, { hex: '#a93fc4', dark: '#c678dd' }, { hex: '#5f7d00', dark: '#8aa52f' },
  { hex: '#3f62b0', dark: '#6d8fe0' }, { hex: '#b5482a', dark: '#cf6a48' }, { hex: '#c93f98', dark: '#dd6fc0' },
]
export const LINE_COLORS = [...TC_PALETTE, ...TC_MORE_COLORS].map((p) => p.hex)
export const OTHER_COLOR = '#7b8496'
export const SHARED_NAME = 'Shared / untagged'
export const MAX_GROUPS = 6, MAX_GROUPS_MOST = 15
export const TOTAL_COLOR = 'var(--ink)'
export const ONE_COLOR = TC_PALETTE[0].hex
/** The dark-mode colour of a stored colour (the palette's own brighter one; others unchanged). */
export function darkColor(c: string): string {
  const p = [...TC_PALETTE, ...TC_MORE_COLORS].find((x) => x.hex.toLowerCase() === String(c).toLowerCase())
  return p ? p.dark : c === OTHER_COLOR ? '#98a1b3' : c
}

export const RANGE_OPTIONS = opts<TcRange>([['today', 'Today'], ['last7', 'Last 7 days'], ['last28', 'Last 28 days'], ['last30', 'Last 30 days'], ['thisWeek', 'This week so far'], ['lastWeek', 'Last week'], ['last12w', 'Last 12 weeks'],
  ['thisMonth', 'This month so far'], ['lastMonth', 'Last month'], ['last3m', 'Last 3 months'], ['thisYear', 'This year so far'], ['last12m', 'Last 12 months'], ['custom', 'Custom dates…']])
export const RANGE_LABELS = labels(RANGE_OPTIONS)
export const RANGE_PHRASE: Record<Exclude<TcRange, 'custom'>, string> = {
  today: 'today', last7: 'the last 7 days', last28: 'the last 28 days', last30: 'the last 30 days', thisWeek: 'this week so far', lastWeek: 'last week', last12w: 'the last 12 weeks',
  thisMonth: 'this month so far', lastMonth: 'last month', last3m: 'the last 3 months', thisYear: 'this year so far', last12m: 'the last 12 months',
}
export const PERIOD_OPTIONS = opts<TcPeriod>([['hour', 'Hour'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year'], ['weekday', 'Day of the week'], ['hourOfDay', 'Time of day']])
export const PERIOD_LABELS = labels(PERIOD_OPTIONS)
export const PERIOD_WORD: Record<TcPeriod, string> = { hour: 'hour', day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'year', weekday: 'day of the week', hourOfDay: 'time of day' }
export const SPLIT_LABELS = { none: 'One line (everything together)', department: 'Department' }
export const LINES_OPTIONS = opts<TcLines>([['overlay', 'Together on one chart (overlapping)'], ['small', 'One small chart each'], ['auto', 'Automatic']])
export const LINES_LABELS = labels(LINES_OPTIONS)
export const LINES_PHRASE: Record<TcLines, string> = { overlay: 'together on one chart', small: 'one small chart each', auto: 'together, or small charts when there are many' }
export const SHOW_AS_OPTIONS = opts<TcShowAs>([['amount', 'Amounts'], ['share', 'Share of the total (%)'], ['index', 'Index (first full period = 100)'], ['difference', 'Difference from the comparison'], ['differencePct', 'Difference from the comparison (%)']])
export const SHOW_AS_LABELS = labels(SHOW_AS_OPTIONS)
export const SHOW_AS_HINT: Record<TcShowAs, string> = {
  amount: 'The money (or count) itself.',
  share: 'Each department as a % of all departments in each period — compares departments of different size.',
  index: 'Every line starts at 100, so you can compare the growth of departments of different size.',
  difference: 'One line for the gap: this period minus the period it is compared with. Above 0 is more, below 0 is less.',
  differencePct: 'The gap as a % of the period it is compared with. Above 0% is more, below 0% is less.',
}
export const COMPARE_OPTIONS = opts<TcCompare>([['none', 'Nothing'], ['prev', 'The period before'], ['lastYear', 'The same time last year'], ['both', 'Both']])
export const COMPARE_LABELS = labels(COMPARE_OPTIONS)
export const COMPARE_STYLES: TcCompareStyle[] = ['dashed', 'dotted', 'faded']
export const COMPARE_STYLE_LABELS: Record<TcCompareStyle, string> = { dashed: 'Dashed', dotted: 'Dotted', faded: 'Faded' }
export const CHART_TYPE_OPTIONS = opts<TcChartType>([['auto', 'Automatic'], ['line', 'Lines'], ['bars', 'Bars side by side'], ['stacked', 'Stacked bars'], ['table', 'Table']])
export const CHART_TYPE_LABELS = labels(CHART_TYPE_OPTIONS)
export const CHART_WORD: Record<Exclude<TcChartType, 'auto'>, string> = { line: 'lines', bars: 'bars side by side', stacked: 'stacked bars', table: 'a table' }
export const PARTIAL_OPTIONS = opts<TcPartial>([['mark', 'Show it faded, marked “so far”'], ['hide', 'Leave it out'], ['normal', 'Show it normally']])
export const WEEK_START_OPTIONS: TcOpt<0 | 1>[] = [{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }]
export const MAX_LINES_OPTIONS = [3, 5, 8]
export const ORDER_OPTIONS = opts<TcOrder>([['fixed', 'Always the same order'], ['size', 'Biggest first'], ['az', 'A–Z']])
export const DATE_FIELD_OPTIONS = opts<'sale' | 'created'>([['sale', 'Sale date (from Matching fields)'], ['created', 'Created (automatic — when the row was entered)']])
export const DATE_FORMAT_LABELS: Record<TcDateFormat, string> = { dmy: 'DD/MM/YYYY HH:MM', ymd: 'YYYY-MM-DD', mdy: 'MM/DD/YYYY' }
export const KIND_WORD: Record<TcKind, string> = { date: 'a date', money: 'money', number: 'a number', choice: 'a choice', label: 'department name and colour' }
/** The label of each setting (data-chart-setting="…"), as in the mockup's settings panel. */
export const SETTING_LABELS: Record<string, string> = {
  title: 'Title', tables: 'Tables in this chart', describe: 'Describe your chart', measure: 'What to measure', dateField: 'Date field', range: 'Time range',
  from: 'From', to: 'To', period: 'Show it by', periodAuto: 'Pick automatically', splitBy: 'Split into lines by', lines: 'Lines for each department',
  totalLine: 'Add a total line (all departments)', showAs: 'Show as', compare: 'Compare with', compareFocusOnly: 'Show the comparison only for the focused department',
  focus: 'Department focused at first', compareStyle: 'Comparison line looks', chartType: 'Chart type', weekStart: 'Weeks start on', partial: 'The unfinished period',
  cumulative: 'Running total (is it on track?)', zeros: 'Days with nothing count as zero', maxLines: 'Most lines before small charts',
  viewerPeriod: 'Let staff switch Day / Week / Month on the page', viewerCompare: 'Let staff turn the comparison on and off',
  viewerLines: 'Let staff pick which departments to show', viewerDates: 'Let staff pick other dates on the page', autoSummary: 'Say what the chart shows in a sentence',
  maxGroups: 'Most department lines before “Other”', splitExclude: 'Isn’t a department', labels: 'Short names', legendOrder: 'Order of the buttons', startShown: 'Start with',
}
/** Last year, by grouping: [phrase in sentences, name in tooltips, name in the legend]. */
export const LY: Record<TcPeriod, [string, string, string]> = {
  hour: ['the same hours last year', 'Same hour last year', 'Same hours last year'],
  day: ['the same days last year', 'Same day last year', 'Same days last year'],
  week: ['the same weeks last year', 'Same week last year', 'Same weeks last year'],
  month: ['the same months last year', 'Same month last year', 'Same months last year'],
  quarter: ['the same quarters last year', 'Same quarter last year', 'Same quarters last year'],
  year: ['the year before', 'The year before', 'The year before'],
  weekday: ['the same days last year', 'Same days last year', 'Same days last year'],
  hourOfDay: ['the same days last year', 'Same days last year', 'Same days last year'],
}
/** Quick start cards. */
export const PRESETS: { id: string; title: string; line: string; set: Partial<TimeChartConfig> }[] = [
  { id: 'last7', title: 'Last 7 days, by day', line: 'Compared with the 7 days before', set: { range: 'last7', period: 'day', compare: 'prev', chartType: 'auto', cumulative: false } },
  { id: 'weekSoFar', title: 'This week so far', line: 'vs last week (same days)', set: { range: 'thisWeek', period: 'day', compare: 'prev', chartType: 'auto', cumulative: false } },
  { id: 'weeks12', title: 'Last 12 weeks, by week', line: 'Compared with the same weeks last year', set: { range: 'last12w', period: 'week', compare: 'lastYear', chartType: 'auto', cumulative: false } },
  { id: 'monthRunning', title: 'This month vs last month', line: 'Running total: is it on track?', set: { range: 'thisMonth', period: 'day', compare: 'prev', chartType: 'line', cumulative: true } },
  { id: 'months12', title: 'Last 12 months, by month', line: 'Compared with the year before', set: { range: 'last12m', period: 'month', compare: 'lastYear', chartType: 'auto', cumulative: false } },
  { id: 'weekdays', title: 'Busiest days of the week', line: 'Over the last 3 months', set: { range: 'last3m', period: 'weekday', compare: 'none', chartType: 'bars', cumulative: false } },
  { id: 'hours', title: 'Busiest times of day', line: 'Over the last 30 days', set: { range: 'last30', period: 'hourOfDay', compare: 'none', chartType: 'bars', cumulative: false } },
]
/** A preset on top of the current settings; a step that doesn't fit today (Day on a Monday) falls back to automatic. */
export function presetConfig(id: string, base: TimeChartConfig, now: Date | number): TcFull {
  const p = PRESETS.find((x) => x.id === id), c = tcConfig(base)
  if (!p) return c
  return fitPeriod({ ...c, ...p.set, periodAuto: false, from: undefined, to: undefined }, now)
}
/** Whether the current settings match a preset card (aria-pressed). */
export function presetMatches(id: string, cfg: TimeChartConfig, now: Date | number): boolean {
  const c = tcConfig(cfg), nb = presetConfig(id, c, now)
  return (['range', 'periodAuto', 'period', 'compare', 'chartType', 'cumulative'] as const).every((k) => (k === 'period' && nb.periodAuto) || c[k] === nb[k])
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined)
const ms = (t: Date | number) => (typeof t === 'number' ? t : +t)

// ======================================== settings ========================================
const RANGES = RANGE_OPTIONS.map((o) => o.value), PERIODS = PERIOD_OPTIONS.map((o) => o.value)
const pick = <T>(v: unknown, list: readonly T[], d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d)
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/

export function measureKey(m: TcMeasure | undefined): string { return !m || m.agg === 'count' ? 'count' : `${m.agg}:${m.common ?? 'money'}` }
export function measureFromKey(k: string): TcMeasure { const [agg, common] = String(k).split(':'); return agg === 'count' ? { agg: 'count' } : { agg: agg === 'avg' ? 'avg' : 'sum', common: common || 'money' } }
function cleanMeasure(m: unknown): TcMeasure {
  if (typeof m === 'string') return measureFromKey(m)
  if (!isObj(m)) return { ...DEFAULT_MEASURE }
  const agg = pick<TcAgg>(m.agg, ['sum', 'count', 'avg'], 'sum')
  if (agg === 'count') return { agg }
  const c = typeof m.common === 'string' && KEY_RE.test(m.common) ? m.common : 'money'
  return { agg, common: c }
}
function cleanSources(list: unknown[]): TcSource[] {
  const out: TcSource[] = [], ids = new Set<string>()
  list.forEach((s, i) => {
    if (!isObj(s) || typeof s.tableId !== 'string' || !s.tableId) return
    let id = typeof s.id === 'string' && s.id ? s.id : `s${i + 1}`
    while (ids.has(id)) id += '_'
    ids.add(id)
    const src: TcSource = { id, tableId: s.tableId }
    if (typeof s.connectionId === 'string' && s.connectionId) src.connectionId = s.connectionId
    if (Array.isArray(s.departments)) src.departments = s.departments.filter((d): d is string => typeof d === 'string')
    if (Array.isArray(s.filters)) { const fs = s.filters.filter((f) => isObj(f) && typeof f.op === 'string' && (typeof f.field === 'string' || Array.isArray(f.any))) as unknown as Filter[]; if (fs.length) src.filters = fs }
    if (typeof s.dateField === 'string' && s.dateField) src.dateField = s.dateField
    out.push(src)
  })
  return out
}
/** The most numbers one chart draws (more than this can't be told apart). */
export const MAX_MEASURES = 6
/** The most numbers a chart can hold, with the hidden ones that only feed a formula. */
export const MAX_MEASURES_ALL = 14
/** The rolling averages offered: how many points each is worked out over. */
export const MAX_SMOOTH = 60
export const MAX_TARGETS = 6
function cleanMeasures(list: unknown[]): TcMeasureItem[] {
  const out: TcMeasureItem[] = [], ids = new Set<string>(), str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)
  list.forEach((m, i) => {
    if (!isObj(m) || out.length >= MAX_MEASURES_ALL) return
    const quiet = m.hidden === true || isObj(m.placeholder)      // takes up no line
    if (!quiet && out.filter((x) => !x.hidden && !x.placeholder).length >= MAX_MEASURES) return
    let id = str(m.id) ?? `m${i + 1}`
    while (ids.has(id)) id += '_'
    const agg = pick<TcAgg>(m.agg, ['sum', 'count', 'avg'], 'sum'), field = str(m.field)
    const common = !field && typeof m.common === 'string' && KEY_RE.test(m.common) ? m.common : undefined
    ids.add(id)
    const it: TcMeasureItem = { id, agg }
    if (str(m.label)) it.label = str(m.label)
    if (agg !== 'count') { if (field) it.field = field; else if (common) it.common = common }
    if (['currency', 'number', 'percent', 'hours', 'compact'].includes(m.format as string)) it.format = m.format as TcMeasureItem['format']
    if (['EUR', 'GBP', 'USD', 'auto'].includes(m.currency as string)) it.currency = m.currency as CurrencyChoice
    if (str(m.currencyField)) it.currencyField = str(m.currencyField)
    if (typeof m.decimals === 'number' && Number.isInteger(m.decimals) && m.decimals >= 0 && m.decimals <= 4) it.decimals = m.decimals
    if (m.axis === 'left' || m.axis === 'right') it.axis = m.axis
    if (typeof m.color === 'string' && HEX_RE.test(m.color)) it.color = m.color
    if (typeof m.expr === 'string') { it.expr = m.expr; delete it.field; delete it.common; it.agg = 'sum' }
    if (m.hidden === true) it.hidden = true
    if (m.goodWhen === 'up' || m.goodWhen === 'down') it.goodWhen = m.goodWhen
    if (isObj(m.smooth) && typeof m.smooth.window === 'number' && Number.isInteger(m.smooth.window) && m.smooth.window >= 2 && m.smooth.window <= MAX_SMOOTH) it.smooth = { type: 'movingAverage', window: m.smooth.window }
    if (isObj(m.placeholder)) it.placeholder = { label: str(m.placeholder.label) ?? it.label ?? 'Another source', ...(str(m.placeholder.note) ? { note: str(m.placeholder.note) } : {}) }
    out.push(it)
  })
  return out
}
function cleanTargets(list: unknown[]): TcTarget[] {
  return list.flatMap((t): TcTarget[] => {
    if (!isObj(t) || typeof t.value !== 'number' || !Number.isFinite(t.value)) return []
    return [{ value: t.value, ...(typeof t.measure === 'string' && t.measure ? { measure: t.measure } : {}), ...(typeof t.label === 'string' && t.label.trim() ? { label: t.label } : {}),
      ...(t.style === 'dotted' || t.style === 'solid' || t.style === 'dashed' ? { style: t.style } : {}), ...(typeof t.color === 'string' && HEX_RE.test(t.color) ? { color: t.color } : {}) }]
  }).slice(0, MAX_TARGETS)
}
/** The settings with every default filled in; any bad stored value is replaced (never throws). */
export function tcConfig(c?: unknown): TcFull {
  const o = isObj(c) ? c : {}
  const D = DEFAULT_TC
  const ymdOk = (v: unknown) => (typeof v === 'string' && parseYMD(v) != null ? v : undefined)
  const split = typeof o.splitBy === 'string' && (o.splitBy === 'none' || o.splitBy === 'department' || /^field:./.test(o.splitBy) || KEY_RE.test(o.splitBy))
    ? (o.splitBy === 'Department' ? 'department' : o.splitBy === 'Channel' ? 'channel' : o.splitBy) : D.splitBy
  const ml = typeof o.maxLines === 'number' && Number.isInteger(o.maxLines) && o.maxLines >= 2 && o.maxLines <= 12 ? o.maxLines : D.maxLines
  const out: TcFull = {
    sources: Array.isArray(o.sources) ? cleanSources(o.sources) : [],
    measure: o.measure === undefined ? { ...DEFAULT_MEASURE } : cleanMeasure(o.measure),
    range: pick(o.range, RANGES, D.range), period: pick(o.period, PERIODS, D.period), periodAuto: bool(o.periodAuto, D.periodAuto),
    splitBy: split, lines: pick(o.lines, ['overlay', 'small', 'auto'] as TcLines[], D.lines), compare: pick(o.compare, ['none', 'prev', 'lastYear', 'both'] as TcCompare[], D.compare),
    compareStyle: pick(o.compareStyle, COMPARE_STYLES, D.compareStyle), compareFocusOnly: bool(o.compareFocusOnly, D.compareFocusOnly),
    chartType: pick(o.chartType, ['auto', 'line', 'bars', 'stacked', 'table'] as TcChartType[], D.chartType), showAs: pick(o.showAs, SHOW_AS_OPTIONS.map((x) => x.value), D.showAs),
    totalLine: bool(o.totalLine, D.totalLine), weekStart: o.weekStart === 0 || o.weekStart === 'sun' ? 0 : 1, partial: pick(o.partial, ['mark', 'hide', 'normal'] as TcPartial[], D.partial),
    cumulative: bool(o.cumulative, D.cumulative), zeros: bool(o.zeros, D.zeros), maxLines: ml,
    viewerPeriod: bool(o.viewerPeriod, D.viewerPeriod), viewerCompare: bool(o.viewerCompare, D.viewerCompare), viewerLines: bool(o.viewerLines, D.viewerLines),
    dateField: o.dateField === 'created' || o.dateField === 'Created' ? 'created' : 'sale',
  }
  const from = ymdOk(o.from), to = ymdOk(o.to)
  if (from) out.from = from
  if (to) out.to = to
  if (out.range === 'custom' && stepCount(o.step, from, to)) out.step = o.step as TcStep
  if (typeof o.focus === 'string' && o.focus) out.focus = o.focus
  if (typeof o.describe === 'string') out.describe = o.describe
  if (Array.isArray(o.measures)) { const list = cleanMeasures(o.measures); if (list.length) out.measures = list }
  if (isObj(o.headline)) {
    const h = o.headline
    out.headline = { show: h.show !== false, ...(typeof h.measure === 'string' && h.measure ? { measure: h.measure } : {}), ...(h.agg === 'sum' || h.agg === 'avg' ? { agg: h.agg } : {}), ...(typeof h.label === 'string' && h.label ? { label: h.label } : {}) }
  }
  // `describe` is the text of the "Describe your chart" box in charts already saved, so the author's sentence has its own key;
  // describe: false (never written by the box) hides the sentence too
  if (o.subtitle === false || (o.describe === false && o.subtitle === undefined)) out.subtitle = false
  else if (typeof o.subtitle === 'string') out.subtitle = o.subtitle
  if (o.showBasedOn === false) out.showBasedOn = false
  if (isObj(o.legend)) { const l: NonNullable<TimeChartConfig['legend']> = {}; for (const k of ['hideZero', 'hideBlank'] as const) if (typeof o.legend[k] === 'boolean') l[k] = o.legend[k] as boolean; if (Object.keys(l).length) out.legend = l }
  if (isObj(o.pointDelta) && (o.pointDelta.against === 'prevPoint' || o.pointDelta.against === 'samePointLastYear')) {
    const d = o.pointDelta
    out.pointDelta = { against: d.against as TcPointDelta['against'], show: pick(d.show, ['percent', 'amount', 'both'] as const, 'percent'), labels: pick(d.labels, ['none', 'last', 'all'] as const, 'last'), goodWhen: d.goodWhen === 'down' ? 'down' : 'up' }
  }
  if (Array.isArray(o.targets)) { const list = cleanTargets(o.targets); if (list.length) out.targets = list }
  if (isObj(o.gapFill)) { const { a, b, good } = o.gapFill; if (typeof a === 'string' && typeof b === 'string' && a && b && a !== b) out.gapFill = { a, b, good: good === 'bAbove' ? 'bAbove' : 'aAbove' } }
  if (typeof o.maxGroups === 'number' && Number.isInteger(o.maxGroups) && o.maxGroups >= 2 && o.maxGroups <= MAX_GROUPS_MOST) out.maxGroups = o.maxGroups
  if (Array.isArray(o.splitExclude)) { const list = [...new Set(o.splitExclude.filter((v): v is string => typeof v === 'string'))]; if (list.length) out.splitExclude = list }
  if (isObj(o.labels)) { const list = Object.entries(o.labels).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1].trim()); if (list.length) out.labels = Object.fromEntries(list) }
  if (o.legendOrder === 'size' || o.legendOrder === 'az' || o.legendOrder === 'fixed') out.legendOrder = o.legendOrder
  if (typeof o.startShown === 'number' && Number.isInteger(o.startShown) && o.startShown >= 1 && o.startShown <= MAX_GROUPS_MOST) out.startShown = o.startShown
  if (typeof o.autoSummary === 'boolean') out.autoSummary = o.autoSummary
  if (typeof o.viewerDates === 'boolean') out.viewerDates = o.viewerDates
  if (typeof o.linkPage === 'string' && o.linkPage) out.linkPage = o.linkPage
  else if (isObj(o.linkPage)) { const list = Object.entries(o.linkPage).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]); if (list.length) out.linkPage = Object.fromEntries(list) }
  if (TC_REFRESH_SECONDS.includes(o.refreshSec as number)) out.refreshSec = o.refreshSec as number   // only the offered choices: a tiny number would poll many times a second
  return out
}

// ======================================== field map ========================================
export const DEFAULT_COMMON: TcCommon[] = [
  { key: 'date', label: 'Sale date', kind: 'date', builtIn: true },
  { key: 'money', label: 'Money taken', kind: 'money', builtIn: true },
  { key: 'tickets', label: 'Tickets / places', kind: 'number', builtIn: true },
  { key: 'channel', label: 'Channel', kind: 'choice', values: ['Online', 'Desk'], builtIn: true },
  { key: 'department', label: 'Department', kind: 'label', builtIn: true },
]
const copyCommon = (c: TcCommon): TcCommon => (c.values ? { ...c, values: [...c.values] } : { ...c })
export function newFieldMap(): FieldMap { return { common: DEFAULT_COMMON.map(copyCommon), tables: [] } }
/** "conn|table": the one key a table has in the field map. */
export const tableKey = (t: { connectionId?: string; tableId: string }) => `${t.connectionId ?? ''}|${t.tableId}`
export function findTable(fm: FieldMap, t: { connectionId?: string; tableId: string }): TcTableMap | undefined {
  const k = tableKey(t)
  return fm.tables.find((x) => tableKey(x) === k)
}
export function commonOf(fm: FieldMap, key: string | undefined): TcCommon | undefined { return key == null ? undefined : fm.common.find((c) => c.key === key) }
const HEX_RE = /^#[0-9a-f]{6}$/i
const FORMATS: TcDateFormat[] = ['dmy', 'ymd', 'mdy']
function cleanCell(x: unknown): TcCell | undefined {
  if (!isObj(x)) return undefined
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  let how = pick<TcCell['how'] | undefined>(x.how, ['field', 'calc', 'each', 'none'], undefined)
  const field = str(x.field), qty = str(x.qty)
  if (!how) how = field ? 'field' : 'none'
  if (how === 'field' && !field) how = 'none'
  if (how === 'calc' && !(field && qty)) how = 'none'
  const out: TcCell = { how }
  if (how === 'field' || how === 'calc') out.field = field
  if (how === 'calc') out.qty = qty
  if (how === 'field') {
    if (FORMATS.includes(x.format as TcDateFormat)) out.format = x.format as TcDateFormat
    if (x.cents === true) out.cents = true
    if (x.column === true) out.column = true
    if (isObj(x.values)) out.values = Object.fromEntries(Object.entries(x.values).filter(([, v]) => typeof v === 'string')) as Record<string, string>
  }
  if (x.guessed === true) out.guessed = true
  return out
}
/** Repairs any stored field map (never throws): the five starter common fields always there, tables a list of good entries. */
export function cleanFieldMap(x: unknown): FieldMap {
  const o = isObj(x) ? x : {}
  const common: TcCommon[] = []
  for (const c of Array.isArray(o.common) ? o.common : []) {
    if (!isObj(c) || typeof c.key !== 'string' || !KEY_RE.test(c.key) || common.some((y) => y.key === c.key)) continue
    const starter = DEFAULT_COMMON.find((s) => s.key === c.key)
    const label = typeof c.label === 'string' && c.label.trim() ? c.label.trim() : starter?.label ?? c.key
    if (starter) {
      const s = copyCommon(starter); s.label = label
      if (starter.kind === 'choice' && Array.isArray(c.values) && c.values.length && c.values.every((v) => typeof v === 'string' && v)) s.values = [...new Set(c.values as string[])]
      common.push(s); continue
    }
    const kind = pick<TcKind | undefined>(c.kind, ['money', 'number', 'choice'], undefined)
    if (!kind) continue
    const add: TcCommon = { key: c.key, label, kind }
    if (kind === 'choice') {
      const vals = Array.isArray(c.values) ? [...new Set(c.values.filter((v): v is string => typeof v === 'string' && !!v))] : []
      if (!vals.length) continue
      add.values = vals
    }
    common.push(add)
  }
  for (const s of DEFAULT_COMMON) if (!common.some((c) => c.key === s.key)) common.splice(DEFAULT_COMMON.indexOf(s), 0, copyCommon(s))
  const tables: TcTableMap[] = [], seen = new Set<string>()
  for (const t of Array.isArray(o.tables) ? o.tables : []) {
    if (!isObj(t) || typeof t.tableId !== 'string' || !t.tableId) continue
    const tm: TcTableMap = { tableId: t.tableId, name: '', color: '', cells: {} }
    if (typeof t.connectionId === 'string' && t.connectionId) tm.connectionId = t.connectionId
    const k = tableKey(tm); if (seen.has(k)) continue; seen.add(k)
    if (typeof t.title === 'string' && t.title.trim()) tm.title = t.title.trim()
    tm.name = typeof t.name === 'string' && t.name.trim() ? t.name.trim() : tm.title ?? t.tableId
    tm.color = typeof t.color === 'string' && HEX_RE.test(t.color) ? t.color : TC_PALETTE[tables.length % TC_PALETTE.length].hex
    if (typeof t.deptField === 'string' && t.deptField) tm.deptField = t.deptField
    if (t.deptGuessed === true && tm.deptField) tm.deptGuessed = true
    if (isObj(t.deptColors)) tm.deptColors = Object.fromEntries(Object.entries(t.deptColors).filter(([, v]) => typeof v === 'string' && HEX_RE.test(v))) as Record<string, string>
    if (typeof t.createdField === 'string' && t.createdField) tm.createdField = t.createdField
    const cells: [string, TcCell][] = []
    if (isObj(t.cells)) for (const [ck, cv] of Object.entries(t.cells)) {
      const c = common.find((y) => y.key === ck), cell = c && cleanCell(cv)
      if (cell) cells.push([ck, cell])
    }
    tm.cells = Object.fromEntries(cells)
    if (t.confirmed === true) tm.confirmed = true
    tables.push(tm)
  }
  return { common, tables }
}
/** A cell that reads something (undefined for "Not in this table"). */
export function cellOf(tm: TcTableMap | undefined, key: string | undefined): TcCell | undefined {
  if (!tm || key == null) return undefined
  const c = own(tm.cells, key)
  return c && c.how !== 'none' ? c : undefined
}
/** Number of "Guessed — check" cells (of one table, or all). */
export function guessCount(fm: FieldMap, t?: { connectionId?: string; tableId: string }): number {
  let n = 0
  for (const tm of fm.tables) if (!t || tableKey(tm) === tableKey(t)) {
    for (const c of Object.values(tm.cells)) if (c && c.guessed) n++
    if (tm.deptGuessed) n++
  }
  return n
}

// ======================================== dates (all local time) ========================================
function sod(t: number) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
export function addDays(t: number, n: number) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() }
function daysIn(y: number, m: number) { return new Date(y, m + 1, 0).getDate() }
export function addMonthsClamp(t: number, n: number) { const d = new Date(t), y = d.getFullYear(), m = d.getMonth() + n; return new Date(y, m, Math.min(d.getDate(), daysIn(y, m)), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() }
/* shift by whole calendar months keeping the day and time; a day the target month doesn't have (31 Nov) becomes the start of the next month */
function shiftMonths(t: number, n: number) { const d = new Date(t), y = d.getFullYear(), m = d.getMonth() + n; if (d.getDate() > daysIn(y, m)) return new Date(y, m + 1, 1).getTime(); return new Date(y, m, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime() }
export interface TcShift { days?: number; months?: number }
export function shiftFn(s: TcShift) { return s.days ? (t: number) => addDays(t, -(s.days as number)) : (t: number) => shiftMonths(t, -(s.months ?? 0)) }
export function floorP(t: number, p: TcPeriod, ws: 0 | 1 = 1) {
  const d = new Date(t), y = d.getFullYear(), m = d.getMonth(), dd = d.getDate()
  switch (p) {
    case 'hour': return new Date(y, m, dd, d.getHours()).getTime()
    case 'week': return new Date(y, m, dd - ((d.getDay() - ws + 7) % 7)).getTime()
    case 'month': return new Date(y, m, 1).getTime()
    case 'quarter': return new Date(y, m - (m % 3), 1).getTime()
    case 'year': return new Date(y, 0, 1).getTime()
    default: return new Date(y, m, dd).getTime()
  }
}
export function stepP(t: number, p: TcPeriod, n = 1) {
  const d = new Date(t), y = d.getFullYear(), m = d.getMonth(), dd = d.getDate()
  switch (p) {
    // the clock-change hours: never skip the repeated 1am in autumn (one hour later on the wall clock can be two real hours)
    case 'hour': { const r = new Date(y, m, dd, d.getHours() + n).getTime(); return n > 0 && (r <= t || r - t > n * HOUR) ? t + n * HOUR : r }
    case 'week': return new Date(y, m, dd + 7 * n).getTime()
    case 'month': return new Date(y, m + n, 1).getTime()
    case 'quarter': return new Date(y, m + 3 * n, 1).getTime()
    case 'year': return new Date(y + n, 0, 1).getTime()
    default: return new Date(y, m, dd + n).getTime()
  }
}
const pad2 = (n: number) => String(n).padStart(2, '0')
export function ymd(t: number | Date) { const d = new Date(ms(t)); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) }
export function parseYMD(s: unknown): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s ?? '')); if (!m) return null
  const y = +m[1], mo = +m[2] - 1, d = +m[3]
  if (mo < 0 || mo > 11 || d < 1 || d > daysIn(y, mo)) return null
  return new Date(y, mo, d).getTime()
}

// ======================================== reading values: dates, money, numbers ========================================
/** "18/12/2026 14:05" (dmy), "2026-12-18 14:05" (ymd), "12/18/2026" (mdy); the time is optional. NaN when it can't be read. */
export function parseTextDate(v: unknown, fmt: TcDateFormat): number {
  const s = String(v ?? '').trim()
  const tm = '(?:[ T]+(\\d{1,2})[:.](\\d{2}))?$'
  let m: RegExpExecArray | null, y = 0, mo = 0, d = 0
  if (fmt === 'ymd') { m = new RegExp('^(\\d{4})-(\\d{1,2})-(\\d{1,2})' + tm).exec(s); if (m) { y = +m[1]; mo = +m[2]; d = +m[3] } }
  else { m = new RegExp('^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4})' + tm).exec(s); if (m) { if (fmt === 'mdy') { mo = +m[1]; d = +m[2] } else { d = +m[1]; mo = +m[2] } y = +m[3] } }
  if (!m) return NaN
  const h = m[4] ? +m[4] : 0, mi = m[5] ? +m[5] : 0
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo - 1) || h > 23 || mi > 59) return NaN
  return new Date(y, mo - 1, d, h, mi).getTime()
}
const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i
/** A database date ("2026-12-18", local day) or date-time ("2026-12-18 14:05:00+00:00"; without a zone: local wall time). */
function parseIso(s: string): number {
  const m = ISO_RE.exec(s); if (!m) return NaN
  const y = +m[1], mo = +m[2] - 1, d = +m[3]
  if (mo < 0 || mo > 11 || d < 1 || d > daysIn(y, mo)) return NaN
  if (m[4] == null) return new Date(y, mo, d).getTime()
  const h = +m[4], mi = +m[5], se = m[6] ? +m[6] : 0, mss = m[7] ? +(m[7] + '00').slice(0, 3) : 0
  if (h > 23 || mi > 59 || se > 59) return NaN
  if (m[8]) {
    const z = m[8].toUpperCase(), off = z === 'Z' ? 0 : (z[0] === '-' ? -1 : 1) * (+z.slice(1, 3) * 60 + (+z.slice(-2) && z.length > 3 ? +z.slice(-2) : 0))
    return Date.UTC(y, mo, d, h, mi, se, mss) - off * 60000
  }
  return new Date(y, mo, d, h, mi, se, mss).getTime()
}
/** A date value as a time (ms), NaN when it can't be read. `format` is set for a text field. */
export function readDateValue(v: unknown, format?: TcDateFormat): number {
  if (typeof v === 'number') return isFinite(v) ? v : NaN
  if (v instanceof Date) return +v
  if (typeof v !== 'string') return NaN
  const s = v.trim(); if (!s) return NaN
  if (format) { const t = parseTextDate(s, format); if (!isNaN(t) || format !== 'ymd') return t }
  return parseIso(s)
}
/** "€45.00", "45", "45,00", "1,250.50", "1.250,50", "EUR 12" → a number; NaN when it can't be read. */
export function parseMoneyText(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : NaN
  let x = String(v ?? '').trim().replace(/^eur\s*/i, '').replace(/[€$£\s]/g, '')
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(x)) x = x.replace(/,/g, '')
  else if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d+,\d{1,2}$/.test(x)) x = x.replace(',', '.')
  return /^-?\d+(\.\d+)?$/.test(x) ? +x : NaN
}
export function toNum(v: unknown): number { return typeof v === 'number' ? (isFinite(v) ? v : NaN) : typeof v === 'string' ? parseMoneyText(v) : NaN }
const columnValue = (v: unknown): unknown => { const x = Array.isArray(v) && v.length === 1 ? v[0] : v; return x === true ? 1 : x === false ? 0 : x }
/** A money or number cell's value for one row (NaN = can't be read). */
export function readNumber(cell: TcCell | undefined, row: NcRecord): number {
  if (!cell || cell.how === 'none') return NaN
  if (cell.how === 'each') return 1
  if (cell.how === 'calc') return toNum(row[cell.field ?? '']) * toNum(row[cell.qty ?? ''])
  const v = toNum(cell.column ? columnValue(row[cell.field ?? '']) : row[cell.field ?? ''])
  return cell.cents ? v / 100 : v
}
/** A choice cell's value for one row: the matched common value, 'Other', or undefined when the table has no such field. */
export function readChoice(cell: TcCell | undefined, row: NcRecord): string | undefined {
  if (!cell || cell.how !== 'field' || !cell.field) return undefined
  const v = own(cell.values, String(row[cell.field] ?? ''))
  return v && v !== 'Other' ? v : 'Other'
}
/**
 * How one row reads through the map for one common field: a date (ms, NaN when unreadable), a number (NaN when unreadable),
 * a choice ('Online' / 'Other'…), or the department name. undefined = "Not in this table".
 */
export function readCell(tm: TcTableMap, commonKey: string, row: NcRecord, common?: TcCommon): number | string | undefined {
  const kind = common?.kind ?? DEFAULT_COMMON.find((c) => c.key === commonKey)?.kind ?? 'number'
  if (kind === 'label') return tm.deptField ? (String(row[tm.deptField] ?? '').trim() || 'No department') : tm.name
  const cell = cellOf(tm, commonKey)
  if (!cell) return undefined
  if (kind === 'date') return readDateValue(cell.field ? row[cell.field] : undefined, cell.format)
  if (kind === 'choice') return readChoice(cell, row)
  return readNumber(cell, row)
}
/** Fields of the database that are real dates (the server can filter on them). */
export const REAL_DATE_TYPES = ['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime']
export const isRealDateField = (col: Pick<ColumnMeta, 'uidt'> | undefined) => !!col && REAL_DATE_TYPES.includes(col.uidt)
/** The field a chart reads its dates from in one table (text = a text date the server can't filter on), or null. */
export function dateFieldOf(fm: FieldMap, cfg: TimeChartConfig, source: { connectionId?: string; tableId: string; dateField?: string }): { field: string; text: boolean } | null {
  if (source.dateField) return { field: source.dateField, text: false }   // chosen on the chart itself (looked up when the table is read)
  const tm = findTable(fm, source); if (!tm) return null
  if (cfg.dateField === 'created') return { field: tm.createdField || 'CreatedAt', text: false }
  const c = cellOf(tm, 'date')
  return c && c.how === 'field' && c.field ? { field: c.field, text: !!c.format } : null
}
/** Does this measure take its currency from the rows? (Money with no currency chosen does.) */
export const readsCurrency = (m: TcMeasureItem) => m.format === 'currency' && (m.currency ?? 'auto') === 'auto'
/** A number read through the matched money field, with no format of its own, is money in the currency each row gives (€ when none does). */
export function asMoney(m: TcMeasureItem, fm: FieldMap): TcMeasureItem {
  return !m.format && !m.field && m.agg !== 'count' && commonOf(fm, m.common)?.kind === 'money' ? { ...m, format: 'currency', currency: m.currency ?? 'auto' } : m
}
/** The field names one source must be fetched with for this chart (date, measure, department, split). */
export function neededFields(fm: FieldMap, cfg: TimeChartConfig, source: { connectionId?: string; tableId: string; dateField?: string }): string[] {
  const tm = findTable(fm, source); if (!tm && !tcConfig(cfg).measures) return []
  const c = tcConfig(cfg), out = new Set<string>(), add = (f?: string) => { if (f) out.add(f) }
  add(dateFieldOf(fm, c, source)?.field)
  const cell = (common?: string) => { const m = cellOf(tm, common); if (m && m.how !== 'each') { add(m.field); add(m.qty) } }
  if (c.measures) for (const m of c.measures.map((x) => asMoney(x, fm))) {
    if (m.expr !== undefined || m.placeholder) continue      // reads no column of its own
    if (m.agg !== 'count') { if (m.field) add(m.field); else cell(m.common) }
    if (readsCurrency(m)) add(m.currencyField ?? 'Currency')
  } else if (c.measure.agg !== 'count') cell(c.measure.common)
  add(tm?.deptField)
  if (c.splitBy.startsWith('field:')) add(c.splitBy.slice(6))
  else if (c.splitBy !== 'none' && c.splitBy !== 'department') { const s = cellOf(tm, c.splitBy); if (s) add(s.field) }
  return [...out]
}

// ======================================== guessing the field map ========================================
type FT = 'datetime' | 'date' | 'text' | 'currency' | 'decimal' | 'number' | 'select'
/** The mockup's plain field types, from a NocoDB column type. */
export function plainType(col: Pick<ColumnMeta, 'uidt'>): FT | null {
  switch (col.uidt) {
    case 'DateTime': return 'datetime'
    case 'Date': return 'date'
    case 'Currency': return 'currency'
    case 'Decimal': case 'Percent': return 'decimal'
    case 'Number': case 'Rating': case 'Duration': return 'number'
    case 'SingleSelect': return 'select'
    case 'SingleLineText': case 'LongText': case 'Formula': case 'Rollup': case 'Lookup': case 'PhoneNumber': return 'text'
    default: return null
  }
}
export const FIELD_TYPE_WORDS: Record<FT, string> = { datetime: 'date and time', date: 'date only', text: 'text', currency: 'money', decimal: 'number with decimals', number: 'whole number', select: 'pick from a list' }
/** "Price paid (money)" */
export function fieldText(col: ColumnMeta): string { const t = plainType(col); return t ? `${col.title} (${FIELD_TYPE_WORDS[t]})` : col.title }
/** Distinct values of a field, most common first. */
export function distinctValues(rows: NcRecord[], field: string): [unknown, number][] {
  const m = new Map<unknown, number>()
  for (const r of rows) { const v = r[field]; m.set(v, (m.get(v) ?? 0) + 1) }
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}
export function guessFormat(col: unknown[]): TcDateFormat {
  let dmy = false, mdy = false, iso = false, k = 0
  for (const v of col) {
    const s = String(v ?? ''); if (!s) continue; if (++k > 400) break
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) { iso = true; continue }
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/.exec(s); if (!m) continue
    if (+m[1] > 12) dmy = true
    if (+m[2] > 12) mdy = true
  }
  return iso ? 'ymd' : mdy && !dmy ? 'mdy' : 'dmy'
}
/** A whole-number money column whose values are mostly round hundreds over 1000 is probably in cents. */
export function looksCents(col: unknown[]): boolean {
  const xs: number[] = []
  for (let i = col.length - 1; i >= 0 && xs.length < 400; i--) { const v = col[i]; if (typeof v === 'number') xs.push(v) }
  if (!xs.length || xs.some((v) => !Number.isInteger(v))) return false
  xs.sort((a, b) => a - b)
  return xs[xs.length >> 1] >= 1000 && xs.filter((v) => v % 100 === 0).length >= xs.length * 0.9
}
/** A text date column whose values never carry a time. */
function textDateOnly(col: unknown[]) {
  let k = 0
  for (const v of col) { const s = String(v ?? '').trim(); if (!s) continue; if (/\d[:.]\d{2}\s*$/.test(s)) return false; if (++k > 400) break }
  return k > 0
}
function isoDateOnly(col: unknown[]) {
  let k = 0
  for (const v of col) { if (v == null || v === '') continue; if (typeof v !== 'string' || !/^\d{4}-\d{1,2}-\d{1,2}$/.test(v.trim())) return false; if (++k > 400) break }
  return k > 0
}
/** "Class bookings" → "Classes", "Workshop tickets" → "Workshops", "Open studio passes" → "Open studio": a table's usual department name. */
export function deptNameFor(title: string): string {
  const t = String(title).trim()
  const m = /^(.*?)\s+(bookings?|tickets?|passes|sales|orders|payments|entries|records)$/i.exec(t)
  if (!m || !m[1]) return t
  const rest = m[1]
  if (/\s/.test(rest)) return rest
  return /(s|x|ch|sh)$/i.test(rest) ? rest + 'es' : /s$/i.test(rest) ? rest : rest + 's'
}
function channelOf(v: string): string | null {
  return /online|web|internet|app/i.test(v) ? 'Online' : /desk|front|box office|in person|shop|till|counter|phone/i.test(v) ? 'Desk' : null
}
const EXACT: Record<string, string[]> = { date: ['sale date'], money: ['amount', 'money taken'], tickets: ['tickets', 'tickets / places'], channel: ['channel'], department: ['department'] }
export interface TcGuessTable { connectionId?: string; tableId: string; title: string; columns: ColumnMeta[]; sample: NcRecord[] }
function guessCell(t: TcGuessTable, c: TcCommon, taken: Set<string>): TcCell | undefined {
  const F = t.columns.map((col) => [col.title, plainType(col)] as [string, FT | null]).filter((f): f is [string, FT] => !!f[1])
  const col = (f: string) => t.sample.map((r) => r[f])
  const nm = (f: [string, FT]) => f[0].toLowerCase(), exact = (EXACT[c.key] ?? []).concat(c.label.toLowerCase())
  const mark = (cell: TcCell, sure: boolean): TcCell => (sure ? cell : { ...cell, guessed: true })
  switch (c.kind) {
    case 'date': {
      const dt = F.filter((f) => (f[1] === 'datetime' || f[1] === 'date') && /date|sold|booked|purchase|issued|when|time|day/i.test(f[0]))
      const p = dt.find((f) => f[1] === 'datetime') ?? dt[0] ?? F.find((f) => f[1] === 'datetime' || f[1] === 'date')
      if (p) return mark({ how: 'field', field: p[0] }, exact.includes(nm(p)))
      const tx = F.find((f) => f[1] === 'text' && /date|sold|booked|purchase|issued|when/i.test(f[0]))
      return tx ? mark({ how: 'field', field: tx[0], format: guessFormat(col(tx[0])) }, false) : undefined
    }
    case 'money': case 'number': {
      if (c.key !== 'money' && c.key !== 'tickets') {   // an added common field: only a field whose name matches
        const want = c.label.toLowerCase(), f = F.find((f) => ['currency', 'decimal', 'number'].includes(f[1]) && !taken.has(f[0]) && (nm(f).includes(want) || want.includes(nm(f))))
        return f ? mark({ how: 'field', field: f[0] }, nm(f) === want) : undefined
      }
      const qty = F.find((f) => f[1] === 'number' && /qty|quantity|places|seats|tickets?|passes/i.test(f[0]))
      if (c.key === 'tickets') return qty ? mark({ how: 'field', field: qty[0] }, exact.includes(nm(qty))) : mark({ how: 'each' }, false)
      const named = F.filter((f) => /price|fee|total|value|amount|paid|cost|revenue|money/i.test(f[0]) && ['currency', 'decimal', 'number', 'text'].includes(f[1]))
      const whole = named.find((f) => !/price/i.test(f[0]) || /paid/i.test(f[0]))   // a total wins over a per-ticket price ("Price paid" is a total)
      if (whole) {
        const cell: TcCell = { how: 'field', field: whole[0] }
        if (whole[1] !== 'text' && looksCents(col(whole[0]))) cell.cents = true
        return mark(cell, exact.includes(nm(whole)) && whole[1] === 'currency' && !cell.cents)
      }
      const price = named.find((f) => /price/i.test(f[0]))
      if (price && qty) return mark({ how: 'calc', field: price[0], qty: qty[0] }, false)
      return price ? mark({ how: 'field', field: price[0] }, false) : undefined
    }
    case 'choice': {
      const re = c.key === 'channel' ? /channel|via|source|sold by/i : new RegExp(c.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      const f = F.find((f) => (f[1] === 'select' || f[1] === 'text') && re.test(f[0]))
      if (!f) return undefined
      const values: [string, string][] = []; let all = true
      for (const [v] of distinctValues(t.sample, f[0])) {
        if (v == null || v === '') continue
        const s = String(v), m = c.key === 'channel' ? channelOf(s) : (c.values ?? []).find((x) => x.toLowerCase() === s.trim().toLowerCase()) ?? null
        if (m) values.push([s, m]); else all = false
      }
      return mark({ how: 'field', field: f[0], values: Object.fromEntries(values) }, exact.includes(nm(f)) && all && values.every(([k, v]) => k === v))
    }
  }
  return undefined
}
function freeColor(used: Set<string>) { return (TC_PALETTE.find((p) => !used.has(p.hex.toLowerCase())) ?? TC_PALETTE[used.size % TC_PALETTE.length]).hex }
/**
 * The field map with a guess for every table not in it yet (existing tables are kept as they are): the Sale date, money
 * (incl. text money, cents, price × quantity), tickets (or "Count each row as 1"), channel values, the department name and colour
 * (or a Department field). Cells it isn't sure of are marked `guessed` ("Guessed — check").
 */
export function guessFieldMap(tables: TcGuessTable[], existing?: FieldMap | unknown): FieldMap {
  const fm = existing ? cleanFieldMap(existing) : newFieldMap()
  const used = new Set(fm.tables.filter((t) => !t.deptField).map((t) => t.color.toLowerCase()))
  for (const t of tables) {
    if (findTable(fm, t)) continue
    const tm: TcTableMap = { tableId: t.tableId, name: '', color: '', title: t.title, cells: {} }
    if (t.connectionId) tm.connectionId = t.connectionId
    const taken = new Set<string>(), cells: [string, TcCell][] = []
    for (const c of fm.common) {
      if (c.kind === 'label') continue
      const cell = guessCell(t, c, taken)
      if (cell) { cells.push([c.key, cell]); if (cell.field) taken.add(cell.field); if (cell.qty) taken.add(cell.qty) }
    }
    tm.cells = Object.fromEntries(cells)
    const created = t.columns.find((c) => c.uidt === 'CreatedTime')
    if (created) tm.createdField = created.title
    const df = t.columns.find((col) => (col.uidt === 'SingleSelect' || col.uidt === 'SingleLineText') && /department|dept/i.test(col.title))
    if (df) {
      tm.deptField = df.title
      if (df.title.toLowerCase() !== 'department') tm.deptGuessed = true
      tm.name = t.title; tm.color = OTHER_COLOR
      // colours for its values that no table of their own has
      const vals = [...(df.options ?? []), ...distinctValues(t.sample, df.title).map(([v]) => String(v ?? '').trim())].filter((v, i, a) => v && a.indexOf(v) === i)
      const dc: [string, string][] = []
      for (const v of vals) {
        if (fm.tables.some((x) => !x.deptField && x.name.toLowerCase() === v.toLowerCase()) || tables.some((x) => x !== t && deptNameFor(x.title).toLowerCase() === v.toLowerCase())) continue
        const col = freeColor(used); used.add(col.toLowerCase()); dc.push([v, col])
      }
      if (dc.length) tm.deptColors = Object.fromEntries(dc)
    } else {
      tm.name = deptNameFor(t.title)
      tm.color = freeColor(used); used.add(tm.color.toLowerCase())
    }
    fm.tables.push(tm)
  }
  return fm
}

// ======================================== the sheet: samples and problems per cell ========================================
function fmtDT(t: number, dateOnly: boolean) { return `${wd(t)} ${dmy(t, true)}` + (dateOnly ? '' : `, ${fmtTime(t)}`) }
export function fmtMoney2(v: number) { const [a, b] = Math.abs(v).toFixed(2).split('.'); return (v < 0 ? '−' : '') + '€' + a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + b }
export interface TcCellReport { sample: string; problems: string[]; warns: string[]; info: string[] }
/**
 * A cell of "Matching fields" for one table: its sample after conversion, problems (unreadable values), warnings (looks like
 * cents, a date that is the import day…) and info (date range), as plain words. data = the table's columns and a sample of rows.
 */
export function cellReport(tm: TcTableMap, c: TcCommon, data: { columns: ColumnMeta[]; rows: NcRecord[] }): TcCellReport {
  const problems: string[] = [], warns: string[] = [], info: string[] = []
  let sample = ''
  const q = (v: unknown) => (v == null || String(v).trim() === '' ? '‘(blank)’' : `‘${String(v)}’`), raw1 = (v: unknown) => (v == null || String(v).trim() === '' ? '(blank)' : String(v))
  const rows = (n: number) => `${fmtInt(n)} row${n === 1 ? ' has' : 's have'}`
  const ty = (f?: string) => { const col = data.columns.find((x) => x.title === f); return col ? plainType(col) : null }
  const colOf = (f?: string) => (f ? data.rows.map((r) => r[f]) : [])
  const title = tm.title ?? tm.name
  if (c.kind === 'label') {
    if (tm.deptField) return { sample: `Values: ${distinctValues(data.rows, tm.deptField).map((x) => String(x[0] ?? '')).join(', ')}`, problems, warns, info }
    return { sample: `All rows → ${tm.name || title}`, problems, warns, info }
  }
  const cell = cellOf(tm, c.key)
  if (c.kind === 'date') {
    if (!cell || !cell.field) { problems.push('Needed: without a Sale date this table is left out of every chart.'); return { sample: 'Not matched', problems, warns, info } }
    const t = ty(cell.field), col = colOf(cell.field), fmt = cell.format
    const conv = (v: unknown) => readDateValue(v, fmt)
    let bad = 0, ex = -1, firstBad = -1, lo = Infinity, hi = -Infinity
    const days = new Map<number, number>()
    for (let i = col.length - 1; i >= 0; i--) {
      const x = conv(col[i])
      if (isNaN(x)) { bad++; if (firstBad < 0) firstBad = i; continue }
      if (ex < 0) ex = i
      if (x < lo) lo = x
      if (x > hi) hi = x
      const d = sod(x); days.set(d, (days.get(d) ?? 0) + 1)
    }
    const noTime = t === 'date' || (fmt ? textDateOnly(col) : isoDateOnly(col))
    if (ex >= 0) { const x = conv(col[ex]); sample = fmt ? `e.g. ${q(col[ex])} → ${fmtDT(x, noTime)}` : `e.g. ${fmtDT(x, noTime)}` }
    else sample = 'No date could be read'
    if (ex >= 0) {
      info.push(`Dates from ${dmy(lo, true)} to ${dmy(hi, true)} · ${fmtInt(days.size)} different day${days.size === 1 ? '' : 's'}`)
      let top = 0, topDay = 0
      for (const [d, k] of days) if (k > top) { top = k; topDay = d }
      const good = col.length - bad
      if (good >= 20 && top > good / 2) warns.push(`${fmtInt(top)} of ${fmtInt(good)} rows are on ${fmtDT(topDay, true)}: is that the day they were imported, not the day of the sale?`)
    }
    if (bad) problems.push(`${rows(bad)} a date that can't be read — ${bad === 1 ? 'it is' : 'they are'} left out, e.g. ${q(col[firstBad])}`)
    if (noTime) warns.push('Dates only, no time: this table is left out of hourly and time-of-day charts.')
    if (cell.guessed && fmt) {
      const F = DATE_FORMAT_LABELS[fmt]
      warns.push(`Check this date matches the one in your table: read as ${F}, ${fmt === 'ymd' ? '2026-05-06 means 6 May' : fmt === 'mdy' ? '05/06 means 6 May' : '05/06 means 5 June'}.`)
    }
    return { sample, problems, warns, info }
  }
  if (c.kind === 'money' || c.kind === 'number') {
    const fmt = (v: number) => (isNaN(v) ? 'can’t be read' : c.kind === 'money' ? fmtMoney2(v) : fmtNumber(v))
    const unread = (bad: number) => `${rows(bad)} ${c.kind === 'money' ? 'an amount' : 'a number'} that can't be read — ${bad === 1 ? 'it counts' : 'they count'} as 0 (and ${bad === 1 ? 'is' : 'are'} left out of an average)`
    if (!cell) return { sample: `Not in this table: charts of ${c.label} leave this table out`, problems, warns, info }
    if (cell.how === 'each') return { sample: 'Each row counts as 1', problems, warns, info }
    if (cell.how === 'calc') {
      const p = colOf(cell.field), qn = colOf(cell.qty), i = p.length - 1
      let bad = 0
      for (let k = 0; k < p.length; k++) if (isNaN(toNum(p[k]) * toNum(qn[k]))) bad++
      if (bad) problems.push(unread(bad))
      return { sample: i >= 0 ? `e.g. ${fmt(toNum(p[i]))} × ${raw1(qn[i])} → ${fmt(toNum(p[i]) * toNum(qn[i]))}` : '', problems, warns, info }
    }
    const t = ty(cell.field), col = colOf(cell.field)
    let bad = 0
    for (const v of col) if (isNaN(toNum(v))) bad++
    const i = col.length - 1, raw = col[i], v = toNum(raw)
    sample = i < 0 ? '' : t === 'text' ? `e.g. ${q(raw)} → ${fmt(v)}` : cell.cents ? `e.g. ${raw1(raw)} → ${fmt(v / 100)} (stored in cents)` : `e.g. ${raw1(raw)} → ${fmt(v)}`
    if (bad) problems.push(unread(bad))
    if (c.kind === 'money' && t !== 'text' && !cell.cents && looksCents(col)) warns.push(`Value looks like cents: ${String(raw)} → ${fmtMoney2(v / 100)}? Tick “Stored in cents (÷100)”.`)
    if (c.kind === 'money' && cell.cents && cell.guessed && !isNaN(v)) warns.push(`Is a typical sale really about ${fmtMoney2(v / 100)}? If it is about ${fmtMoney2(v)}, untick “Stored in cents (÷100)”.`)
    return { sample, problems, warns, info }
  }
  // choice
  if (!cell || !cell.field) return { sample: `Not in this table: charts split by ${c.label} leave this table out`, problems, warns, info }
  const d = distinctValues(data.rows, cell.field), un = d.filter(([v]) => !own(cell.values, String(v ?? '')))
  sample = d.slice(0, 3).map(([v]) => `${q(v)} → ${own(cell.values, String(v ?? '')) || 'Other'}`).join(' · ')
  if (un.length) warns.push(`Not matched, counted as Other: ${un.slice(0, 6).map(([v]) => q(v)).join(', ')}${un.length > 6 ? '…' : ''}`)
  return { sample, problems, warns, info }
}
export const cellSample = (tm: TcTableMap, c: TcCommon, data: { columns: ColumnMeta[]; rows: NcRecord[] }) => cellReport(tm, c, data).sample
export const cellProblems = (tm: TcTableMap, c: TcCommon, data: { columns: ColumnMeta[]; rows: NcRecord[] }) => { const r = cellReport(tm, c, data); return { problems: r.problems, warns: r.warns, info: r.info } }
/** How a field's values look (for the sheet's drop-downs): the share readable as a number or a date, and how many different values. */
export function fieldLooks(rows: NcRecord[], field: string): { num: number; date: number; distinct: number } {
  const col = rows.map((r) => r[field]), fmt = guessFormat(col)
  let k = 0, num = 0, date = 0
  for (let i = col.length - 1; i >= 0 && k < 400; i--) {
    const v = col[i]; if (v == null || String(v).trim() === '') continue
    k++
    if (!isNaN(toNum(v))) num++
    if (!isNaN(readDateValue(v, typeof v === 'string' && /^\d{1,2}[/.-]/.test(v) ? fmt : undefined))) date++
  }
  return { num: k ? num / k : 0, date: k ? date / k : 0, distinct: distinctValues(rows, field).length }
}

// ======================================== departments ========================================
export interface TcDept { name: string; color: string }
/**
 * Every department the app knows, in table order: a table that is one whole department gives its name and colour; a mixed
 * table gives the values of its Department field (from the rows loaded for the chart's sources, and its colour list). A name
 * taken from a field gets the colour of the same name.
 */
export function departmentsOf(fm: FieldMap, sources?: TcSource[], rowsBySource?: Record<string, NcRecord[] | undefined>): TcDept[] {
  const list: { name: string; color: string }[] = [], byName = new Map<string, { name: string; color: string }>()
  const add = (name: unknown, color?: string) => {
    const nm = String(name ?? '').trim() || 'No department', k = nm.toLowerCase()
    let d = byName.get(k)
    if (!d) { d = { name: nm, color: '' }; list.push(d); byName.set(k, d) }
    if (!d.color && color) d.color = color
  }
  for (const tm of fm.tables) if (!tm.deptField) add(tm.name, tm.color)
  for (const tm of fm.tables) {
    if (!tm.deptField) continue
    for (const s of sources ?? []) {
      if (tableKey(s) !== tableKey(tm)) continue
      const rows = rowsBySource ? own(rowsBySource, s.id) : undefined
      if (rows) for (const [v] of distinctValues(rows, tm.deptField)) add(v, own(tm.deptColors, String(v ?? '').trim()))
    }
    for (const [k, c] of Object.entries(tm.deptColors ?? {})) add(k, c)
  }
  for (const d of list) if (!d.color) { const free = TC_PALETTE.find((p) => !list.some((x) => x.color.toLowerCase() === p.hex.toLowerCase())); d.color = free ? free.hex : OTHER_COLOR }
  return list
}

// ======================================== ranges: half-open [start, end); cut = min(end, now) ========================================
export interface TcRangeInfo {
  key: TcRange; start: number; end: number; cut: number; now: number; soFar: boolean
  prev: TcShift; prevPhrase: string; prevSlot: string; days: number; error?: string
}
/** How many whole days, weeks, months or years custom dates are; 0 when they are not made of whole ones. (A week may start on any day.) */
export function stepCount(step: unknown, from: unknown, to: unknown): number {
  const f = parseYMD(from), t = parseYMD(to)
  if (f == null || t == null || t < f) return 0
  const a = new Date(f), b = new Date(addDays(t, 1)), days = Math.round((+b - f) / DAY), months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth()
  if (step === 'day') return days
  if (step === 'week') return days % 7 ? 0 : days / 7
  if ((step !== 'month' && step !== 'year') || a.getDate() !== 1 || b.getDate() !== 1) return 0
  return step === 'month' ? months : a.getMonth() || b.getMonth() ? 0 : months / 12
}
export function rangeOf(cfg: TimeChartConfig, nowD: Date | number): TcRangeInfo {
  const now = ms(nowD), c = tcConfig(cfg), t0 = sod(now), tEnd = addDays(t0, 1), ws = c.weekStart
  let start: number, end: number, prev: TcShift, prevPhrase: string, prevSlot: string
  switch (c.range) {
    case 'today': start = t0; end = tEnd; prev = { days: 1 }; prevPhrase = 'yesterday, up to the same time'; prevSlot = 'Yesterday'; break
    case 'last7': start = addDays(t0, -6); end = tEnd; prev = { days: 7 }; prevPhrase = 'the 7 days before'; prevSlot = 'The days before'; break
    case 'last28': start = addDays(t0, -27); end = tEnd; prev = { days: 28 }; prevPhrase = 'the 28 days before'; prevSlot = 'The days before'; break
    case 'last30': start = addDays(t0, -29); end = tEnd; prev = { days: 30 }; prevPhrase = 'the 30 days before'; prevSlot = 'The days before'; break
    case 'thisWeek': start = floorP(now, 'week', ws); end = tEnd; prev = { days: 7 }; prevPhrase = 'last week, same days'; prevSlot = 'Last week'; break
    case 'lastWeek': end = floorP(now, 'week', ws); start = addDays(end, -7); prev = { days: 7 }; prevPhrase = 'the week before'; prevSlot = 'The week before'; break
    case 'thisMonth': start = floorP(now, 'month'); end = tEnd; prev = { months: 1 }; prevPhrase = 'last month, same days'; prevSlot = 'Last month'; break
    case 'lastMonth': end = floorP(now, 'month'); start = stepP(end, 'month', -1); prev = { months: 1 }; prevPhrase = 'the month before'; prevSlot = 'The month before'; break
    case 'last3m': start = stepP(floorP(now, 'month'), 'month', -2); end = tEnd; prev = { months: 3 }; prevPhrase = 'the 3 months before'; prevSlot = 'The months before'; break
    case 'thisYear': start = floorP(now, 'year'); end = tEnd; prev = { months: 12 }; prevPhrase = 'last year to the same date'; prevSlot = 'Last year'; break
    case 'last12m': start = stepP(floorP(now, 'month'), 'month', -11); end = tEnd; prev = { months: 12 }; prevPhrase = 'the 12 months before'; prevSlot = 'The months before'; break
    case 'custom': {
      const f = parseYMD(c.from), to = parseYMD(c.to)
      const bad = (msg: string): TcRangeInfo => ({ key: 'custom', error: msg, start: t0, end: tEnd, cut: now, now, soFar: true, prev: { days: 1 }, prevPhrase: 'the days before', prevSlot: 'The days before', days: 1 })
      if (f == null || to == null) return bad('Pick both a “From” and a “To” date.')
      if (to < f) return bad('“From” must be on or before “To”.')
      if (f > now) return bad('These dates are all in the future, so there is nothing to show yet.')
      start = f; end = addDays(to, 1)
      const nd = Math.round((end - start) / DAY)
      prev = { days: nd }; prevPhrase = `the ${nd} day${nd === 1 ? '' : 's'} before`; prevSlot = 'The days before'
      // whole weeks, months or years are compared with the ones before them, by the calendar
      const n = c.step && c.step !== 'day' ? stepCount(c.step, c.from, c.to) : 0
      if (n) {
        const u = c.step as string, open = n === 1 && now < end
        prev = u === 'week' ? { days: 7 * n } : { months: u === 'year' ? 12 * n : n }
        prevPhrase = open ? (u === 'year' ? 'last year to the same date' : `last ${u}, same days`) : n === 1 ? `the ${u} before` : `the ${n} ${u}s before`
        prevSlot = open ? `Last ${u}` : `The ${u}${n === 1 ? '' : 's'} before`
      }
      break
    }
    default: /* last12w: the current (unfinished) week plus the 11 full weeks before it */
      start = addDays(floorP(now, 'week', ws), -77); end = tEnd; prev = { days: 84 }; prevPhrase = 'the 12 weeks before'; prevSlot = 'The weeks before'
  }
  return { key: c.range, start, end, cut: Math.min(end, now), now, soFar: now < end, prev, prevPhrase, prevSlot, days: Math.round((end - start) / DAY) }
}
function countSlots(r: TcRangeInfo, p: TcPeriod, ws: 0 | 1) {
  if (p === 'weekday') return 7
  if (p === 'hourOfDay') return 24
  let n = 0
  for (let t = floorP(r.start, p, ws); t < r.end && n <= 400; t = stepP(t, p)) n++
  return n
}
/** By the length of the range; if that step would give more than 90 points, the next longer step that fits. */
export function autoPeriod(r: TcRangeInfo, ws: 0 | 1 = 1): TcPeriod {
  const d = r.days, pref: TcPeriod = d <= 2 ? 'hour' : d <= 31 ? 'day' : d <= 91 ? 'week' : d <= 731 ? 'month' : 'quarter'
  const order: TcPeriod[] = ['hour', 'day', 'week', 'month', 'quarter', 'year']
  for (const p of order.slice(order.indexOf(pref))) if (countSlots(r, p, ws) <= 90) return p
  return 'year'
}
export function effectivePeriod(cfg: TimeChartConfig, r: TcRangeInfo): TcPeriod { const c = tcConfig(cfg); return c.periodAuto ? autoPeriod(r, c.weekStart) : c.period }
export interface TcPeriodOption { value: TcPeriod; label: string; count: number; ok: boolean; reason: string }
export function periodOptions(r: TcRangeInfo, ws: 0 | 1 = 1): TcPeriodOption[] {
  return PERIOD_OPTIONS.map(({ value: v, label: l }) => {
    const n = countSlots(r, v, ws)
    let reason = ''
    if (v === 'weekday') { if (r.days < 2) reason = 'Day of the week needs a range of 2 days or more' }
    else if (v === 'hourOfDay') { /* always possible */ }
    else if (n < 2) reason = v === 'year' ? 'Year needs a range that covers 2 calendar years' : `${l} needs a range that covers 2 ${l.toLowerCase()}s or more`
    else if (n > 90) reason = v === 'hour' ? 'Hour is only for ranges up to 3 days' : `${l} would give ${n} points, too many to read. Pick a shorter range`
    return { value: v, label: l, count: n, ok: !reason, reason }
  })
}
/** A fixed step that doesn't fit the range (Day on a Monday for "This week so far") falls back to "Pick automatically". */
export function fitPeriod(cfg: TimeChartConfig, now: Date | number): TcFull {
  const c = tcConfig(cfg)
  if (c.periodAuto) return c
  const r = rangeOf(c, now); if (r.error) return c
  const o = periodOptions(r, c.weekStart).find((x) => x.value === c.period)
  return o && !o.ok ? { ...c, periodAuto: true } : c
}
export interface TcSlot { start: number; end: number; a: number; b: number; cut: number; future: boolean; partial: boolean; clipped: boolean; cat: number }
/** Slots come from the range, never from the data, so empty periods still appear. */
export function slotsOf(r: TcRangeInfo, p: TcPeriod, ws: 0 | 1 = 1): TcSlot[] {
  const cat = (c: number): TcSlot => ({ cat: c, start: 0, end: 0, a: 0, b: 0, cut: 0, future: false, partial: false, clipped: false })
  if (p === 'weekday') return Array.from({ length: 7 }, (_, i) => cat((ws + i) % 7))
  if (p === 'hourOfDay') return Array.from({ length: 24 }, (_, i) => cat(i))
  const out: TcSlot[] = [], now = r.now
  for (let t = floorP(r.start, p, ws); t < r.end && out.length < 2000; t = stepP(t, p)) {
    const nEnd = stepP(t, p), a = Math.max(t, r.start), b = Math.min(nEnd, r.end), future = a >= now
    out.push({ cat: -1, start: t, end: nEnd, a, b, cut: Math.min(b, now), future, partial: !future && nEnd > now, clipped: t < r.start || nEnd > r.end })
  }
  return out
}

// ======================================== comparisons ========================================
export interface TcComparison {
  kind: 'prev' | 'lastYear'; shift: TcShift; style: TcCompareStyle; phrase: string; legend: string; slotName: string; short: string
  overflow: boolean; range: { a: number; b: number }; wins: ({ a: number; b: number } | null)[] | null; cutText: string
}
/** For ranges whose "period before" is 12 months back (This year so far, Last 12 months), "Both" draws only the last-year line. */
export function bothIsOne(cfg: TimeChartConfig, r: TcRangeInfo) { return tcConfig(cfg).compare === 'both' && !r.error && r.prev.months === 12 }
function comparisons(c: TcFull, r: TcRangeInfo, period: TcPeriod, endT: number): TcComparison[] {
  const out: TcComparison[] = [], st = c.compareStyle, next = COMPARE_STYLES[(COMPARE_STYLES.indexOf(st) + 1) % 3], one = bothIsOne(c, r)
  const base = { overflow: false, range: { a: 0, b: 0 }, wins: null, cutText: '' }
  if ((c.compare === 'prev' || c.compare === 'both') && !one) out.push({ ...base, kind: 'prev', shift: r.prev, style: st, phrase: r.prevPhrase, legend: cap(r.prevPhrase), slotName: r.prevSlot, short: 'period before' })
  if (c.compare === 'lastYear' || c.compare === 'both') {
    const byMonths = period === 'month' || period === 'quarter' || period === 'year', ly = LY[period] ?? LY.day
    out.push({ ...base, kind: 'lastYear', shift: byMonths ? { months: 12 } : { days: 364 }, style: c.compare === 'both' && !one ? next : st, phrase: ly[0], legend: ly[2], slotName: ly[1], short: 'last year' })
  }
  // a month-shifted comparison that would stop on a day the earlier month doesn't have (the 29th–31st) takes all of that month
  for (const x of out) {
    x.overflow = !!x.shift.months && new Date(shiftFn(x.shift)(endT)).getDate() !== new Date(endT).getDate()
    if (x.overflow && x.kind === 'prev' && (r.key === 'thisMonth' || (r.key === 'custom' && r.soFar && r.prev.months === 1))) { x.phrase = 'all of last month'; x.legend = 'All of last month' }
    const M = shiftFn(x.shift)
    x.range = { a: M(r.start), b: M(endT) }
  }
  return out
}
/** The unfinished period that "Leave it out" removes, or null. */
function hiddenSlot(c: TcFull, r: TcRangeInfo, p: TcPeriod) {
  if (c.partial !== 'hide' || p === 'weekday' || p === 'hourOfDay' || r.error) return null
  const slots = slotsOf(r, p, c.weekStart); if (slots.length > 90) return null
  const s = slots.find((x) => x.partial)
  return s && slots.length > 1 ? s : null
}
function cutEnd(c: TcFull, r: TcRangeInfo, p: TcPeriod) { const h = hiddenSlot(c, r, p); return h ? h.a : r.cut }
/** The comparison windows for these settings (prev / last year; like-for-like cut at the same point as now; overflow notes). */
export function comparisonsOf(cfg: TimeChartConfig, r: TcRangeInfo, _now?: Date | number, period?: TcPeriod): TcComparison[] {
  const c = tcConfig(cfg), p = period ?? effectivePeriod(c, r)
  return comparisons(c, r, p, r.error ? r.cut : cutEnd(c, r, p))
}
/** The time window to fetch: this range and every comparison staff could switch to, widened by a day each side. */
export function fetchWindow(cfg: TimeChartConfig, now: Date | number): { from: Date; to: Date } {
  const c = tcConfig(cfg), r = rangeOf(c, now)
  let a = r.start
  const b = r.end
  if (c.compare !== 'none' || c.viewerCompare || c.pointDelta?.against === 'samePointLastYear') for (const s of [r.prev, { days: 364 }, { months: 12 }] as TcShift[]) a = Math.min(a, shiftFn(s)(r.start))
  // a rolling average's first points need the ones before the range
  const roll = Math.max(0, ...(c.measures ?? []).map((m) => m.smooth?.window ?? 0))
  if (roll > 1 && !r.error) { const p = effectivePeriod(c, r); if (p !== 'weekday' && p !== 'hourOfDay') a = Math.min(a, stepP(floorP(r.start, p, c.weekStart), p, 1 - roll)) }
  return { from: new Date(sod(addDays(a, -1))), to: new Date(sod(addDays(b, 1))) }
}
export function compareNotes(cfg: TimeChartConfig, now: Date | number): string[] {
  const c = tcConfig(cfg), r = rangeOf(c, now); if (r.error) return []
  const p = effectivePeriod(c, r), hid = hiddenSlot(c, r, p), endT = hid ? hid.a : r.cut
  const out = comparisons(c, r, p, endT).map((x) => {
    const M = shiftFn(x.shift), a = M(r.start), b = M(endT), span = fmtSpan(a, b - 1)
    const how = x.kind === 'prev' ? '' : x.shift.days ? ', lined up so Mondays match Mondays (52 weeks back)' : ', by calendar month'
    const tail = x.overflow ? `. That is all of ${MON[new Date(b - 1).getMonth()]}, which has fewer days`
      : r.soFar && !hid ? `. It stops at ${fmtTime(b)} on ${wd(b)} ${dmy(b)}, the same point as now` : ''
    return (x.kind === 'prev' ? `Compared with ${x.phrase}: ` : `${x.legend}: `) + span + how + tail + '.'
  })
  if (bothIsOne(c, r)) out.push('For this range the period before is last year, so one comparison line is drawn.')
  return out
}

// ======================================== measures follow the map ========================================
export interface TcUnit {
  money?: boolean; avg?: boolean; /** worked out from other numbers: a total row can't add it up */ ratio?: boolean; word?: string; integer?: boolean; pct?: boolean; index?: boolean
  /** Set for charts with `measures`: how that measure is written (the rest is then not used for formatting). */
  fmt?: { kind: 'currency' | 'number' | 'percent' | 'hours' | 'compact'; sign?: string; dec?: number }
}
/** "What to measure": the starter measures plus a total for each added common field. */
export function measureList(fm: FieldMap): { key: string; measure: TcMeasure; label: string }[] {
  const money = commonOf(fm, 'money')?.label ?? 'Money taken', tickets = commonOf(fm, 'tickets')?.label ?? 'Tickets / places'
  const out: { key: string; measure: TcMeasure; label: string }[] = [
    { key: 'sum:money', measure: { agg: 'sum', common: 'money' }, label: `Total of ${money} (€)` },
    { key: 'sum:tickets', measure: { agg: 'sum', common: 'tickets' }, label: `Total of ${tickets}` },
    { key: 'count', measure: { agg: 'count' }, label: 'Number of sales (rows)' },
    { key: 'avg:money', measure: { agg: 'avg', common: 'money' }, label: `Average ${money} per sale` },
  ]
  for (const c of fm.common) if (!c.builtIn && (c.kind === 'money' || c.kind === 'number')) out.push({ key: `sum:${c.key}`, measure: { agg: 'sum', common: c.key }, label: `Total of ${c.label}${c.kind === 'money' ? ' (€)' : ''}` })
  return out
}
export function measureWord(m: TcMeasure, fm: FieldMap): string {
  if (m.agg === 'count') return 'Number of sales'
  const c = commonOf(fm, m.common)
  if (!c) return measureKey(m)
  return m.agg === 'avg' ? `Average ${c.label} per sale` : `Total of ${c.label}`
}
export function unitOf(m: TcMeasure, fm: FieldMap): TcUnit {
  if (m.agg === 'count') return { word: 'sale', integer: true }
  const c = commonOf(fm, m.common), money = !!c && c.kind === 'money'
  if (m.agg === 'avg') return { money, avg: true }
  return { money, word: m.common === 'tickets' ? 'ticket' : '', integer: m.common === 'tickets' }
}
export function unitWord(u: TcUnit) { if (u.fmt) return u.fmt.kind === 'currency' ? u.fmt.sign || 'money' : u.fmt.kind === 'percent' ? '%' : u.fmt.kind === 'hours' ? 'hours' : 'number'; return u.money ? '€' : u.word ? u.word + 's' : 'number' }
/** Does the chart show an average? (The numbers picked on the chart count when there are any, not the matched-field setting they replace.) */
export const isAverage = (c: Pick<TcFull, 'measure' | 'measures'>) => (c.measures?.length ? c.measures.some((m) => m.agg === 'avg') : c.measure.agg === 'avg')
/** Drawn as the gap to the comparison (in amounts or in %), instead of a line for each. */
export const isDiff = (v: TcShowAs): boolean => v === 'difference' || v === 'differencePct'
/** Are the drawn values in each number's own unit (not a % or an index that is the same for all)? */
export const inAmounts = (v: TcShowAs): boolean => v === 'amount' || v === 'difference'
/** The comparisons that have a line of their own: none when the chart shows the difference. */
export const drawnCmps = (model: Pick<ChartModel, 'showAs' | 'cmps'>): TcComparison[] => (isDiff(model.showAs) ? [] : model.cmps)
export function showAsReason(cfg: TimeChartConfig, value?: TcShowAs, fm?: FieldMap): string {
  const c = tcConfig(cfg), v = value ?? c.showAs
  if (isDiff(v)) return c.compare === 'prev' || c.compare === 'lastYear' ? '' : c.compare === 'both' ? 'A difference is from one other period. Set “Compare with” to the period before or to last year, not both.' : 'A difference needs something to compare with. Set “Compare with” to the period before or to last year.'
  if (v !== 'share') return ''
  if (c.splitBy !== 'none' && c.measures?.some((m) => !m.hidden && !m.placeholder && m.expr !== undefined)) return 'Share of the total needs a total, not a number worked out from others.'
  if (isAverage(c)) return 'Share of the total needs a total, not an average. Pick a “Total of …” or “Number of sales”.'
  if (c.splitBy === 'none') return 'Share of the total needs more than one line: pick Department or Channel in “Split into lines by”.'
  if (c.measures?.some((m) => readsCurrency(fm ? asMoney(m, fm) : m) && c.splitBy === 'field:' + (m.currencyField ?? 'Currency'))) return 'Share of the total would add different currencies together. Show amounts, or filter the table to one currency.'
  return ''
}

// ======================================== the chart's tables ========================================
/** One line of a split: the values in it (`of`), and whether it is the grey “Shared” one, “Other”, or came out of “Other”. */
export interface LineGroup { name: string; color: string; of: string[]; shared?: boolean; other?: boolean; fromOther?: boolean }
export interface TcInput {
  cfg: TimeChartConfig; fieldMap: FieldMap | unknown
  sources?: TcSource[]                                // default: cfg.sources
  rows?: Record<string, NcRecord[] | undefined>      // by source id; missing = not loaded yet
  truncated?: Record<string, boolean | undefined>
  now: Date | number
  view?: ViewerState
  /** The unit of the measure, when it isn't the field map's to say (charts with `measures`). */
  unit?: TcUnit
  /** Rows of one currency only: when each whole table starts, by source id (its first row in this currency says nothing about the table). */
  oldest?: Record<string, number | undefined>
  /** The first day a table has at all, by source, when the rows given begin later than that (only a stretch of them was read). */
  began?: Record<string, number | undefined>
  /** A rolling average over this many points is worked out as well (TcLine.roll). */
  smooth?: number
  /** For a formula split into lines: every value gets a line of its own (none left out, none put together as Other)… */
  allLines?: boolean
  /** …and then exactly these lines, the same ones for every number in the formula. */
  groups?: LineGroup[]
  /** The app's own colour for a department, by its value (upper or lower case is the same). */
  colours?: Record<string, string>
  /** Short names given elsewhere on the page (a tile's breakdown by the same field); the chart's own `labels` win. */
  shortNames?: Record<string, string>
  /** The two stretches a tile on this page compares, so the change on a button is the same as the tile's. */
  tile?: { cur: { start: number; end: number }; prev: { start: number; end: number }; soFar?: boolean }
  /** Table names by source id, for tables that are not in “Matching fields”. */
  names?: Record<string, string | undefined>
}
interface Resolved {
  sid: string; name: string; rows: NcRecord[]; n: number; t: Float64Array; dow: Uint8Array; hr: Uint8Array; row: Int32Array
  vals: Map<string, Float64Array>; ok: Map<string, Uint8Array>; unread: Map<string, number>
  dept: Uint16Array; deptSet: number[]; choice: Map<string, Uint8Array>; bad: number; mixed: boolean; dateOnly: boolean
}
export interface Src { src: TcSource; tm?: TcTableMap; name: string; rows?: NcRecord[]; truncated: boolean; res?: Resolved | null }
export interface Ctx { c: TcFull; fm: FieldMap; depts: TcDept[]; deptIx: Map<string, number>; srcs: Src[]; now: number; /** charts with `measures`: what they show, for the sentence */ measureText?: string; linesText?: string }
const resolveCache = new WeakMap<NcRecord[], Map<string, Resolved>>()
function resolve(ctx: Ctx, s: Src): Resolved | null {
  if (s.res !== undefined) return s.res
  const tm = s.tm
  if (!tm) return (s.res = null)
  const rows = s.rows ?? []
  const created = ctx.c.dateField === 'created' && !s.src.dateField, dc = cellOf(tm, 'date')
  const key = JSON.stringify([tm, created, ctx.depts.map((d) => d.name), ctx.fm.common.map((c) => [c.key, c.kind, c.values])])
  let cache = resolveCache.get(rows)
  const hit = cache?.get(key)
  if (hit) return (s.res = { ...hit, sid: s.src.id, name: s.name })
  const N = rows.length, raw = new Float64Array(N)
  const dField = created ? tm.createdField || 'CreatedAt' : dc && dc.how === 'field' ? dc.field : undefined
  const fmt = created ? undefined : dc?.format
  if (dField) for (let i = 0; i < N; i++) raw[i] = readDateValue(rows[i][dField], fmt)
  else raw.fill(NaN)
  const keep: number[] = []
  let sorted = true
  for (let i = 0; i < N; i++) if (!isNaN(raw[i])) { if (keep.length && raw[keep[keep.length - 1]] > raw[i]) sorted = false; keep.push(i) }
  if (!sorted) keep.sort((a, b) => raw[a] - raw[b])
  const n = keep.length, t = new Float64Array(n), dow = new Uint8Array(n), hr = new Uint8Array(n), row = Int32Array.from(keep)
  for (let j = 0; j < n; j++) { t[j] = raw[keep[j]]; const d = new Date(t[j]); dow[j] = d.getDay(); hr[j] = d.getHours() }
  // ok[j] = 1 when the value could be read (an unreadable one counts as 0 in a total, and is left out of an average)
  const vals = new Map<string, Float64Array>(), ok = new Map<string, Uint8Array>(), unread = new Map<string, number>(), choice = new Map<string, Uint8Array>()
  for (const c of ctx.fm.common) {
    const cell = cellOf(tm, c.key)
    if ((c.kind === 'money' || c.kind === 'number') && cell) {
      const v = new Float64Array(n), k = new Uint8Array(n)
      let bad = 0
      for (let j = 0; j < n; j++) { const x = readNumber(cell, rows[keep[j]]); if (isFinite(x)) { v[j] = x; k[j] = 1 } else bad++ }
      vals.set(c.key, v); ok.set(c.key, k); unread.set(c.key, bad)
    } else if (c.kind === 'choice') {
      const ch = new Uint8Array(n).fill(255), values = c.values ?? []   // index of the value, values.length = Other, 255 = not in this table
      if (cell && cell.how === 'field' && cell.field) for (let j = 0; j < n; j++) { const v = readChoice(cell, rows[keep[j]]), ix = v ? values.indexOf(v) : -1; ch[j] = ix < 0 ? Math.min(values.length, 254) : ix }
      choice.set(c.key, ch)
    }
  }
  const dept = new Uint16Array(n), mixed = !!tm.deptField
  const ixOf = (name: unknown) => ctx.deptIx.get((String(name ?? '').trim() || 'No department').toLowerCase()) ?? 0
  if (mixed) { const f = tm.deptField as string; for (let j = 0; j < n; j++) dept[j] = ixOf(rows[keep[j]][f]) }
  else dept.fill(ixOf(tm.name))
  const deptSet = [...new Set(dept)].sort((a, b) => a - b)
  let dateOnly = false
  if (!created && dField) { const col = rows.slice(0, 400).map((r) => r[dField]); dateOnly = fmt ? textDateOnly(col) : isoDateOnly(col) }
  const res: Resolved = { sid: s.src.id, name: s.name, rows, n, t, dow, hr, row, vals, ok, unread, dept, deptSet, choice, bad: N - n, mixed, dateOnly }
  if (!cache) { cache = new Map(); resolveCache.set(rows, cache) }
  if (cache.size > 8) cache.clear()
  cache.set(key, res)
  return (s.res = res)
}
/** A date column chosen on the chart itself wins over the matched Sale date (for this source only; the map is not changed). */
const ownDate = (tm: TcTableMap | undefined, src: TcSource): TcTableMap | undefined => (tm && src.dateField ? { ...tm, cells: { ...tm.cells, date: { how: 'field', field: src.dateField } } } : tm)
/**
 * The date column named beside "Follow the page's date range" (dateScope.field), given to the tables that have no date otherwise:
 * none chosen on the chart, and none matched. They need it whether or not the chart follows the page at the moment.
 */
export function withScopeDate<T extends TimeChartConfig>(cfg: T, field: string | undefined, fm: FieldMap): T {
  const bare = (s: TcSource) => { const tm = findTable(fm, s); return !s.dateField && !(tm && (cfg.dateField === 'created' || cellOf(tm, 'date'))) }
  return field && cfg.sources.some(bare) ? { ...cfg, sources: cfg.sources.map((s) => (bare(s) ? { ...s, dateField: field } : s)) } : cfg
}
/** Is any of these tables counted by the date its rows were added? (Not one with a date column chosen on the chart.) */
const usesCreated = (c: TcFull, srcs: Src[]) => c.dateField === 'created' && srcs.some((s) => !s.src.dateField)
function makeCtx(input: TcInput, c: TcFull): Ctx {
  const sources = input.sources ?? c.sources, fm = cleanFieldMap(input.fieldMap)
  const depts = departmentsOf(fm, sources, input.rows)
  const deptIx = new Map(depts.map((d, i) => [d.name.toLowerCase(), i]))
  const srcs: Src[] = sources.map((src) => {
    const tm = ownDate(findTable(fm, src), src)
    return { src, tm, name: tm?.title ?? (tm && !tm.deptField ? tm.name : undefined) ?? src.tableId, rows: input.rows ? own(input.rows, src.id) : undefined, truncated: !!(input.truncated && own(input.truncated, src.id)) }
  })
  return { c, fm, depts, deptIx, srcs, now: ms(input.now) }
}
/** The department filter of one source (mixed tables only) as 1/0 per department index, or null for "all". */
function deptMask(ctx: Ctx, s: Src): Uint8Array | null {
  if (!s.tm?.deptField || !Array.isArray(s.src.departments)) return null
  const want = s.src.departments.map((x) => String(x).trim().toLowerCase())
  return Uint8Array.from(ctx.depts, (d) => (want.includes(d.name.toLowerCase()) ? 1 : 0))
}
function tableDepts(ctx: Ctx, s: Src, R: Resolved) { const dm = deptMask(ctx, s); return R.mixed && dm ? R.deptSet.filter((k) => dm[k]) : R.deptSet }
export interface Plan { ids: string[]; use: Src[]; out: { id: string; text: string }[]; each: string[]; splitNote: string }
function choiceSplit(c: TcFull, fm: FieldMap): TcCommon | undefined {
  if (c.splitBy === 'none' || c.splitBy === 'department' || c.splitBy.startsWith('field:')) return undefined
  const com = commonOf(fm, c.splitBy)
  return com && com.kind === 'choice' ? com : undefined
}
function planTables(ctx: Ctx, period: TcPeriod): Plan {
  const { c, fm } = ctx, m = c.measure, com = m.agg === 'count' ? undefined : commonOf(fm, m.common)
  const use: Src[] = [], out: { id: string; text: string }[] = [], each: string[] = []
  const hourly = period === 'hour' || period === 'hourOfDay', ch = choiceSplit(c, fm)
  for (const s of ctx.srcs) {
    const tm = s.tm, name = s.name, id = s.src.id
    if (!tm) { out.push({ id, text: `${name} left out: it isn't in “Matching fields…” yet` }); continue }
    if ((c.dateField !== 'created' || s.src.dateField) && !cellOf(tm, 'date')) { out.push({ id, text: `${name} left out: its Sale date isn't matched yet (see “Matching fields…”)` }); continue }
    const mc = m.agg === 'count' ? undefined : cellOf(tm, m.common)
    if (m.agg !== 'count' && !mc) { out.push({ id, text: `${name} left out: no ${com ? com.label : m.common}` }); continue }
    if (ch && !cellOf(tm, ch.key)) { out.push({ id, text: `${name} left out: no ${ch.label}` }); continue }
    const R = s.rows ? resolve(ctx, s) : null
    if (hourly && R && R.dateOnly) { out.push({ id, text: `${name} has dates only, so it's left out of hourly charts` }); continue }
    if (R && tm.deptField && deptMask(ctx, s) && !tableDepts(ctx, s, R).length) { out.push({ id, text: `${name} left out: none of its departments are ticked under it in “Tables in this chart”` }); continue }
    if (mc && mc.how === 'each') each.push(id)
    use.push(s)
  }
  const fs = c.splitBy.startsWith('field:') ? c.splitBy.slice(6) : ''
  const hasField = (s: Src) => !!s.rows && s.rows.slice(0, 50).some((r) => Object.hasOwn(r, fs))
  const splitNote = fs && (use.length !== 1 || (use[0].rows && !hasField(use[0]))) ? `“${fs}” is a field of one table, so it needs exactly that one table in the chart. Showing one line instead.` : ''
  return { ids: ctx.srcs.map((s) => s.src.id), use, out, each, splitNote }
}
/** Per source: is it used, or why it is left out (from the settings and the map alone, before any rows are loaded). */
export function coverage(fieldMap: FieldMap | unknown, cfg: TimeChartConfig, now: Date | number = Date.now()): { sourceId: string; tableId: string; name: string; ok: boolean; reason: string }[] {
  const c = tcConfig(cfg), r = rangeOf(c, now)
  if (c.measures) { const m = buildMeasures({ cfg: c, fieldMap, now }, c); return m.ctx.srcs.map((s) => { const o = m.plan.out.find((x) => x.id === s.src.id); return { sourceId: s.src.id, tableId: s.src.tableId, name: s.name, ok: !o, reason: o ? o.text : '' } }) }
  const ctx = makeCtx({ cfg: c, fieldMap, now }, c), plan = planTables(ctx, c.periodAuto ? 'week' : effectivePeriod(c, r))
  return ctx.srcs.map((s) => { const o = plan.out.find((x) => x.id === s.src.id); return { sourceId: s.src.id, tableId: s.src.tableId, name: s.name, ok: !o, reason: o ? o.text : '' } })
}
/** How many chosen tables have a measure ("— 3 of 5 tables"), and which count each row as 1. */
export function measureCoverage(m: TcMeasure, cfg: TimeChartConfig, fieldMap: FieldMap | unknown): { n: number; of: number; each: string[]; missing: string[] } {
  const c = tcConfig(cfg), fm = cleanFieldMap(fieldMap)
  const ids = c.sources.filter((s) => { const tm = findTable(fm, s); return tm && cellOf(tm, 'date') })
  if (m.agg === 'count') return { n: ids.length, of: ids.length, each: [], missing: [] }
  const has = ids.filter((s) => cellOf(findTable(fm, s), m.common))
  return { n: has.length, of: ids.length, each: has.filter((s) => cellOf(findTable(fm, s), m.common)?.how === 'each').map((s) => s.id), missing: ids.filter((s) => !has.includes(s)).map((s) => s.id) }
}
/** "Split into lines by": everything together, Department, each choice common field, and a one-table chart's own short fields. */
export function splitOptions(fieldMap: FieldMap | unknown, cfg: TimeChartConfig, one?: { title: string; columns: ColumnMeta[]; rows?: NcRecord[] }): TcOpt<string>[] {
  const fm = cleanFieldMap(fieldMap), c = tcConfig(cfg)
  const out: TcOpt<string>[] = [{ value: 'none', label: SPLIT_LABELS.none }, { value: 'department', label: SPLIT_LABELS.department }]
  for (const x of fm.common) if (x.kind === 'choice') out.push({ value: x.key, label: x.label })
  if (one && c.sources.length === 1) for (const col of one.columns) {
    const t = plainType(col)
    if ((t === 'select' || t === 'text') && (!one.rows || distinctValues(one.rows, col.title).length <= 12)) out.push({ value: `field:${col.title}`, label: `${col.title} (a field of ${one.title})` })
  }
  if (!out.some((x) => x.value === c.splitBy)) out.push({ value: c.splitBy, label: `${c.splitBy.replace(/^field:/, '')} (needs exactly one table)` })
  return out
}

// ======================================== aggregation (each table sorted by its date; binary search per window) ========================================
function lowerBound(arr: Float64Array, x: number) { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid } return lo }
type Win = { a: number; b: number } | null
/* M: a row mask (1 = use the row) for the department filter and for values an average can't read; null = every row */
function aggTime(R: Resolved, wins: Win[], of: (i: number) => number, vals: Float64Array | null, N: Float64Array, S: Float64Array, M: Uint8Array | null) {
  const W = wins.length, T = R.t
  for (let w = 0; w < W; w++) {
    const win = wins[w]; if (!win || win.b <= win.a) continue
    let i = lowerBound(T, win.a); const j = lowerBound(T, win.b)
    if (M) { for (; i < j; i++) if (M[i]) { const k = of(i) * W + w; N[k]++; if (vals) S[k] += vals[i] } }
    else if (vals) for (; i < j; i++) { const k = of(i) * W + w; N[k]++; S[k] += vals[i] }
    else for (; i < j; i++) N[of(i) * W + w]++
  }
}
function aggCat(R: Resolved, win: Win, of: (i: number) => number, vals: Float64Array | null, N: Float64Array, S: Float64Array, period: TcPeriod, pos: Int16Array, K: number, M: Uint8Array | null) {
  if (!win || win.b <= win.a) return
  const cat = period === 'weekday' ? R.dow : R.hr
  let i = lowerBound(R.t, win.a); const j = lowerBound(R.t, win.b)
  for (; i < j; i++) { if (M && !M[i]) continue; const p = pos[cat[i]]; if (p < 0) continue; const k = of(i) * K + p; N[k]++; if (vals) S[k] += vals[i] }
}
interface SplitPlan { kind: 'dept' | 'choice' | 'field' | 'none'; noun: string; nRaw: number; of: (R: Resolved) => (i: number) => number; names: string[]; colors: string[]; present: boolean[]; otherIfData: number }
function splitPlan(ctx: Ctx, c: TcFull, use: Src[], res: Resolved[]): SplitPlan {
  if (c.splitBy === 'department') {
    const D = ctx.depts, present = D.map(() => false)
    use.forEach((s, i) => tableDepts(ctx, s, res[i]).forEach((k) => { present[k] = true }))
    return { kind: 'dept', noun: 'department', nRaw: D.length, of: (R) => (i) => R.dept[i], names: D.map((d) => d.name), colors: D.map((d) => d.color), present, otherIfData: -1 }
  }
  const ch = choiceSplit(c, ctx.fm)
  if (ch) {
    const vals = ch.values ?? [], nv = Math.min(vals.length, 254)
    return { kind: 'choice', noun: ch.label.toLowerCase(), nRaw: nv + 1, of: (R) => { const a = R.choice.get(ch.key); return (i) => (!a || a[i] > nv ? nv : a[i]) },
      names: [...vals.slice(0, nv), 'Other'], colors: [...vals.slice(0, nv).map((_, i) => TC_PALETTE[i % TC_PALETTE.length].hex), OTHER_COLOR], present: [...vals.slice(0, nv).map(() => true), false], otherIfData: nv }
  }
  const fs = c.splitBy.startsWith('field:') ? c.splitBy.slice(6) : ''
  if (fs && res.length === 1) {
    const R = res[0], dist = distinctValues(R.rows, fs)
    if (dist.length) {
      const names = dist.map((x) => String(x[0] ?? '')), map = new Map(names.map((v, i) => [v, i]))
      return { kind: 'field', noun: fs.toLowerCase(), nRaw: names.length, of: () => (i) => map.get(String(R.rows[R.row[i]][fs] ?? '')) ?? 0, names, colors: names.map((_, i) => TC_PALETTE[i % TC_PALETTE.length].hex), present: names.map(() => true), otherIfData: -1 }
    }
  }
  return { kind: 'none', noun: 'line', nRaw: 1, of: () => () => 0, names: ['All'], colors: [ONE_COLOR], present: [true], otherIfData: -1 }
}

// ======================================== the chart model ========================================
/** Both totals over the points that can be compared (null = none can be, or nothing to work out). */
export interface TcPair { cur: number | null; prev: number | null }
type TcTone = 'good' | 'bad' | 'neutral'
/** A line drawn as a difference: at each point the gap, the gap in %, and whether it is good; and the same for the whole range. */
export interface TcDiff { amt: (number | null)[]; pct: (number | null)[]; tone: (TcTone | null)[]; total: number | null; totalPct: number | null; totalTone: TcTone | null }
export interface TcLine {
  key: string; id: string; name: string; label: string; color: string
  kind: 'current' | 'total'; isTotal: boolean; style: 'solid'
  cur: (number | null)[]; values: (number | null)[]; cmp: (number | null)[][]
  rawCur: (number | null)[]; rawCmp: (number | null)[][]
  total: number | null; cmpTotals: (number | null)[]; share?: number | null; cmpShares?: (number | null)[]; indexNote?: string
  base?: TcUnit; right?: boolean       // charts with `measures`: this line's own unit, and whether it is drawn on the right-hand axis
  ref?: (number | null)[]              // the same points last year, for the change shown at each point
  roll?: (number | null)[]; rollText?: string   // the rolling average at each point, and what it is called ("7-day average")
  measureId?: string; goodWhen?: 'up' | 'down'
  blank?: boolean                      // the line of rows with nothing in the field it is split by
  drill?: string                       // what the line stands for, for its rows: the value it is split by, or its currency
  raw?: string                         // the value itself, when the line has a short name
  shared?: boolean; other?: boolean; fromOther?: boolean   // see LineGroup
  soFar?: TcPair | null                // the unfinished period and the one before it, over the same finished days
  /** The totals over only these points (a formula leaves out the points any of its numbers has nothing to compare with). */
  pairOn?: (known: boolean[]) => TcPair
  tile?: TcPair                        // the line's totals over the two stretches a tile compares (TcInput.tile)
  known?: boolean[]                    // drawn as a difference: is there something to compare this point with?
  pair?: TcPair; diff?: TcDiff
  deltas?: (Delta & { vs: string } | null)[]   // the change at each point (see TcPointDelta); null = none can be given
}
/** The unit a line's drawn values are in (an index or a share is the same for every line), and the unit of its amounts. */
export const unitFor = (model: Pick<ChartModel, 'unit' | 'showAs'>, L: TcLine): TcUnit => (inAmounts(model.showAs) ? L.base ?? model.unit : model.unit)
export const baseFor = (model: Pick<ChartModel, 'base'>, L: TcLine): TcUnit => L.base ?? model.base
/** One side's scale: what its numbers mean, in words, and the colour of its line when it has only one. */
export interface TcAxis { unit: TcUnit; title: string; color?: string; yMax: number; yMin: number; integer: boolean }
/** One drawn series: a line's current values, one of its comparisons, or the total line. */
export interface TcSeries { id: string; lineKey: string; name: string; color: string; kind: 'current' | 'comparison' | 'total'; compare?: 'prev' | 'lastYear'; style: 'solid' | TcCompareStyle; values: (number | null)[] }
export interface TcChange { text: string; dir: number }
export interface TcKpi { value: number | null; text: string; main: string; unit: string; label: string; changes: { kind: 'prev' | 'lastYear'; phrase: string; value: number | null; text: string; dir: number; isNew: boolean; line: string }[] }
export interface TcLegendRow { key: string; name: string; color: string; isTotal: boolean; hidden: boolean; focused: boolean; totalText: string; change: TcChange | null; onlyInTable: boolean; shared?: boolean; other?: boolean }
/** A target as it is drawn: `line` = the line it belongs to (missing = the whole chart), `right` = read on the right-hand scale. */
export interface TcTargetLine { value: number; label: string; text: string; style: 'dashed' | 'dotted' | 'solid'; color?: string; line?: string; right: boolean }
export interface TcLegendKey { kind: 'cur' | 'prev' | 'lastYear' | 'clipped' | 'partial' | 'raw' | 'gap'; text: string; style: 'solid' | TcCompareStyle | 'part' | 'none'; color: string; mute: boolean }
export interface TcSummaryPart { key: string; label: string; text: string }
export interface TcTable { caption: string; head: string[]; rows: { label: string; note: string; so: boolean; cells: { text: string; sub?: string }[] }[]; foot: { label: string; cells: string[] } }
export interface TcControls {
  period: { value: TcPeriod; options: TcPeriod[] } | null
  compare: { value: TcCompare; options: TcOpt<TcCompare>[] } | null
  /** “Show: Both lines | Difference only”; null when there is nothing to take a difference from */
  diff: { on: boolean } | null
  order: TcOrder; lines: boolean; plural: string; focusOnlyButton: boolean; tableButton: boolean
}
export interface TcSourceStat { sourceId: string; name: string; rows: number; inRange: number; badDates: number; truncated: boolean; used: boolean; loaded: boolean }
export interface ChartModel {
  state: 'ready' | 'empty' | 'too-many' | 'needs-setup'
  message: string; count?: number
  cfg: TcFull; design: TcFull; range: TcRangeInfo; period: TcPeriod; cats: boolean
  measure: TcMeasure; base: TcUnit; unit: TcUnit; integer: boolean
  showAs: TcShowAs; showAsNote: string
  chartType: Exclude<TcChartType, 'auto'>; type: Exclude<TcChartType, 'auto'>
  slots: TcSlot[]; labels: string[]; long: string[]; partialIdx: number; clippedIdx: number; /** the last point, when the range ends inside its week or month (told only on charts with the newer settings) */ clippedEnd: number
  lines: TcLine[]; series: TcSeries[]; cmps: TcComparison[]
  split: SplitPlan['kind']; noun: string; plural: string
  multiples: boolean; manyLines: boolean; lineCount: number
  small: { key: string; name: string; color: string; totalText: string; change: TcChange | null }[] | null
  indexBase?: { i: number; label: string; word: string }
  kpiName?: string                  // charts with `measures`: which one the big number is
  measureText?: string              // charts with `measures`: their names
  headline: { value: number | null; n: number; pair?: TcPair; known?: boolean[]; pairOn?: (known: boolean[]) => TcPair; cmp: { kind: 'prev' | 'lastYear'; phrase: string; value: number | null; change: TcChange }[] } | null
  kpi: TcKpi | null
  basedOn: { n: number; tables: number; from: number; to: number } | null
  based: string
  legend: { multi: boolean; caption: string; rows: TcLegendRow[]; key: TcLegendKey[] } | null
  view: { focus: string; focusOnly: boolean; hidden: string[] }
  visible: string[]                 // keys of the lines drawn (not hidden)
  focusState: { text: string; showAll: boolean } | null
  axes: { left: TcAxis; right: TcAxis } | null   // two scales (charts with `measures`); null = one
  sentence: string                  // the line under the title: the author's own, or the generated summary
  yTicks: number[]; yMax: number; yMin: number   // yMin < 0 only when something drawn is negative (refunds)
  /** Per comparison: true when the 50,000-row cap cut rows the comparison needs (its change is not shown). */
  cmpCut: boolean[]
  /** The row limit cut the table here: nothing before it was read. */
  cutT: number
  /** Everything in the chart for each period (also what has no line), in the big number's measure. */
  whole: (number | null)[]; wholeSoFar?: TcPair | null
  /** “Other”: how many lines are in it, and whether they are drawn on their own now. */
  other: { open: boolean; n: number } | null
  /** One sentence written from the numbers (autoSummary), or ''. */
  auto: string
  targets: TcTargetLine[]
  /** The two lines with the space between them shaded (their keys), and which of them is good on top. */
  gap: { a: string; b: string; good: 'aAbove' | 'bAbove' } | null
  pending: { label: string; note: string }[]   // sources that aren't connected yet (greyed in the legend)
  notes: string[]                   // general notes under the chart (small charts, share, index, show-as, split)
  leftOut: string[]                 // tables left out, data notes, truncation, unreadable values (the "data-chart-leftout" list)
  info: string[]                    // for the settings panel: rows in range, unreadable dates, each-row-as-1…
  partialNote: string; clippedNote: string; thisLabel: string; viewerNote: string
  summary: { text: string; parts: (string | TcSummaryPart)[] }
  compareNote: string[]
  table: TcTable | null
  controls: TcControls
  sourceStats: TcSourceStat[]
  format: (v: number | null | undefined) => string
  axis: (v: number) => string
  ms: number
}

function emptyModel(c: TcFull, design: TcFull, r: TcRangeInfo, period: TcPeriod, base: TcUnit): ChartModel {
  return {
    state: 'ready', message: '', cfg: c, design, range: r, period, cats: period === 'weekday' || period === 'hourOfDay', measure: c.measure, base, unit: base, integer: !!base.integer,
    showAs: 'amount', showAsNote: '', chartType: 'line', type: 'line', slots: [], labels: [], long: [], partialIdx: -1, clippedIdx: -1, clippedEnd: -1, lines: [], series: [], cmps: [],
    split: 'none', noun: 'line', plural: 'Lines', multiples: false, manyLines: false, lineCount: 0, small: null, headline: null, kpi: null, basedOn: null, based: 'Times in studio time',
    legend: null, view: { focus: '', focusOnly: false, hidden: [] }, visible: [], focusState: null, axes: null, sentence: '', yTicks: [0], yMax: 0, yMin: 0, cmpCut: [], cutT: -Infinity, whole: [], other: null, auto: '', targets: [], gap: null, pending: [], notes: [], leftOut: [], info: [],
    partialNote: '', clippedNote: '', thisLabel: '', viewerNote: '', summary: { text: '', parts: [] }, compareNote: [], table: null,
    controls: { period: null, compare: null, diff: null, order: 'fixed', lines: false, plural: 'Lines', focusOnlyButton: false, tableButton: false }, sourceStats: [],
    format: (v) => fmtVal(v ?? null, base), axis: (v) => fmtAxis(v, base), ms: 0,
  }
}
/** What the rows behind a line have in common, for a page that lists them: only when it is one value of one column, the same in every table. */
export function lineFilter(cfg: TimeChartConfig, fm: FieldMap, line: Pick<TcLine, 'drill' | 'blank'> | undefined): { field: string; op: 'eq'; value: string } | undefined {
  const c = tcConfig(cfg), by = c.splitBy, v = line?.drill
  if (!v?.trim() || line?.blank || by === 'none' || (by === 'department' && v === 'No department')) return undefined
  if (by.startsWith('field:')) return { field: by.slice(6), op: 'eq', value: v }
  const found = new Set(c.sources.map((s) => {
    const tm = findTable(fm, s)
    if (by === 'department') return tm?.deptField ? JSON.stringify([tm.deptField, v]) : ''
    // a matched choice: the table's own word for it, when there is just one
    const cell = tm ? cellOf(tm, by) : undefined, raw = cell?.how === 'field' ? Object.keys(cell.values ?? {}).filter((k) => cell.values![k] === v) : []
    return raw.length === 1 && raw[0].trim() ? JSON.stringify([cell!.field, raw[0]]) : ''
  }))
  const one = found.size === 1 ? [...found][0] : ''
  if (!one) return undefined
  const [field, value] = JSON.parse(one) as [string, string]
  return { field, op: 'eq', value }
}
/** What someone chose, without the choices the design no longer offers. */
export function allowedView(d: Pick<TcFull, 'viewerPeriod' | 'viewerCompare' | 'viewerLines'>, view: ViewerState | undefined): ViewerState | undefined {
  if (!view) return view
  const v = { ...view }
  if (!d.viewerPeriod) delete v.period
  if (!d.viewerCompare) { delete v.compare; delete v.diff }
  if (!d.viewerLines) { delete v.hidden; delete v.order; delete v.openOther }
  return v
}
/** The design with the staff quick controls on top. */
function withView(d: TcFull, view?: ViewerState): TcFull {
  const c = { ...d }
  if (view?.period) { c.period = view.period; c.periodAuto = false }
  if (view?.compare) c.compare = view.compare
  const plain: TcShowAs = isDiff(d.showAs) ? 'amount' : d.showAs
  if (view?.diff !== undefined) c.showAs = view.diff ? (isDiff(d.showAs) ? d.showAs : 'difference') : plain
  if (view?.compare && isDiff(c.showAs) && view.compare !== 'prev' && view.compare !== 'lastYear') c.showAs = plain   // switched off on the page: nothing to explain
  if (c.chartType === 'stacked' && c.compare !== 'none') c.chartType = 'auto'
  return c
}

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
/** The whole chart, as plain data: everything the block draws. */
export function buildChart(given: TcInput): ChartModel {
  const t0 = clock(), design = tcConfig(given.cfg), input = { ...given, view: allowedView(design, given.view) }
  const { model, ctx, plan } = design.measures ? buildMeasures(input, design) : buildCore(input, design)
  shortNames(model, input.shortNames)
  differences(model)
  decorate(model, ctx, plan, input)
  model.ms = clock() - t0
  return model
}
interface Core { model: ChartModel; ctx: Ctx; plan: Plan }
const sameValue = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const valueIn = <T>(map: Record<string, T> | undefined, name: string): T | undefined => { if (!map) return undefined; const k = Object.hasOwn(map, name) ? name : Object.keys(map).find((x) => sameValue(x, name)); return k === undefined ? undefined : map[k] }
const isShared = (c: TcFull, name: string) => !!c.splitExclude?.some((v) => sameValue(v, name))
/** Which values get a line of their own: the biggest ones, with the rest in “Other” (unless it is opened), and one line for what isn't a department. */
function groupLines(list: { name: string; color: string; size: number }[], c: TcFull, open: boolean): { groups: LineGroup[]; other: ChartModel['other'] } {
  const max = c.maxGroups ?? MAX_GROUPS, shared = list.filter((x) => isShared(c, x.name)), mine = list.filter((x) => !shared.includes(x))
  const one = (x: { name: string; color: string }): LineGroup => ({ name: x.name, color: x.color, of: [x.name] })
  let groups = mine.map(one), other: ChartModel['other'] = null
  if (mine.length > max) {
    const ord = [...mine].sort((a, b) => b.size - a.size), rest = ord.slice(max - 1)
    other = { open, n: rest.length }
    groups = [...ord.slice(0, max - 1).map(one), ...(open ? rest.map((x) => ({ ...one(x), fromOther: true })) : [{ name: 'Other', color: OTHER_COLOR, of: rest.map((x) => x.name), other: true }])]
  }
  if (shared.length) groups.push({ name: SHARED_NAME, color: OTHER_COLOR, of: shared.map((x) => x.name), shared: true })
  return { groups, other }
}
/** The app's own colours for departments, and no two lines alike as long as there are colours left. */
function lineColours(groups: { name: string; color: string; shared?: boolean; other?: boolean }[], colours: Record<string, string> | undefined, check: boolean) {
  const own = new Set<object>(), key = (x: string) => x.toLowerCase(), plain = groups.filter((g) => !g.shared && !g.other)
  for (const g of plain) { const x = valueIn(colours, g.name); if (x && HEX_RE.test(x)) { g.color = x; own.add(g) } }
  if (!check && !own.size && new Set(plain.map((g) => key(g.color))).size === plain.length) return
  const taken = new Set(plain.filter((g) => own.has(g)).map((g) => key(g.color)))
  for (const g of plain) {
    if (own.has(g)) continue
    if (g.name !== 'Other' && taken.has(key(g.color))) g.color = LINE_COLORS.find((p) => !groups.some((x) => key(x.color) === p) && !taken.has(p)) ?? g.color
    taken.add(key(g.color))
  }
}
/** Short names for the lines of a split. The value itself stays with the line, for its rows. */
function shortNames(model: ChartModel, more?: Record<string, string>) {
  const list = model.design.labels
  if (model.split === 'none' || (!list && !more)) return
  const used = new Set(model.lines.map((L) => L.name))
  let any = false
  for (const L of model.lines) {
    if (L.isTotal || L.shared || L.other) continue
    const t = (valueIn(list, L.name) ?? valueIn(more, L.name))?.trim()
    if (!t || t === L.name || used.has(t)) continue   // two lines never have the same name
    used.add(t); L.raw = L.name; L.name = L.label = t; any = true
  }
  if (any) fillSeries(model)
}
/** A difference stops where a tile's change does (deltaWindows): at the last finished day, with as many days on both sides. */
export function finishedRange(r: TcRangeInfo, shift: TcShift): TcRangeInfo {
  const today = sod(r.now), end = Math.min(r.end, today)
  if (r.error || r.end <= today) return r
  if (end <= r.start) return { ...r, cut: r.start, now: r.start }
  const M = shiftFn(shift), last = addDays(end, -1)
  let cut = end
  if (shift.months && r.start < last && new Date(M(last)).getDate() !== new Date(last).getDate()) { const o = new Date(M(last)); cut = addDays(r.start, Math.round((new Date(o.getFullYear(), o.getMonth(), 1).getTime() - M(r.start)) / DAY)) }
  return { ...r, cut, now: cut }
}
/** The numbers of a chart of one measure: its lines, comparisons and headline (decorate adds everything around them). */
function buildCore(input: TcInput, design: TcFull): Core {
  const c = withView(design, input.view), now = ms(input.now)
  const ctx = makeCtx(input, c), fm = ctx.fm
  const why = showAsReason(c), showAs: TcShowAs = why ? 'amount' : c.showAs, diff = isDiff(showAs)
  const r0 = rangeOf(c, now), period = effectivePeriod(c, r0), cats = period === 'weekday' || period === 'hourOfDay'
  const r = diff ? finishedRange(r0, c.compare === 'prev' ? r0.prev : period === 'month' || period === 'quarter' || period === 'year' ? { months: 12 } : { days: 364 }) : r0, days = r !== r0   // days = whole days only
  const meas = c.measure, base = input.unit ?? unitOf(meas, fm), plan = planTables(ctx, period)
  const model = emptyModel(c, design, r, period, base)
  const finish = (): Core => ({ model, ctx, plan })
  if (!ctx.srcs.length) { model.state = 'needs-setup'; model.message = 'Pick at least one table in “Tables in this chart”.'; return finish() }
  if (r.error) { model.state = 'empty'; model.message = r.error; return finish() }
  if (!plan.use.length) { model.state = 'needs-setup'; model.message = 'None of the chosen tables can be used for this chart (see the notes below).'; return finish() }
  if (days && r.cut <= r.start) { model.state = 'empty'; model.message = 'No day in this time range has finished yet, so there is no difference to show.'; return finish() }
  // (on the 29th-31st the comparison can stop earlier than yesterday: the days after that are over all the same, they only have no matching day)
  const today = sod(now)
  let slots = slotsOf(r, period, c.weekStart).map((s) => (days && s.future && s.a < today ? { ...s, future: false, cut: Math.min(s.b, today), partial: s.b > today } : s))
  if (slots.length > 90) { model.state = 'too-many'; model.count = slots.length; model.message = `Too many points to draw (${slots.length}). Choose a longer step in “Show it by”, or a shorter “Time range”.`; return finish() }
  let hidden = '', hiddenStart: number | null = null
  if (!cats && c.partial === 'hide') { const p = slots.find((s) => s.partial); if (p && slots.length > 1) { hidden = partialText(p, period, r.now, days); hiddenStart = p.a; slots = slots.filter((s) => !s.partial) } }
  const endT = hiddenStart ?? r.cut   // the big number, "Based on" and the comparison ranges stop where the chart stops
  const W = slots.length
  const use = plan.use.filter((s) => s.rows), res = use.map((s) => resolve(ctx, s) as Resolved)
  const sp = splitPlan(ctx, plan.splitNote ? { ...c, splitBy: 'none' } : c, use, res)
  const cmps = comparisons(c, r, period, endT)
  // a table cut by the row cap (newest rows kept) has nothing before its oldest kept row: a comparison that reaches back past
  // it would compare with a partial period, so its change is not shown and its points before then are left out
  let cutT = -Infinity, cutName = '', cutRows = 0
  res.forEach((R, ri) => { const t0 = input.oldest?.[use[ri].src.id] ?? R.t[0]; if (use[ri].truncated && R.n > 0 && t0 > cutT) { cutT = t0; cutName = use[ri].name; cutRows = use[ri].rows?.length ?? 0 } })
  const cmpCut = cmps.map((x) => cutT > x.range.a)
  model.cmpCut = cmpCut; model.cutT = cutT
  const curWins: Win[] | null = cats ? null : slots.map((s) => (s.future ? null : { a: s.a, b: s.cut }))
  for (const x of cmps) {
    const M = shiftFn(x.shift)
    x.wins = cats ? null : slots.map((s) => { const a = M(s.a), b = M(s.future ? s.b : s.cut); return b > a ? { a, b: diff && period === 'day' && !c.cumulative && x.shift.months ? Math.min(b, addDays(a, 1)) : b } : null })   // a difference by day is one day against one day, also at the end of a shorter month
    x.cutText = cutText(x, r.now, days)
  }
  const pos = new Int16Array(24).fill(-1)
  if (cats) slots.forEach((s, i) => { pos[s.cat] = i })
  const field = meas.agg === 'count' ? undefined : meas.common
  const valsOf = (R: Resolved) => (field ? R.vals.get(field) ?? null : null)
  // a row mask per table: the department filter (mixed tables only), and for an average the rows whose value can be read
  const masks = new Map<Resolved, Uint8Array | null>()
  res.forEach((R, ri) => {
    const okv = meas.agg === 'avg' && field && R.unread.get(field) ? R.ok.get(field) ?? null : null, dm = R.mixed ? deptMask(ctx, use[ri]) : null
    if (!okv && !dm) { masks.set(R, null); return }
    const M = new Uint8Array(R.n)
    for (let j = 0; j < R.n; j++) M[j] = (!okv || okv[j]) && (!dm || dm[R.dept[j]]) ? 1 : 0
    masks.set(R, M)
  })
  const agg = (wins: Win[] | Win) => {
    const N = new Float64Array(sp.nRaw * W), S = new Float64Array(sp.nRaw * W)
    for (const R of res) { const of = sp.of(R), M = masks.get(R) ?? null; if (cats) aggCat(R, wins as Win, of, valsOf(R), N, S, period, pos, W, M); else aggTime(R, wins as Win[], of, valsOf(R), N, S, M) }
    return { N, S }
  }
  const cur = agg(cats ? { a: r.start, b: r.cut } : (curWins as Win[]))
  const cmpAgg = cmps.map((x) => agg(cats ? x.range : (x.wins as Win[])))
  // the same points last year, for the change shown at each point (whole periods; not drawn)
  const ly = c.pointDelta?.against === 'samePointLastYear' && !cats ? comparisons({ ...c, compare: 'lastYear' }, r, period, endT)[0] : undefined
  const lyWins: Win[] | null = ly ? slots.map((s) => { const M = shiftFn(ly.shift), a = M(s.a), b = M(s.b); return b > a && a >= cutT ? { a, b } : null }) : null
  const lyAgg = lyWins ? agg(lyWins) : null
  const val = (n: number, s: number): number | null => (meas.agg === 'count' ? n : meas.agg === 'sum' ? s : n ? s / n : null)
  const cum = c.cumulative && !cats
  // a rolling average: whole periods only, the ones before the range included, so its first point is as good as its last
  const rollN = input.smooth && input.smooth > 1 && !cats && !cum && c.showAs === 'amount' ? input.smooth : 0
  const rollWins: Win[] = !rollN ? [] : [
    ...Array.from({ length: rollN - 1 }, (_, i) => { const a = stepP(slots[0].start, period, i + 1 - rollN); return { a, b: stepP(a, period) } }),
    ...slots.map((s) => (s.partial || s.future || s.end > r.end ? null : { a: s.start, b: s.end })),
  ]
  const rollAgg = rollN ? (() => {
    const K = rollWins.length, N = new Float64Array(sp.nRaw * K), S = new Float64Array(sp.nRaw * K)
    for (const R of res) aggTime(R, rollWins, sp.of(R), valsOf(R), N, S, masks.get(R) ?? null)
    return { N, S }
  })() : null
  // nothing is averaged over time before the tables begin: those days are not zeros, they are unknown
  const began = rollN ? Math.max(cutT, Math.min(Infinity, ...res.map((R, ri) => input.oldest?.[use[ri].src.id] ?? (R.n ? R.t[0] : Infinity)))) : 0
  const rolling = (raw: number[]) => slots.map((_, w): number | null => {
    const K = rollWins.length, last = w + rollN - 1, first = rollWins[w]
    if (!rollWins[last] || !first || first.b <= began) return null
    let n = 0, s = 0, k = 0
    for (let i = w; i <= last; i++) { let pn = 0; for (const g of raw) { pn += rollAgg!.N[g * K + i]; s += rollAgg!.S[g * K + i] } n += pn; if (c.zeros || pn) k++ }
    return meas.agg === 'avg' ? (n ? s / n : null) : k ? (meas.agg === 'count' ? n : s) / k : null
  })
  const fold = (A: { N: Float64Array; S: Float64Array }, raw: number[]) => { const N = new Float64Array(W), S = new Float64Array(W); for (const k of raw) for (let w = 0; w < W; w++) { N[w] += A.N[k * W + w]; S[w] += A.S[k * W + w] } return { N, S } }
  const series = (A: { N: Float64Array; S: Float64Array }, missing: (w: number) => boolean) => {
    const out: (number | null)[] = new Array(W)
    let cn = 0, cs = 0
    for (let w = 0; w < W; w++) {
      if (missing(w)) { out[w] = null; continue }
      const n = A.N[w], s = A.S[w]
      if (cum) { cn += n; cs += s; out[w] = val(cn, cs) }
      else out[w] = n === 0 && (meas.agg === 'avg' || !c.zeros) ? null : val(n, s)
    }
    return out
  }
  const total = (A: { N: Float64Array; S: Float64Array }) => { let n = 0, s = 0; for (let w = 0; w < W; w++) { n += A.N[w]; s += A.S[w] } return val(n, s) }
  // which raw values become lines: present ones (Other only with data); more than 6 → the top 5 + "Other" (grey)
  const rawTot = (k: number) => { let x = 0; for (let w = 0; w < W; w++) x += meas.agg === 'count' ? cur.N[k * W + w] : cur.S[k * W + w]; return x }
  const idx: number[] = [], undrawn: number[] = []
  for (let k = 0; k < sp.nRaw; k++) if (sp.present[k] || (k === sp.otherIfData && rawTot(k) > 0)) idx.push(k)
  const none = (k: number) => [cur, ...cmpAgg].every((A) => { for (let w = 0; w < W; w++) if (meas.agg === 'count' ? A.N[k * W + w] : A.S[k * W + w]) return false; return true })
  // lines split by a field: a value with nothing in this range (or the ranges it is compared with), and rows with no value, get no line
  if (sp.kind === 'field' && !input.allLines && !input.groups) {
    const blank = (k: number) => !sp.names[k].trim(), hideZero = c.legend?.hideZero !== false, hideBlank = c.legend?.hideBlank !== false
    const kept = idx.filter((k) => !(hideZero && none(k)) && !(hideBlank && blank(k) && !isShared(c, sp.names[k])))
    if (kept.length) {
      const lost = idx.find((k) => blank(k) && !kept.includes(k) && !none(k))
      if (lost !== undefined) model.leftOut.push(`Rows with no “${c.splitBy.slice(6)}” (${fmtVal(total(fold(cur, [lost])), base)}) are not drawn.`)
      undrawn.push(...idx.filter((k) => !kept.includes(k)))   // no line of their own, but still part of the total and of 100%
      idx.splice(0, idx.length, ...kept)
    }
  }
  let groups: (Omit<LineGroup, 'of'> & { raw: number[] })[]
  if (input.groups) {
    groups = input.groups.map(({ of, ...g }) => ({ ...g, raw: idx.filter((k) => of.includes(sp.names[k])) }))
    undrawn.push(...idx.filter((k) => !groups.some((g) => g.raw.includes(k))))
  } else if (input.allLines || sp.kind === 'none') groups = idx.map((k) => ({ name: sp.names[k], color: sp.colors[k], raw: [k] }))
  else {
    const g = groupLines(idx.map((k) => ({ name: sp.names[k], color: sp.colors[k], size: rawTot(k) })), c, !!input.view?.openOther), left = [...idx]
    // (a list of choices can have an “Other” of its own beside the one made here, so each value is taken once)
    groups = g.groups.map(({ of, ...x }) => ({ ...x, raw: of.map((n) => left.splice(left.findIndex((k) => sp.names[k] === n), 1)[0]) }))
    model.other = g.other
  }
  // colours go by a value's place among all of them; with some left out, two of the drawn ones could share one
  if (sp.kind !== 'none') lineColours(groups, input.colours, undrawn.length > 0 || !!input.groups)
  // totals over a few other stretches: the period before the unfinished one (up to the same point), and the two a tile compares
  const unfinished = cats || cum || c.cumulative ? undefined : slots.find((s, i) => i > 0 && s.partial && s.start >= r.start && !slots[i - 1].clipped && slots[i - 1].a >= cutT)
  // (whole days, as on a tile: today has only begun, and a date without a time says nothing about when. By the day: up to the same time)
  const byTime = period === 'day' || period === 'hour', upTo = unfinished ? (byTime ? unfinished.cut : Math.min(unfinished.cut, sod(now))) : 0
  const before = unfinished ? stepP(unfinished.start, period, -1) : 0, n0 = unfinished ? Math.min(Math.round((upTo - unfinished.start) / DAY), Math.round((unfinished.start - before) / DAY)) : 0   // a shorter month before: as many days on both sides
  const until = unfinished && !byTime ? addDays(unfinished.start, n0) : upTo
  const same0 = unfinished && until > unfinished.start && !(byTime && res.some((R) => R.dateOnly)) ? { a: before, b: period === 'day' ? addDays(until, -1) : period === 'hour' ? before + (until - unfinished.start) : addDays(before, n0) } : null
  const extraWins: Win[] = [same0, ...(input.tile && input.tile.prev.start >= cutT ? [input.tile.cur, input.tile.prev].map((x) => ({ a: x.start, b: x.end })) : [null, null]), same0 ? { a: unfinished!.start, b: until } : null, ...(diff && !cats && cmps[0] ? [{ a: r.start, b: endT }, cmps[0].range] : [null, null])], E = extraWins.length
  const extra = extraWins.some(Boolean) ? (() => { const N = new Float64Array(sp.nRaw * E), S = new Float64Array(sp.nRaw * E); for (const R of res) aggTime(R, extraWins, sp.of(R), valsOf(R), N, S, masks.get(R) ?? null); return { N, S } })() : null
  const extraAt = (raw: number[], w: number) => { if (!extra || !extraWins[w]) return null; let n = 0, s = 0; for (const k of raw) { n += extra.N[k * E + w]; s += extra.S[k * E + w] } return val(n, s) }
  // for a difference: which points have something to compare with. Before a table begins there is no 0 to take away, only nothing known
  // (a table without the number says nothing about when that number begins)
  const has = (R: Resolved) => { const ok = field ? R.ok.get(field) : undefined; return !field || !!ok?.some((x) => x) }
  const firsts = res.map((R, ri) => (has(R) ? sod(input.began?.[use[ri].src.id] ?? input.oldest?.[use[ri].src.id] ?? (R.n ? R.t[0] : Infinity)) : Infinity))
  const knownFor = (raw: number[]): boolean[] => {
    const mine = sp.kind === 'dept' ? firsts.filter((_, ri) => tableDepts(ctx, use[ri], res[ri]).some((k) => raw.includes(k))) : []
    const from = Math.min(Infinity, ...(mine.length ? mine : firsts)), x = cmps[0]
    if (cats) return slots.map(() => !cmpCut[0] && x.range.a >= from)
    return slots.map((s, w) => { const win = (x.wins as Win[])[w]; return !s.future && !!win && win.a >= from && win.a >= cutT })
  }
  type NS = { N: Float64Array; S: Float64Array }
  // … and with “Days with nothing count as zero” off (or for an average) a period without rows is not 0 either
  const knownIn = (raw: number[], A: NS, B: NS) => knownFor(raw).map((k, w) => k && ((c.zeros && meas.agg !== 'avg') || (A.N[w] > 0 && B.N[w] > 0)))
  const pairOf = (A: { N: Float64Array; S: Float64Array }, known: boolean[]) => { let n = 0, s = 0; for (let w = 0; w < W; w++) if (known[w]) { n += A.N[w]; s += A.S[w] } return known.some(Boolean) ? val(n, s) : null }
  // days without a matching one (the 31st against a shorter month) are gaps, but the total still compares the whole of both, as a tile does
  const allOf = (known: boolean[]) => !cats && known.some(Boolean) && known.every((k, w) => k || slots[w].future || !(cmps[0].wins as Win[])[w])
  const mkLine = (g: Omit<LineGroup, 'of'> & { raw: number[] }, key: string, isTotal = false): TcLine => {
    const LA = fold(cur, g.raw), CA = cmpAgg.map((A) => fold(A, g.raw)), known = diff ? knownIn(g.raw, LA, CA[0]) : undefined, pairOn = (k: boolean[]) => (allOf(k) ? { cur: extraAt(g.raw, 4), prev: extraAt(g.raw, 5) } : { cur: pairOf(LA, k), prev: pairOf(CA[0], k) })
    const cv = series(LA, (w) => !cats && (slots[w].future || (cum && !!known && !known[w])))
    const cm = CA.map((A, ci) => series(A, (w) => (known ? !known[w] : cats ? cmpCut[ci] : !(cmps[ci].wins as Win[])[w] || (cmpCut[ci] && (cmps[ci].wins as Win[])[w]!.a < cutT))))
    return { key, id: key, name: g.name, label: g.name, color: g.color, kind: isTotal ? 'total' : 'current', isTotal, style: 'solid', cur: cv, values: cv, cmp: cm, rawCur: cv, rawCmp: cm, total: total(LA), cmpTotals: CA.map((A, ci) => (cmpCut[ci] ? null : total(A))),
      ...(known ? { known, pair: pairOn(known), pairOn } : {}),
      ...(lyAgg && lyWins ? { ref: series(fold(lyAgg, g.raw), (w) => !lyWins[w]) } : {}), ...(rollN ? { roll: rolling(g.raw) } : {}), ...(g.shared ? { shared: true } : {}), ...(g.other ? { other: true } : {}), ...(g.fromOther ? { fromOther: true } : {}), ...(unfinished ? { soFar: same0 ? { cur: extraAt(g.raw, 3), prev: extraAt(g.raw, 0) } : null } : {}), ...(extraWins[1] ? { tile: { cur: extraAt(g.raw, 1), prev: extraAt(g.raw, 2) } } : {}),
      ...(sp.kind === 'none' || isTotal || g.name === 'Other' || g.shared ? {} : { drill: g.name, ...(g.raw.length === 1 && !sp.names[g.raw[0]]?.trim() ? { blank: true } : {}) }) }
  }
  groups.forEach((g, gi) => model.lines.push(mkLine(g, String(gi))))
  const everything = input.groups ? [...new Set([...groups.flatMap((g) => g.raw), ...undrawn])] : [...idx, ...undrawn], wholeLine = mkLine({ name: '', color: '', raw: everything }, 'whole')
  model.whole = wholeLine.rawCur; model.wholeSoFar = wholeLine.soFar
  if (groups.length === 1 && sp.kind === 'none') model.lines[0].label = 'This period'
  model.showAs = showAs; model.showAsNote = why
  if (c.totalLine && (groups.length > 1 || undrawn.some((k) => !!input.groups || !none(k))) && showAs !== 'share') model.lines.push(mkLine({ name: sp.kind === 'dept' ? 'All departments' : sp.kind === 'choice' ? `All ${sp.noun}s` : 'All', color: TOTAL_COLOR, raw: everything }, 'total', true))
  model.split = sp.kind; model.noun = sp.kind === 'dept' ? 'department' : sp.noun
  model.plural = sp.kind === 'dept' ? 'Departments' : sp.kind === 'choice' ? cap(sp.noun) + 's' : 'Lines'
  // the year goes on every label when the range crosses a year; only on the first label when just that (cut-short) first period starts in the year before
  const lastY = new Date(r.cut - 1).getFullYear(), cross = new Date(r.start).getFullYear() !== lastY, firstCross = !cats && W > 0 && new Date(slots[0].start).getFullYear() !== lastY
  const labelsOf = slots.map((s, i) => slotLabel(s, period, cross || (i === 0 && firstCross)))
  // a first period that starts before the range (w/c 28 Sep when the range starts on 1 Oct) only has part of its days
  const clippedIdx = !cats && W > 1 && slots[0].start < r.start ? 0 : -1
  if (showAs === 'share') {
    const parts = model.lines.filter((L) => !L.isTotal), whole = undrawn.length ? [...parts, mkLine({ name: '', color: '', raw: undrawn }, 'undrawn')] : parts
    const den = (get: (L: TcLine) => (number | null)[]) => { const d = new Array<number>(W).fill(0); whole.forEach((L) => get(L).forEach((v, w) => { if (v != null) d[w] += v })); return d }
    const dc = den((L) => L.rawCur), dcs = cmps.map((_, ci) => den((L) => L.rawCmp[ci])), sumT = whole.reduce((a, L) => a + (L.total ?? 0), 0)
    const dr = lyAgg ? den((L) => L.ref ?? []) : []
    const sumC = cmps.map((_, ci) => whole.reduce((a, L) => a + (L.cmpTotals[ci] ?? 0), 0))
    for (const L of parts) {
      L.cur = L.rawCur.map((v, w) => (v == null || !dc[w] ? null : (v / dc[w]) * 100))
      L.cmp = L.rawCmp.map((a, ci) => a.map((v, w) => (v == null || !dcs[ci][w] ? null : (v / dcs[ci][w]) * 100)))
      L.share = sumT ? ((L.total ?? 0) / sumT) * 100 : null
      L.cmpShares = sumC.map((s, ci) => (s ? ((L.cmpTotals[ci] ?? 0) / s) * 100 : null))
      if (L.ref) L.ref = L.ref.map((v, w) => (v == null || !dr[w] ? null : (v / dr[w]) * 100))
      L.values = L.cur
    }
    model.unit = { pct: true }
  } else if (showAs === 'index') {
    // every line is 100 in the same period: the first full one (a first period cut short by the range start is not a fair base)
    const b0 = clippedIdx === 0 ? 1 : 0, bLabel = labelsOf[b0] || 'the first period', bWord = `the first ${b0 ? 'full ' : ''}${PERIOD_WORD[period]}`
    const ix = (a: (number | null)[], L?: TcLine) => {
      const b = a[b0]
      if (b == null || !(b > 0)) { if (L) L.indexNote = `${sp.kind === 'none' ? 'This chart' : L.name} has nothing in ${bLabel} (${bWord}), so there is nothing to index from.`; return a.map(() => null) }
      return a.map((v, w) => (v == null || w < b0 ? null : (v / b) * 100))
    }
    for (const L of model.lines) { L.cur = ix(L.rawCur, L); L.cmp = L.rawCmp.map((a) => ix(a)); L.values = L.cur }
    model.unit = { index: true }; model.indexBase = { i: b0, label: bLabel, word: bWord }
  }
  if (showAs === 'differencePct') model.unit = { pct: true }
  model.integer = (inAmounts(showAs) && !!base.integer) || showAs === 'differencePct'
  // headline number: everything in the chart over the whole range vs the comparison range (cut like-for-like)
  const one = () => 0
  const head = (win: { a: number; b: number }) => { const N = new Float64Array(1), S = new Float64Array(1); for (const R of res) aggTime(R, [win], one, valsOf(R), N, S, masks.get(R) ?? null); return { n: N[0], v: val(N[0], S[0]) } }
  const hc = head({ a: r.start, b: endT })
  model.headline = { value: hc.v, n: hc.n, ...(wholeLine.pair ? { pair: wholeLine.pair, known: wholeLine.known, pairOn: wholeLine.pairOn } : {}), cmp: cmps.map((x, ci) => { const h = head(x.range); return cmpCut[ci] ? { kind: x.kind, phrase: x.phrase, value: null, change: { text: '', dir: 0 } } : { kind: x.kind, phrase: x.phrase, value: h.v, change: fmtChange(hc.v, h.v, base) } }) }
  model.basedOn = { n: hc.n, tables: use.length, from: r.start, to: endT - 1 }
  if (!hc.n) { model.state = 'empty'; model.message = 'No sales in this time range in the chosen tables yet.' }
  let type: TcChartType = c.chartType
  const hasTotal = model.lines.some((L) => L.isTotal)
  // bars only for one line with no comparison over a few periods (and for days of the week / times of day)
  if (type === 'auto') type = cats ? 'bars' : W <= 12 && !hasTotal && groups.length <= 1 && !cmps.length ? 'bars' : 'line'
  if (type === 'stacked' && (cmps.length || showAs === 'index' || meas.agg === 'avg')) type = 'line'   // a comparison, an index or an average can't be stacked
  if (type === 'stacked' && groups.length === 1) type = 'bars'
  model.type = model.chartType = type
  // overlapping by default; small charts when asked (or "Automatic" with more lines than "Most lines")
  // (opening “Other” doesn't change that, and a comparison drawn for one line only isn't counted for every line)
  const nL = groups.length, nD = groups.filter((g) => !g.shared && !g.fromOther).length + (model.other?.open ? 1 : 0), limit = c.maxLines, count = nD * (1 + (diff ? 0 : cmps.length))
  model.lineCount = count
  model.multiples = (type === 'line' || type === 'bars') && nL > 1 && (c.lines === 'small' || (c.lines === 'auto' && (c.compareFocusOnly ? nD : count) > limit))
  model.manyLines = (type === 'line' || type === 'bars') && !model.multiples && nL > 1 && cmps.length > 0 && !diff && count > limit
  model.slots = slots; model.cmps = cmps; model.labels = labelsOf
  model.long = slots.map((s) => slotLong(s, period))
  model.partialIdx = cats ? -1 : slots.findIndex((s) => s.partial)
  model.clippedIdx = clippedIdx
  if (!input.oldest) model.leftOut.push(...dataNotes(ctx, use, res, r, cmps, endT))
  cmps.forEach((x, ci) => { if (cmpCut[ci]) model.leftOut.push(`Not enough rows were read to compare with ${x.phrase}: only the newest ${fmtInt(cutRows)} rows of ${cutName} were read, so its change is not shown and its points from before ${dmy(cutT, true)} are left out.`) })
  if (type === 'stacked' && model.lines.some((L) => L.cur.some((v) => v != null && v < 0))) model.notes.push('Negative amounts (refunds) are not drawn in stacked bars; choose “Table” to see them.')
  model.clippedNote = clippedIdx === 0 ? `The first point covers ${fmtSpan(slots[0].a, slots[0].b - 1)} only` : ''
  model.partialNote = hidden ? `${cap(hidden)} is left out until it's finished`
    : model.partialIdx >= 0 ? `${model.partialIdx === W - 1 ? 'Last point' : 'The ' + labelsOf[model.partialIdx] + ' point'} is ${partialText(slots[model.partialIdx], period, r.now, days)}` : ''
  model.thisLabel = thisLabel(r, now)
  fillSeries(model)
  return finish()
}
/** Everything drawn, as a flat list. */
function fillSeries(model: ChartModel) {
  model.series = []
  for (const L of model.lines) {
    model.series.push({ id: L.key, lineKey: L.key, name: L.name, color: L.color, kind: L.isTotal ? 'total' : 'current', style: 'solid', values: L.cur })
    drawnCmps(model).forEach((x, ci) => model.series.push({ id: `${L.key}:${x.kind}`, lineKey: L.key, name: `${L.name} · ${x.legend}`, color: L.color, kind: 'comparison', compare: x.kind, style: x.style, values: L.cmp[ci] }))
  }
}

// ======================================== charts with `measures`: one or more numbers, each with its own unit ========================================
const M_KEY = 'tc_measure'
/** What a measure is called. */
export function measureLabel(m: TcMeasureItem, fm?: FieldMap): string {
  if (m.placeholder) return m.placeholder.label
  if (m.label) return m.label
  if (m.expr !== undefined) return m.expr.trim() || 'Empty formula'
  if (m.agg === 'count') return 'Number of rows'
  const what = m.field ?? (fm && commonOf(fm, m.common)?.label) ?? m.common ?? 'No column chosen'
  return m.agg === 'avg' ? `Average ${what}` : what
}
/** How a measure's values are written; `code` = the currency of its rows, when it reads one. */
function measureUnit(m: TcMeasureItem, fm: FieldMap, code?: string): TcUnit {
  if (!m.format && m.common && m.agg !== 'count') return unitOf({ agg: m.agg, common: m.common }, fm)
  const kind = m.format ?? 'number', dec = m.decimals ?? (m.agg === 'count' ? 0 : undefined)
  const sign = kind !== 'currency' ? undefined : currencySign(readsCurrency(m) ? code : m.currency) ?? (code ? code + ' ' : m.common && readsCurrency(m) ? '€' : undefined)
  return { fmt: { kind, ...(sign ? { sign } : {}), ...(dec !== undefined ? { dec } : {}) }, ...(m.agg === 'avg' ? { avg: true } : {}), ...(dec === 0 && kind === 'number' ? { integer: true } : {}) }
}
const unitKey = (u: TcUnit) => (u.fmt ? `${u.fmt.kind === 'compact' ? 'number' : u.fmt.kind}:${u.fmt.sign ?? ''}` : u.money ? 'currency:€' : 'number:')
/** The field map with this one measure in it, and an entry for every table of the chart (matched in the app or not). */
function measureMap(fm: FieldMap, sources: TcSource[], m: TcMeasureItem, names?: TcInput['names']): FieldMap {
  const tables = new Map<string, TcTableMap>()
  for (const s of sources) {
    const tm = findTable(fm, s), title = tm?.title ?? names?.[s.id] ?? tm?.name ?? s.tableId
    const cell: TcCell = m.field ? { how: 'field', field: m.field, column: true } : { ...(cellOf(tm, m.common) ?? { how: 'none' }) }
    tables.set(tableKey(s), { ...(tm ?? { tableId: s.tableId, ...(s.connectionId ? { connectionId: s.connectionId } : {}), name: title, color: ONE_COLOR }), title, cells: { ...tm?.cells, [M_KEY]: cell } })
  }
  return { common: [...fm.common, { key: M_KEY, label: measureLabel(m, fm), kind: 'number' }], tables: [...tables.values()] }
}
/** A table's rows by the currency they are in (`blank` = what a row that names none is in: matched money has always been euros), kept with the rows so they are sorted out once. */
const byCurrency = new WeakMap<NcRecord[], Map<string, Map<string, NcRecord[]>>>()
function currencyRows(rows: NcRecord[], field: string, blank = ''): Map<string, NcRecord[]> {
  let f = byCurrency.get(rows)
  if (!f) byCurrency.set(rows, (f = new Map()))
  const key = JSON.stringify([field, blank])
  let out = f.get(key)
  if (!out) {
    f.set(key, (out = new Map()))
    for (const r of rows) { const v = r[field], k = currencyCode(v) ?? ((v == null ? '' : String(v).trim().toUpperCase()) || blank); const list = out.get(k); if (list) list.push(r); else out.set(k, [r]) }
  }
  return out
}
interface Run { m: TcMeasureItem; code: string; unit: TcUnit; core: Core; said?: string[] }

// ---------- numbers worked out from the others ----------
const plainName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
/** Which number a name in a formula means: its id, or else what it is called. */
export function measureNamed(list: TcMeasureItem[], name: string): TcMeasureItem | undefined {
  return list.find((m) => m.id === name) ?? list.find((m) => m.id.toLowerCase() === name.toLowerCase()) ?? list.find((m) => plainName(measureLabel(m)) === plainName(name))
}
/**
 * The lines of a formula split by a column: the same ones for every number in it. A value is left out only when none of the numbers
 * has anything for it; more than 6 become the 5 biggest and “Other”. `blank` = the rows with no value, when they are left out.
 */
function commonLines(models: ChartModel[], c: TcFull, open: boolean): { groups: LineGroup[]; other: ChartModel['other']; blank?: string } {
  const all = new Map<string, { color: string; size: number; some: boolean }>()
  for (const M of models) for (const L of M.lines) {
    if (L.isTotal) continue
    const x = all.get(L.name) ?? { color: L.color, size: 0, some: false }
    x.size += Math.abs(L.total ?? 0)
    x.some ||= [L.rawCur, ...L.rawCmp].some((a) => a.some((v) => !!v)) || !!L.total
    all.set(L.name, x)
  }
  const names = [...all.keys()], field = models.some((M) => M.split === 'field'), empty = (n: string) => !n.trim()
  let kept = field ? names.filter((n) => (c.legend?.hideZero === false || all.get(n)!.some) && (c.legend?.hideBlank === false || !empty(n) || isShared(c, n))) : names
  if (!kept.length) kept = names
  const blank = names.find((n) => field && empty(n) && !kept.includes(n) && all.get(n)!.some)
  return { ...groupLines(kept.map((n) => ({ name: n, ...all.get(n)! })), c, open), blank }
}
interface ExprPlan { ast: Ast; leaves: TcMeasureItem[]; run: (value: (m: TcMeasureItem) => number | null | undefined) => number | null }
/** A formula made ready: the column numbers it needs (through other formulas too), or why it can't be worked out, in plain words. */
export function exprPlan(m: TcMeasureItem, list: TcMeasureItem[]): ExprPlan | { problem: string } {
  const asts = new Map<string, Ast>(), leaves = new Map<string, TcMeasureItem>()
  const read = (x: TcMeasureItem, path: string[]): string => {
    let ast: Ast
    try { ast = parse(x.expr ?? '') } catch (e) { return (e as Error).message }
    asts.set(x.id, ast)
    for (const n of namesIn(ast)) {
      const t = measureNamed(list, n)
      if (!t) return `There is no number called “${n}”`
      if (path.includes(t.id)) return `“${n}” is worked out from itself`
      if (t.placeholder) return `“${t.placeholder.label}” is not connected yet`
      if (t.expr !== undefined) { const p = read(t, [...path, t.id]); if (p) return p }
      else if (t.agg !== 'count' && !t.field && !t.common) return `“${n}” has no column yet`
      else leaves.set(t.id, t)
    }
    return ''
  }
  const problem = read(m, [m.id])
  if (problem) return { problem }
  if (!leaves.size) return { problem: 'It uses none of the other numbers' }
  const run: ExprPlan['run'] = (value) => {
    const one = (x: TcMeasureItem): number => (x.expr === undefined ? value(x) ?? NaN : evaluate(asts.get(x.id)!, (n) => { const t = measureNamed(list, n); return t && one(t) }))
    try { const v = one(m); return Number.isFinite(v) ? v : null } catch { return null }
  }
  return { ast: asts.get(m.id)!, leaves: [...leaves.values()], run }
}
/** For the settings: what is wrong with a formula, or null when it can be worked out. */
export const exprProblem = (m: TcMeasureItem, list: TcMeasureItem[]): string | null => { const p = exprPlan(m, list); return 'problem' in p ? p.problem : null }
/** The rolling average's name for a chart by day, week…: "7-day average". */
const rollName = (n: number, p: TcPeriod) => `${n}-${PERIOD_WORD[p]} average`
const listOf = (a: string[]) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] ?? '')
/** Every measure worked out on its own (a currency at a time, never added together), then put on one chart. */
function buildMeasures(input: TcInput, design: TcFull): Core {
  const sources = input.sources ?? design.sources, fm = cleanFieldMap(input.fieldMap), items = design.measures!.map((m) => asMoney(m, fm))
  // split by the column its own currency comes from: what happens to such money anyway, a line for each currency
  const shown = items.filter((m) => !m.hidden && !m.placeholder), pending = items.flatMap((m) => (m.placeholder ? [{ label: m.placeholder.label, note: m.placeholder.note ?? 'not connected yet' }] : []))
  const reads = shown.length !== 1 ? [] : shown[0].expr === undefined ? shown.filter(readsCurrency) : ((p) => ('problem' in p ? [] : p.leaves.filter(readsCurrency)))(exprPlan(shown[0], items))
  const byOwn = reads.length > 0 && reads.every((m) => design.splitBy === 'field:' + (m.currencyField ?? 'Currency')), split = design.splitBy !== 'none' && !byOwn
  const names = shown.map((m) => measureLabel(m, fm)), text = listOf(names)
  // an average over 7 days is not what 7 months would show, so it goes with the step the chart was made for
  const viewed = withView(design, input.view), range0 = rangeOf(design, ms(input.now)), ownStep = effectivePeriod(viewed, rangeOf(viewed, ms(input.now))) === effectivePeriod(design, range0)
  const rollOf = (m: TcMeasureItem) => (ownStep && !split && m.smooth ? m.smooth.window : undefined)
  const noShare = showAsReason(viewed, undefined, fm)   // e.g. a share of euros and pounds together
  const run = (m: TcMeasureItem, code: string, rows: TcInput['rows'], oldest?: TcInput['oldest'], smooth = rollOf(m), more: Partial<TcInput> = {}): Run => {
    const unit = measureUnit(m, fm, code)
    const cfg: TcFull = { ...design, measures: undefined, measure: m.agg === 'count' ? { agg: 'count' } : { agg: m.agg, common: M_KEY }, ...(split ? {} : { totalLine: false, splitBy: 'none' }), ...(noShare ? { showAs: 'amount' as const } : {}) }
    return { m, code, unit, core: buildCore({ ...input, cfg, fieldMap: measureMap(fm, sources, m, input.names), rows, unit, oldest, smooth, ...more }, cfg) }
  }
  const oldestOf = (m: TcMeasureItem) => { const whole = makeCtx({ ...input, cfg: design, fieldMap: measureMap(fm, sources, m, input.names) }, design); return Object.fromEntries(whole.srcs.map((s) => [s.src.id, s.rows && resolve(whole, s)?.t[0]])) }
  /** The measure's rows, one group per currency that has any; rows with none given go with the only currency there is. */
  const runsOf = (m: TcMeasureItem): Run[] => {
    const cf = m.currencyField ?? 'Currency'
    if (!readsCurrency(m) || !input.rows) return [run(m, '', input.rows)]
    const parts = new Map(sources.map((s) => { const rows = own(input.rows, s.id); return [s.id, rows && currencyRows(rows, cf, m.field ? '' : 'EUR')] as const }))
    const codes = [...new Set([...parts.values()].flatMap((p) => (p ? [...p.keys()] : [])))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1))
    if (codes.length <= 1) return [run(m, codes[0] ?? '', input.rows)]
    const known = codes.filter(Boolean)
    const oldest = oldestOf(m)
    const all = codes.map((k) => run(m, k, Object.fromEntries(sources.map((s) => { const p = parts.get(s.id); return [s.id, p && (p.get(k) ?? [])] })), oldest))
    // a currency with nothing in these dates gets no line
    const some = all.filter((x) => x.core.model.headline?.value || x.core.model.headline?.cmp.some((h) => h.value) || x.core.model.lines.some((L) => L.rawCur.some((v) => v)))
    if (some.length === 1 && known.length === 1 && some[0].code) return [run(m, known[0], input.rows)]
    // what is said about the table (when it starts, amounts that can't be read) comes from all of its rows, once
    const said = run(m, '', input.rows).core.model.leftOut, out = some.length ? some : [all[0]]
    return out.map((x) => ({ ...x, said }))
  }
  const exprNotes: string[] = []
  /** A formula's line: worked out from each period's totals of the numbers in it, one currency at a time. */
  const formulaRuns = (m: TcMeasureItem): Run[] => {
    const name = measureLabel(m, fm), plan = exprPlan(m, items)
    if ('problem' in plan) { exprNotes.push(`“${name}” can’t be worked out: ${plan.problem}.`); return [] }
    const reader = plan.leaves.find(readsCurrency)
    const make = (code: string, rowsFor: (l: TcMeasureItem) => TcInput['rows'], oldest?: TcInput['oldest'], quiet = false): Run | null => {
      // split into lines: first what each number has for every value, then the same lines for all of them
      const wide = split ? plan.leaves.map((l) => run(l, code, rowsFor(l), oldest, undefined, { allLines: true }).core.model) : [], lines = split ? commonLines(wide, design, !!input.view?.openOther) : undefined
      const parts = plan.leaves.map((l) => run(l, code, rowsFor(l), oldest, rollOf(m), lines ? { groups: lines.groups } : {})), by = new Map(parts.map((p) => [p.m.id, p.core.model]))
      const signs = [...new Set(parts.filter((p) => p.m.format === 'currency').map((p) => p.unit.fmt?.sign?.trim() || 'no currency'))]
      if (signs.length > 1) { if (!quiet) exprNotes.push(`“${name}” is not shown: it mixes ${listOf(signs)}, and different currencies are never put in one number.`); return null }
      const unit = { ...measureUnit(m.format ? m : { ...m, format: plan.ast.t === 'call' && plan.ast.fn === 'pct' ? 'percent' : 'number' }, fm, code || signs[0]), avg: true, ratio: true }
      const base = parts.find((p) => p.core.model.lines.length)?.core ?? parts[0].core
      if (!base.model.lines.length) return { m, code, unit, core: base }
      const b0 = base.model.indexBase?.i ?? 0, index = base.model.showAs === 'index'
      const ix = (a: (number | null)[]) => { const b = a[b0]; return a.map((v, w) => (v == null || !b || b < 0 || w < b0 ? null : (v / b) * 100)) }
      const lineFor = (L0: TcLine): TcLine => {
        const mine = new Map(plan.leaves.map((l) => [l.id, by.get(l.id)?.lines.find((x) => x.key === L0.key)]))
        const at = (get: (L: TcLine) => number | null | undefined) => plan.run((l) => { const L = mine.get(l.id); return L && get(L) })
        const each = (get: (L: TcLine) => (number | null)[] | undefined) => L0.rawCur.map((_, w) => at((L) => get(L)?.[w]))
        // nothing to compare with is a gap, whatever the formula makes of a missing number (coalesce would read it as 0)
        const known = L0.known?.map((_, w) => [...mine.values()].every((L) => !L?.known || L.known[w]))
        const cur = each((L) => L.rawCur), cmp = base.model.cmps.map((_, ci) => each((L) => L.rawCmp[ci]).map((v, w) => (known && !known[w] ? null : v)))
        const { indexNote: _i, share: _s, cmpShares: _c, pair, pairOn: _p, ref, roll, soFar, tile, ...rest } = L0
        return { ...rest, rawCur: cur, rawCmp: cmp, cur: index ? ix(cur) : cur, cmp: index ? cmp.map(ix) : cmp, values: index ? ix(cur) : cur, total: at((x) => x.total), cmpTotals: base.model.cmps.map((_, ci) => at((x) => x.cmpTotals[ci])),
          ...(known ? { known } : {}), ...(pair && known?.some(Boolean) ? { pair: { cur: at((x) => x.pairOn?.(known).cur), prev: at((x) => x.pairOn?.(known).prev) } } : {}),
          ...(soFar !== undefined ? { soFar: soFar && { cur: at((x) => x.soFar?.cur), prev: at((x) => x.soFar?.prev) } } : {}), ...(tile ? { tile: { cur: at((x) => x.tile?.cur), prev: at((x) => x.tile?.prev) } } : {}),
          ...(ref ? { ref: each((x) => x.ref) } : {}), ...(roll ? { roll: each((x) => x.roll) } : {}), ...(index && !(cur[b0]! > 0) ? { indexNote: `${split ? L0.name : name} has no value to index from in the first period.` } : {}) }
      }
      const head = (get: (h: NonNullable<ChartModel['headline']>) => number | null | undefined) => plan.run((l) => { const h = by.get(l.id)?.headline; return h && get(h) })
      const hv = head((h) => h.value), n = Math.max(...parts.map((p) => p.core.model.headline?.n ?? 0)), pair = base.model.headline?.pair, knownAll = base.model.headline?.known?.map((_, w) => plan.leaves.every((l) => { const k = by.get(l.id)?.headline?.known; return !k || k[w] }))
      const lost = lines?.blank === undefined ? null : plan.run((l) => wide[plan.leaves.indexOf(l)].lines.find((L) => L.name === lines.blank)?.total)
      // a formula's values don't add up as bars would suggest, and can be below 0
      const type = base.model.type === 'stacked' ? (split ? 'line' : 'bars') : split && design.chartType === 'auto' && !base.model.cats ? 'line' : base.model.type
      const model: ChartModel = { ...base.model, lines: base.model.lines.map(lineFor), whole: base.model.whole.map((_, w) => plan.run((l) => by.get(l.id)?.whole[w])), ...(base.model.wholeSoFar !== undefined ? { wholeSoFar: base.model.wholeSoFar && { cur: plan.run((l) => by.get(l.id)?.wholeSoFar?.cur), prev: plan.run((l) => by.get(l.id)?.wholeSoFar?.prev) } } : {}), other: lines?.other ?? null, base: unit, unit: inAmounts(base.model.showAs) ? unit : base.model.unit, integer: base.model.showAs === 'differencePct', type, ...(split ? { chartType: type } : {}),
        state: parts.some((p) => p.core.model.state === 'ready') ? 'ready' : base.model.state, basedOn: base.model.basedOn && { ...base.model.basedOn, n },
        headline: base.model.headline && { value: hv, n, ...(pair ? { pair: knownAll?.some(Boolean) ? { cur: head((h) => h.pairOn?.(knownAll).cur), prev: head((h) => h.pairOn?.(knownAll).prev) } : { cur: null, prev: null } } : {}), cmp: base.model.headline.cmp.map((x, ci) => { const v = base.model.cmpCut[ci] ? null : head((h) => h.cmp[ci]?.value); return { ...x, value: v, change: fmtChange(hv, v, unit) } }) },
        notes: split && base.model.type === 'stacked' ? [...base.model.notes, 'A number worked out from others is drawn as lines, not as stacked bars.'] : base.model.notes,
        leftOut: [...new Set([...parts.flatMap((p) => p.core.model.leftOut), ...(lost ? [`Rows with no “${design.splitBy.slice(6)}” (${fmtVal(lost, unit)}) are not drawn.`] : [])])] }
      return { m, code, unit, core: { ...base, model } }
    }
    if (!reader || !input.rows) return [make('', () => input.rows)].filter((x) => x !== null)
    // money read in each row's own currency: every number in the formula is then taken from that currency's rows only
    const split1 = (l: TcMeasureItem) => { const f = (readsCurrency(l) ? l : reader).currencyField ?? 'Currency', blank = reader.field ? '' : 'EUR'; return new Map(sources.map((s) => { const rows = own(input.rows!, s.id); return [s.id, rows && currencyRows(rows, f, blank)] as const })) }
    const parts = new Map(plan.leaves.map((l) => [l.id, split1(l)]))
    const codes = [...new Set(plan.leaves.filter(readsCurrency).flatMap((l) => [...parts.get(l.id)!.values()].flatMap((p) => (p ? [...p.keys()] : []))))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1)), known = codes.filter(Boolean)
    if (known.length <= 1) return [make(known[0] ?? '', () => input.rows)].filter((x) => x !== null)
    const oldest = oldestOf(reader)
    const all = codes.map((k) => make(k, (l) => Object.fromEntries(sources.map((s) => { const p = parts.get(l.id)!.get(s.id); return [s.id, p && (p.get(k) ?? [])] })), oldest, true)).filter((x) => x !== null)
    if (!all.length) exprNotes.push(`“${name}” is not shown: it mixes currencies, and different currencies are never put in one number.`)
    const some = all.filter((x) => x.core.model.lines.some((L) => L.rawCur.some((v) => v != null) || L.cmp.some((a) => a.some((v) => v != null))))
    const said = [...new Set(plan.leaves.flatMap((l) => run(l, '', input.rows).core.model.leftOut))]
    return (some.length ? some : all.slice(0, 1)).map((x) => ({ ...x, said }))
  }
  const drawn = (split && shown.length > 1 ? shown.filter((m) => m.expr === undefined) : shown)
  const found = drawn.flatMap((m) => (m.expr === undefined ? runsOf(m) : formulaRuns(m)))
  // with nothing to draw the frame around the chart (dates, tables, notes) still comes from somewhere
  const runs = found.length ? found : [run(items.find((m) => m.expr === undefined && !m.placeholder && (m.agg === 'count' || m.field || m.common)) ?? { id: 'none', agg: 'count' }, '', input.rows)]
  const ready = runs.filter((x) => x.core.model.lines.length), first = (ready[0] ?? runs[0]).core
  const model: ChartModel = { ...first.model, cfg: { ...first.model.cfg, measures: items }, design, measureText: text || 'nothing yet', showAsNote: noShare || first.model.showAsNote, pending }
  // what goes around the drawing is said about the tables as they are, not one currency's rows
  const ctx = { ...makeCtx({ ...input, cfg: design, fieldMap: measureMap(fm, sources, first.model.cfg.measure.agg === 'count' ? { id: 'n', agg: 'count' } : (ready[0] ?? runs[0]).m.expr === undefined ? (ready[0] ?? runs[0]).m : items.find((m) => m.expr === undefined && !m.placeholder) ?? { id: 'n', agg: 'count' }, input.names) }, first.ctx.c), measureText: text || 'nothing yet' }
  const outBy = new Map<string, string[]>()
  for (const x of runs) for (const o of x.core.plan.out) outBy.set(o.id, [...(outBy.get(o.id) ?? []), o.text])
  const usedIds = new Set(runs.flatMap((x) => x.core.plan.use.map((s) => s.src.id)))
  const plan: Plan = { ids: first.plan.ids, use: ctx.srcs.filter((s) => usedIds.has(s.src.id)), each: [], splitNote: first.plan.splitNote,
    out: [...outBy].flatMap(([id, t]) => [...new Set(t)].map((x) => ({ id, text: x.replace(/its Sale date isn't matched yet \(see “Matching fields…”\)/, 'no date column is chosen for it') }))) }
  const done = (): Core => ({ model, ctx, plan })
  const stop = (message: string, state: ChartModel['state'] = 'needs-setup'): Core => { Object.assign(model, { state, message, lines: [], series: [], headline: null, basedOn: null }); return done() }
  if (items.some((m) => m.agg !== 'count' && !m.field && !m.common && m.expr === undefined && !m.placeholder)) return stop('Pick a column for each number in “Numbers to show”.')
  if (!shown.length && pending.length) return stop(pending.map((p) => `${p.label}: ${p.note}.`).join(' '), 'empty')
  if (!shown.length) return stop('Every number of this chart is hidden. Untick “Only used in a formula” for at least one.')
  if (!found.length && exprNotes.length) return stop(exprNotes.join(' '))
  if (!ready.length) return done()
  if (split && shown.length > 1) return stop('A chart can show several numbers, or split one number into lines, not both. Keep one number, or set “Split into lines by” to “One line”.')
  const signs = [...new Set(runs.map((x) => x.unit.fmt?.sign?.trim() || (x.code ? x.code : 'no currency')))]
  if (split && runs.length > 1) return stop(`These rows are in ${listOf(signs)}, which can't be added together. Split the lines by the currency column, or filter the table to one currency.`)

  model.leftOut = [...new Set(runs.flatMap((x) => x.said ?? x.core.model.leftOut))].map((t) => t.replace(' (see “Matching fields…”)', ''))
  model.notes = [...new Set([...exprNotes, ...runs.flatMap((x) => x.core.model.notes)])]
  model.basedOn = first.model.basedOn && { ...first.model.basedOn, n: Math.max(0, ...shown.map((m) => runs.filter((x) => x.m === m).reduce((a, x) => a + (x.core.model.basedOn?.n ?? 0), 0))), tables: Math.max(...ready.map((x) => x.core.model.basedOn?.tables ?? 0)) }
  if (split) {
    model.kpiName = names[0]   // one number in several lines: the ordinary chart
    return done()
  }

  const used = new Set<string>()
  model.lines = ready.map((x, i) => {
    const L = x.core.model.lines[0], many = runs.filter((y) => y.m === x.m).length > 1
    let name = measureLabel(x.m, fm) + (many ? ` (${x.unit.fmt?.sign?.trim() || x.code || 'no currency'})` : '')
    for (let k = 2, base = name; used.has(name); k++) name = `${base} (${k})`   // every line needs a name of its own
    used.add(name)
    const color = x.m.color && !many ? x.m.color : TC_PALETTE[i % TC_PALETTE.length].hex
    return { ...L, key: String(i), id: String(i), name, label: ready.length === 1 ? measureLabel(x.m, fm) : name, color, base: x.unit, measureId: x.m.id, ...(x.m.goodWhen ? { goodWhen: x.m.goodWhen } : {}), ...(x.code && many ? { drill: x.code } : {}), ...(L.roll ? { rollText: rollName(x.m.smooth!.window, model.period) } : {}), ...(L.indexNote ? { indexNote: L.indexNote.replace(/^This chart/, name) } : {}) }
  })
  model.split = 'none'; model.noun = 'line'; model.plural = 'Lines'; model.cutT = Math.max(...runs.map((x) => x.core.model.cutT))
  const n = model.lines.length
  if (n > 1) ctx.linesText = shown.length > 1 ? 'a line for each' : 'a line for each currency'
  if (runs.some((x) => x.core.model.state === 'ready')) { model.state = 'ready'; model.message = '' } else model.message = 'Nothing in this time range in the chosen tables yet.'
  if (n > 1) {
    if (design.chartType === 'stacked') model.notes.push('Stacked bars would add different numbers together, so they are drawn as lines.')
    const t = model.cfg.chartType
    model.type = model.chartType = t === 'bars' || t === 'table' ? t : model.cats && t === 'auto' ? 'bars' : 'line'
    model.lineCount = n * (1 + drawnCmps(model).length)
    const drawn = model.type === 'line' || model.type === 'bars'
    model.multiples = drawn && (design.lines === 'small' || (design.lines === 'auto' && model.lineCount > design.maxLines))
    sides(model, ready.map((x) => x.m.axis), design)
    model.manyLines = drawn && !model.multiples && drawnCmps(model).length > 0 && model.lineCount > design.maxLines
  }
  // a rate over time reads as a line; bars would suggest amounts that add up
  if (n === 1 && ready[0].unit.ratio && design.chartType === 'auto' && !model.cats) model.type = model.chartType = 'line'
  const rolled = model.lines.filter((L) => L.roll)
  if (rolled.length && model.type !== 'stacked') {
    const w = ready.find((x) => x.m.smooth)!.m.smooth!.window, u = PERIOD_WORD[model.period]
    model.notes.push(`${model.type === 'line' ? 'The solid line' : 'The line'} is the ${rolled[0].rollText}: ${rolled.every((L) => ready.some((x) => x.m.id === L.measureId && x.m.expr !== undefined)) ? `each point is worked out from the totals of that ${u} and the ${w - 1} before it` : `each point is the average of that ${u} and the ${w - 1} before it`}. The faint ${model.type === 'line' ? 'line shows' : 'bars show'} each ${u} itself.${model.partialIdx >= 0 ? ` It stops at the last finished ${u}.` : ''}`)
  } else if (!ownStep && shown.some((m) => m.smooth)) model.notes.push('The rolling average is shown with the step this chart was made for.')
  if (isDiff(model.showAs) && shown.some((m) => m.smooth)) model.notes.push('The rolling average is not used while the chart shows a difference.')
  // the big number: one measure's, never several added together
  const want = design.headline?.measure, pickRun = want ? ready.filter((x) => x.m.id === want) : n === 1 ? ready : []
  if (pickRun.length === 1) { const x = pickRun[0]; model.headline = x.core.model.headline; model.whole = x.core.model.whole; model.base = x.unit; model.kpiName = measureLabel(x.m, fm) } else model.headline = null
  if (n === 1) { model.unit = inAmounts(model.showAs) ? ready[0].unit : model.unit; model.integer = (inAmounts(model.showAs) && !!ready[0].unit.integer) || model.showAs === 'differencePct' }
  fillSeries(model)
  return done()
}
/**
 * Which scale each line is read from. One unit = one scale, unless a line is put on the right by hand (sales of €20,000 and ad
 * spend of €400 are both euros but need two). Another unit goes on the right; a third has nowhere to go, so each number then
 * gets a small chart of its own.
 */
function sides(model: ChartModel, chosen: (('left' | 'right') | undefined)[], design: TcFull) {
  const Ls = model.lines, k0 = Ls.length ? unitKey(baseFor(model, Ls.find((_, i) => chosen[i] !== 'right') ?? Ls[0])) : ''
  model.axes = null
  if (!inAmounts(model.showAs) || model.type === 'table' || model.multiples) return
  const right = Ls.map((L, i) => (chosen[i] ? chosen[i] === 'right' : unitKey(baseFor(model, L)) !== k0))
  const units = (side: boolean) => new Set(Ls.filter((_, i) => right[i] === side).map((L) => unitKey(baseFor(model, L))))
  if (units(true).size > 1 || units(false).size > 1) {
    model.multiples = true
    if (design.lines !== 'small') model.notes.push('These numbers are in more kinds of unit than one chart has scales for, so each has a small chart.')
    return
  }
  if (!right.some(Boolean) || right.every(Boolean)) { model.integer = Ls.every((L) => !!baseFor(model, L).integer); model.unit = baseFor(model, Ls[0]); return }
  Ls.forEach((L, i) => { if (right[i]) L.right = true })
  const axis = (side: boolean): TcAxis => {
    const mine = Ls.filter((_, i) => right[i] === side), u = baseFor(model, mine[0]), w = unitWord(u)
    return { unit: u, title: mine.map((L) => L.name).join(', ') + (w === 'number' || mine.some((L) => L.name.includes(w)) ? '' : ` (${w})`), ...(mine.length === 1 ? { color: mine[0].color } : {}), yMax: 0, yMin: 0, integer: mine.every((L) => !!baseFor(model, L).integer) }
  }
  model.axes = { left: axis(false), right: axis(true) }
}

/** Notes about the data: a table that starts after the range or a comparison starts; departments with no sales; unreadable values. */
function dataNotes(ctx: Ctx, use: Src[], res: Resolved[], r: TcRangeInfo, cmps: TcComparison[], endT: number): string[] {
  const notes: string[] = [], need = Math.min(r.start, ...cmps.map((x) => x.range.a))
  const list = (a: string[]) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0])
  const ticked = new Set(ctx.srcs.map((s) => tableKey(s.src)))
  res.forEach((R, ri) => {
    if (use[ri].truncated) return     // its first row is where the row cap cut it, not its first sale (the truncation note says so)
    if (!R.n || sod(R.t[0]) <= addDays(need, 7) || R.t[0] >= endT) return
    const what = R.t[0] > r.start ? 'the chart' : 'the comparison'
    for (const k of tableDepts(ctx, use[ri], R)) {
      if (res.some((R2, i2) => R2 !== R && R2.n && R2.t[0] <= addDays(need, 7) && tableDepts(ctx, use[i2], R2).includes(k))) continue   // another table has it from early enough
      const d = ctx.depts[k].name
      // a table of the chart (rows loaded) that has older sales of this department, or one of the app's other tables that may have them
      const inChart = ctx.srcs.find((s) => s !== use[ri] && s.tm && s.rows && (() => { const R2 = resolve(ctx, s); return !!R2 && R2.n > 0 && R2.t[0] < R.t[0] && R2.deptSet.includes(k) })())
      const notTicked = ctx.fm.tables.filter((tm) => !ticked.has(tableKey(tm)))
      const elsewhere = !inChart && (notTicked.find((tm) => !tm.deptField && tm.name.toLowerCase() === d.toLowerCase()) ?? notTicked.find((tm) => tm.deptField && Object.keys(tm.deptColors ?? {}).some((x) => x.toLowerCase() === d.toLowerCase())) ?? notTicked.find((tm) => tm.deptField))
      if (inChart) { const nm = inChart.name; notes.push(`${R.name} starts on ${dmy(R.t[0], true)}; older ${d} sales are in “${nm}”, so ${what} before then is missing. Tick ${d} under “${nm}” in “Tables in this chart” to add them.`) }
      else if (elsewhere) { const nm = elsewhere.title ?? elsewhere.name; notes.push(`${R.name} starts on ${dmy(R.t[0], true)}; older ${d} sales may be in “${nm}”, so ${what} before then may be missing. Tick “${nm}” in “Tables in this chart” to add them.`) }
      else notes.push(`${R.name} starts on ${dmy(R.t[0], true)}, so ${what} has nothing from it before then.`)
      break
    }
  })
  // departments that come only from a mixed table that has none of their sales in this range (an old table that has ended)
  res.forEach((R, ri) => {
    if (!R.mixed) return
    const ks = tableDepts(ctx, use[ri], R).filter((k) => !res.some((R2, i2) => R2 !== R && tableDepts(ctx, use[i2], R2).includes(k)))
    if (!ks.length) return
    const seen = new Set<number>()
    for (let i = lowerBound(R.t, r.start), j = lowerBound(R.t, endT); i < j; i++) seen.add(R.dept[i])
    const none = ks.filter((k) => !seen.has(k)).map((k) => ctx.depts[k].name), one = none.length === 1
    if (none.length) notes.push(`${list(none)} ${one ? 'comes' : 'come'} only from “${R.name}” in this chart, which has none of ${one ? 'its' : 'their'} sales in this range${R.n ? ` (it ends on ${dmy(R.t[R.n - 1], true)})` : ''}, so ${one ? 'it shows' : 'they show'} as nothing. Untick ${one ? 'it' : 'them'} under “${R.name}”, or tick ${one ? 'its own table' : 'their own tables'}.`)
  })
  const m = ctx.c.measure, com = m.agg === 'count' ? undefined : commonOf(ctx.fm, m.common)
  if (com) res.forEach((R, ri) => {
    const okv = R.ok.get(com.key); if (!okv || !R.unread.get(com.key)) return
    const dm = R.mixed ? deptMask(ctx, use[ri]) : null
    let n = 0
    for (let i = lowerBound(R.t, r.start), j = lowerBound(R.t, endT); i < j; i++) if (!okv[i] && (!dm || dm[R.dept[i]])) n++
    if (n) notes.push(`${R.name}: ${fmtInt(n)} row${n === 1 ? ' has' : 's have'} ${com.label} that can't be read${m.agg === 'avg' ? `, so ${n === 1 ? 'it is' : 'they are'} left out of the average` : ` and count${n === 1 ? 's' : ''} as 0`} (see “Matching fields…”).`)
  })
  return notes
}

/** Everything the block shows around the drawing: viewer state, headline, legend, notes, table, summary, controls. */
function decorate(model: ChartModel, ctx: Ctx, plan: Plan, input: TcInput) {
  const viewIn = input.view
  // a range that ends inside a week leaves its last point short, like the first one: said and drawn, or it looks like a fall.
  // (Charts saved before these settings keep looking as they did.)
  const end = model.slots.length - 1, d0 = model.design
  if (end > 0 && !model.cats && (d0.measures || d0.pointDelta || d0.headline) && model.slots[end].clipped && !model.slots[end].partial) {
    const e = model.slots[end], days = fmtSpan(e.a, e.b - 1)
    model.clippedEnd = end
    model.clippedNote = model.clippedNote ? `${model.clippedNote}, and the last one ${days} only` : `The last point covers ${days} only`
  }
  const c = model.cfg, design = model.design, r = model.range, b = model.base, now = ctx.now, ready = model.state === 'ready'
  const multi = model.lines.length > 1, names = model.lines.map((L) => L.name)
  // until someone picks: every line, or the biggest few (what was just opened out of “Other” is always shown)
  const bySize = [...model.lines].sort((a, b) => Math.abs(b.total ?? 0) - Math.abs(a.total ?? 0))
  const top = design.startShown ? bySize.filter((L) => !L.isTotal && !L.shared && !L.other && !L.fromOther).slice(0, design.startShown) : []
  const start = multi && top.length ? model.lines.filter((L) => !L.isTotal && !L.fromOther && !top.includes(L)).map((L) => L.name) : []
  const picked = viewIn?.hidden ?? start, hidden = model.lines.filter((L) => picked.includes(L.name) || (L.raw !== undefined && picked.includes(L.raw))).map((L) => L.name)
  const vis = model.lines.filter((L) => !hidden.includes(L.name)), visKeys = vis.map((L) => L.key)
  const focusOnly = !!model.manyLines && (viewIn?.focusOnly ?? c.compareFocusOnly)
  let focus = viewIn?.focus !== undefined ? viewIn.focus : design.focus || ''
  if (focus && !names.includes(focus)) focus = model.lines.find((L) => L.raw === focus)?.name ?? focus
  if (!multi || model.multiples || !vis.some((L) => L.name === focus)) focus = ''
  if (!focus && focusOnly && !viewIn?.focus) focus = viewIn?.focus === undefined || vis.length === 1 ? (vis.find((L) => !L.isTotal && !L.shared) ?? { name: '' }).name : ''   // until someone picks: the first department
  model.view = { focus, focusOnly, hidden }; model.visible = visKeys
  const noun = model.noun || 'department', plural = model.plural
  model.format = (v) => (isDiff(model.showAs) ? signedVal(v, model.unit) : fmtVal(v ?? null, model.unit))
  model.axis = (v) => axisText(model, v, model.unit)
  // headline number (always the amounts, for everything in the chart)
  const hl = design.headline
  const dif = isDiff(model.showAs), against = model.cmps[0]?.phrase ?? '', over = rangePhrase(c, r)
  if (dif && model.headline && hl?.show !== false) {
    // the difference over every point that has something to compare with
    const h = model.headline, t = gapOf(h.pair?.cur, h.pair?.prev, b), dir = toneDir(toneOf(t.amt, b, goodWhenOf(model))), inPct = model.showAs === 'differencePct' && !isPct(b)
    const main = inPct ? signedPct(t.pct) : signedVal(t.amt, b), beside = inPct ? signedVal(t.amt, b) : t.pct == null ? '' : signedPct(t.pct), isNew = h.pair?.prev === 0 && !!t.amt
    model.kpi = {
      value: inPct ? t.pct : t.amt, text: main, main, unit: '',
      label: hl?.label && isDiff(design.showAs) ? hl.label : `${model.kpiName ? model.kpiName + ' · ' : ''}${b.avg ? 'Difference' : 'Total difference'} over ${over}`,
      changes: [{ kind: h.cmp[0].kind, phrase: against, value: h.pair?.prev ?? null, text: isNew ? 'New' : beside, dir, isNew, line: isNew ? `New · nothing in ${against}` : `${beside || '–'} vs ${against}` }],
    }
  } else if (model.headline && hl?.show !== false) {
    // an average is per finished period: the unfinished one would pull it down
    const full = model.slots.map((s, i) => i).filter((i) => !model.slots[i].partial && !model.slots[i].future && !model.slots[i].clipped && model.slots[i].a > model.cutT)
    // (the number of an average is the average over the whole range: averaging the averages would count a quiet week like a busy one)
    const avg = hl?.agg === 'avg' && !b.avg && !model.cats && !c.cumulative && full.length ? full.reduce((a, i) => a + (model.whole[i] ?? 0), 0) / full.length : null
    const hv = fmtVal(avg ?? model.headline.value, b), sp = b.fmt ? 0 : hv.indexOf(' ')
    model.kpi = {
      value: avg ?? model.headline.value, text: hv, main: sp > 0 ? hv.slice(0, sp) : hv, unit: sp > 0 ? hv.slice(sp + 1) : '',
      label: hl?.label ? hl.label : (model.kpiName ? model.kpiName + ' · ' + rangePhrase(c, r) : cap(rangePhrase(c, r))) + (avg != null ? `, average per ${PERIOD_WORD[model.period]}` : model.kpiName ? '' : multi ? (hidden.length ? ` · all ${noun}s, including hidden ones` : ' · all lines together') : ''),
      changes: (avg != null ? [] : model.headline.cmp).map((h) => ({ kind: h.kind, phrase: h.phrase, value: h.value, text: h.change.text, dir: h.change.dir, isNew: h.change.text === 'New',
        line: h.change.text === 'New' ? `New · nothing in ${h.phrase}` : `${h.change.text || '–'} vs ${h.phrase}` })),
    }
  }
  // staff quick controls
  const dr = rangeOf(design, now), designPeriod = effectivePeriod(design, dr), catDesign = designPeriod === 'weekday' || designPeriod === 'hourOfDay'
  let periodCtl: TcControls['period'] = null
  if (design.viewerPeriod && !catDesign && !r.error) {
    const po = periodOptions(r, c.weekStart), fit = (['day', 'week', 'month'] as TcPeriod[]).filter((v) => po.find((x) => x.value === v)?.ok)
    if (fit.length >= 2) periodCtl = { value: model.period, options: fit }
  }
  let compareCtl: TcControls['compare'] = null
  if (design.viewerCompare) {
    const shown: TcCompare = bothIsOne(c, r) ? 'lastYear' : c.compare
    const list: TcOpt<TcCompare>[] = [{ value: 'none', label: 'Nothing' }, { value: 'prev', label: model.cats ? 'The period before' : `The ${PERIOD_WORD[model.period]}s before` }, { value: 'lastYear', label: 'Same time last year' }]
    if (design.compare === 'both' && !bothIsOne(design, dr)) list.push({ value: 'both', label: 'Both' })
    compareCtl = { value: shown, options: list }
  }
  const order = viewIn?.order ?? design.legendOrder ?? 'fixed'
  const diffCtl = design.viewerCompare && (ready || isDiff(c.showAs)) && !showAsReason({ ...c, showAs: 'difference' }) ? { on: dif } : null
  model.controls = { period: periodCtl, compare: compareCtl, diff: diffCtl, order, lines: multi && ready && design.viewerLines, plural, focusOnlyButton: !!model.manyLines && ready && model.type !== 'table', tableButton: model.type !== 'table' && ready }
  model.viewerNote = viewIn?.period && viewIn.period !== designPeriod ? `Showing by ${PERIOD_WORD[model.period]} (changed on this page)` : ''
  model.targets = ready ? targetLines(model, visKeys) : []
  // legend in words
  const drawing = model.type !== 'table'
  if (ready && (drawing || multi)) {
    const ink = multi ? 'var(--ink)' : ONE_COLOR, keyItems: TcLegendKey[] = []
    if (drawing && (model.type !== 'stacked' || !multi) && (!multi || model.cmps.length)) keyItems.push({ kind: 'cur', style: 'solid', color: ink, mute: false, text: dif ? `This period minus ${against} (${model.thisLabel}). Green is good, red is not` : `${multi ? 'Solid: this period' : 'This period'} (${model.thisLabel})` })
    if (drawing) drawnCmps(model).forEach((x) => keyItems.push({ kind: x.kind, style: x.style, color: ink, mute: false, text: x.legend + (focusOnly ? (focus ? ` (${focus} only)` : ` (click a line to show it)`) : '') }))
    if (vis.some((L) => L.roll) && (model.type === 'line' || model.type === 'bars')) keyItems.push({ kind: 'raw', style: 'faded', color: ink, mute: true, text: `Faint: each ${PERIOD_WORD[model.period]} itself. Solid: the ${[...new Set(vis.flatMap((L) => (L.roll ? [L.rollText] : [])))].join(' and ')}` })
    if (drawing && model.clippedNote && c.partial !== 'normal') keyItems.push({ kind: 'clipped', style: 'part', color: ink, mute: true, text: model.clippedNote })
    if (drawing && model.partialNote) keyItems.push({ kind: 'partial', style: model.partialIdx >= 0 && c.partial === 'mark' ? 'part' : 'none', color: ink, mute: true, text: model.partialNote })
    const c0 = model.cmps[0], share = model.showAs === 'share'
    const sorted = order === 'fixed' ? model.lines : order === 'size' ? bySize : [...model.lines].sort((a, z) => a.name.localeCompare(z.name, 'en', { sensitivity: 'base', numeric: true }))
    const last = (L: TcLine) => (L.isTotal ? 3 : L.shared ? 2 : L.other ? 1 : 0), tap = design.viewerLines ? ` Tap a ${noun} to show or hide it.` : ''
    const kinds = (L: TcLine) => ({ ...(L.shared ? { shared: true } : {}), ...(L.other ? { other: true } : {}) })
    const rows: TcLegendRow[] = multi ? [...sorted].sort((a, z) => last(a) - last(z)).map((L) => {
      if (dif) return { ...kinds(L), key: L.key, name: L.name, color: L.color, isTotal: L.isTotal, hidden: hidden.includes(L.name), focused: focus === L.name, ...diffTotal(model, L), onlyInTable: L.isTotal && drawing && model.type !== 'line' }
      const lb = baseFor(model, L), ch = rowChange(model, L)
      const tv = fmtVal(L.total, lb) + (share && L.share != null ? ` · ${fmtVal(L.share, { pct: true })} of all` : '') + (model.showAs === 'index' && L.indexNote ? ' · no index (see below)' : '')
      return { ...kinds(L), key: L.key, name: L.name, color: L.color, isTotal: L.isTotal, hidden: hidden.includes(L.name), focused: focus === L.name, totalText: tv, change: ch, onlyInTable: L.isTotal && drawing && model.type !== 'line' }
    }) : []
    const caption = multi && dif ? `${model.lines.some((L) => baseFor(model, L).avg) ? 'Difference' : 'Total difference'} over ${over}, against ${against}.${tap}` : multi ? `${model.lines.some((L) => baseFor(model, L).ratio) ? 'Over' : 'Total for'} ${rangePhrase(c, r)}${rows.some((x) => x.change) ? `, and the change vs ${c0 ? c0.phrase : r.prevPhrase}${(!c0 || c0.kind === 'prev') && input.tile?.soFar ? ' (finished days only)' : ''}` : ''}.${tap}` : ''
    model.legend = { multi, caption, rows, key: keyItems }
    if (multi) {
      const s: string[] = []
      if (focus) s.push(`Focused on ${focus}.`)
      if (focusOnly) s.push(focus ? `${model.cmps.map((x) => x.legend).join(' and ')} shown for ${focus} only${design.viewerLines ? ' — press “compare” on another button to switch' : ''}.` : `${design.viewerLines ? 'Press “compare” on a button' : 'Click a line'} to show its ${model.cmps.map((x) => x.legend.toLowerCase()).join(' and ')} line.`)
      if (hidden.length) s.push(`Hidden: ${hidden.join(', ')}.`)
      model.focusState = { text: s.join(' '), showAll: !!focus || hidden.length > 0 }
    }
  }
  // the y scale for what is drawn
  if (ready && model.slots.length) {
    const yv = model.multiples ? { focus: '', focusOnly: false } : { focus, focusOnly }
    model.yMax = yMaxFor(model, visKeys, yv)
    model.yMin = yMinFor(model, visKeys, yv)
    if (model.axes) for (const side of ['left', 'right'] as const) {
      const keys = vis.filter((L) => !!L.right === (side === 'right')).map((L) => L.key)
      model.axes[side].yMax = yMaxFor(model, keys, yv); model.axes[side].yMin = yMinFor(model, keys, yv)
    }
    model.yTicks = model.axes ? niceTicks(model.axes.left.yMax, model.axes.left.integer, model.axes.left.yMin) : niceTicks(model.yMax, model.integer, model.yMin)
  }
  if (ready && model.multiples) {
    const c0 = model.cmps[0]
    model.small = vis.filter((L) => !L.isTotal || model.type === 'line').map((L) => {
      if (dif) return { key: L.key, name: L.name, color: L.color, ...diffTotal(model, L) }
      return { key: L.key, name: L.name, color: L.color, totalText: fmtVal(L.total, baseFor(model, L)), change: c0 ? rowChange(model, L) : null }
    })
  }
  // notes
  if (ready) {
    if (model.multiples) model.notes.push(ownScales(model) ? 'One small chart per number, each with its own scale.' : `One small chart per ${noun}, so the lines stay readable. All use the same scale.`)
    if (model.showAs === 'share') model.notes.push(`Each ${noun} as a % of all of them in that period, so ${noun}s of different size compare fairly.`)
    if (model.showAs === 'index' && model.indexBase) {
      const ib = model.indexBase
      model.notes.push(`Every line is 100 in ${ib.label} (${ib.word}): 120 means 20% more than then.${ib.i ? ` The first point is left out because it covers ${fmtSpan(model.slots[0].a, model.slots[0].b - 1)} only.` : ''}`)
      model.lines.forEach((L) => { if (L.indexNote) model.notes.push(L.indexNote) })
    }
  }
  if (ready && dif) {
    model.notes.push(`Each line is this period minus ${against}: above 0 is more, below 0 is less.`)
    const seen = model.slots.map((s, i) => (s.future ? -1 : i)).filter((i) => i >= 0), gaps = seen.filter((i) => vis.length > 0 && vis.every((L) => L.known && !L.known[i])).length, some = vis.filter((L) => L.known && seen.some((i) => !L.known![i])).map((L) => L.name)
    if (gaps && gaps === seen.length) model.notes.push(`There is nothing to compare with in ${against}, so there is no line to draw.`)
    else if (some.length) model.notes.push(`${multi && !gaps ? listOf(some) + ': some' : 'Some'} points have nothing to compare with in ${against}. They are left as gaps${vis.every((L) => !L.known || !L.known.some(Boolean) || L.known.every((k, i) => k || model.slots[i].future || !model.cmps[0].wins?.[i])) ? ' (the month before is shorter); the total compares the whole of both' : ', and are not in the total'}.`)
  }
  if (ready) model.gap = gapLines(model, visKeys)
  if (ready && model.gap && model.legend) {
    const [A, B] = [model.gap.a, model.gap.b].map((k) => model.lines.find((L) => L.key === k)!.name), [top, low] = model.gap.good === 'aAbove' ? [A, B] : [B, A]
    model.legend.key.push({ kind: 'gap', style: 'none', color: '', mute: true, text: `Green: ${top} above ${low}. Red: ${top} below ${low}` })
  }
  if (model.showAsNote) model.notes.push(model.showAsNote)
  if (plan.splitNote) model.notes.push(plan.splitNote)
  // left out, truncation, per-table counts
  const outTexts = plan.out.map((o) => o.text)
  const trunc: string[] = [], info: string[] = []
  const mc = c.measure.agg === 'count' ? undefined : commonOf(ctx.fm, c.measure.common)
  for (const id of plan.each) { const s = ctx.srcs.find((x) => x.src.id === id); if (s) info.push(`${s.tm && !s.tm.deptField ? s.tm.name : s.name} counts each row as 1 for “${mc ? mc.label : ''}”.`) }
  for (const s of ctx.srcs) {
    const R = s.tm && s.rows ? resolve(ctx, s) : null
    const inRange = R && !r.error ? lowerBound(R.t, r.cut) - lowerBound(R.t, r.start) : 0
    const used = plan.use.includes(s)
    model.sourceStats.push({ sourceId: s.src.id, name: s.name, rows: s.rows?.length ?? 0, inRange, badDates: R ? R.bad : 0, truncated: s.truncated, used, loaded: !!s.rows })
    if (!R || !used) continue
    if (s.truncated) {
      const oldest = R.n ? R.t[0] : NaN, need = Math.min(r.start, ...model.cmps.map((x) => x.range.a))
      trunc.push(`Only the newest ${fmtInt(s.rows?.length ?? 0)} rows of ${s.name} were used${!isNaN(oldest) && oldest > need ? `, so anything before ${dmy(oldest, true)} is missing` : ''}.`)
    }
    if (!r.error && !inRange) info.push(`${s.name} has no rows in this range.`)
    if (R.bad && (c.dateField !== 'created' || s.src.dateField)) info.push(`${s.name}: ${fmtInt(R.bad)} row${R.bad === 1 ? ' has' : 's have'} a date that can't be read and ${R.bad === 1 ? 'is' : 'are'} left out.`)
  }
  const dataN = model.leftOut.splice(0)
  model.leftOut.push(...outTexts, ...dataN, ...trunc)
  model.info = [...info, ...dataN]
  const bo = model.basedOn
  const thing = design.measures ? 'row' : 'sale'
  model.based = design.showBasedOn === false ? '' : bo ? `Based on ${fmtInt(bo.n)} ${thing}${bo.n === 1 ? '' : 's'} from ${bo.tables} table${bo.tables === 1 ? '' : 's'}, ${fmtSpan(bo.from, bo.to)} · Times in studio time${usesCreated(c, plan.use) ? ' · Using the Created date' : ''}` : 'Times in studio time'
  const parts = summaryPartsCtx(ctx, plan, model.lines.filter((L) => !L.isTotal).length)
  model.summary = { parts, text: summaryText(parts) }
  if (ready && design.autoSummary) model.auto = autoSentence(model, ctx.fm)
  // (the sentence from the numbers takes the place of the one about the settings, not of the author's own)
  model.sentence = design.subtitle === false ? '' : design.subtitle ?? (model.auto ? '' : model.summary.text)
  // lines that aren't a department: which values they are, and that they still count
  const aside = design.splitExclude?.length && model.lines.some((L) => L.shared) ? design.splitExclude.map((v) => (v.trim() ? v : 'rows with no name')) : []
  if (aside.length) { const t = `“${SHARED_NAME}” is ${listOf(aside)}, and is counted in the total.`; if (model.sentence) model.sentence += ' ' + t; else if (model.auto && design.subtitle !== false) model.sentence = t; else model.notes.push(t) }
  if (ready) pointDeltas(model)
  model.compareNote = c.compare === 'none' ? ['No comparison line.'] : compareNotes(c, now)
  if (ready && model.slots.length && model.lines.length) model.table = tableOf(model, visKeys, ctx.fm)
}

// ---------- drawn as a difference ----------
const isPct = (u: TcUnit) => !!u.pct || u.fmt?.kind === 'percent'
/** This value minus the one it is compared with, and the same in %. A percentage has no % of its own: 30% to 33% is 3 points. */
function gapOf(cur: number | null | undefined, prev: number | null | undefined, u: TcUnit): { amt: number | null; pct: number | null } {
  if (cur == null || prev == null) return { amt: null, pct: null }
  const amt = cur - prev
  return { amt, pct: isPct(u) ? null : prev === 0 ? (amt === 0 ? 0 : null) : (amt / Math.abs(prev)) * 100 }
}
/** “+€1,200”, “−3 points”; no sign when what is written is 0. */
export function signedVal(v: number | null | undefined, u: TcUnit): string {
  if (v == null || !Number.isFinite(v)) return '–'
  const a = Math.abs(v), t = isPct(u) ? ((n) => `${n} point${n === '1' ? '' : 's'}`)(fmtNumber(a)) : fmtVal(a, u)
  return (!/[1-9]/.test(t) ? '' : v > 0 ? '+' : '−') + t
}
/** “+32%”, and one decimal for less than 1%. */
export const signedPct = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return '–'
  const a = Math.abs(v), n = a > 0 && a < 0.95 ? a.toFixed(1) : Math.round(a).toLocaleString('en-GB')
  return (!/[1-9]/.test(n) ? '0' : (v > 0 ? '+' : '−') + n) + '%'
}
/** “+€1,200 (+20%)”; “No change” when neither shows any. */
export function diffText(amt: number | null | undefined, pct: number | null | undefined, u: TcUnit): string {
  if (amt == null) return '–'
  const t = signedVal(amt, u)
  return !/^[+−]/.test(t) ? 'No change' : pct == null ? t : `${t} (${signedPct(pct)})`
}
/** A number on the scale or at the end of a line: with its sign when the chart shows a difference. */
export function axisText(model: Pick<ChartModel, 'showAs'>, v: number, u: TcUnit): string { return isDiff(model.showAs) && v ? (v > 0 ? '+' : '−') + fmtAxis(Math.abs(v), u) : fmtAxis(v, u) }
export const goodWhenOf = (model: ChartModel, L?: TcLine): 'up' | 'down' => {
  const shown = model.cfg.measures?.filter((m) => !m.hidden && !m.placeholder) ?? []
  return L?.goodWhen ?? (shown.length === 1 ? shown[0] : shown.find((m) => m.id === model.design.headline?.measure))?.goodWhen ?? model.design.pointDelta?.goodWhen ?? 'up'
}
const toneOf = (amt: number | null, u: TcUnit, good: 'up' | 'down'): TcTone | null => (amt == null ? null : !/^[+−]/.test(signedVal(amt, u)) ? 'neutral' : amt > 0 === (good === 'up') ? 'good' : 'bad')
const toneDir = (t: TcTone | null) => (t === 'good' ? 1 : t === 'bad' ? -1 : 0)   // the colours of a change: up is green, down is red
function diffTotal(model: ChartModel, L: TcLine): { totalText: string; change: TcChange | null } {
  const d = L.diff!, u = baseFor(model, L), pct = model.showAs === 'differencePct' && !isPct(u)
  const beside = pct ? signedVal(d.total, u) : d.totalPct == null ? '' : signedPct(d.totalPct)
  return { totalText: pct ? signedPct(d.totalPct) : signedVal(d.total, u), change: beside && d.total != null ? { text: beside, dir: toneDir(d.totalTone) } : null }
}
/** The change on a line's button: what a tile for the same dates says, or else against the comparison that is drawn. Coloured by whether it is good. */
function rowChange(model: ChartModel, L: TcLine): TcChange | null {
  const c0 = model.cmps[0], u = baseFor(model, L), tile = (!c0 || c0.kind === 'prev') && L.tile
  if (!c0 && !tile) return null
  const x = tile ? fmtChange(tile.cur, tile.prev, u) : fmtChange(L.total, L.cmpTotals[0], u)
  return x.text ? (goodWhenOf(model, L) === 'down' ? { ...x, dir: -x.dir } : x) : null
}
const arrowed = (now: number | null | undefined, before: number | null | undefined, u: TcUnit) => { const t = fmtChange(now, before, u).text; return /[1-9]/.test(t) && before ? t : '' }
/** “Last week Harbour sold the most (€12,000, ▲ 8%). Hillside fell the most (▼ 31%).” */
function autoSentence(model: ChartModel, fm: FieldMap): string {
  const S = model.slots, per = model.period, word = PERIOD_WORD[per]
  if (model.cats || model.cfg.cumulative || !model.lines.length) return ''
  const done = (i: number) => i >= 0 && !S[i].partial && !S[i].future && !S[i].clipped && S[i].a >= model.cutT
  let at = S.length - 1
  while (at >= 0 && !done(at)) at--
  const part = model.partialIdx, soFar = at < 0
  if (soFar) at = part
  if (at < 0) return ''
  const now = S[part >= 0 ? part : at], isLast = !soFar && part === at + 1
  const names: Partial<Record<TcPeriod, [string, string]>> = { day: ['Yesterday', 'Today'], week: ['Last week', 'This week'], month: ['Last month', 'This month'], quarter: ['Last quarter', 'This quarter'], year: ['Last year', 'This year'] }
  const thisOne = part >= 0 && now ? `${names[per]?.[1] ?? model.long[part]} ${isDiff(model.showAs) ? 'up to ' + (per === 'week' ? wd(model.range.cut - 1) : dmy(model.range.cut - 1)) : 'so far'}` : '', when = soFar ? thisOne : isLast && names[per] ? names[per]![0] : (per === 'day' ? 'On ' : 'In ') + model.long[at].replace(/^w\/c /, 'the week of ')
  // the two amounts a change is worked out from: whole periods, or the same finished days of both
  const pairAt = (v: (number | null)[], sf?: TcPair | null): [number | null | undefined, number | null | undefined] => (soFar ? [sf?.cur, sf?.prev] : [v[at], done(at - 1) ? v[at - 1] : null])
  const all = model.lines.filter((L) => !L.isTotal), what = model.kpiName ?? (model.measure.agg === 'count' ? 'Sales' : commonOf(fm, model.measure.common)?.label ?? 'Sales')
  const plural = (n: string) => (/s$/i.test(n) && !/ss$/i.test(n) ? 'were' : 'was')
  const said = (n: string, v: number | null, p: [number | null | undefined, number | null | undefined], u: TcUnit, lead: string) => { const t = arrowed(p[0], p[1], u); return `${lead}${n} ${plural(n)} ${fmtVal(v, u)}${t ? `, ${t} on ${soFar ? `the same point ${word === 'day' ? 'yesterday' : `the ${word} before`}` : `the ${word} before`}` : ''}` }
  const out: string[] = [], good = goodWhenOf(model)
  if (model.split === 'none') {
    const some = all.filter((L) => L.rawCur[at] != null).slice(0, 3)
    if (!some.length) return ''
    out.push(listOf(some.map((L, i) => said(all.length === 1 ? what : L.name, L.rawCur[at], pairAt(L.rawCur, L.soFar), baseFor(model, L), i ? '' : when + ' '))) + '.')
  } else {
    const u = model.base, rate = !!(u.avg || u.ratio), own = all.filter((L) => !L.shared && !L.other && L.rawCur[at] != null)
    if (!own.length) return ''
    const move = own.map((L) => { const [v, was] = pairAt(L.rawCur, L.soFar); return { L, text: arrowed(v, was, u), by: was && v != null ? (isPct(u) ? v - was : (v - was) / Math.abs(was)) : 0 } }).filter((x) => x.text && x.by)
    if (good === 'down') {
      out.push(said(what, model.whole[at], pairAt(model.whole, model.wholeSoFar), u, when + ' ') + '.')
      const up = move.filter((x) => x.by > 0).sort((a, b) => b.by - a.by)[0]
      if (up && own.length > 1) out.push(`${up.L.name} rose the most (${up.text}).`)
    } else {
      const best = [...own].sort((a, b) => b.rawCur[at]! - a.rawCur[at]!)[0], t = arrowed(...pairAt(best.rawCur, best.soFar), u)
      if (!best.rawCur[at]) return `${when} nothing was recorded.`
      const how = rate ? `had the highest ${what}` : /sale|sold|taking|taken|revenue|income/i.test(what) ? 'sold the most' : `had the most ${/^[A-Z][a-z]/.test(what) ? what[0].toLowerCase() + what.slice(1) : what}`
      out.push(`${when} ${best.name} ${how} (${fmtVal(best.rawCur[at], u)}${t ? ', ' + t : ''}).`)
      const down = move.filter((x) => x.by < 0).sort((a, b) => a.by - b.by)[0]
      if (down && own.length > 1) out.push(`${down.L.name} fell the most (${down.text}).`)
    }
    // the unfinished period, against the one before up to the same point
    if (!soFar && part > at && model.whole[part] != null) { const t = arrowed(model.wholeSoFar?.cur, model.wholeSoFar?.prev, u); out.push(`${thisOne}: ${fmtVal(model.whole[part], u)}${rate ? '' : ' in total'}${t ? `, ${t} like for like` : ''}.`) }
  }
  return out.join(' ')
}
/** Every line becomes the gap between this period and the one it is compared with. (Formulas are worked out by now.) */
function differences(model: ChartModel) {
  if (!isDiff(model.showAs) || !model.cmps.length) return
  for (const L of model.lines) {
    const u = baseFor(model, L), good = goodWhenOf(model, L), at = L.rawCur.map((v, i) => gapOf(v, L.rawCmp[0]?.[i], u)), all = gapOf(L.pair?.cur, L.pair?.prev, u)
    const amt = at.map((x) => x.amt), pct = at.map((x) => x.pct)
    L.diff = { amt, pct, tone: amt.map((v) => toneOf(v, u, good)), total: all.amt, totalPct: all.pct, totalTone: toneOf(all.amt, u, good) }
    L.cur = L.values = model.showAs === 'difference' || isPct(u) ? amt : pct
  }
  fillSeries(model)
}
/** Small charts of different numbers each have a scale of their own; a share, an index or a % is the same scale for all. */
export const ownScales = (model: Pick<ChartModel, 'cfg' | 'showAs' | 'split'>): boolean => !!model.cfg.measures && inAmounts(model.showAs) && (model.showAs === 'amount' || model.split === 'none')

// ---------- the space between two lines ----------
/** The two lines to shade between, or null; says why when the chart's own settings are the reason. */
function gapLines(model: ChartModel, vis: string[]): ChartModel['gap'] {
  const g = model.design.gapFill
  if (!g || model.type === 'table') return null
  const no = (why: string) => { model.notes.push(`The space between two lines is not shaded: ${why}`); return null }
  if (model.split !== 'none') return no('that is for a chart of several numbers, not one split into lines.')
  if (model.showAs !== 'amount') return model.design.showAs === 'amount' ? null : no('that is only done with “Amounts”.')
  const [a, b] = [g.a, g.b].map((id) => model.lines.filter((L) => L.measureId === id))
  if (!a.length || !b.length) return no('both numbers need to be drawn on the chart.')
  if (a.length > 1 || b.length > 1) return no('there is a line for each currency. Filter the table to one.')
  if (!!a[0].right !== !!b[0].right || unitKey(baseFor(model, a[0])) !== unitKey(baseFor(model, b[0]))) return no('the two numbers need to be of the same kind and on the same scale.')
  if (model.type !== 'line' || model.multiples) return no('the two numbers need to be lines on one chart.')
  return vis.includes(a[0].key) && vis.includes(b[0].key) ? { a: a[0].key, b: b[0].key, good: g.good ?? 'aAbove' } : null
}
/**
 * The areas between two lines, cut where they cross. Each point is [place along the points, first line, second line]; `up` = the
 * first line is on top. Nothing is drawn beside a gap in either line.
 */
export function gapAreas(a: (number | null)[], b: (number | null)[]): { up: boolean; pts: [number, number, number][] }[] {
  const out: { up: boolean; pts: [number, number, number][] }[] = []
  const add = (p: [number, number, number], q: [number, number, number]) => {
    const up = p[1] - p[2] + (q[1] - q[2]) > 0, last = out[out.length - 1]
    if (p[1] === p[2] && q[1] === q[2]) return
    if (last && last.up === up && last.pts[last.pts.length - 1][0] === p[0]) last.pts.push(q)
    else out.push({ up, pts: [p, q] })
  }
  for (let i = 0; i + 1 < a.length; i++) {
    const a0 = a[i], a1 = a[i + 1], b0 = b[i], b1 = b[i + 1]
    if (a0 == null || a1 == null || b0 == null || b1 == null) continue
    const d0 = a0 - b0, d1 = a1 - b1, p: [number, number, number] = [i, a0, b0], q: [number, number, number] = [i + 1, a1, b1]
    if (d0 * d1 >= 0) { add(p, q); continue }
    const t = d0 / (d0 - d1), y = a0 + (a1 - a0) * t, mid: [number, number, number] = [i + t, y, y]
    add(p, mid); add(mid, q)
  }
  return out
}

/** What an unfinished period is held against, after the name of the one before it. */
const OPEN_VS = (p: TcPeriod) => (p === 'day' || p === 'hour' ? ' up to the same time' : ', the same finished days')
/** The change at each point against the point before, or the same point last year. Never at an unfinished or cut-short period. */
function pointDeltas(model: ChartModel) {
  // a chart split into departments always says it in the box for a point
  const usual = !model.design.pointDelta && model.split !== 'none' && model.lines.length > 1
  const d: TcPointDelta | undefined = model.design.pointDelta ?? (usual ? { against: 'prevPoint', show: 'percent', goodWhen: goodWhenOf(model) } : undefined)
  if (!d || model.cats || model.cfg.cumulative || isDiff(model.showAs)) return
  const S = model.slots, whole = (i: number) => i >= 0 && !S[i].partial && !S[i].future && !S[i].clipped && S[i].a > model.cutT, word = PERIOD_WORD[model.period]
  for (const L of model.lines) {
    // a line drawn as a share of the total changes by points of that share, whatever its amounts did
    const share = model.showAs === 'share', u: TcUnit = share ? { pct: true } : baseFor(model, L), pct = u.pct || u.fmt?.kind === 'percent', V = share ? L.cur : L.rawCur
    L.deltas = S.map((_, i) => {
      const open = usual && !share && model.showAs === 'amount' && i === model.partialIdx && whole(i - 1) && L.soFar != null   // unfinished: against the one before, up to the same point
      if (!open && !whole(i)) return null
      const last = d.against === 'samePointLastYear', prev = open ? L.soFar!.prev : last ? L.ref?.[i] : whole(i - 1) ? V[i - 1] : null, cur = open ? L.soFar!.cur : V[i]
      const x = deltaOf(cur, prev, { show: d.show, goodWhen: L.goodWhen ?? d.goodWhen }, (v) => fmtVal(v, u))
      if (!x) return null
      // a percentage goes up or down by points (30% to 33% is 3 points, not 10%)
      const text = pct && !x.isNew ? fmtChange(cur, prev, u).text : x.text
      const vs = last ? `the same ${word} last year` : model.labels[i - 1] + (open ? OPEN_VS(model.period) : '')
      const same = text === 'No change' && !x.isNew   // too small to see in points
      return { ...x, text, ...(same ? { tone: 'neutral' as const, dir: 0 as const } : {}), vs: x.isNew ? `nothing in ${vs}` : vs }
    })
  }
}

/** The targets that can be drawn now, each on its own number's scale. Says why when one can't be. */
function targetLines(model: ChartModel, vis: string[]): TcTargetLine[] {
  const out: TcTargetLine[] = [], list = model.design.targets ?? []
  if (!list.length || model.type === 'table') return out
  if (isDiff(model.showAs)) { if (isDiff(model.design.showAs)) model.notes.push('Targets are shown with “Amounts”, not with a difference.'); return out }
  if (model.showAs !== 'amount') { model.notes.push('Targets are shown with “Amounts”, not with a share or an index.'); return out }
  for (const t of list) {
    const byMeasure = model.lines.some((L) => L.measureId), item = t.measure ? model.cfg.measures?.find((m) => m.id === t.measure) : undefined
    const id = t.measure && item && !item.hidden ? t.measure : model.lines[0]?.measureId, mine = byMeasure ? model.lines.filter((L) => L.measureId === id) : []
    if (t.measure && byMeasure && (!item || item.hidden)) { model.notes.push(`${t.label ?? 'A target'} is not drawn: its number is not on the chart.`); continue }
    // €30,000 is not a target for pounds
    if (mine.length > 1) { model.notes.push(`${t.label ?? 'A target'} is not drawn: ${measureLabel(model.cfg.measures!.find((m) => m.id === id)!)} has a line for each currency. Filter the table to one.`); continue }
    const L = mine[0]
    if (L && !vis.includes(L.key)) continue
    const u = L ? unitFor(model, L) : model.unit, text = fmtVal(t.value, u), label = t.label ?? 'Target'
    out.push({ value: t.value, label, text: label.includes(text.replace(/\.0+(?=\D|$)/, '')) ? label : `${label}: ${text}`, style: t.style ?? 'dashed', ...(t.color ? { color: t.color } : {}), ...(L ? { line: L.key } : {}), right: !!L?.right })
  }
  return out
}
const targetsFor = (model: ChartModel, keys: string[]) => model.targets.filter((t) => t.line === undefined || keys.includes(t.line)).map((t) => t.value)

/** The top of the y scale for the lines that are drawn (hidden ones don't count; comparisons only where they are drawn). */
export function yMaxFor(model: ChartModel, keys: string[], view?: { focus: string; focusOnly: boolean }): number {
  let m = 0
  const upd = (v: number | null) => { if (v != null && v > m) m = v }, Ls = model.lines.filter((L) => keys.includes(L.key))
  targetsFor(model, keys).forEach(upd)
  if (model.type === 'stacked') { for (let w = 0; w < model.slots.length; w++) { let s = 0; Ls.forEach((L) => { if (!L.isTotal) s += L.cur[w] ?? 0 }); upd(s) } return m }
  for (const L of Ls) { if (L.isTotal && model.type !== 'line') continue; L.cur.forEach(upd); L.roll?.forEach(upd); if (isDiff(model.showAs)) continue; if (!view || !view.focusOnly || L.name === view.focus) L.cmp.forEach((a) => a.forEach(upd)) }
  return m
}
/** The bottom of the y scale: 0, or the lowest drawn value when something is negative (refunds). Stacked bars stay at 0. */
export function yMinFor(model: ChartModel, keys: string[], view?: { focus: string; focusOnly: boolean }): number {
  let m = 0
  if (model.type === 'stacked') return 0
  const upd = (v: number | null) => { if (v != null && v < m) m = v }, Ls = model.lines.filter((L) => keys.includes(L.key))
  targetsFor(model, keys).forEach(upd)
  for (const L of Ls) { if (L.isTotal && model.type !== 'line') continue; L.cur.forEach(upd); L.roll?.forEach(upd); if (isDiff(model.showAs)) continue; if (!view || !view.focusOnly || L.name === view.focus) L.cmp.forEach((a) => a.forEach(upd)) }
  return m
}
function tableOf(model: ChartModel, keys: string[], fm: FieldMap): TcTable {
  if (isDiff(model.showAs)) {
    const Ls = keys.map((k) => model.lines.find((L) => L.key === k)).filter((L): L is TcLine => !!L), many = model.lines.length > 1
    const what = model.measureText ?? measureWord(model.measure, fm), how = model.cfg.cumulative && !model.cats ? 'as a running total' : `per ${PERIOD_WORD[model.period]}`
    return {
      caption: `${what} ${how}: the difference from ${model.cmps[0].phrase}`, head: ['Period', ...Ls.map((L) => (many ? L.name : 'Difference'))],
      rows: model.slots.map((s, i) => {
        const lfl = s.partial ? likeForLike(model, i) : '', note = s.partial ? `so far${lfl ? '; ' + lfl : ''}` : s.future ? 'not yet' : isShort(model, i) ? `${fmtSpan(s.a, s.b - 1)} only` : ''
        return { label: model.long[i], note, so: s.partial || s.future, cells: Ls.map((L) => { const u = baseFor(model, L); return { text: diffText(L.diff!.amt[i], L.diff!.pct[i], u), ...(s.future ? {} : { sub: `${fmtVal(L.rawCur[i], u)} against ${fmtVal(L.rawCmp[0][i], u)}` }) } }) }
      }),
      foot: { label: 'Whole range', cells: Ls.map((L) => diffText(L.diff!.total, L.diff!.totalPct, baseFor(model, L))) },
    }
  }
  const b = model.base, cm = model.cmps, multi = model.lines.length > 1
  const cols: { L: TcLine; ci: number; head: string }[] = []   // ci: -1 = the values, -2 = their rolling average, else a comparison
  keys.map((k) => model.lines.find((L) => L.key === k)).forEach((L) => { if (!L) return; cols.push({ L, ci: -1, head: multi ? L.name : 'This period' }); if (L.roll) cols.push({ L, ci: -2, head: multi ? `${L.name} · ${L.rollText}` : cap(L.rollText!) }); cm.forEach((x, ci) => cols.push({ L, ci, head: (multi ? L.name + ' · ' : '') + x.legend })) })
  const what = model.showAs === 'share' ? 'Share of the total (%)' : model.showAs === 'index' ? 'Index (first full period = 100)' : model.measureText ?? `${measureWord(model.measure, fm)} (${unitWord(b)})`
  const caption = `${what} ${model.cfg.cumulative && !model.cats ? 'as a running total' : 'per ' + PERIOD_WORD[model.period]}${model.showAs !== 'amount' ? ` · the ${b.avg ? 'Average' : 'Total'} row is in ${unitWord(b)}` : ''}${model.targets.map((t) => ` · ${t.text}`).join('')}`
  const rows = model.slots.map((s, i) => {
    const lfl = s.partial ? likeForLike(model, i) : ''
    const note = s.partial ? `so far${lfl ? '; ' + lfl : ''}` : s.future ? 'not yet' : isShort(model, i) ? `${fmtSpan(s.a, s.b - 1)} only` : ''
    return { label: model.long[i], note, so: s.partial || s.future, cells: cols.map((x) => (x.ci === -2 ? { text: x.L.roll![i] == null ? '–' : fmtVal(x.L.roll![i], unitFor(model, x.L), true) } : x.ci < 0 ? { text: s.future ? '–' : fmtVal(x.L.cur[i], unitFor(model, x.L), true) } : { text: fmtVal(x.L.cmp[x.ci][i], unitFor(model, x.L), true), sub: cmpWhen(model, cm[x.ci], i) })) }
  })
  const kinds = new Set(cols.map((x) => !!baseFor(model, x.L).avg))   // an average beside a total: neither word fits the whole row
  const foot = { label: kinds.size > 1 || cols.some((x) => baseFor(model, x.L).ratio) ? 'Whole range' : `${(kinds.size ? kinds.has(true) : b.avg) ? 'Average' : 'Total'}${model.showAs !== 'amount' ? ` (${unitWord(b)})` : ''}`, cells: cols.map((x) => x.ci === -2 ? '–' : fmtVal(x.ci < 0 ? x.L.total : x.L.cmpTotals[x.ci], baseFor(model, x.L), true)) }
  return { caption, head: ['Period', ...cols.map((x) => x.head)], rows, foot }
}

// ======================================== tooltips and point labels (for the block) ========================================
export interface TcTip {
  vs?: string        // what the change after each number is held against (“w/c 7 Dec”)
  /** Everything in the chart at this point (a chart split into lines). */
  total?: { name: string; value: string; change: TcChange | null }
  head: string; tags: string[]; single: boolean; dates: string; like: string
  rows: { key: string; name: string; color: string; value: string; raw: string; on: boolean; isTotal: boolean; roll?: { name: string; value: string }; delta?: Delta & { vs: string }; cmps: { name: string; style: TcCompareStyle; value: string; change: TcChange }[] }[]
}
function changeAt(model: ChartModel, L: TcLine, ci: number, i: number) { return model.showAs === 'share' ? fmtChange(L.cur[i], L.cmp[ci][i], model.unit) : fmtChange(L.rawCur[i], L.rawCmp[ci][i], baseFor(model, L)) }
function rawNote(model: ChartModel, L: TcLine, i: number) { return model.showAs !== 'amount' && L.rawCur[i] != null ? ` (${fmtVal(L.rawCur[i], baseFor(model, L))})` : '' }
/** ONE tooltip for a period: every line drawn there, biggest first, each with its comparison and change. */
/** Does this point hold only part of its week or month because the range starts or ends inside it? */
const isShort = (model: ChartModel, i: number) => i === model.clippedIdx || i === model.clippedEnd
export function tooltipOf(model: ChartModel, keys: string[], i: number, hl?: string): TcTip {
  const s = model.slots[i], cm = model.cmps
  const tags: string[] = []
  if (s.partial) tags.push('(so far)')
  if (s.future) tags.push('(not yet)')
  if (isShort(model, i)) tags.push(`(${fmtSpan(s.a, s.b - 1)} only)`)
  const Ls = keys.map((k) => model.lines.find((L) => L.key === k)).filter((L): L is TcLine => !!L)
  const single = model.lines.length === 1
  const val = (L: TcLine) => (L.cur[i] == null ? (isDiff(model.showAs) ? -Infinity : -1) : (L.cur[i] as number))
  const order = single || model.axes ? Ls : [...Ls.filter((L) => !L.isTotal).sort((a, b) => (val(a) === val(b) ? 0 : val(b) - val(a))), ...Ls.filter((L) => L.isTotal)]
  const rows: TcTip['rows'] = isDiff(model.showAs) ? order.map((L) => {
    const u = baseFor(model, L), t = L.diff!.amt[i]
    return { key: L.key, name: single ? model.kpiName ?? L.label : L.name, color: L.color, value: s.future ? 'not yet' : fmtVal(L.rawCur[i], u), raw: t == null && !s.future ? ` (nothing to compare with in ${cm[0].phrase})` : '', on: L.name === hl, isTotal: L.isTotal, cmps: [],
      ...(t == null ? {} : { delta: { text: diffText(t, L.diff!.pct[i], u), tone: L.diff!.tone[i]!, dir: Math.sign(t), isNew: false, vs: cmpWhen(model, cm[0], i) } }) }
  }) : order.map((L) => ({
    key: L.key, name: single ? L.label : L.name, color: L.color, value: s.future ? 'not yet' : fmtVal(L.cur[i], unitFor(model, L)), raw: rawNote(model, L, i), on: L.name === hl, isTotal: L.isTotal, ...(L.roll && L.roll[i] != null ? { roll: { name: L.rollText!, value: fmtVal(L.roll[i], unitFor(model, L)) } } : {}), ...(L.deltas?.[i] ? { delta: L.deltas[i]! } : {}),
    cmps: cm.map((x, ci) => ({ name: single ? `${x.slotName} (${cmpWhen(model, x, i)})` : x.short, style: x.style, value: fmtVal(L.cmp[ci][i], unitFor(model, L)), change: changeAt(model, L, ci, i) })),
  }))
  let total: TcTip['total']
  if (model.split !== 'none' && !single && model.showAs === 'amount' && !Ls.some((L) => L.isTotal) && !s.future && model.whole[i] != null) {
    const w = (j: number) => j >= 0 && !model.slots[j].partial && !model.slots[j].clipped && model.slots[j].a > model.cutT, open = i === model.partialIdx, two = !w(i - 1) || model.cats || model.cfg.cumulative ? undefined : w(i) ? { cur: model.whole[i], prev: model.whole[i - 1] } : open ? model.wholeSoFar : undefined
    const x = two?.prev == null ? null : fmtChange(two.cur, two.prev, model.base)
    total = { name: Ls.length < model.lines.length ? 'Total, with the hidden lines' : model.base.avg ? 'All together' : 'Total', value: fmtVal(model.whole[i], model.base), change: x?.text ? { ...x, dir: goodWhenOf(model) === 'down' ? -x.dir : x.dir } : null }
  }
  // each change against the point before says so once, above the rows
  const vs = !model.design.pointDelta && !single && !isDiff(model.showAs) ? rows.find((x) => x.delta && !x.delta.isNew)?.delta?.vs : undefined
  return { ...(total ? { total } : {}), ...(vs ? { vs } : {}), head: model.long[i], tags, single, dates: !single && cm.length ? cm.map((x) => `${cap(x.short)}: ${cmpWhen(model, x, i)}`).join(' · ') : '', like: s.partial ? likeForLike(model, i) : '', rows }
}
/** The aria-label of one point. */
export function pointLabel(model: ChartModel, key: string, i: number): string {
  const L = model.lines.find((x) => x.key === key), s = model.slots[i]
  if (!L || !s) return ''
  if (isDiff(model.showAs)) {
    const b = baseFor(model, L), v = L.diff!.amt[i], lfl = s.partial ? likeForLike(model, i) : ''
    return `${model.long[i]}${s.partial ? ' (so far)' : ''}${isShort(model, i) ? ` (${fmtSpan(s.a, s.b - 1)} only)` : ''} · ${model.lines.length === 1 ? model.kpiName ?? L.label : L.name}: ${fmtVal(L.rawCur[i], b)}, ${v == null ? 'nothing to compare with' : `${deltaWords(diffText(v, L.diff!.pct[i], b))} on ${cmpWhen(model, model.cmps[0], i)}`}${lfl ? ` · Like for like: ${lfl}` : ''}`
  }
  const u = unitFor(model, L), d = L.deltas?.[i]
  let t = `${model.long[i]}${s.partial ? ' (so far)' : ''}${isShort(model, i) ? ` (${fmtSpan(s.a, s.b - 1)} only)` : ''} · ${L.label}: ${s.future ? 'not yet' : fmtVal(L.cur[i], u) + rawNote(model, L, i)}${L.roll?.[i] != null ? `, ${L.rollText} ${fmtVal(L.roll[i], u)}` : ''}${d ? `, ${deltaWords(d.text)} ${d.isNew ? '(' + d.vs + ')' : 'on ' + d.vs}` : ''}`
  model.cmps.forEach((x, ci) => { const v = L.cmp[ci][i], ch = changeAt(model, L, ci, i); t += ` · ${x.slotName} (${cmpWhen(model, x, i)}): ${fmtVal(v, u)}${ch.text ? ' · ' + ch.text : ''}` })
  const lfl = s.partial ? likeForLike(model, i) : ''
  if (lfl) t += ` · Like for like: ${lfl}`
  return t
}
export function cmpWhen(model: ChartModel, x: TcComparison, i: number): string {
  if (model.cats) return fmtSpan(x.range.a, x.range.b - 1)
  const w = x.wins?.[i]; if (!w) return 'no matching day'
  // "w/c …" only for a whole week that starts on a week start; a month-shifted or cut-short window shows its real days
  if (isShort(model, i) && model.period !== 'hour' && model.period !== 'day') return fmtSpan(w.a, w.b - 1)
  if (model.period === 'week' && (w.a !== floorP(w.a, 'week', model.cfg.weekStart) || !x.shift.days)) return fmtSpan(w.a, w.b - 1)
  return whenLabel(w.a, model.period, model.cfg.weekStart)
}
/** The like-for-like note for an unfinished period: "both up to Fri 3pm", or one cut per comparison. */
export function likeForLike(model: ChartModel, i: number): string {
  const cs = model.cmps.filter((x) => x.cutText && (model.cats || (x.wins && x.wins[i])))
  if (!cs.length) return ''
  if (model.cmps.length === 1) return `both up to ${cs[0].cutText}`
  return cs.map((x) => `${x.slotName} up to ${x.cutText}`).join(' · ')
}

// ======================================== formatting ========================================
const trim1 = (x: number) => x.toFixed(1).replace(/\.0$/, '')
export function fmtInt(v: number) { const s = String(Math.round(Math.abs(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); return (v < -0.5 ? '−' : '') + s }
export function fmtNumber(v: number) { return Math.abs(v - Math.round(v)) < 0.05 ? fmtInt(v) : (v < 0 ? '−' : '') + trim1(Math.abs(v)) }
/** A value in its unit (long form): €1,240 · 3 tickets · 45% · 112. */
export function fmtVal(v: number | null | undefined, u: TcUnit, plain?: boolean): string {
  if (v == null || !isFinite(v)) return '–'
  if (u.fmt) return fmtMeasure(v, u, !!plain)
  if (u.pct) return (v > 0 && v < 1 ? trim1(v) : String(Math.round(v))) + '%'
  if (u.index) return String(Math.round(v))
  if (u.money) return u.avg ? fmtMoney2(v) : (v < -0.5 ? '−' : '') + '€' + fmtInt(Math.abs(v))
  const s = u.avg ? trim1(v) : fmtNumber(v)
  return s + (plain || !u.word ? '' : ' ' + u.word + (Math.round(v) === 1 ? '' : 's'))
}
/** A value on the axis or an end label (short form): €1.2k, 340, 45%. */
export function fmtAxis(v: number, u: TcUnit): string {
  if (u.pct) return Math.round(v) + '%'
  if (u.index) return String(Math.round(v))
  if (u.fmt?.kind === 'percent') return trim1(v) + '%'
  const a = Math.abs(v)
  if (u.fmt?.kind === 'currency' && a < 1000 && !Number.isInteger(a)) return (v < 0 ? '−' : '') + (u.fmt.sign ?? '') + (a >= 100 ? String(Math.round(a)) : a.toFixed(2))
  let s: string
  if (a >= 1e6) s = trim1(v / 1e6) + 'm'
  else if (a >= 1000) s = (a >= 1e5 ? String(Math.round(v / 1000)) : trim1(v / 1000)) + 'k'
  else s = Number.isInteger(v) ? String(v) : trim1(v)
  if (u.fmt) return u.fmt.kind === 'currency' ? (v < 0 ? '−' : '') + (u.fmt.sign ?? '') + s.replace(/^-/, '') : s + (u.fmt.kind === 'hours' ? 'h' : '')
  return (u.money ? '€' : '') + s
}
/** A value of a chart with `measures`: £1,640 · 208 · 31% · 42.5 hours · 1.2k. */
function fmtMeasure(v: number, u: TcUnit, plain: boolean): string {
  const f = u.fmt!, a = Math.abs(v), min = f.dec ?? (f.kind === 'currency' && u.avg ? 2 : 0), max = f.dec ?? (f.kind === 'currency' ? min : 1)
  if (f.kind === 'compact') return fmtAxis(v, { fmt: { kind: 'number' } })
  const s = a.toLocaleString('en-GB', { minimumFractionDigits: min, maximumFractionDigits: max }), neg = v < 0 && /[1-9]/.test(s) ? '−' : ''
  if (f.kind === 'currency') return neg + (f.sign ?? '') + s
  return neg + s + (f.kind === 'percent' ? '%' : f.kind === 'hours' && !plain ? (s === '1' ? ' hour' : ' hours') : '')
}
/** % change: previous 0 → "New"; small counts → the difference; a share → the difference in points; else whole % with an arrow. */
export function fmtChange(cur: number | null | undefined, prev: number | null | undefined, u: TcUnit): TcChange {
  if (cur == null || prev == null) return { text: '', dir: 0 }
  if (u.pct || u.fmt?.kind === 'percent') { const d = Math.round(cur - prev); return d === 0 ? { text: 'No change', dir: 0 } : { text: (d > 0 ? '▲ ' : '▼ ') + Math.abs(d) + ' point' + (Math.abs(d) === 1 ? '' : 's'), dir: Math.sign(d) } }
  if (prev === 0) return cur === 0 ? { text: 'No change', dir: 0 } : { text: 'New', dir: 1 }
  if (u.word && !u.avg && Math.abs(cur) < 10 && Math.abs(prev) < 10) {
    const d = Math.round(cur - prev)
    return d === 0 ? { text: 'No change', dir: 0 } : { text: (d > 0 ? '+' : '−') + Math.abs(d) + ' ' + u.word + (Math.abs(d) === 1 ? '' : 's'), dir: Math.sign(d) }
  }
  // divided by the size of the previous value, so less refund (−€3,280 → −€1,640) is up, not down
  const pct = Math.round(((cur - prev) / Math.abs(prev)) * 100)
  if (pct === 0) return { text: 'No change (0%)', dir: 0 }
  return { text: (pct > 0 ? '▲ ' : '▼ ') + Math.abs(pct) + '%', dir: Math.sign(pct) }
}
/** The y axis ticks from 0 (or from below 0 when `min` is negative) up to at least `max`. */
export function niceTicks(max: number, integer?: boolean, min = 0): number[] {
  if (!(min < 0)) min = 0
  if (!(max > 0)) max = min < 0 ? 0 : integer ? 4 : 1
  const raw = (max - min) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const fs = integer && mag < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]
  let step = fs.map((f) => f * mag).find((s) => s >= raw - 1e-12) ?? 10 * mag
  if (integer) step = Math.max(1, Math.round(step))
  const top = Math.ceil(max / step - 1e-9) * step, bot = Math.floor(min / step + 1e-9) * step, out: number[] = []
  for (let k = 0; bot + k * step <= top + 1e-9; k++) out.push(+(bot + k * step).toFixed(6) || 0)
  return out
}
/** The bottom and top of a left and a right scale (from their ticks), stretched where needed so that 0 is at the same height on both. */
export function pairScales(left: number[], right: number[]): [{ lo: number; top: number }, { lo: number; top: number }] {
  const ends = (t: number[]) => { const lo = Math.min(0, t[0] ?? 0), top = Math.max(0, t[t.length - 1] ?? 0); return top > lo ? { lo, top } : { lo, top: lo + 1 } }
  const a = ends(left), b = ends(right), below = (x: { lo: number; top: number }) => -x.lo / (x.top - x.lo), z = Math.max(below(a), below(b))
  const fit = (x: { lo: number; top: number }) => {
    if (z <= 0 || below(x) >= z) return x
    // room below 0 for this one too (when the other is entirely below 0, a sliver is left above it)
    const f = Math.min(z, 0.95), top = Math.max(x.top, (-x.lo * (1 - f)) / f)
    return { lo: (-top * f) / (1 - f), top }
  }
  if (z > 0.95) { a.top = Math.max(a.top, -a.lo / 19); b.top = Math.max(b.top, -b.lo / 19) }
  return [fit(a), fit(b)]
}
export function fmtHour(h: number) { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? 'am' : 'pm') }
export function fmtTime(t: number) { const d = new Date(t), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + (m ? ':' + pad2(m) : '') + (h < 12 ? 'am' : 'pm') }
export function dmy(t: number, withYear?: boolean) { const d = new Date(t); return d.getDate() + ' ' + MON[d.getMonth()] + (withYear ? ' ' + d.getFullYear() : '') }
function wd(t: number) { return WDS[new Date(t).getDay()] }
function ordinal(n: number) { const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'; return n + s }
export function fmtSpan(a: number, b: number) {
  const A = new Date(a), B = new Date(b)
  if (sod(a) === sod(b)) return `${wd(a)} ${dmy(a, true)}`
  if (A.getFullYear() === B.getFullYear()) return A.getMonth() === B.getMonth() ? `${A.getDate()}–${dmy(b, true)}` : `${dmy(a)} – ${dmy(b, true)}`
  return `${dmy(a, true)} – ${dmy(b, true)}`
}
export function slotLabel(s: TcSlot, p: TcPeriod, crossYear?: boolean): string {
  if (p === 'weekday') return WDS[s.cat]
  if (p === 'hourOfDay') return fmtHour(s.cat)
  const d = new Date(s.start), q = d.getMonth() - (d.getMonth() % 3)
  switch (p) {
    case 'hour': return d.getHours() === 0 ? `${wd(s.start)} ${dmy(s.start)}` : fmtHour(d.getHours())
    case 'day': return `${wd(s.start)} ${dmy(s.start, crossYear)}`
    case 'week': return `w/c ${dmy(s.start, crossYear)}`
    case 'month': return `${MON[d.getMonth()]} ${d.getFullYear()}`
    case 'quarter': return `${MON[q]}–${MON[q + 2]} ${d.getFullYear()}`
    default: return String(d.getFullYear())
  }
}
export function slotLong(s: TcSlot, p: TcPeriod): string {
  if (p === 'weekday') return WD_LONG[s.cat] + 's'
  if (p === 'hourOfDay') return `${fmtHour(s.cat)}–${fmtHour(s.cat + 1)}`
  const d = new Date(s.start)
  switch (p) {
    case 'hour': return `${wd(s.start)} ${dmy(s.start, true)}, ${fmtHour(d.getHours())}`
    case 'day': return `${wd(s.start)} ${dmy(s.start, true)}`
    case 'week': return `w/c ${dmy(s.start, true)}`
    default: return slotLabel(s, p, true)
  }
}
function whenLabel(a: number, p: TcPeriod, ws: 0 | 1) {
  const d = new Date(a), q = d.getMonth() - (d.getMonth() % 3)
  switch (p) {
    case 'hour': return `${wd(a)} ${dmy(a, true)}, ${fmtHour(d.getHours())}`
    case 'day': return `${wd(a)} ${dmy(a, true)}`
    case 'week': return `w/c ${dmy(floorP(a, 'week', ws), true)}`
    case 'month': return `${MON[d.getMonth()]} ${d.getFullYear()}`
    case 'quarter': return `${MON[q]}–${MON[q + 2]} ${d.getFullYear()}`
    default: return String(d.getFullYear())
  }
}
function partialText(s: TcSlot, p: TcPeriod, now: number, days = false) {
  if (days) { const e = now - 1, one = sod(e) === s.a; return `this ${PERIOD_WORD[p]} so far (${p === 'week' ? wd(s.a) + (one ? '' : ' – ' + wd(e)) : fmtSpan(s.a, e)}, finished days only)` }
  switch (p) {
    case 'hour': return `this hour so far (to ${fmtTime(now)})`
    case 'day': return `today so far (to ${fmtTime(now)})`
    case 'week': { const a = wd(s.a), b = wd(now); return `this week so far (${a === b ? a + ' to ' + fmtTime(now) : a + ' – ' + b + ' ' + fmtTime(now)})` }
    case 'month': return `this month so far (${new Date(s.a).getDate()}–${dmy(now)})`
    case 'quarter': return `this quarter so far (to ${dmy(now)})`
    case 'year': return `this year so far (to ${dmy(now)})`
    default: return 'so far'
  }
}
function cutText(x: TcComparison, now: number, days = false) {
  if (x.overflow) return ''   // the earlier month has no such day: all of it is used
  if (days) return `the end of ${x.shift.months ? 'the ' + ordinal(new Date(now - 1).getDate()) : wd(now - 1)}`
  if (x.shift.months) return `the ${ordinal(new Date(now).getDate())} at ${fmtTime(now)}`
  return `${wd(now)} ${fmtTime(now)}`
}
function thisLabel(r: TcRangeInfo, now: number) {
  const last = r.cut - 1, to = dmy(last, new Date(last).getFullYear() !== new Date(now).getFullYear())
  switch (r.key) {
    case 'last7': return `7 days to ${to}`
    case 'last28': return `28 days to ${to}`
    case 'last30': return `30 days to ${to}`
    case 'last12w': return `12 weeks to ${to}`
    case 'last3m': return `3 months to ${to}`
    case 'last12m': return `12 months to ${to}`
    case 'today': return `today, to ${fmtTime(now)}`
    case 'lastMonth': { const d = new Date(r.start); return `${MON[d.getMonth()]} ${d.getFullYear()}` }
    default: return fmtSpan(r.start, last)
  }
}
export function rangePhrase(cfg: TimeChartConfig, r: TcRangeInfo): string {
  const c = tcConfig(cfg)
  return c.range === 'custom' ? (r.error ? 'custom dates (not set yet)' : fmtSpan(r.start, r.end - 1)) : RANGE_PHRASE[c.range]
}

// ======================================== the summary sentence (each bold part is a chip in the builder) ========================================
function lineCountFor(ctx: Ctx, plan: Plan): number {
  const c = ctx.c
  if (plan.splitNote) return 1
  if (c.splitBy === 'department') { const s = new Set<number>(); plan.use.forEach((x) => { const R = x.rows ? resolve(ctx, x) : null; if (R) tableDepts(ctx, x, R).forEach((k) => s.add(k)); else if (x.tm && !x.tm.deptField) s.add(ctx.deptIx.get(x.tm.name.toLowerCase()) ?? -1) }); return Math.min(c.maxGroups ?? MAX_GROUPS, s.size) }
  const ch = choiceSplit(c, ctx.fm)
  if (ch) return (ch.values ?? []).length
  if (c.splitBy.startsWith('field:') && plan.use.length === 1 && plan.use[0].rows) return Math.min(c.maxGroups ?? MAX_GROUPS, distinctValues(plan.use[0].rows, c.splitBy.slice(6)).length)
  return 1
}
function summaryPartsCtx(ctx: Ctx, plan: Plan, drawn?: number): (string | TcSummaryPart)[] {
  const c = ctx.c, now = ctx.now, r = rangeOf(c, now), p = effectivePeriod(c, r), parts: (string | TcSummaryPart)[] = [], cats = p === 'weekday' || p === 'hourOfDay'
  const chip = (key: string, label: string, text: string) => parts.push({ key, label, text })
  const split = !plan.splitNote && c.splitBy !== 'none', showAs = showAsReason(c) ? 'amount' : c.showAs
  parts.push('Showing '); chip('measure', 'What to measure', ctx.measureText ?? measureWord(c.measure, ctx.fm))
  parts.push(' by '); chip('period', 'Show it by', PERIOD_WORD[p] + (c.periodAuto ? ' (picked automatically)' : ''))
  parts.push(' for '); chip('range', 'Time range', rangePhrase(c, r))
  const n = plan.use.length
  // when the department filter leaves some departments of a mixed table out, the sentence names the departments the chart does have
  let only = ''
  const narrowed = plan.use.some((s) => { const R = s.rows ? resolve(ctx, s) : null; return !!R && R.mixed && !!deptMask(ctx, s) && tableDepts(ctx, s, R).length < R.deptSet.length })
  if (narrowed) {
    const ks = new Set<number>()
    plan.use.forEach((s) => { const R = s.rows ? resolve(ctx, s) : null; if (R) tableDepts(ctx, s, R).forEach((k) => ks.add(k)) })
    const names = [...ks].sort((a, b) => a - b).map((k) => ctx.depts[k].name)
    only = ` (${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || 'no department'} only)`
  }
  if (!only && plan.use.some((s) => s.src.filters?.length)) only = ' (filtered)'
  parts.push(' from '); chip('tables', 'Tables in this chart', (n === 1 ? plan.use[0].name : `${n} tables`) + only)
  if (split) {
    const ch = choiceSplit(c, ctx.fm)
    const word = c.splitBy === 'department' ? 'department' : ch ? ch.label.toLowerCase() : c.splitBy.replace(/^field:/, '')
    parts.push(', one line per '); chip('splitBy', 'Split into lines by', word)
    parts.push(' ('); chip('lines', 'Lines for each department', LINES_PHRASE[c.lines]); parts.push(')')
    if (c.totalLine && showAs !== 'share') { parts.push(', with '); chip('totalLine', 'Add a total line (all departments)', 'a total line') }
  } else { parts.push(', '); chip('splitBy', 'Split into lines by', ctx.linesText ?? 'everything together') }
  if (showAs === 'share') { parts.push(', as '); chip('showAs', 'Show as', 'share of the total (%)') }
  else if (showAs === 'index') { parts.push(', as '); chip('showAs', 'Show as', 'an index (first full period = 100)') }
  else if (isDiff(showAs)) { parts.push(', as '); chip('showAs', 'Show as', showAs === 'difference' ? 'the difference' : 'the difference in %') }
  const cm = r.error ? comparisons(c, r, p, r.cut) : comparisons(c, r, p, cutEnd(c, r, p))
  if (cm.length) {
    parts.push(isDiff(showAs) ? ' from ' : ', compared with '); chip('compare', 'Compare with', cm.map((x) => x.phrase).join(' and ')); if (!isDiff(showAs)) parts.push(' (' + cm.map((x) => x.style).join(' and ') + ')')
    const lc = drawn || lineCountFor(ctx, plan), many = split && !isDiff(showAs) && lc > 1 && lc * (1 + cm.length) > c.maxLines && c.lines === 'overlay' && c.chartType !== 'table' && c.chartType !== 'stacked'
    if (many && c.compareFocusOnly) { parts.push(' '); chip('compareFocusOnly', 'Show the comparison only for the focused department', 'for the focused department only') }
  } else { parts.push(', '); chip('compare', 'Compare with', 'with no comparison') }
  if (c.cumulative && !cats) { parts.push(', as a '); chip('cumulative', 'Running total (is it on track?)', 'running total') }
  if (c.chartType !== 'auto') { parts.push(', drawn as '); chip('chartType', 'Chart type', c.chartType === 'bars' && !split && !cm.length ? 'bars' : CHART_WORD[c.chartType]) }
  if (usesCreated(c, plan.use.length ? plan.use : ctx.srcs)) { parts.push(', using the '); chip('dateField', 'Date field', 'Created date') }
  parts.push('.')
  return parts
}
export function summaryText(parts: (string | TcSummaryPart)[]) { return parts.map((p) => (typeof p === 'string' ? p : p.text)).join('') }
/** The summary sentence with its chips, for the settings panel (rows are optional: without them mixed tables count as all their departments). */
export function summaryOf(input: TcInput): { text: string; parts: (string | TcSummaryPart)[] } {
  const c = tcConfig(input.cfg)
  if (c.measures) { const m = buildMeasures(input, c), parts = summaryPartsCtx(m.ctx, m.plan); return { parts, text: summaryText(parts) } }
  const ctx = makeCtx(input, c), r = rangeOf(c, ctx.now), plan = planTables(ctx, effectivePeriod(c, r))
  const parts = summaryPartsCtx(ctx, plan)
  return { parts, text: summaryText(parts) }
}
