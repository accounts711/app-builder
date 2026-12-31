// NocoDB's Formula fields as SQL, for data read straight from Postgres (links.mjs `fieldOf` asks here).
// Every rule below was learnt by asking a real NocoDB (2026.12) and comparing answers. A function, or a mix of kinds of value,
// that was not seen to give NocoDB's exact answer throws `Unsure`: the field is then left to NocoDB.
const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"'
export class Unsure extends Error {}
const no = (why) => { throw new Unsure(why) }

// ---------- reading the text ----------
const ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v' }
/** The pieces of a formula: { t: 'num' | 'str' | 'field' | 'word' | 'op', v }. */
function pieces(s) {
  const out = []
  for (let i = 0; i < s.length;) {
    const c = s[i], rest = s.slice(i)
    let m
    if (/\s/.test(c)) { i++; continue }
    if ((m = /^\{\{\s*([\w-]+)\s*\}\}/.exec(rest))) out.push({ t: 'field', v: m[1] })
    else if ((m = /^(\d+(\.\d+)?|\.\d+)(?![\w.])/.exec(rest))) out.push({ t: 'num', v: m[1] })
    else if (c === '"' || c === "'") {
      let j = i + 1, v = ''
      for (; j < s.length && s[j] !== c; j++) v += s[j] === '\\' ? ESC[s[++j]] ?? s[j] ?? '' : s[j]
      if (j >= s.length) no('a text without an end')
      out.push({ t: 'str', v }); i = j + 1; continue
    } else if ((m = /^[A-Za-z_]\w*/.exec(rest))) out.push({ t: 'word', v: m[0].toUpperCase() })
    else if ((m = /^(==|!=|<=|>=|[-+*/%&=<>(),])/.exec(rest))) out.push({ t: 'op', v: m[0] })
    else no(`“${c}” in a formula`)
    i += m[0].length
  }
  return out
}
/** A formula as a tree. Loosest first: &, then = and !=, then more and less, then + and -, then * / %. */
export function parseFormula(text) {
  const list = pieces(String(text ?? '')); let i = 0
  const at = (...ops) => list[i]?.t === 'op' && ops.includes(list[i].v), need = (v) => { if (!at(v)) no(`“${v}” is missing`); i++ }
  const chain = (next, ...ops) => () => { let a = next(); while (at(...ops)) { const op = list[i++].v; a = { n: 'two', op: op === '=' ? '==' : op, a, b: next() } } return a }
  const one = () => {
    const p = list[i++]
    if (!p) no('the formula ends too early')
    if (p.t === 'num' || p.t === 'str' || p.t === 'field') return { n: p.t, v: p.v }
    if (p.t === 'word') { need('('); const args = []; if (!at(')')) do args.push(whole()); while (at(',') && ++i); need(')'); return { n: 'call', f: p.v, args } }
    if (p.v === '-') return { n: 'minus', a: one() }
    if (p.v === '(') { const a = whole(); need(')'); return a }
    return no(`“${p.v}” in a place it cannot be`)
  }
  const times = chain(one, '*', '/', '%'), plus = chain(times, '+', '-'), order = chain(plus, '<', '>', '<=', '>='), same = chain(order, '=', '==', '!='), whole = chain(same, '&')
  const tree = whole()
  if (i < list.length) no('more text after the formula')
  return tree
}
/** The ids of the fields a formula names. */
export const fieldsOf = (x) => (x.n === 'field' ? [x.v] : [x.a, x.b, ...(x.args ?? [])].filter(Boolean).flatMap(fieldsOf))

// ---------- as SQL ----------
// Every part becomes { sql, kind, ... }: kind is 'number' | 'text' | 'boolean' | 'date' | 'datetime' (a UTC time without a zone) | 'blank'.
// `sure`: never empty. `vague`: a number whose writing as text was not checked. `lit`: a text or number written in the formula.
/** A text of the formula in SQL: only hexadecimal digits of it are ever put in the question. */
const textSql = (v) => (v.includes('\0') ? no('a zero character') : v === '' ? `''::text` : `(convert_from(decode('${Buffer.from(v, 'utf8').toString('hex')}', 'hex'), 'UTF8') COLLATE "default")` /* (or accented letters lose their capitals) */)
const written = (x) => ({ text: () => x.sql, time: () => `(${x.sql})::text`, number: () => (x.vague ? no('a number as text') : `(${x.sql})::text`), date: () => `to_char(${x.sql}, 'YYYY-MM-DD')`, datetime: () => (x.vague ? no('this moment as text') : `replace(to_json(${x.sql}) #>> '{}', 'T', ' ')`), blank: () => 'NULL::text' }[x.kind]?.() ?? no(`a ${x.kind} as text`))
const leftMoment = () => { throw Object.assign(new Error('A text with a moment in it is left to NocoDB.'), { status: 400 }) }
/**
 * NocoDB looks for moments in every text a formula answers with ("2026-01-31 10:00:00", with or without parts of a second and an
 * offset) and writes them its own way: in UTC, whole seconds, "+00:00" behind it. (Only in the answer: LEN and the like see the text as it was.)
 */
const seen = (v) => (typeof v !== 'string' ? v ?? null : v.replace(/(\d?)(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.\d+)?([+-]\d{2}:\d{2})?/g, (all, before, day, time, zone) => {
  const d = new Date(`${day}T${time}${zone ?? 'Z'}`)
  if (before || Number.isNaN(+d) || (!zone && !d.toJSON().startsWith(`${day}T${time}`))) leftMoment()
  return d.toJSON().slice(0, 19).replace('T', ' ') + '+00:00'
}))
/** In a joined text nothing is an empty text, and yes / no is 1 / 0. */
const joined = (x) => (yesNo(x) ? `(CASE WHEN ${x.sql} THEN '1' ELSE '0' END)` : x.kind === 'blank' ? `''::text` : `coalesce(${written(x)}, '')`)
/** Does it count as "yes"? Never empty. */
const truthy = (x) => ({ boolean: () => `coalesce(${x.sql}, FALSE)`, number: () => `coalesce((${x.sql}) <> 0, FALSE)`, text: () => `coalesce((${x.sql}) <> '', FALSE)`, date: () => `((${x.sql}) IS NOT NULL)`, datetime: () => `((${x.sql}) IS NOT NULL)`, maybe: () => `coalesce(${x.sql}, FALSE)`, blank: () => 'FALSE' }[x.kind]?.() ?? no(`a ${x.kind} as yes or no`))
const isBlank = (x) => (/^json/.test(x.kind) ? no('JSON that is empty') : x.kind === 'text' ? `coalesce((${x.sql}) = '', TRUE)` : `((${x.sql}) IS NULL)`)
/** A yes / no as 1 / 0, also when it is empty. */
const bit = (x) => `(CASE WHEN ${x.sql} THEN 1 ELSE 0 END)`, yesNo = (x) => x.kind === 'boolean' || x.kind === 'maybe'
const number = (x) => (x.kind === 'number' ? `(${x.sql})` : x.kind === 'boolean' ? bit(x) : no(`a ${x.kind} where a number belongs`))
const timed = (x) => ['date', 'datetime'].includes(x.kind)
/** A whole number written in the formula (with or without a minus). */
const whole = (x) => (x.kind === 'number' && /^-?\d{1,6}$/.test(x.lit ?? '') ? Number(x.lit) : no('a number that is not written in the formula'))
/** `small`: also a length or a place in a text, and what is counted on from there. */
const size = (x) => (x.small ? `(${x.sql})::int` : whole(x))
const texty = (x) => (['text', 'number'].includes(x.kind) ? `(${written(x)})` : no(`a ${x.kind} where a text belongs`))
const many = (args, least, most = least) => (args.length < least || args.length > most ? no('an unexpected number of values') : args)

/** One result out of several: the same kind, or text when they differ. */
function either(list) {
  const kinds = [...new Set(list.map((x) => x.kind).filter((k) => k !== 'blank'))]
  if (!kinds.length) no('nothing but blanks')
  if (kinds.some((k) => /^json/.test(k))) no('JSON as one of several results')
  const digits = list.some((x) => x.digits)
  if (digits && kinds.length === 1 && list.some((x) => !x.digits && !x.small && !x.whole && x.kind !== 'blank')) no('a piece of a date or some other number')
  if (kinds.length === 1) return { kind: kinds[0], digits, vague: list.some((x) => x.vague), put: (x) => (x.kind === 'blank' ? 'NULL' : x.sql) }
  if (kinds.every((k) => ['date', 'datetime'].includes(k))) return { kind: 'datetime', vague: list.some((x) => x.vague), put: (x) => (x.kind === 'blank' ? 'NULL' : stamp(x)) }
  return { kind: 'text', put: (x) => (x.kind === 'boolean' ? `(${x.sql})::text` : written(x)) }
}
/** A sum over numbers only: `put` gets them as SQL. */
const sums = (a, put) => ({ sql: put(a.length ? a.map((x) => (x.kind === 'number' && !x.digits ? `(${x.sql})` : no(`a ${x.kind} among numbers`))) : no('no values')), kind: 'number' })
const places = (x) => { const n = whole(x); return Math.abs(n) <= 15 ? n : no('very many decimals') }
const toPlaces = (fn, x, n) => { const by = n ? places(n) : 0; if (by < 0) no('rounding before the point'); return `(${fn}(${x}::float8 * ${10 ** by}) / ${10 ** by})` }
// Days and times. NocoDB counts in UTC, whatever a field's own time zone says.
/** A date, a time, or a day written as "2026-01-31". */
const moment = (x) => (timed(x) ? x : x.kind === 'text' && /^[12]\d{3}-\d{2}-\d{2}$/.test(x.lit ?? '') && new Date(x.lit + 'T00:00:00Z').toJSON()?.startsWith(x.lit) ? { sql: `'${x.lit}'::date`, kind: 'date' } : no(`a ${x.kind} where a date belongs`))
const stamp = (x) => `(${moment(x).sql})::timestamp`
/** Now, in UTC. (On a database with another clock of its own NocoDB's answer is not known: that stops the question.) */
const NOW = `(CASE WHEN current_setting('TimeZone') IN ('UTC', 'Etc/UTC', 'GMT', 'Etc/GMT', 'UCT', 'Universal', 'Zulu') THEN now() AT TIME ZONE 'UTC' ELSE ('?' || current_setting('TimeZone'))::timestamp END)`
/** What is looked at and what is looked for: patterns written in the formula only. */
const pattern = (a, n) => { many(a, n); if (a[0].kind !== 'text' || a.slice(1).some((x) => x.lit === undefined || x.kind !== 'text')) no('a pattern that is not written in the formula'); return a.map((x) => `(${x.sql})`) }
/** What NocoDB makes of each piece of a date's format, for Postgres' to_char; everything else is written as it stands, [like this] too. */
const SHAPES = { YYYY: 'YYYY', YY: 'YY', MMMM: 'FMMonth', MMM: 'Mon', MM: 'MM', M: 'FMMM', DD: 'DD', Do: 'FMDDth', D: 'FMDD', dddd: 'FMDay', ddd: 'Dy', dd: 'Dy', d: 'D', HH: 'HH24', H: 'FMHH24', hh: 'HH12', h: 'FMHH12', mm: 'MI', m: 'FMMI', ss: 'SS', s: 'FMSS', SSS: 'MS', A: 'AM', a: 'am' }
function shape(format) {
  if (!format || /["\\]/.test(format)) no('a format that is not written in the formula, or with quotes in it')
  let out = '', words = ''
  const say = () => { if (words) out += `"${words}"`; words = '' }
  for (const [all, inside] of format.matchAll(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|SSS|A|a|[^]/gu)) {
    if (/^[Ll]$/.test(all)) no('a format in the way of a country')
    if (Object.hasOwn(SHAPES, all)) { say(); out += SHAPES[all] } else words += inside ?? all
  }
  say()
  return out
}
const URL_SIGNS = [['%', '%25'], [' ', '%20'], [':', '%3A'], ['/', '%2F'], ['?', '%3F'], ['#', '%23'], ['[', '%5B'], [']', '%5D'], ['@', '%40'], ['$', '%24'], ['&', '%26'], ['+', '%2B'], [',', '%2C'], [';', '%3B'], ['=', '%3D']]
const UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'year']
const SHORT = { seconds: 'second', s: 'second', minutes: 'minute', m: 'minute', hours: 'hour', h: 'hour', days: 'day', d: 'day', weeks: 'week', w: 'week', months: 'month', M: 'month', quarters: 'quarter', Q: 'quarter', years: 'year', y: 'year' }
const LONG = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800 }
/** A piece of a date: a number to count with, though NocoDB gives it as text when it is the whole answer. */
const piece = (name) => (a) => ({ sql: `extract(${name} from ${stamp(many(a, 1)[0])})::int`, kind: 'number', digits: true })
const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const FNS = {
  IF: (a) => {
    const [test, yes, other = { kind: 'blank', sql: 'NULL' }] = many(a, 2, 3), r = either([yes, other])
    return { sql: `(CASE WHEN ${truthy(test)} THEN ${r.put(yes)} ELSE ${r.put(other)} END)`, kind: r.kind, digits: r.digits, vague: r.vague, sure: yes.sure && other.sure }
  },
  SWITCH: (a) => {
    if (a.length < 3) no('an unexpected number of values')
    const [x, ...rest] = a, pairs = []
    while (rest.length > 1) pairs.push([rest.shift(), rest.shift()])
    const alike = (v) => (yesNo(v) ? { kind: 'number', sql: bit(v) } : v.kind === 'text' && x.kind === 'date' ? moment(v) : v), at = alike(x)
    for (const p of pairs) p[0] = alike(p[0])
    if (!['text', 'number', 'date'].includes(at.kind) || pairs.some(([w]) => w.kind !== at.kind && w.kind !== 'blank')) no('a SWITCH over another kind of value')
    const other = rest[0] ?? { kind: 'blank', sql: 'NULL' }, r = either([...pairs.map((p) => p[1]), other])
    return { sql: `(CASE ${pairs.map(([w, v]) => `WHEN (${at.sql}) ${w.kind === 'blank' ? 'IS NULL' : `= (${w.sql})`} THEN ${r.put(v)}`).join(' ')} ELSE ${r.put(other)} END)`, kind: r.kind, digits: r.digits, vague: r.vague }
  },
  AND: (a) => ({ sql: `(${a.map(truthy).join(' AND ') || no('no values')})`, kind: 'boolean', sure: true, cond: true }),
  OR: (a) => ({ sql: `(${a.map(truthy).join(' OR ') || no('no values')})`, kind: 'boolean', sure: true, cond: true }),
  NOT: (a) => ({ sql: `(NOT ${truthy(many(a, 1)[0])})`, kind: 'boolean', sure: true }),
  XOR: (a) => ({ sql: `(${many(a, 2).map(truthy).join(' <> ')})`, kind: 'boolean', sure: true }),
  CONCAT: (a) => ({ sql: `(${a.map(joined).join(' || ') || no('no values')})`, kind: 'text' }),
  UPPER: (a) => ({ sql: `upper(${texty(many(a, 1)[0])})`, kind: 'text' }),
  LOWER: (a) => ({ sql: `lower(${texty(many(a, 1)[0])})`, kind: 'text' }),
  TRIM: (a) => ({ sql: `btrim(${texty(many(a, 1)[0])})`, kind: 'text' }),
  LEN: (a) => ({ sql: `char_length(${texty(many(a, 1)[0])})`, kind: 'number', small: true }),
  LEFT: (a) => ({ sql: `left(${texty(many(a, 2)[0])}, ${size(a[1])})`, kind: 'text' }),
  RIGHT: (a) => ({ sql: `right(${texty(many(a, 2)[0])}, ${size(a[1])})`, kind: 'text' }),
  MID: (a) => ({ sql: `substr(${texty(many(a, 2, 3)[0])}, ${size(a[1])}${a[2] ? `, (CASE WHEN ${size(a[2])} < 0 THEN 0 ELSE ${size(a[2])} END)` : ''})`, kind: 'text' }),
  SEARCH: (a) => ({ sql: `strpos(${texty(many(a, 2)[0])}, ${texty(a[1])})`, kind: 'number', small: true }),
  REPLACE: (a) => ({ sql: `replace(${many(a, 3).map(texty).join(', ')})`, kind: 'text' }),
  REPEAT: (a) => ({ sql: `repeat(${texty(many(a, 2)[0])}, ${size(a[1])})`, kind: 'text' }),
  REGEX_MATCH: (a) => { const [x, p] = pattern(a, 2); return { sql: `(CASE WHEN ${x} ~ ${p} THEN 1 ELSE 0 END)`, kind: 'number', small: true, sure: true } },
  REGEX_EXTRACT: (a) => { const [x, p] = pattern(a, 2); return { sql: `substring(${x} from ${p})`, kind: 'text' } },
  REGEX_REPLACE: (a) => { const [x, p] = pattern(a, 3); return { sql: `regexp_replace(${x}, ${p}, ${a[2].sql}, 'g')`, kind: 'text' } },
  // (NocoDB keeps the digits and points of a text: every "-" turns the sign, a "%" anywhere makes hundredths, and two points make nothing)
  VALUE: (a) => {
    const [x] = many(a, 1), t = `(${x.sql})`
    if (x.kind === 'number') return { sql: `${t}::float8`, kind: 'number' }
    if (x.kind !== 'text') no('VALUE of another kind')
    return { sql: `(CASE WHEN ${t} ~ '[.][^.]*[.]' THEN NULL ELSE pow(-1, length(regexp_replace(${t}, '[^-]', '', 'g'))) * nullif(nullif(regexp_replace(${t}, '[^\\d.]+', '', 'g'), ''), '.')::numeric / (CASE WHEN strpos(${t}, '%') > 0 THEN 100 ELSE 1 END) END)`, kind: 'number' }
  },
  BLANK: (a) => (many(a, 0), { sql: 'NULL', kind: 'blank' }),
  ISBLANK: (a) => { const [x] = many(a, 1); return { sql: x.kind === 'maybe' ? no('a yes / no of another table') : isBlank(x), kind: 'boolean', sure: true } },
  ISNOTBLANK: (a) => ({ sql: `(NOT ${FNS.ISBLANK(a).sql})`, kind: 'boolean', sure: true }),
  TRUE: (a) => (many(a, 0), { sql: '1', kind: 'number', sure: true }),
  FALSE: (a) => (many(a, 0), { sql: '0', kind: 'number', sure: true }),
  MIN: (a) => sums(a, (l) => `least(${l.join(', ')})`),
  MAX: (a) => sums(a, (l) => `greatest(${l.join(', ')})`),
  SUM: (a) => sums(a, (l) => `(${l.map((x) => `coalesce(${x}, 0)`).join(' + ')})`),
  AVG: (a) => sums(a, (l) => (l.length === 1 ? l[0] : `((${l.map((x) => `coalesce(${x}, 0)`).join(' + ')})::float8 / ${l.length})`)),
  ROUND: (a) => sums([many(a, 1, 2)[0]], ([x]) => `round(${x}::numeric, ${a[1] ? places(a[1]) : 0})`),
  ROUNDUP: (a) => sums([many(a, 1, 2)[0]], ([x]) => toPlaces('ceil', x, a[1])),
  ROUNDDOWN: (a) => sums([many(a, 1, 2)[0]], ([x]) => toPlaces('floor', x, a[1])),
  CEILING: (a) => sums(many(a, 1), ([x]) => `ceil(${x})`),
  FLOOR: (a) => sums(many(a, 1), ([x]) => `floor(${x})`),
  ABS: (a) => sums(many(a, 1), ([x]) => `abs(${x})`),
  MOD: (a) => two('%', ...many(a, 2)),
  EXP: (a) => sums(many(a, 1), ([x]) => `exp(${x})`),
  SQRT: (a) => sums(many(a, 1), ([x]) => `(CASE WHEN ${x} >= 0 THEN sqrt(${x}) END)`),
  LOG: (a) => (many(a, 1, 2).length === 1 ? sums(a, ([x]) => `(CASE WHEN ${x} > 0 THEN log(${x}) END)`) : sums(a, ([base, x]) => `(CASE WHEN ${base} > 0 AND ${base} <> 1 AND ${x} > 0 THEN log(${base}, ${x}) END)`)),
  POWER: (a) => {
    const n = many(a, 2)[1].lit
    if (/^\d+(\.\d+)?$/.test(n ?? '')) return sums([a[0]], ([x]) => (n.includes('.') ? `(CASE WHEN ${x} >= 0 THEN power(${x}, ${n}) END)` : `power(${x}, ${n})`))
    return sums(a, ([x, y]) => `(CASE WHEN (${x} < 0 AND ${y} <> floor(${y})) OR (${x} = 0 AND ${y} < 0) THEN NULL ELSE pow(${x}, ${y}) END)`)
  },
  EVEN: (a) => sums(many(a, 1), ([x]) => `(CASE WHEN ${x} >= 0 THEN ceil(${x} / 2.0) * 2 ELSE floor((${x} + 2) / 2.0) * 2 - 2 END)`),
  ODD: (a) => sums(many(a, 1), ([x]) => `(CASE WHEN ${x} >= 0 THEN ceil((${x} - 1) / 2.0) * 2 + 1 ELSE floor((${x} + 1) / 2.0) * 2 - 1 END)`),
  COUNT: (a) => ({ sql: `(${a.map((x) => (x.kind === 'number' ? `(${x.sql} IS NOT NULL)::int` : x.kind === 'text' ? '0' : no('a count of other things'))).join(' + ') || no('no values')})`, kind: 'number' }),
  COUNTA: (a) => ({ sql: `(${a.map((x) => (['number', 'text'].includes(x.kind) ? `(NOT ${isBlank(x)})::int` : no('a count of other things'))).join(' + ') || no('no values')})`, kind: 'number' }),
  TODAY: (a) => (many(a, 0), { sql: `(${NOW})::date`, kind: 'date', sure: true }),
  NOW: (a) => (many(a, 0), { sql: NOW, kind: 'datetime', sure: true, vague: true }),
  DATEADD: (a) => {
    const [x, n, unit] = many(a, 3)
    if (n.kind !== 'number' || !UNITS.includes(unit.lit)) no('DATEADD with another unit')
    return { sql: `(${stamp(x)} + (${written(n)} || ' ${unit.lit}')::interval)`, kind: 'datetime', vague: x.vague }
  },
  DATETIME_DIFF: (a) => {
    const [x, y, unit] = many(a, 2, 3), u = unit ? Object.hasOwn(SHORT, unit.lit ?? '') ? SHORT[unit.lit] : no('DATETIME_DIFF with another unit') : 'second'
    const [p, q] = [stamp(x), stamp(y)], gone = (part, by) => `(extract(year from ${p}) * ${by} + extract(${part} from ${p}) - extract(year from ${q}) * ${by} - extract(${part} from ${q}))::int`
    if (u === 'month') return { sql: gone('month', 12), kind: 'number' }
    if (u === 'quarter') return { sql: gone('quarter', 4), kind: 'number' }
    if (u === 'year') return { sql: `extract(year from age(${p}, ${q}))::int`, kind: 'number' }
    // (counted in whole seconds; more than 68 years of those is too many for NocoDB, and for this)
    if (['second', 'minute', 'hour'].includes(u)) return { sql: `(extract(epoch from (${p} - ${q}))::int / ${LONG[u]})`, kind: 'number' }
    return { sql: `trunc(extract(epoch from (${p} - ${q})) / ${LONG[u]})`, kind: 'number' }
  },
  DATESTR: (a) => { const [x] = many(a, 1); return timed(x) ? { sql: `to_char(${x.sql}, 'YYYY-MM-DD')`, kind: 'text' } : no('DATESTR of another kind') },
  DATETIME_FORMAT: (a) => { const [x, f = { kind: 'text', lit: 'YYYY-MM-DD HH:mm' }] = many(a, 1, 2); return { sql: `to_char(${stamp(x)}, ${textSql(shape(f.kind === 'text' ? f.lit : ''))})`, kind: 'text' } },
  DAY: piece('day'), MONTH: piece('month'), YEAR: piece('year'), HOUR: piece('hour'),
  WEEKDAY: (a) => { const [x, from] = many(a, 1, 2), i = from ? WEEK.indexOf(from.lit) : 0; if (i < 0) no('WEEKDAY from another day'); return { sql: `((extract(isodow from ${stamp(x)})::int - 1 + ${7 - i}) % 7)`, kind: 'number' } },
  URL: (a) => { const [x, name] = many(a, 1, 2); if (x.kind !== 'text' || (name && !/^[^()\\]+$/.test(name.lit ?? ''))) no('URL of another kind'); return { sql: `('URI::( ' || replace(replace(${joined(x)}, '(', '\\('), ')', '\\)') || ' )'${name ? ` || ' LABEL::( ' || ${name.sql} || ' )'` : ''})`, kind: 'text' } },
  COUNTALL: (a) => ({ sql: String(a.length || no('no values')), kind: 'number', sure: true }),
}
FNS.SUBSTR = FNS.MID
/** With a fourth value only that one is replaced, counted from the start, or from the end when it is less than 0. */
FNS.SUBSTITUTE = (a) => {
  if (many(a, 3, 4).length === 3) return FNS.REPLACE(a)
  const n = whole(a[3]), d = a[1].kind === 'text' && a[1].lit ? a[1].sql : no('SUBSTITUTE of a text that is not written in the formula')
  if (!n) no('SUBSTITUTE of number 0')
  return { sql: `(SELECT CASE WHEN o.p > 0 THEN substr(o.t, 1, o.p - 1) || ${texty(a[2])} || substr(o.t, o.p + ${[...a[1].lit].length}) ELSE o.t END FROM (SELECT m.t, CASE WHEN m.i BETWEEN 1 AND cardinality(m.a) - 1 THEN char_length(array_to_string(m.a[1:m.i], ${d})) + 1 ELSE 0 END AS p FROM (SELECT l.t, l.a, ${n > 0 ? n : `cardinality(l.a) ${n}`} AS i FROM (SELECT s.t, string_to_array(s.t, ${d}) AS a FROM (SELECT ${texty(a[0])} AS t OFFSET 0) s OFFSET 0) l OFFSET 0) m OFFSET 0) o)`, kind: 'text' }
}
FNS.URLENCODE = (a) => ({ sql: URL_SIGNS.reduce((x, [sign, code]) => `replace(${x}, '${sign}', '${code}')`, texty(many(a, 1)[0])), kind: 'text' })
/** A value out of a JSON field, by a path written in the formula (".a.b", ".list[0]"). It is an answer only: nothing else is worked out with it. */
FNS.JSON_EXTRACT = (a) => { const [x, path] = many(a, 2); if (x.kind !== 'json field' || !/^(\.[A-Za-z_]\w*(\[\d{1,4}\])*)+$/.test(path.lit ?? '')) no('JSON_EXTRACT of another kind'); return { sql: `jsonb_path_query_first(regexp_replace((${x.sql})::text, '\\\\u0000', 'u0000', 'g')::jsonb, '$${path.lit}'::jsonpath)`, kind: 'json' } }
/** What the record itself says: its key, and when it was made and last changed. */
const OWN = { RECORD_ID: (c) => c.pk, CREATED_TIME: (c) => c.uidt === 'CreatedTime' && c.name === 'created_at', LAST_MODIFIED_TIME: (c) => c.uidt === 'LastModifiedTime' && c.name === 'updated_at' }

function two(op, a, b) {
  if (op === '+' && [a, b].some((x) => x.kind === 'boolean' && !x.column && !(x === a && x.cond))) no('a yes / no added to something')
  if (op === '&' || (op === '+' && ([a, b].some((x) => x.kind === 'text') || a.digits || b.digits || (timed(a) && b.kind === 'number') || (a.cond && b.kind === 'number')))) return FNS.CONCAT([a, b])
  if (op === '-' && timed(a) && timed(b)) return FNS.DATETIME_DIFF([a, b, { kind: 'text', lit: 'minutes' }])
  if (['+', '-', '*', '/', '%'].includes(op)) {
    const x = number(a), y = number(b)
    if (op === '/') return { sql: `((${x})::float8 / nullif((${y})::float8, 0))`, kind: 'number' }
    if (op === '%') return { sql: `(${x}::numeric % nullif(${y}::numeric, 0))`, kind: 'number' }
    return { sql: `(${x} ${op} ${y})`, kind: 'number', small: a.small && b.small && op !== '*', vague: a.vague || b.vague }
  }
  const same = op === '==' || op === '!='
  if (same) for (const [x, y] of [[a, b], [b, a]]) if (timed(x) && y.lit === '') return { sql: op === '==' ? 'FALSE' : `((${x.sql}) IS NOT NULL)`, kind: 'boolean', sure: true, cond: true } // (an empty date is not "")
  if (same) for (const [x, y] of [[a, b], [b, a]]) if (y.kind === 'blank' || (y.lit === '' && x.kind === 'text')) {
    if (x.kind === 'blank' || (yesNo(x) && !x.column)) no('a comparison of blanks')
    const sql = isBlank(x)
    return { sql: op === '==' ? sql : `(NOT ${sql})`, kind: 'boolean', sure: true, cond: true }
  }
  let x, y
  if (timed(a) && b.kind === 'text') b = moment(b)
  if (timed(b) && a.kind === 'text') a = moment(a)
  if ([a, b].some((v) => /^json/.test(v.kind))) no('a comparison of JSON')
  if ((a.kind === b.kind && (same || !yesNo(a)) && a.kind !== 'blank') || (same && yesNo(a) && yesNo(b))) [x, y] = [`(${a.sql})`, `(${b.sql})`]
  else if (timed(a) && timed(b)) [x, y] = [`(${a.sql})::timestamp`, `(${b.sql})::timestamp`]
  else if (same && [a, b].every((v) => ['number', 'text'].includes(v.kind))) [x, y] = [`(${written(a)})`, `(${written(b)})`]
  else if (same && [a, b].every((v) => v.kind === 'number' || yesNo(v))) [x, y] = [a, b].map((v) => (yesNo(v) ? bit(v) : `(${v.sql})`))
  else no(`a ${a.kind} compared with a ${b.kind}`)
  // (equal or not is always said, also for an empty value; more or less is not)
  return same ? { sql: `coalesce(${x} ${op === '==' ? '=' : '<>'} ${y}, FALSE)`, kind: 'boolean', sure: true, cond: true } : { sql: `(${x} ${op} ${y})`, kind: 'boolean', cond: true }
}
/** A tree as SQL. `cell(id)`: a field as one of these parts. */
export function compile(x, cell) {
  const out = part(x, cell)
  return out.sql.length > 60000 ? no('a very long formula') : out
}
function part(x, cell) {
  switch (x.n) {
    case 'num': { const v = String(Number(x.v)); return /^\d{1,15}(\.\d+)?$/.test(v) ? { sql: v, kind: 'number', lit: v, small: /^\d{1,6}$/.test(v), sure: true } : no('a very long number') }
    case 'str': return { sql: textSql(x.v), kind: 'text', lit: x.v, sure: true }
    case 'field': return cell(x.v)
    case 'minus': { const a = compile(x.a, cell); return { ...a, digits: undefined, sql: `(0 - ${number(a)})`, kind: 'number', lit: a.lit && !a.lit.startsWith('-') ? '-' + a.lit : undefined } }
    case 'two': return two(x.op, compile(x.a, cell), compile(x.b, cell))
  }
  if (Object.hasOwn(OWN, x.f)) return (many(x.args, 0), cell(x.f))
  const fn = Object.hasOwn(FNS, x.f) ? FNS[x.f] : no(`the function ${x.f}`)
  return fn(x.args.map((a) => compile(a, cell)))
}

const TEXTS = ['SingleLineText', 'LongText', 'Email', 'PhoneNumber', 'URL', 'SingleSelect', 'MultiSelect'], NUMBERS = ['ID', 'ForeignKey', 'Number', 'Decimal', 'Currency', 'Percent', 'Year', 'Duration']
/** A field with a column of its own. */
function column(c) {
  const sql = `t.${qi(c.name)}`
  if (TEXTS.includes(c.uidt)) return ['text', 'character varying'].includes(c.type) ? { sql: c.type === 'text' ? sql : `${sql}::text`, kind: 'text' } : no('a text kept another way')
  if (NUMBERS.includes(c.uidt)) return ['integer', 'bigint', 'smallint', 'numeric', 'double precision'].includes(c.type) ? { sql, kind: 'number', ...(['integer', 'smallint'].includes(c.type) ? { small: true } : c.type === 'bigint' ? { whole: true } : {}) } : no('a number kept another way')
  if (c.uidt === 'Rating' && ['integer', 'bigint', 'smallint'].includes(c.type)) return { sql, kind: 'number', small: c.type !== 'bigint' }
  if (c.uidt === 'Checkbox' && c.type === 'boolean') return { sql: `coalesce(${sql}, FALSE)`, kind: 'boolean', sure: true, column: true }
  if (c.uidt === 'Date' && c.type === 'date') return { sql, kind: 'date' }
  if (['DateTime', 'CreatedTime', 'LastModifiedTime'].includes(c.uidt) && c.time) return { sql: c.time === 'timestamptz' ? `(${sql} AT TIME ZONE 'UTC')` : sql, kind: 'datetime', vague: c.time === 'timestamptz' }
  if (c.uidt === 'JSON' && /^jsonb?$/.test(c.type)) return { sql, kind: 'json field' }
  if (c.uidt === 'Time' && c.type === 'time without time zone') return { sql, kind: 'time' }
  return no(`a ${c.uidt} field`)
}
const DEEP = 8
/** A Formula field for links.mjs `fieldOf`. `plainOf(field)`: the plain value of another worked-out field, when it has one. */
export async function formulaOf(field, here, fields, plainOf, deep = 0) {
  try {
    const whole = async (f) => {
      if (deep > DEEP || !f.colOptions?.formula || f.colOptions.error) no('a formula that cannot be read')
      const tree = parseFormula(f.colOptions.formula), cells = new Map()
      for (const id of new Set(fieldsOf(tree))) {
        const own = here.find((c) => c.id === id), other = own ? undefined : fields.find((c) => c.id === id)
        if (own) cells.set(id, column(own))
        else if (other?.uidt === 'Formula') { const r = await formulaOf(other, here, fields, plainOf, deep + 1); cells.set(id, r && r.part.kind !== 'blank' ? r.part : no('a formula in the formula')) }
        else { const p = other && !other.special ? await plainOf(other) : undefined; cells.set(id, p && ['text', 'number', 'date', 'boolean'].includes(p.kind) ? { sql: p.sql, kind: p.kind === 'boolean' ? 'maybe' : p.kind } : no('a field worked out from other tables')) }
      }
      const own = (f) => { const l = here.filter(OWN[f]); if (new Set(l.map((c) => c.name)).size !== 1) no('a record without that of its own'); const x = column(l[0]); return f === 'RECORD_ID' ? { sql: written({ ...x, vague: false }), kind: 'text' } : x }
      return { ...compile(tree, (id) => (Object.hasOwn(OWN, id) ? own(id) : cells.get(id))), lit: undefined }
    }
    const x = await whole(field)
    if (x.kind === 'maybe') no('a yes / no of another table by itself')
    if (x.kind === 'json field') no('a JSON field by itself')
    const sql = x.kind === 'blank' ? 'NULL::json' : `to_json(${x.kind === 'date' ? written(x) : x.kind === 'datetime' ? `(to_char(${x.sql}, 'YYYY-MM-DD HH24:MI:SS') || '+00:00')` : x.digits ? `(${x.sql})::text` : x.kind === 'text' ? `left(${x.sql}, 100000)` : x.sql})` // (NocoDB gives no more of a text than this)
    return { sql: `(${sql})`, read: (v) => (x.kind === 'text' ? seen(v) : v ?? null), ...(x.kind === 'blank' || x.kind === 'time' || x.kind === 'json' || x.digits ? {} : { plain: { sql: x.sql, kind: x.kind, ...(x.kind === 'datetime' ? { time: 'timestamp' } : {}) } }), part: x }
  } catch (e) { if (e instanceof Unsure) return undefined; throw e }
}

/**
 * Buttons, barcodes and QR codes, for links.mjs `fieldOf`. A button gives its label and the page it opens or the webhook it calls, a barcode
 * the value of the field it is made from, and a QR code is left out of NocoDB's records altogether. Other buttons are left to NocoDB.
 */
export async function codeOf(field, here, fields, plainOf) {
  const o = field.colOptions
  if (o?.error) return undefined
  if (field.uidt === 'QrCode') return { sql: 'NULL::json', read: () => undefined }
  if (field.uidt === 'Barcode') {
    const c = here.find((x) => x.id === o?.fk_barcode_value_column_id)
    if (!c || !([...TEXTS.slice(0, 5), ...NUMBERS].includes(c.uidt))) return undefined
    return { sql: `to_json(t.${qi(c.name)})`, read: (v, shown) => shown(c, v) }
  }
  if (typeof o?.label !== 'string') return undefined
  if (o.type === 'webhook') return { sql: 'NULL::json', read: () => ({ type: 'webhook', label: o.label, fk_webhook_id: o.fk_webhook_id ?? null }) }
  if (o.type !== 'url') return undefined
  const how = await formulaOf(field, here, fields, plainOf)
  if (how?.part.kind !== 'text') return undefined
  return { sql: how.sql, read: (v) => (seen(v) === (v ?? null) ? { type: 'url', label: o.label, url: v ?? null } : leftMoment()) }
}
