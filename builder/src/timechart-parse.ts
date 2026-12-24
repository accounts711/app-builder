// "Describe your chart": a rule-based reader of plain sentences ("Compare classes and workshops weekly for the last 12 weeks
// vs last year") that turns them into "Chart over time" settings, ported from the approved mockup. The department words
// come from the app's field map (each table's department name and its own title), not from a fixed list. The phrase list
// also builds the phrase table of the AI guide.
// (Only pure files at run time: the tests run this file straight from the TypeScript source.)
import {
  CHART_TYPE_OPTIONS, COMPARE_OPTIONS, LINES_OPTIONS, MON, PERIOD_OPTIONS, RANGE_OPTIONS, SHOW_AS_OPTIONS, SPLIT_LABELS,
  departmentsOf, fmtSpan, measureFromKey, measureList, parseYMD, showAsReason, tableKey, tcConfig, ymd,
  type FieldMap, type TcCommon, type TcFull, type TcSource, type TimeChartConfig,
} from './timechart-core.ts'
import type { NcRecord } from './types'

// ======================================== types ========================================
/** A department the sentence can name: sourceId = the table it comes from (a tableKey or a source id); mixed = a table whose Department comes from a field. */
export interface TcParseDept { name: string; sourceId: string; synonyms?: string[]; mixed?: boolean }
export interface TcParseContext { departments: TcParseDept[]; commons: TcCommon[]; now: Date | number; weekStart?: 0 | 1 }
export interface TcParseCheck {
  key: string; kind: 'choose' | 'warn' | 'conflict' | 'note'
  question: string; why?: string; said?: string
  options: { label: string; value: string; changes: Partial<TimeChartConfig> }[]
}
/** (Partial<TimeChartConfig> with sources as the context's sourceIds: the two `sources` types can't be intersected.) */
export type TcParseChanges = Omit<Partial<TimeChartConfig>, 'sources'> & { sources?: string[]; departments?: Record<string, string[]> }
export interface TcParseResult {
  changes: TcParseChanges
  used: { phrase: string; setting: string; value: string }[]
  checks: TcParseCheck[]
  unused: string[]
  status: 'ok' | 'check' | 'failed'
  /** Departments the sentence named (a focused department stays only when it is one of them). */
  named: string[]
  /** "Workshops as a share of takings": every department, this one focused. */
  focus?: string
}
/** "Understood everything" · "Understood · 2 things to check" · "Didn’t understand — try the examples below" */
export function parseStatusText(p: TcParseResult): string {
  const things = p.checks.length + p.unused.length
  return p.status === 'ok' ? 'Understood everything' : p.status === 'check' ? `Understood · ${things} thing${things === 1 ? '' : 's'} to check` : 'Didn’t understand — try the examples below'
}

// ======================================== phrases ========================================
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const MON_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?'
const VS_RE = '(?:compared?\\s+(?:with|to)|(?:a\\s+)?comparison\\s+(?:with|to)|vs\\.?|versus|against)'
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const BASE_TOKENS: Record<string, string> = {
  '{vs}': VS_RE + '(?:\\s+the)?',
  '{vs?}': '(?:' + VS_RE + '\\s+)?(?:the\\s+)?',
  '{by}': '(?:split\\s+by|broken\\s+down\\s+by|for\\s+each|(?:one|a)\\s+line\\s+(?:per|for\\s+each)|by|per|each|across)',
  '{last}': '(?:last|past|previous)',
  '{n}': '(\\d{1,3}|' + Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).join('|') + ')',
  '{date}': '(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MON_RE + '(?:\\s+\\d{4})?|' + MON_RE + '\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?)',
  '{avg}': '(?:average|avg|typical|mean)',
  '{avgnoun}': '(?:sales?\\s+value|order\\s+value|ticket\\s+price|sales?|spend|price|amount)',
  '{month}': '(' + MON_RE + ')',
}
const TOKEN_SHOW: Record<string, string> = { '{vs}': 'vs', '{vs?}': '(vs)', '{by}': 'by', '{last}': 'last', '{n}': 'N', '{date}': '<date>', '{avg}': 'average', '{avgnoun}': 'sale', '{month}': '<month>', '{depts}': '<departments>' }
/** What the short words in the phrase table stand for (the AI guide shows this list). */
export const TOKEN_HELP: [string, string][] = [
  ['vs', 'versus, against, compared with, compared to, compare with, compare to, (a) comparison with, (a) comparison to (and may be followed by “the”)'],
  ['(vs)', 'the same, but optional at the start: “same weeks last year”, “vs the same weeks last year” and “compared with the same weeks last year” all match'],
  ['by', 'per, each, for each, split by, broken down by, across, one line per, a line per, one line for each, a line for each'],
  ['last', 'past, previous'],
  ['N', 'a number in digits (12), or one of the words one to twenty, thirty, forty, fifty, sixty, seventy, eighty, ninety. Digits are safest'],
  ['<date>', '“1 Dec”, “1st of December”, “December 1”, “1 December 2026” or “2026-12-01” (with no year: this year, or last year if that date hasn’t come yet; in “from … to …” a second date with no year takes the first date’s year, or the year after if it would come before the first)'],
  ['<month>', 'a month name such as “September” or “Sep”: the 1st of that month, this year, or last year if it hasn’t come yet'],
  ['<departments>', 'one or more department words from the “Tables in this chart” rows, joined by “and”, “or” or commas (“gift vouchers and events”), each may start with “the”'],
  ['average sale', 'average, avg, typical or mean, followed by sale / sales / sale value / sales value / order value / ticket price / spend / price / amount'],
]
const FILLER = new Set(('show me a an the chart charts graph graphs of for please in with and to vs vs. versus against compared than did do does sell sold sells over during on at as ' +
  'is are was were how what our my we i it its by per each every all so far want see can could you give make draw plot total like up just busiest compare comparison ' +
  'everything from came come comes').split(' '))

const sod = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const addDays = (t: number, n: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime() }
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
const weekStartOf = (t: number, ws: 0 | 1) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - ws + 7) % 7)).getTime() }
const monthStart = (t: number, back = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime() }
const quarterStart = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() - (d.getMonth() % 3), 1).getTime() }
const yearStart = (t: number) => new Date(new Date(t).getFullYear(), 0, 1).getTime()
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)
function num(s: string) { return /^\d+$/.test(s) ? +s : NUM_WORDS[s] || 0 }
interface PCtx { now: number; ws: 0 | 1 }
/** baseYear: for the second date of a pair with no year of its own (then it is never moved back a year). */
function parseDateWords(str: string, c: PCtx, baseYear?: number): number | null {
  const s = String(str || '').trim().replace(/\./g, '')
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (m) return parseYMD(`${m[1]}-${m[2]}-${m[3]}`)
  let day: number, mon: string, year: string | undefined
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)(?:\s+(\d{4}))?$/.exec(s))) { day = +m[1]; mon = m[2]; year = m[3] }
  else if ((m = /^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(s))) { mon = m[1]; day = +m[2]; year = m[3] }
  else return null
  const mi = MON.map((x) => x.toLowerCase()).indexOf(mon.slice(0, 3)); if (mi < 0) return null
  const t0 = sod(c.now), y = year ? +year : baseYear != null ? baseYear : new Date(t0).getFullYear()
  if (day < 1 || day > daysIn(y, mi)) return null
  let t = new Date(y, mi, day).getTime()
  if (!year && baseYear == null && t > t0) t = new Date(y - 1, mi, Math.min(day, daysIn(y - 1, mi))).getTime()   // no year and in the future → last year's
  return t
}
type RawSet = Record<string, unknown>
const customR = (from: number | null, to: number | null): RawSet | null => (from == null || to == null || to < from ? null : { range: 'custom', from: ymd(from), to: ymd(to) })
/** "from 10 Dec to 20 Dec": the second date takes the first one's year (or the year after, if it would be earlier). */
function datePair(m: RegExpExecArray, c: PCtx) {
  const from = parseDateWords(m[1], c); if (from == null) return null
  const fy = new Date(from).getFullYear()
  let to = parseDateWords(m[2], c, fy)
  if (to != null && to < from && !/\d{4}/.test(m[2])) to = parseDateWords(m[2], c, fy + 1)
  return customR(from, to)
}
const monthIdx = (s: string) => MON.map((x) => x.toLowerCase()).indexOf(String(s).slice(0, 3))

export interface TcPhrase {
  group: string; phrases: string[]; show: string
  set?: RawSet | ((m: RegExpExecArray, c: PCtx) => RawSet | null)
  kind?: 'ambiguous'; fixed?: boolean; warn?: string; warnKey?: string
  /** a placeholder row of the phrase table: the real rows come from the field map's departments */
  dept?: boolean
}
const MEASURE_PHRASES: TcPhrase[] = [
  { group: 'What to measure', phrases: ['takings', 'money taken', 'amount taken', 'revenue', 'sales value', 'income', 'money', 'turnover', '€', 'euro', 'euros', 'amount'], set: { measure: 'sum:money' }, show: 'Total of Money taken (€)' },
  { group: 'What to measure', phrases: ['how many tickets', 'tickets sold', 'number of tickets', 'tickets', 'places', 'how many places'], set: { measure: 'sum:tickets' }, show: 'Total of Tickets / places' },
  { group: 'What to measure', phrases: ['how many sales', 'number of sales', 'orders', 'transactions', 'count'], set: { measure: 'count' }, show: 'Number of sales (rows)' },
  { group: 'What to measure', phrases: ['{avg} {avgnoun}', '{avg}'], set: { measure: 'avg:money' }, show: 'Average Money taken per sale' },
]
const AMBIGUOUS: TcPhrase = { group: 'What to measure', phrases: ['ticket sales', 'sales'], kind: 'ambiguous', show: 'Unclear on its own: asks “Total of Money taken?” (Total of Money taken (€) / Total of Tickets / places / Number of sales), using Total of Money taken until answered. Comparing 2 or more departments with no measure word asks the same.' }
const DEPT_PLACEHOLDER: TcPhrase = { group: 'Tables in this chart', phrases: ['<department>'], dept: true, show: 'A department from “Matching fields” (its name, or its table’s name): that department’s own table, and its rows in a table with a Department field' }
const AFTER_DEPTS: TcPhrase[] = [
  { group: 'Tables in this chart', phrases: ['all departments', 'every department', 'all the departments', 'all tables'], set: { allTables: true, splitBy: 'department' }, show: 'All tables, one line per department' },
  { group: 'Leave out', phrases: ['except {depts}', 'except for {depts}', 'excluding {depts}', 'without {depts}', 'apart from {depts}', 'but not {depts}', 'other than {depts}', 'leaving out {depts}', 'not {depts}'],
    set: { excludeRaw: true }, show: 'Those departments are left out: their own tables are unticked and their rows in a table with a Department field aren’t used. With no other department named: every other department, one line each' },
  // Date field
  { group: 'Date field', phrases: ['by sale date', 'sale date', 'sold date', 'date of sale', 'date sold', 'when sold'], set: { dateField: 'sale' }, show: 'Sale date (from Matching fields)' },
  { group: 'Date field', phrases: ['when entered', 'date entered', 'by created date', 'created date', 'date created', 'creation date', 'created', 'date added', 'when added'], set: { dateField: 'created' },
    warnKey: 'dateField', warn: 'Uses the Created date. Usually not what you want: rows imported in bulk all land on the import day. Check with the owner.', show: 'Created, and flags it to check' },
  // Time range
  { group: 'Time range', phrases: ['today', 'so far today'], set: { range: 'today' }, show: 'Today' },
  { group: 'Time range', phrases: ['yesterday'], fixed: true, show: 'Custom dates: yesterday, and flags that the dates are fixed', set: (m, c) => { const y = addDays(sod(c.now), -1); return customR(y, y) } },
  { group: 'Time range', phrases: ['this past week', 'past week'], set: { range: 'last7' }, show: 'Last 7 days' },
  { group: 'Time range', phrases: ['{last} {n} days'], fixed: true, show: 'Last 7 days (N = 7), Last 30 days (N = 30), any other N: Custom dates, and flags that the dates are fixed',
    set: (m, c) => { const n = num(m[1]), t0 = sod(c.now); if (n === 7) return { range: 'last7' }; if (n === 30) return { range: 'last30' }; return n > 0 ? customR(addDays(t0, -(n - 1)), t0) : null } },
  { group: 'Time range', phrases: ['this week', 'this week so far', 'week to date'], set: { range: 'thisWeek' }, show: 'This week so far' },
  { group: 'Time range', phrases: ['last week', 'previous week'], fixed: true, show: 'Custom dates: the previous full week, and flags that the dates are fixed',
    set: (m, c) => { const w = weekStartOf(c.now, c.ws); return customR(addDays(w, -7), addDays(w, -1)) } },
  { group: 'Time range', phrases: ['{last} {n} weeks'], fixed: true, show: 'Last 12 weeks (N = 12), any other N: Custom dates (this week + the N−1 weeks before), and flags that the dates are fixed',
    set: (m, c) => { const n = num(m[1]); if (n === 12) return { range: 'last12w' }; return n > 0 ? customR(addDays(weekStartOf(c.now, c.ws), -7 * (n - 1)), sod(c.now)) : null } },
  { group: 'Time range', phrases: ['this month', 'this month so far', 'month to date'], set: { range: 'thisMonth' }, show: 'This month so far' },
  { group: 'Time range', phrases: ['last month', 'previous month'], set: { range: 'lastMonth' }, show: 'Last month' },
  { group: 'Time range', phrases: ['{last} {n} months'], fixed: true, show: 'Last 3 months (N = 3), Last 12 months (N = 12), any other N: Custom dates (this month + the N−1 months before), and flags that the dates are fixed',
    set: (m, c) => { const n = num(m[1]); if (n === 3) return { range: 'last3m' }; if (n === 12) return { range: 'last12m' }; return n > 0 ? customR(monthStart(c.now, n - 1), sod(c.now)) : null } },
  { group: 'Time range', phrases: ['last quarter', 'past quarter'], set: { range: 'last3m' }, show: 'Last 3 months, and flags it to check',
    warnKey: 'range', warn: '“Last quarter” was read as the last 3 months (this month so far and the 2 before). For a calendar quarter such as Jul–Sep, pick “Custom dates…”.' },
  { group: 'Time range', phrases: ['this quarter', 'quarter to date'], fixed: true, show: 'Custom dates: the start of this quarter to today, and flags that the dates are fixed', set: (m, c) => customR(quarterStart(c.now), sod(c.now)) },
  { group: 'Time range', phrases: ['this year', 'this year so far', 'year to date', 'ytd', 'since january', 'since 1 january', 'since the start of the year'], set: { range: 'thisYear' }, show: 'This year so far' },
  { group: 'Time range', phrases: ['last year', 'past year'], set: { range: 'last12m' }, show: 'Last 12 months (only when it does not follow vs / compared with)' },
  { group: 'Time range', phrases: ['since {date}'], show: 'Custom dates: that date to today (since 1 January of this year: This year so far)',
    set: (m, c) => { const f = parseDateWords(m[1], c); return f != null && f === yearStart(c.now) ? { range: 'thisYear' } : customR(f, sod(c.now)) } },
  { group: 'Time range', phrases: ['since {month}', 'since the start of {month}'], show: 'Custom dates: the 1st of that month to today (since January: This year so far)',
    set: (m, c) => { const mi = monthIdx(m[1]); if (mi < 0) return null; const t0 = sod(c.now); let f = new Date(new Date(t0).getFullYear(), mi, 1).getTime(); if (f > t0) f = new Date(new Date(t0).getFullYear() - 1, mi, 1).getTime(); return f === yearStart(c.now) ? { range: 'thisYear' } : customR(f, t0) } },
  { group: 'Time range', phrases: ['from {date} to {date}', 'between {date} and {date}', '{date} to {date}'], show: 'Custom dates (a second date with no year takes the first one’s year)', set: datePair },
  // Show it by
  { group: 'Show it by', phrases: ['hourly', 'per hour', 'by hour', 'each hour'], set: { period: 'hour' }, show: 'Hour' },
  { group: 'Show it by', phrases: ['daily', 'per day', 'each day', 'by day', 'day by day'], set: { period: 'day' }, show: 'Day' },
  { group: 'Show it by', phrases: ['weekly', 'per week', 'each week', 'by week', 'week on week'], set: { period: 'week' }, show: 'Week' },
  { group: 'Show it by', phrases: ['monthly', 'per month', 'each month', 'by month', 'month on month'], set: { period: 'month' }, show: 'Month' },
  { group: 'Show it by', phrases: ['quarterly', 'per quarter', 'by quarter'], set: { period: 'quarter' }, show: 'Quarter' },
  { group: 'Show it by', phrases: ['yearly', 'per year', 'annual', 'by year'], set: { period: 'year' }, show: 'Year' },
  { group: 'Show it by', phrases: ['busiest days of the week', 'day of the week', 'days of the week', 'busiest days', 'which days'], set: { period: 'weekday' }, show: 'Day of the week' },
  { group: 'Show it by', phrases: ['busiest times of day', 'time of day', 'times of day', 'busiest times', 'busiest hours', 'which hours'], set: { period: 'hourOfDay' }, show: 'Time of day' },
  // Split into lines by
  { group: 'Split into lines by', phrases: ['{by} department', '{by} departments', '{by} dept', '{by} depts', 'which department', 'which departments', 'departments'], set: { splitBy: 'department' }, show: 'Department' },
]
const CHANNEL_PLACEHOLDER: TcPhrase = { group: 'Split into lines by', phrases: ['{by} channel', '{by} channels', 'online vs desk', 'online versus desk', 'online and desk'], dept: true, show: 'Channel (and each other “a choice” common field by its name)' }
const AFTER_SPLIT: TcPhrase[] = [
  { group: 'Split into lines by', phrases: ['one line', 'overall', 'in total', 'all together', 'altogether'], set: { splitBy: 'none' }, show: 'One line (everything together)' },
  { group: 'Lines for each department', phrases: ['together', 'on one chart', 'on the same chart', 'in one chart', 'overlapping', 'overlaid', 'side by side'], set: { lines: 'overlay' }, show: 'Together on one chart (overlapping)' },
  { group: 'Lines for each department', phrases: ['separately', 'small charts', 'one chart each', 'a chart each', 'separate charts'], set: { lines: 'small' }, show: 'One small chart each' },
  { group: 'Add a total line', phrases: ['with a total line', 'with a total', 'plus the total', 'plus a total', 'and the total', 'a total line', 'total line'], set: { totalLine: true }, show: 'On' },
  { group: 'Show as', phrases: ['share of the total', 'share of total', 'share', 'shares', 'percentage of the total', 'percentage of total', 'percent of total', 'as a percentage', 'percentage of', '% of'], set: { showAs: 'share' }, show: 'Share of the total (%)' },
  { group: 'Show as', phrases: ['growth', 'index', 'indexed', 'compared to where they started', 'compared with where they started', 'grew', 'grown', 'growing', 'grew most', 'grew the most', 'fastest growing', 'growing fastest'], set: { showAs: 'index' }, show: 'Index (first full period = 100)' },
  { group: 'Show as', phrases: ['difference only', 'only the difference', 'as a difference', 'as the difference', 'the difference', 'difference'], set: { showAs: 'difference' }, show: 'Difference from the comparison (with “The period before” when no comparison is named)' },
  { group: 'Compare with', phrases: ['{vs} {last} year', 'year on year', 'yoy', '{vs?} same time last year', '{vs?} same weeks last year', '{vs?} same week last year',
    '{vs?} same days last year', '{vs?} same day last year', '{vs?} same month last year', '{vs?} same months last year', '{vs?} same period last year', '{vs?} year before',
    'with {last} year', 'to {last} year', "with {last} year's", 'with the same time {last} year'], set: { compare: 'lastYear' }, show: 'The same time last year' },
  { group: 'Compare with', phrases: ['{vs} {last} {n} days', '{vs} {last} {n} weeks', '{vs} {last} {n} months', '{vs} {last} week', '{vs} {last} month', '{vs} {last} period', '{vs} yesterday', '{vs} previous', '{vs?} period before', 'previous period',
    'before that', '{vs?} {n} days before', '{vs?} {n} weeks before', '{vs?} {n} months before', '{vs?} day before', '{vs?} week before', '{vs?} month before',
    'with {last} month', 'with {last} week', 'to {last} month', 'to {last} week'], set: { compare: 'prev' }, show: 'The period before' },
  { group: 'Compare with', phrases: ['no comparison', 'without a comparison', 'on its own'], set: { compare: 'none' }, show: 'Nothing' },
  { group: 'Comparison line looks', phrases: ['dashed'], set: { compareStyle: 'dashed' }, show: 'Dashed' },
  { group: 'Comparison line looks', phrases: ['dotted'], set: { compareStyle: 'dotted' }, show: 'Dotted' },
  { group: 'Comparison line looks', phrases: ['faded', 'lighter', 'fainter'], set: { compareStyle: 'faded' }, show: 'Faded' },
  { group: 'Chart type', phrases: ['stacked', 'stacked bars', 'stacked columns'], set: { chartType: 'stacked' }, show: 'Stacked bars (with a comparison, an index or an average: flagged to check, and Chart type stays Automatic)' },
  { group: 'Chart type', phrases: ['bars', 'columns', 'bar chart', 'column chart', 'bars side by side', 'columns side by side'], set: { chartType: 'bars' }, show: 'Bars side by side' },
  { group: 'Chart type', phrases: ['table', 'list'], set: { chartType: 'table' }, show: 'Table' },
  { group: 'Chart type', phrases: ['lines', 'line chart', 'line graph'], set: { chartType: 'line' }, show: 'Lines' },
  { group: 'Running total', phrases: ['running total', 'cumulative', 'on track'], set: { cumulative: true }, show: 'On' },
  { group: 'Running total', phrases: ['so far this month'], set: { cumulative: true, range: 'thisMonth' }, show: 'On, and Time range: This month so far' },
  { group: 'Weeks start on', phrases: ['weeks starting sunday', 'weeks starting on sunday', 'weeks start on sunday', 'week starts on sunday', 'sunday weeks'], set: { weekStart: 0 }, show: 'Sunday' },
  { group: 'Weeks start on', phrases: ['weeks starting monday', 'weeks starting on monday', 'weeks start on monday', 'week starts on monday', 'monday weeks'], set: { weekStart: 1 }, show: 'Monday' },
]
/** The phrase table (for the AI guide): department and choice-field rows are placeholders, filled from the field map when reading. */
export const PHRASES: TcPhrase[] = [...MEASURE_PHRASES, AMBIGUOUS, DEPT_PLACEHOLDER, ...AFTER_DEPTS, CHANNEL_PLACEHOLDER, ...AFTER_SPLIT]
/** A phrase as the table shows it ("{vs} {last} year" → "vs last year"). */
export function showPhrase(ph: string) { return ph.split(' ').map((t) => TOKEN_SHOW[t] || t).join(' ') }
/** "Revenue" in "Compare these two: …" — the label of each setting a phrase can set. */
const SETTING_LABEL: Record<string, string> = { measure: 'What to measure', dateField: 'Date field', range: 'Time range', period: 'Show it by', splitBy: 'Split into lines by', compare: 'Compare with',
  compareStyle: 'Comparison line looks', chartType: 'Chart type', cumulative: 'Running total', weekStart: 'Weeks start on', tables: 'Tables in this chart',
  lines: 'Lines for each department', totalLine: 'Add a total line (all departments)', showAs: 'Show as' }

// ======================================== the reader, built for one app's departments ========================================
interface DeptWord { name: string; words: string[] }
interface Built { entries: TcPhrase[]; compiled: RegExp[][]; depts: DeptWord[]; deptRe: string; commons: TcCommon[] }
const builtCache = new Map<string, Built>()
const plural = (w: string) => (/(s|x|ch|sh)$/.test(w) ? w + 'es' : w + 's')
const singular = (w: string) => (/(ss|us)$/.test(w) ? w : /(x|ch|sh|ss)es$/.test(w) ? w.slice(0, -2) : /s$/.test(w) ? w.slice(0, -1) : w)
function variants(s: string): string[] {
  const w = String(s).toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()
  if (!w || !/[a-z0-9]/.test(w)) return []
  return [...new Set([w, singular(w), plural(singular(w))])].filter((x) => x.length > 1)
}
function build(ctx: TcParseContext): Built {
  const sig = JSON.stringify([ctx.departments.map((d) => [d.name, d.synonyms]), ctx.commons.map((c) => [c.key, c.label, c.kind, c.values])])
  const hit = builtCache.get(sig); if (hit) return hit
  // department words: each name and its synonyms (a table's own title), with singular/plural forms; a word two departments share is dropped
  const depts: DeptWord[] = [], owner = new Map<string, string>(), clash = new Set<string>()
  for (const d of ctx.departments) {
    const name = String(d.name ?? '').trim(); if (!name) continue
    let dw = depts.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!dw) { dw = { name, words: [] }; depts.push(dw) }
    for (const w of [name, ...(d.synonyms ?? [])].flatMap(variants)) {
      const o = owner.get(w)
      if (o && o !== dw.name) clash.add(w); else { owner.set(w, dw.name); if (!dw.words.includes(w)) dw.words.push(w) }
    }
  }
  for (const d of depts) d.words = d.words.filter((w) => !clash.has(w))
  const all = depts.flatMap((d) => d.words).sort((a, b) => b.length - a.length)
  const deptRe = all.length ? '(?:' + all.map((w) => esc(w).replace(/ /g, '\\s+')).join('|') + ')(?![a-z])' : '(?!)'
  const money = ctx.commons.find((c) => c.key === 'money')?.label ?? 'Money taken', tickets = ctx.commons.find((c) => c.key === 'tickets')?.label ?? 'Tickets / places'
  const measures = MEASURE_PHRASES.map((e) => ({ ...e, show: e.show.replace('Money taken', money).replace('Tickets / places', tickets) }))
  for (const c of ctx.commons) if (!c.builtIn && (c.kind === 'money' || c.kind === 'number')) {
    const ph = variants(c.label); if (ph.length) measures.push({ group: 'What to measure', phrases: ph, set: { measure: `sum:${c.key}` }, show: `Total of ${c.label}` })
  }
  const deptEntries: TcPhrase[] = depts.filter((d) => d.words.length).map((d) => ({ group: 'Tables in this chart', phrases: d.words, set: { dept: d.name }, show: `${d.name}: its own table, and the ${d.name} rows of a table with a Department field` }))
  const choiceEntries: TcPhrase[] = []
  for (const c of ctx.commons) if (c.kind === 'choice') {
    const words = variants(c.label).filter((w) => w !== 'department')
    const ph = words.map((w) => `{by} ${w}`)
    const v = c.values ?? []
    if (v.length === 2) { const [a, b] = v.map((x) => x.toLowerCase()); ph.push(`${a} vs ${b}`, `${a} versus ${b}`, `${a} and ${b}`) }
    if (ph.length) choiceEntries.push({ group: 'Split into lines by', phrases: ph, set: { splitBy: c.key }, show: c.label })
  }
  const entries: TcPhrase[] = [...measures, { ...AMBIGUOUS, show: AMBIGUOUS.show.replace(/Money taken/g, money).replace('Tickets / places', tickets) }, ...deptEntries, ...AFTER_DEPTS, ...choiceEntries, ...AFTER_SPLIT]
  const tokens: Record<string, string> = { ...BASE_TOKENS, '{depts}': '((?:the\\s+)?' + deptRe + '(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or|nor)\\s+)(?:the\\s+)?' + deptRe + ')*)' }
  const compile = (ph: string) => {
    const toks = ph.split(' ')
    let re = ''
    toks.forEach((tk, i) => {
      if (tk === '{vs?}') { re += tokens[tk]; return }
      re += (tokens[tk] || esc(tk)) + (i === toks.length - 1 ? '' : '\\s+')
    })
    const pre = /^[a-z0-9{]/.test(ph) ? '(?<![a-z0-9])' : '', post = /[a-z0-9}]$/.test(ph) ? '(?![a-z0-9])' : ''
    return new RegExp(pre + re + post, 'g')
  }
  const b: Built = { entries, compiled: entries.map((e) => e.phrases.map(compile)), depts, deptRe, commons: ctx.commons }
  if (builtCache.size > 20) builtCache.clear()
  builtCache.set(sig, b)
  return b
}
/** The phrase table for one app (department and choice rows from its field map). */
export function phrasesFor(ctx: TcParseContext): TcPhrase[] { return build(ctx).entries }

function valueLabel(b: Built, k: string, v: unknown, s: RawSet): string {
  const pick = (list: { value: unknown; label: string }[]) => (list.find((x) => x.value === v) ?? { label: String(v) }).label
  const fm = { common: b.commons, tables: [] }
  switch (k) {
    case 'measure': return measureList(fm).find((x) => x.key === v)?.label ?? String(v)
    case 'range': return v === 'custom' ? `Custom dates (${fmtSpan(parseYMD(s.from) as number, parseYMD(s.to) as number)})` : pick(RANGE_OPTIONS)
    case 'period': return pick(PERIOD_OPTIONS)
    case 'splitBy': return v === 'none' ? SPLIT_LABELS.none : v === 'department' ? SPLIT_LABELS.department : b.commons.find((c) => c.key === v)?.label ?? String(v)
    case 'compare': return pick(COMPARE_OPTIONS)
    case 'chartType': return pick(CHART_TYPE_OPTIONS)
    case 'compareStyle': return cap(String(v))
    case 'cumulative': case 'totalLine': return v ? 'On' : 'Off'
    case 'weekStart': return v === 0 ? 'Sunday' : 'Monday'
    case 'lines': return pick(LINES_OPTIONS)
    case 'showAs': return pick(SHOW_AS_OPTIONS)
    case 'dateField': return v === 'created' ? 'Created' : 'Sale date'
    default: return String(v)
  }
}
/** The settings a described sentence replaces; presentation settings (week start, unfinished period, zeros, small charts, staff switches) are kept. */
export const WHAT_DEFAULTS: Omit<Partial<TimeChartConfig>, 'sources'> = {
  measure: { agg: 'sum', common: 'money' }, dateField: 'sale', range: 'last12w', from: undefined, to: undefined, period: 'week', periodAuto: true, splitBy: 'none',
  lines: 'overlay', totalLine: false, showAs: 'amount', compare: 'none', compareStyle: 'dashed', chartType: 'auto', cumulative: false,
}

/**
 * Reads a sentence. `changes` holds every setting the sentence decides (the ones it doesn't mention go back to the usual
 * setting), `sources` the tables (as the context's sourceIds) and `departments` the departments a mixed table gives.
 */
export function parseDescription(text: string, ctx: TcParseContext): TcParseResult {
  const b = build(ctx), now = typeof ctx.now === 'number' ? ctx.now : +ctx.now
  const src = String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
  const pc: PCtx = { now, ws: /(weeks? start(?:s|ing)?(?: on)? sunday|sunday weeks)/.test(src) ? 0 : ctx.weekStart ?? 1 }
  const deptsIn = (str: string) => {
    const out: string[] = [], re = new RegExp('(?<![a-z])' + b.deptRe, 'g')
    let m: RegExpExecArray | null
    while ((m = re.exec(str))) { const w = m[0].replace(/\s+/g, ' '), d = b.depts.find((x) => x.words.includes(w)); if (d && !out.includes(d.name)) out.push(d.name) }
    return out
  }
  const cands: { s: number; e: number; ei: number; m: RegExpExecArray }[] = []
  b.compiled.forEach((res, ei) => res.forEach((re) => { re.lastIndex = 0; let m: RegExpExecArray | null; while ((m = re.exec(src))) { if (!m[0].length) { re.lastIndex++; continue } cands.push({ s: m.index, e: m.index + m[0].length, ei, m }) } }))
  cands.sort((x, y) => y.e - y.s - (x.e - x.s) || x.ei - y.ei || x.s - y.s)   // longest match first
  const taken = new Uint8Array(src.length + 1), chosen: typeof cands = []
  for (const c of cands) { let free = true; for (let i = c.s; i < c.e; i++) if (taken[i]) { free = false; break } if (!free) continue; for (let i = c.s; i < c.e; i++) taken[i] = 1; chosen.push(c) }
  chosen.sort((x, y) => x.s - y.s)
  const set: RawSet = {}, used: { said: string; group: string; meaning: string }[] = [], checks: TcParseCheck[] = [], notes: TcParseCheck[] = [], cmpKinds: string[] = [], depts: string[] = [], deptSaid: string[] = [], excluded: string[] = []
  let amb: string | null = null, measureSaid = false, noneSaid = false, allT = false
  const chk = (key: string, kind: TcParseCheck['kind'], question: string, extra: Partial<TcParseCheck> = {}): TcParseCheck => ({ key, kind, question, options: [], ...extra })
  for (const c of chosen) {
    const e = b.entries[c.ei], said = src.slice(c.s, c.e).trim().replace(/\s+/g, ' ')
    if (e.kind === 'ambiguous') { if (!amb) amb = said; continue }
    let s: RawSet | null = typeof e.set === 'function' ? e.set(c.m, pc) : e.set ?? null
    if (s && s.excludeRaw) { const d = deptsIn(c.m[1] ?? ''); s = d.length ? { exclude: d } : null }
    if (!s) { notes.push(chk('range', 'note', 'Couldn’t work out those dates. Pick “Custom dates…” and set “From” and “To”.', { said })); continue }
    if (s.range && 'range' in set && (set.range !== s.range || (s.range === 'custom' && (set.from !== s.from || set.to !== s.to)))) { checks.push(chk('range', 'conflict', `Two different time ranges were mentioned (“${said}” was not used). Check “Time range”.`)); continue }
    if (s.range && 'range' in set && /^previous\b/.test(said)) { checks.push(chk('range', 'conflict', `“${said}” repeats the time range. For a comparison, write “vs the ${said}”.`)); continue }
    const meaning: string[] = []
    for (const [k, v] of Object.entries(s)) {
      if (k === 'from' || k === 'to') { set[k] = v; continue }
      if (k === 'dept') { const d = v as string; if (!depts.includes(d)) { depts.push(d); deptSaid.push(said) } meaning.push(`Tables in this chart: the ${d} table`); continue }
      if (k === 'allTables') { allT = true; meaning.push('Tables in this chart: all tables'); continue }
      if (k === 'exclude') { for (const d of v as string[]) if (!excluded.includes(d)) excluded.push(d); meaning.push(`Leave out: ${(v as string[]).join(', ')}`); continue }
      if (k === 'compare') { if (v === 'none') noneSaid = true; else if (!cmpKinds.includes(v as string)) cmpKinds.push(v as string); meaning.push(`${SETTING_LABEL[k]}: ${valueLabel(b, k, v, s)}`); continue }
      if (k === 'measure') measureSaid = true
      if (k in set && set[k] !== v) { checks.push(chk(k, 'conflict', `Two different “${SETTING_LABEL[k]}” choices were mentioned (“${said}” was not used).`)); continue }
      set[k] = v; meaning.push(`${SETTING_LABEL[k]}: ${valueLabel(b, k, v, s)}`)
    }
    if (e.warn) checks.push(chk(e.warnKey || 'dateField', 'warn', e.warn))
    if (e.fixed && s.range === 'custom') checks.push(chk('range', 'warn', `“${said}” became fixed dates (${fmtSpan(parseYMD(s.from) as number, parseYMD(s.to) as number)}). A saved chart will keep showing these dates.`))
    used.push({ said, group: e.group, meaning: meaning.join(' · ') })
  }
  if (cmpKinds.length) set.compare = cmpKinds.length > 1 ? 'both' : cmpKinds[0]
  else if (noneSaid) set.compare = 'none'
  // "compare" said, but nothing to compare with: a "last …" time range was probably meant as the comparison
  if (!cmpKinds.length && !noneSaid) {
    const cre = /(?<![a-z])compar(?:e|ing)(?![a-z])/g
    let cm: RegExpExecArray | null, free = false
    while ((cm = cre.exec(src))) if (!taken[cm.index]) free = true
    const u = free && used.find((x) => x.group === 'Time range' && /^(?:last|past|previous)\b/.test(x.said))
    if (u) checks.push(chk('compare', 'warn', `You wrote “compare”, but not what with: “${u.said}” was read as the time range. If you meant “compared with ${u.said}”, set “Compare with” (or write “vs ${u.said}”).`))
  }
  if (set.showAs === 'difference' && !('compare' in set)) set.compare = 'prev'   // a difference needs something to take it from
  const stackWhy = set.compare && set.compare !== 'none' ? 'a comparison' : set.showAs === 'index' ? 'an index' : set.measure === 'avg:money' || String(set.measure ?? '').startsWith('avg:') ? 'an average' : ''
  if (set.chartType === 'stacked' && stackWhy) {   // stacked bars add the lines up: not with a comparison, an index or an average
    delete set.chartType
    checks.push(chk('chartType', 'conflict', stackWhy === 'a comparison' ? 'Stacked bars can’t show a comparison, so Chart type is Automatic. Turn Compare off, or pick Lines.' : `Stacked bars add the lines up, and ${stackWhy} can’t be added up, so Chart type is Automatic. Pick Lines.`))
    const u = used.find((x) => x.group === 'Chart type' && /Stacked bars/.test(x.meaning)); if (u) u.meaning = 'Chart type: not used (see the check)'
  }
  // a department both named and left out is left out
  for (let i = depts.length - 1; i >= 0; i--) if (excluded.includes(depts[i])) { depts.splice(i, 1); deptSaid.splice(i, 1) }
  // two or more departments named → one line per department, together on one chart
  if (!allT && depts.length >= 2) { if (!('splitBy' in set)) set.splitBy = 'department'; if (!('lines' in set)) set.lines = 'overlay' }
  // departments left out, none named: every other department, one line each
  if (excluded.length && !depts.length && !('splitBy' in set)) set.splitBy = 'department'
  // a share or a total line only makes sense with one line per department; "workshops as a share of takings" is every department, focused on Workshops
  const shareOne = set.showAs === 'share' && depts.length === 1 && !allT && !('splitBy' in set)
  if ((set.showAs === 'share' || set.totalLine) && !('splitBy' in set)) set.splitBy = 'department'
  const fm = { common: ctx.commons, tables: [] }, ml = measureList(fm)
  const options = ml.filter((x) => ['sum:money', 'sum:tickets', 'count'].includes(x.key)).map((x) => ({ label: x.label, value: x.key, changes: { measure: x.measure } }))
  const moneyQ = `${ml[0].label.replace(/ \(€\)$/, '')}?`
  if (amb && !measureSaid) {
    set.measure = 'sum:money'
    checks.unshift(chk('measure', 'choose', moneyQ, { said: amb, why: `“${amb}” could mean money, tickets or the number of sales.`, options }))
    used.push({ said: amb, group: 'What to measure', meaning: `What to measure: ${ml[0].label}, to check` })
  } else if (amb) used.push({ said: amb, group: 'What to measure', meaning: 'part of the measure above' })
  else if (!measureSaid && depts.length >= 2) {
    set.measure = 'sum:money'
    checks.unshift(chk('measure', 'choose', moneyQ, { said: deptSaid.join(' and '), why: 'Departments are compared, but not by what: money, tickets or the number of sales?', options }))
  }
  // the changes: every "what" setting (unmentioned ones back to the usual), the tables and the departments
  const changes: TcParseChanges = { ...(WHAT_DEFAULTS as Omit<Partial<TimeChartConfig>, 'sources'>) }
  for (const [k, v] of Object.entries(set)) {
    if (k === 'measure') changes.measure = measureFromKey(v as string)
    else if (k in WHAT_DEFAULTS || k === 'weekStart') (changes as Record<string, unknown>)[k] = v
  }
  changes.periodAuto = !('period' in set)
  if (changes.range !== 'custom') { delete changes.from; delete changes.to }
  // tables: the named departments' own tables and the mixed tables that have them; else all of them minus the left-out ones
  const sids: string[] = []
  for (const d of ctx.departments) if (!sids.includes(d.sourceId)) sids.push(d.sourceId)
  const lc = (s: string) => s.trim().toLowerCase(), ex = excluded.map(lc)
  const isMixed = (sid: string) => ctx.departments.some((d) => d.sourceId === sid && d.mixed)
  const namesOf = (sid: string) => ctx.departments.filter((d) => d.sourceId === sid).map((d) => d.name)
  let focus: string | undefined
  const departments: Record<string, string[]> = {}
  if (shareOne) { changes.sources = sids; focus = depts[0] }
  else {
    const named = depts.length && !allT ? sids.filter((sid) => namesOf(sid).some((n) => depts.some((d) => lc(d) === lc(n)))) : []
    const exWhole = sids.filter((sid) => !isMixed(sid) && namesOf(sid).some((n) => ex.includes(lc(n))))
    changes.sources = (named.length ? named : sids).filter((sid) => !exWhole.includes(sid))
    for (const sid of changes.sources ?? []) {
      if (!isMixed(sid)) continue
      if (named.length) departments[sid] = depts.filter((d) => !ex.includes(lc(d)))
      else if (ex.length) departments[sid] = namesOf(sid).filter((n) => !ex.includes(lc(n)))
    }
  }
  if (Object.keys(departments).length) changes.departments = departments
  if (focus) changes.focus = focus
  // a share that still can't be drawn (an average, or one line) is said, so the status isn't "Understood everything"
  const why = set.showAs === 'share' || set.showAs === 'difference' ? showAsReason(tcConfig({ sources: [], ...changes })) : ''
  if (why && !checks.some((c) => c.key === 'showAs')) checks.push(chk('showAs', 'warn', `${why} The chart shows the amounts until then.`))
  // leftover words (filler words dropped from the ends of each run)
  const leftovers: string[] = []
  let run: string[] = []
  const flush = () => { while (run.length && FILLER.has(run[0])) run.shift(); while (run.length && FILLER.has(run[run.length - 1])) run.pop(); if (run.length) leftovers.push(run.join(' ')); run = [] }
  const wre = /[a-z0-9€'][a-z0-9€'-]*|[,.;:!?()"]/g
  let m: RegExpExecArray | null
  while ((m = wre.exec(src))) {
    const w = m[0]
    if (/^[,.;:!?()"]$/.test(w)) { flush(); continue }
    let hit = false
    for (let i = m.index; i < m.index + w.length; i++) if (taken[i]) { hit = true; break }
    if (hit) { flush(); continue }
    run.push(w)
  }
  flush()
  const allChecks = [...checks, ...notes]
  const things = allChecks.length + leftovers.length
  return {
    changes, checks: allChecks, unused: leftovers, named: allT ? [] : [...depts], focus,
    used: used.map((u) => ({ phrase: u.said, setting: u.group, value: u.meaning })),
    status: !used.length ? 'failed' : things ? 'check' : 'ok',
  }
}

/**
 * The parse context for one app: every table of the field map as a source (sourceId = tableKey), its department name and
 * its own title as words. A mixed table's departments are its field's values (from `deptValues` by tableKey, or its rows
 * by tableKey, else its colour list and every whole-table department, which is what an old all-in-one table usually holds).
 */
export function parseContextFor(fieldMap: FieldMap, now: Date | number, opts: { weekStart?: 0 | 1; deptValues?: Record<string, string[]>; rows?: Record<string, NcRecord[]> } = {}): TcParseContext {
  const departments: TcParseDept[] = []
  const whole = fieldMap.tables.filter((t) => !t.deptField)
  for (const tm of fieldMap.tables) {
    const sid = tableKey(tm)
    if (!tm.deptField) { departments.push({ name: tm.name, sourceId: sid, synonyms: tm.title && tm.title !== tm.name ? [tm.title] : [] }); continue }
    let names: string[]
    const given = opts.deptValues && Object.hasOwn(opts.deptValues, sid) ? opts.deptValues[sid] : undefined
    const rows = opts.rows && Object.hasOwn(opts.rows, sid) ? opts.rows[sid] : undefined
    if (given) names = given
    else if (rows) names = departmentsOf({ common: fieldMap.common, tables: [tm] }, [{ id: 'x', connectionId: tm.connectionId, tableId: tm.tableId }], { x: rows }).map((d) => d.name)
    else names = [...Object.keys(tm.deptColors ?? {}), ...whole.map((t) => t.name)]
    for (const n of [...new Set(names.map((x) => String(x).trim()).filter(Boolean))]) departments.push({ name: n, sourceId: sid, mixed: true })
  }
  return { departments, commons: fieldMap.common, now, weekStart: opts.weekStart }
}

/**
 * The settings after "Apply": the old settings with the sentence's changes on top. Sources are kept (same id) when the
 * sentence chose the same table; a focused department stays only when the sentence names it.
 */
export function applyParse(cfg: TimeChartConfig, p: TcParseResult): TcFull {
  const c = tcConfig(cfg)
  const { sources: sids, departments, ...rest } = p.changes
  const out = tcConfig({ ...c, ...rest })
  if (rest.range !== 'custom') { delete out.from; delete out.to }
  if (sids) {
    const ids = new Set<string>(), list: TcSource[] = []
    for (const sid of sids) {
      const old = c.sources.find((s) => s.id === sid || tableKey(s) === sid)
      let src: TcSource
      if (old) src = { ...old }
      else {
        const i = sid.indexOf('|'), conn = i >= 0 ? sid.slice(0, i) : '', table = i >= 0 ? sid.slice(i + 1) : sid
        let id = `s_${table.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 't'}`
        while (ids.has(id) || c.sources.some((s) => s.id === id)) id += '_'
        src = { id, tableId: table }
        if (conn) src.connectionId = conn
      }
      ids.add(src.id)
      const d = departments && Object.hasOwn(departments, sid) ? departments[sid] : undefined
      if (d) src.departments = [...d]; else delete src.departments
      list.push(src)
    }
    out.sources = list
  }
  if (p.focus) out.focus = p.focus
  else if (out.focus && !p.named.some((d) => d.toLowerCase() === String(out.focus).toLowerCase())) delete out.focus
  if (out.chartType === 'stacked' && (out.compare !== 'none' || out.showAs === 'index' || out.measure.agg === 'avg')) out.chartType = 'auto'
  return out
}

/** The example sentences: the 7 from the spec, ones that once went wrong, the several-tables ones (the self-test uses all 28). */
export const TEST_SENTENCES = [
  'Ticket sales by department per week for the last 12 weeks, compared with the same weeks last year',
  'Daily takings this month vs last month, running total',
  'How many tickets did each department sell per month over the last 12 months, year on year, dotted',
  'Number of sales by channel this week vs last week',
  'Busiest days of the week for the last 3 months',
  'Average sale value per week since 1 September, as bars',
  'Revenue by department weekly this year vs last year and the period before',
  'takings last 7 days vs previous 7 days',
  'income per week, last 12 weeks vs previous 12 weeks',
  'money per month over the past 12 months compared with the 12 months before, stacked',
  'takings from 10 Dec to 20 Dec',
  'sales this month compare to last month',
  'revenue per week with a comparison to last year',
  'how many tickets did we sell last week',
  'revenue last quarter',
  'avg sale per week by created date',
  'tickets per week this month',
  'Compare classes and workshops weekly for the last 12 weeks vs last year',
  'Share of takings by department per month this year',
  'All departments on one chart with a total line, daily, last 30 days, takings',
  'Growth of each department since 1 September, weekly',
  'Gift vouchers and events revenue by month, separately',
  'everything except gift vouchers',
  'compare classes with last year',
  'workshops as a share of takings',
  'which department grew the most since september',
  'classes revenue by month for the last 12 months vs the 12 months before',
  'compare workshops, last year',
]
/** The examples under "Describe your chart" (click to fill the box). */
export const EXAMPLE_SENTENCES = [TEST_SENTENCES[17], TEST_SENTENCES[18], TEST_SENTENCES[1]]
