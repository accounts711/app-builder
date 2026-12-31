// How NocoDB compares an ordinary field with something, as SQL, for data read straight from Postgres: used for filter code
// (pgdb.mjs) and for the filters saved in a view (views.mjs), which NocoDB treats alike.
// Every rule here was found by asking a real NocoDB (2026.12) and looking at which records came back. What NocoDB itself refuses,
// or what is not certain to come out the same, throws: NocoDB is then asked. Comparisons leave the value to be read by Postgres
// as the column's own kind, as NocoDB does, so something that does not fit ("abc" in a number) is an error on both sides.
const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const no = (why) => { throw Object.assign(new Error(why), { status: 400 }) }
const TEXT = ['SingleLineText', 'LongText', 'Email', 'PhoneNumber', 'URL', 'GeoData'], NUMBER = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating'], BARE = ['Duration', 'Year'], CHOICE = ['SingleSelect', 'MultiSelect']
const PEOPLE = ['User', 'CreatedBy', 'LastModifiedBy'], DATES = ['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime']
const CMP = { gt: '>', lt: '<', gte: '>=', ge: '>=', lte: '<=', le: '<=' }
const OTHER = { null: 'notnull', notnull: 'null', empty: 'notempty', notempty: 'empty', blank: 'notblank', notblank: 'blank' }
/** Questions with a word and no value: (Field,blank). Filter code for NocoDB's data may use them as they are. */
export const WORDS = ['blank', 'notblank', 'null', 'notnull', 'empty', 'notempty', 'checked', 'notchecked']

/** The condition for an ordinary field's column, or undefined when NocoDB leaves such a filter out. `bare`: no value was given at all. `view`: it is saved in a view. */
export function compare(col, { op, sub, value = '', bare, view, zone, people = [], push, today }) {
  const c = qi(col.name), kind = col.uidt, v = String(value ?? '')
  const lost = () => no(`“${op}”${sub ? ` “${sub}”` : ''} with “${v}” on “${col.title}” is left to NocoDB.`)
  const text = TEXT.includes(kind), choice = CHOICE.includes(kind), who = PEOPLE.includes(kind), number = NUMBER.includes(kind) || BARE.includes(kind)
  if (DATES.includes(kind)) return dated(col, c, { op, sub: sub ?? (view && v.trim() && !['is', 'isnot'].includes(op) ? 'exactDate' : undefined), v, zone, push, today, lost })
  if (sub) lost()
  const plainText = (text && kind !== 'LongText') || kind === 'ID'
  if (view && (op === 'is' || op === 'isnot') && plainText && v.endsWith('blank')) lost()
  if (view && value === null) { // a filter whose value was never filled in
    if (op === 'is' && plainText) return `${c} IS NULL`
    if (op === 'eq' && plainText) return `${c} IS NULL`
    if (op === 'neq' && plainText) return 'TRUE'
    if (op === 'in' || (kind === 'ID' && op.endsWith('like'))) lost()
    if (CMP[op] && kind !== 'Checkbox' && kind !== 'JSON') return kind === 'Rating' && CMP[op].endsWith('=') ? `${c} IS NULL` : 'FALSE'
    if (/^n?(any|all)of$/.test(op) && (text || choice || who || ['Attachment', 'ID'].includes(kind))) return op.startsWith('n') ? `${c} IS NULL` : undefined
  }
  if (op === 'is' || op === 'isnot') {
    const word = v
    if (kind === 'Time' && !(op === 'is' && ['blank', 'notblank'].includes(word))) lost()
    if (kind === 'Checkbox' && ['true', 'false'].includes(word)) return empties(c, kind, (word === 'true') === (op === 'is') ? 'checked' : 'notchecked', lost)
    if (['true', 'false'].includes(word) && !number && !choice && !who && !['LongText', 'JSON', 'Attachment'].includes(kind)) lost()
    // (a word NocoDB does not know: the filter does nothing)
    if (!OTHER[word]) return undefined
    if (op === 'isnot' && ['blank', 'notblank'].includes(word) && ['SingleLineText', 'Email', 'PhoneNumber', 'URL', 'GeoData', 'ID', 'ForeignKey'].includes(kind)) return undefined
    if (kind === 'JSON' && ['null', 'notnull'].includes(word)) return undefined
    if (op === 'isnot' && word === 'empty' && TEXT.includes(kind) && kind !== 'LongText') return `NOT ${empties(c, kind, 'blank', lost)}`
    op = op === 'is' ? word : OTHER[word]
  } else if (['Checkbox', 'JSON'].includes(kind) && !op.endsWith('blank') && WORDS.slice(0, 6).includes(op)) lost()
  if (kind === 'ForeignKey' && ((WORDS.includes(op) && !op.endsWith('null')) || op === 'nlike' || (v === '' && !op.endsWith('null') && !/(any|all)of$/.test(op)))) lost() // (the key behind a link: NocoDB cannot ask it these)
  if (WORDS.includes(op)) return empties(c, kind, op, lost)
  if (kind === 'JSON') return json(c, op, v, bare, push, lost)
  const items = () => v.split(',').map((x) => push(x))
  const like = (x) => push(`%${x.replace(/^%([\s\S]*)%$/, '$1').replace(/[\\%_]/g, '\\$&')}%`)
  const plain = () => {
    if (CMP[op]) return `${c} ${CMP[op]} ${push(v)}`
    if (op === 'eq') return `${c} = ${push(v)}`
    if (op === 'neq' || op === 'not') return `(${c} <> ${push(v)} OR ${c} IS NULL)`
    if (op === 'like') return `${c}::text ILIKE ${like(v)}`
    if (op === 'nlike') return `(${c}::text NOT ILIKE ${like(v)} OR ${c}::text = '' OR ${c} IS NULL)`
    if (op === 'in') return `${c} IN (${items().join(', ')})`
    if (op === 'btw' || op === 'nbtw') { const p = v.split(','); if (p.length < 2) lost(); return `${c} ${op === 'nbtw' ? 'NOT ' : ''}BETWEEN ${push(p[0])} AND ${push(p[1])}` }
    return lost()
  }
  /** Any or all of some items, in a cell holding them with commas between ("a,b" or "a, b"). `one` finds a single item. */
  const several = (one, list = v.split(',')) => {
    const sql = list.map((x) => `(${one(`,${x},`)} OR ${one(`, ${x},`)})`).join(op.endsWith('anyof') ? ' OR ' : ' AND ')
    return op.startsWith('n') ? `(NOT (${sql}) OR ${c} IS NULL)` : `(${sql})`
  }
  // (written so that an empty cell counts the same as in NocoDB, also inside ~not)
  const many = /^n?(any|all)of$/.test(op), cell = `(',' || ${c}::text || ',')`, held = `concat(',', ${c}, ',')`
  if (bare && !['like', 'nlike', ...(number || choice || who || ['Time', 'LongText', 'Attachment'].includes(kind) ? ['eq'] : []), ...(number || choice || who || ['LongText', 'Attachment'].includes(kind) ? ['neq'] : [])].includes(op)) lost()
  const none = `(${c}::text = '' OR ${c} IS NULL)`, some = `(${c}::text <> '' OR ${c} IS NULL)`
  if (kind === 'LongText' && v === '' && !many && !CMP[op] && op !== 'in' && !op.endsWith('btw')) return { eq: `${c} IS NULL`, like: none, nlike: some }[op] ?? `(${c} <> '' AND ${c} IS NOT NULL)`
  if (kind === 'LongText' && op === 'nlike' && /[%_\\]/.test(v)) lost() // (NocoDB's own list and its count do not agree)
  if (text || kind === 'ForeignKey') {
    if (v === '' && op === 'nlike') return some
    if (!many) return plain()
    // (in a long text capitals count; in both, % and _ stand for anything)
    return several(kind === 'LongText' ? (x) => `${held} LIKE ${push(`%${x}%`)}` : (x) => `${cell} ILIKE ${push(`%${x}%`)}`)
  }
  const files = kind === 'Attachment'
  if (number || choice || who || files) {
    if (v === '' && op === 'eq') return `${c} IS NULL`
    if (v === '' && ['neq', ...(number ? [] : ['not'])].includes(op)) return number ? `${c} IS NOT NULL` : `(${c} <> '' AND ${c} IS NOT NULL)`
  }
  if (number) {
    if (many || op === 'not' || (BARE.includes(kind) && ['like', 'nlike'].includes(op))) lost()
    if (v === '' && op === 'like') return `${c} IS NULL`
    if (v === '' && op === 'nlike') return some
    if (['btw', 'nbtw'].includes(op)) { const p = v.split(','); if (p.length !== 2 || !p.every(isNumber)) lost() } else if (op !== 'in' && !isNumber(v)) lost()
    // an empty rating counts as no stars
    if (kind === 'Rating' && CMP[op] && ({ '<': 0 < v, '>=': 0 >= v, '<=': 0 <= v })[CMP[op]]) return `(${plain()} OR ${c} IS NULL)`
    return plain()
  }
  if (choice) {
    if (v === '' && op.endsWith('like')) return op === 'like' ? none : some
    if (op === 'nlike' && v.includes('\\')) lost() // (NocoDB's own list and its count do not agree)
    return many ? several((x) => `strpos(${cell}, ${push(x)}) > 0`) : plain()
  }
  if (files) { // (kept as a list in plain text, and searched as that)
    if (many) return several((x) => `${held} LIKE ${push(`%${x}%`)}`)
    if (v === '' && op.endsWith('like')) return empties(c, kind, op === 'like' ? 'blank' : 'notblank', lost)
    if (op === 'like') return `${c} LIKE ${like(v)}`
    return op === 'nlike' ? `(${c} NOT LIKE ${like(v)} OR ${c} = '' OR ${c} IS NULL)` : plain()
  }
  if (kind === 'ID') {
    if (!['Number', 'Decimal'].includes(col.base) || op === 'nlike' || (op === 'like' && ['', '0'].includes(v)) || bare) lost()
    if (many) return several((x) => `${cell} ILIKE ${push(`%${x}%`)}`)
    if (['in', 'btw', 'nbtw', 'like'].includes(op)) return plain()
    const n = v === '' ? '0' : isNumber(v) ? `${push(v.trim())}::numeric` : lost()
    return CMP[op] ? `${c} ${CMP[op]} ${n}` : op === 'eq' ? `${c} = ${n}` : `(${c} <> ${n} OR ${c} IS NULL)`
  }
  if (who) return person(c, { op, v, view, people, push, several, plain, lost })
  if (kind === 'Time') {
    if (many || ['like', 'nlike', 'in'].includes(op)) lost()
    if (v === '') return op === 'eq' ? `${c} IS NULL` : lost()
    return time(c, op, v, push, lost)
  }
  if (kind === 'Checkbox') {
    if (!['eq', 'neq'].includes(op)) lost()
    if (v === '') return op === 'eq' ? `${c} IS NULL` : lost()
    if (!['true', 'false', '1', '0'].includes(v)) lost()
    return op === 'eq' ? `${c} = ${push(v)}::boolean` : `(${c} <> ${push(v)}::boolean OR ${c} IS NULL)`
  }
  return lost()
}
const isNumber = (x) => x.trim() !== '' && Number.isFinite(Number(x)) && !/^\s*[+-]?0[xob]/i.test(x)

/** Is there anything in it? What counts as empty is not the same for every kind of field. */
function empties(c, kind, op, lost) {
  if (op === 'checked' || op === 'notchecked') return kind !== 'Checkbox' ? lost() : op === 'checked' ? `${c} = TRUE` : `(${c} IS NULL OR ${c} = FALSE)`
  const not = op.startsWith('not'), way = (yes) => (not ? `NOT ${yes}` : yes)
  if (kind === 'JSON') return op.endsWith('null') ? lost() : way(`(${c} IS NULL OR ${c}::text = '' OR ${c}::jsonb IN ('{}'::jsonb, '[]'::jsonb))`)
  if (op.endsWith('null')) return `${c} IS ${not ? 'NOT ' : ''}NULL`
  if (kind === 'Rating') return way(`(${c} IS NULL OR ${c} = 0)`) // (no stars is empty)
  if (NUMBER.includes(kind) || BARE.includes(kind) || kind === 'Checkbox' || kind === 'Time') return `${c} IS ${not ? 'NOT ' : ''}NULL`
  if (kind === 'ID') return op.endsWith('blank') ? `${c} IS ${not ? 'NOT ' : ''}NULL` : lost()
  if (op.endsWith('empty')) return not ? `(${c}::text <> '' OR ${c} IS NULL)` : `${c}::text = ''`
  if (kind === 'Attachment') return way(`(${c} IS NULL OR ${c}::text IN ('[]', 'null'))`)
  return way(`(${c} IS NULL OR ${c}::text = '')`)
}

/** A JSON field: anything that reads as JSON is compared as JSON (so {"a":1} finds { "a": 1 }), anything else as text. */
function json(c, op, v, bare, push, lost) {
  const blank = `(${c} IS NULL OR ${c}::text = '' OR ${c}::jsonb IN ('{}'::jsonb, '[]'::jsonb))`, not = ['neq', 'not', 'nlike'].includes(op)
  if (!not && !['eq', 'like'].includes(op)) lost()
  if (v === '') return not ? `NOT ${blank}` : blank
  if (op.endsWith('like') && v.includes('\\')) lost() // (NocoDB's own list and its count do not agree)
  const some = () => push(`%${v.replace(/^%([\s\S]*)%$/, '$1').replace(/[\\%_]/g, '\\$&')}%`)
  if (op.endsWith('like')) return op === 'like' ? `${c}::text ILIKE ${some()}` : `(${c}::text NOT ILIKE ${some()} OR ${c} IS NULL)`
  if (/\d{16}/.test(v)) lost() // (a number too long for JSON to keep whole)
  let is = `${c}::text = ${push(v)}`
  try { JSON.parse(v); is = is.replace('::text', '::jsonb') + '::jsonb' } catch { /* not JSON */ }
  return not ? `(NOT (${is}) OR ${c} IS NULL)` : is
}

/** People: the cell holds ids ("a" or "a,b"); they are asked for by id or email, and searched for by name. */
function person(c, { op, v, view, people, push, several, plain, lost }) {
  const low = (x) => String(x ?? '').toLowerCase(), search = op.endsWith('like')
  if (v === '' && search) return op === 'like' ? `(${c} = '' OR ${c} IS NULL)` : `(${c} <> '' OR ${c} IS NULL)`
  if (/@me\b/i.test(v) || !people.length) lost() // (whoever NocoDB takes the app to be; or nobody may be listed)
  const byName = (w) => people.find((p) => p.id === w || low(p.email) === low(w))
  /** The id for a word, or the word itself. (NocoDB versions differ about a full name, so that is left to it.) */
  const id = (word) => { const w = word.trim(), p = byName(w); if (!w) return word; if (!p && (w !== word || w.includes('@') || people.some((x) => low(x.display_name) === low(w)))) lost(); return p?.id ?? word }
  if (search) {
    const hit = byName(v), has = (x) => low(x).includes(low(v))
    if (/^%[\s\S]*%$/.test(v) || (!hit && people.some((p) => p.display_name && has(p.display_name) !== has(p.email)))) lost()
    const ids = hit ? [hit.id] : people.filter((p) => has(p.email)).map((p) => p.id)
    const found = ids.length ? `coalesce(string_to_array(replace(${c}, ' ', ''), ',') && ${push(ids)}::text[], FALSE)` : 'FALSE', sql = op === 'like' ? found : `(NOT (${found}) OR ${c} IS NULL)`
    // someone who is not in the list (NocoDB's own helpers, people who left) can have a name that fits: dividing by nothing stops the question, and NocoDB is asked
    return hit ? sql : `CASE WHEN string_to_array(replace(${c}, ' ', ''), ',') <@ ${push(people.map((p) => p.id))}::text[] OR ${c} IS NULL THEN ${sql} ELSE 1 / (length(${c}) - length(${c})) = 1 END`
  }
  if (/^n?(any|all)of$/.test(op)) return several((x) => `concat(',', ${c}, ',') LIKE ${push(`%${x}%`)}`, v.split(',').map(id))
  if (['eq', 'neq', 'not'].includes(op)) { const all = push(v.split(',').map(id).join(',')); return op === 'eq' ? `${c} = ${all}` : `(${c} <> ${all} OR ${c} IS NULL)` }
  // (in a view it looks people up here too, in filter code it takes what is written)
  return view && op === 'in' ? `${c} IN (${v.split(',').map((x) => push(id(x))).join(', ')})` : plain()
}

/** One field compared with another field of the same record (a view's filter can do that). */
export function compareFields(col, other, op, sub) {
  const a = qi(col.name), b = qi(other.name), kind = col.uidt, lost = () => no(`“${op}” between “${col.title}” and “${other.title}” is left to NocoDB.`)
  if (sub || PEOPLE.includes(kind) || ['JSON', 'Attachment'].includes(kind) || [...PEOPLE, 'JSON', 'Attachment'].includes(other.uidt)) lost()
  if (DATES.includes(kind)) return CMP[op] || ['eq', 'neq'].includes(op) ? 'FALSE' : lost() // (NocoDB finds nothing when dates are compared this way)
  if (op === 'like' || op === 'nlike') {
    if ([...BARE, 'Checkbox', 'Time', 'ID'].includes(kind)) lost()
    const has = `ILIKE ('%' || ${b} || '%')`
    return op === 'like' ? `${a}::text ${has}` : `(${a}::text NOT ${has} OR ${a}::text = '' OR ${a} IS NULL)`
  }
  if (kind === 'Checkbox' && CMP[op]) lost()
  return CMP[op] ? `${a} ${CMP[op]} ${b}` : op === 'eq' ? `${a} = ${b}` : op === 'neq' ? `(${a} <> ${b} OR ${a} IS NULL)` : lost()
}

function time(c, op, v, push, lost) {
  const at = (x) => { const m = x.trim().match(/^(?:\d{4}-\d{2}-\d{2} )?([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/); return m ? `${push(`${m[1]}:${m[2]}:${m[3] ?? '00'}`)}::time` : lost() }
  if (op === 'btw' || op === 'nbtw') { const p = v.split(','); return p.length > 1 ? `${c} ${op === 'nbtw' ? 'NOT ' : ''}BETWEEN ${at(p[0])} AND ${at(p[1])}` : lost() }
  return CMP[op] ? `${c} ${CMP[op]} ${at(v)}` : op === 'eq' ? `${c} = ${at(v)}` : `(${c} <> ${at(v)} OR ${c} IS NULL)`
}

const DAY = 86400000, HOUR = 3600000
const clocks = new Map()
/** How far a clock is from UTC at a moment, in ms. Throws for a zone that is not known. */
function away(zone, ms) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }))
  const p = Object.fromEntries(clocks.get(zone).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000
}
/** The moment a clock in this zone shows this time (given as if it were UTC), or undefined when the clock skips or repeats around it. */
function moment(zone, local) {
  const ms = local - away(zone, local - away(zone, local))
  return ms + away(zone, ms) === local && away(zone, ms - HOUR) === away(zone, ms) ? ms : undefined
}
/** `n` months later: the last day of a shorter month when the day does not exist in it. */
function months(ms, n) {
  const d = new Date(ms), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate()
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last))
}
const SHIFT = { today: (t) => t, tomorrow: (t) => t + DAY, yesterday: (t) => t - DAY, oneWeekAgo: (t) => t - 7 * DAY, oneWeekFromNow: (t) => t + 7 * DAY, oneMonthAgo: (t) => months(t, -1), oneMonthFromNow: (t) => months(t, 1), daysAgo: (t, n) => t - n * DAY, daysFromNow: (t, n) => t + n * DAY }
const WITHIN = { pastWeek: (t) => t - 7 * DAY, pastMonth: (t) => months(t, -1), pastYear: (t) => months(t, -12), pastNumberOfDays: SHIFT.daysAgo, nextWeek: (t) => t + 7 * DAY, nextMonth: (t) => months(t, 1), nextYear: (t) => months(t, 12), nextNumberOfDays: SHIFT.daysFromNow }
export const DATE_WORDS = [...Object.keys(SHIFT), 'exactDate', ...Object.keys(WITHIN)]

/** Dates and moments. Days are counted on the field's own clock (UTC when it has none), 24 hours from midnight, as NocoDB does. */
function dated(col, c, { op, sub, v, zone = 'UTC', push, today = Date.now(), lost }) {
  const day = col.uidt === 'Date'
  if (col.base !== (day ? 'Date' : 'DateTime')) lost()
  if (op === 'is' && ['blank', 'notblank'].includes(v)) op = v
  if (WORDS.includes(op) && !op.endsWith('checked')) return `${c} IS ${op.startsWith('not') ? 'NOT ' : ''}NULL`
  if (op === 'is' || op === 'isnot') return !sub && (v === '' || v === 'null') ? undefined : lost()
  if (!CMP[op] && !['eq', 'neq', 'not', 'isWithin'].includes(op)) lost()
  const asked = v.trim(), counted = /NumberOfDays$|^days/.test(sub ?? '')
  if ((!sub || sub === 'exactDate' || counted) && !asked) return undefined // (nothing filled in yet: the filter does nothing)
  if (!sub) lost()
  const n = !counted ? 0 : /^-?\d{1,5}$/.test(asked) ? Number(asked) : lost()
  if (day) zone = zone || 'UTC'
  let off
  try { off = away(zone, today) } catch { no(`the time zone of “${col.title}” is not known (${zone})`) }
  const now = Math.floor((today + off) / DAY) * DAY
  // (days counted from today keep today's distance from UTC, also across a clock change. On the day of the change itself: not certain)
  if (!day && sub !== 'exactDate' && away(zone, now - off) !== off) lost()
  const text = (ms) => (day ? `${push(new Date(ms).toISOString().slice(0, 10))}::date` : `${push(new Date(ms).toISOString())}::timestamptz${col.time === 'timestamptz' ? '' : " AT TIME ZONE 'UTC'"}`)
  const between = (from, to) => (day ? `${c} BETWEEN ${text(from)} AND ${text(to)}` : `(${c} >= ${text(from - off)} AND ${c} < ${text(to - off + DAY)})`)
  if (op === 'isWithin') {
    if (!Object.hasOwn(WITHIN, sub) || n < 0) lost()
    const edge = WITHIN[sub](now, n)
    return sub.startsWith('past') ? between(edge, now) : between(now, edge)
  }
  let from, exact
  if (sub === 'exactDate') {
    const m = asked.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/) ?? asked.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(Z|\+00:00)?$/), us = asked.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    const [y, mo = 1, d = 1, h, mi, s = 0] = m ? m.slice(1, 7).map((x) => (x === undefined ? x : Number(x))) : us ? [us[3], us[1], us[2]].map(Number) : lost()
    if (y < 1000 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) lost()
    let local = Date.UTC(y, mo - 1, d) // (30 February is 2 March)
    if (!day && h !== undefined) {
      const said = local + h * HOUR + mi * 60000 + s * 1000
      exact = m[7] ? said : moment(zone, said) ?? lost()
      local = Math.floor((exact + away(zone, exact)) / DAY) * DAY
    }
    from = day ? local : moment(zone, local) ?? lost()
  } else {
    if (!Object.hasOwn(SHIFT, sub)) lost()
    from = SHIFT[sub](now, n) - (day ? 0 : off)
  }
  const to = from + DAY
  if (op === 'eq') return day ? `${c} = ${text(from)}` : `(${c} >= ${text(from)} AND ${c} < ${text(to)})`
  if (op === 'neq' || op === 'not') return day ? `(${c} <> ${text(from)} OR ${c} IS NULL)` : `(${c} < ${text(from)} OR ${c} >= ${text(to)} OR ${c} IS NULL)`
  if (day || exact !== undefined) return `${c} ${CMP[op]} ${text(exact ?? from)}` // (with a time of day: that very moment)
  return { gt: `${c} >= `, gte: `${c} >= `, ge: `${c} >= `, lt: `${c} < `, lte: `${c} < `, le: `${c} < ` }[op] + text(['gt', 'lte', 'le'].includes(op) ? to : from)
}

/** What a list is put in order by, with its direction: the column itself (empty first going up), or for people their names (email addresses) instead of the ids in the cell, empty last. */
export function sortedBy(col, desc, people, params) {
  const c = qi(col.name)
  if (!PEOPLE.includes(col.uidt)) return `${c} ${desc ? 'DESC NULLS LAST' : 'ASC NULLS FIRST'}`
  if (people.some((p) => p.display_name)) no(`The order of “${col.title}”, which holds people, is left to NocoDB.`) // (not certain how it mixes names and addresses)
  params.push(people.map((p) => p.id), people.map((p) => p.email))
  // (someone who is not in the list: dividing by nothing stops the question, and NocoDB is asked)
  return `(SELECT string_agg(coalesce(p.name, (1 / (length(x.id) - length(x.id)))::text), ',' ORDER BY x.n) FROM unnest(string_to_array(${c}, ',')) WITH ORDINALITY x(id, n) LEFT JOIN unnest($${params.length - 1}::text[], $${params.length}::text[]) p(id, name) ON p.id = trim(x.id)) ${desc ? 'DESC NULLS FIRST' : 'ASC NULLS LAST'}`
}
