// A summary in plain words, written from real figures: "Orders are up 12% on the week before while ad spend is down 4%."
// The author writes the sentence and marks where the figures go; nothing is made up. Free of React so it can be tested.
//   {orders} or {value(orders)}   the number itself
//   {prev(orders)}                the number in the earlier days
//   {dir(orders)}                 up / down / flat, or your own words: {dir(orders, grew, fell, held steady)}
//   {pct(orders)}                 how much it changed, in percent (no sign: "up" or "down" says it)
//   {change(orders)}              how much it changed, as an amount
//   {before}                      what it is compared with: "the 7 days before"
//   {dates}                       the dates: "1 Dec to 22 Dec 2026"
import { deltaPlan, deltaResult, tileCurrency, changeText, tileDates } from './supersum-dates-core.ts'
import type { DeltaPlan } from './supersum-dates-core.ts'
import { figureValue, findFigure, formatResult } from './supersum-core.ts'
import type { RangeSel } from './daterange-core.ts'
import type { DateScope, SummaryConfig, SummaryFigure, SuperSumConfig } from './types'

type Row = Record<string, unknown>
export const SUMMARY_WORDS = ['value', 'prev', 'dir', 'pct', 'change'] as const
type Word = (typeof SUMMARY_WORDS)[number]
export type SummaryPart = { t: 'text'; text: string } | { t: 'fig'; word: Word; name: string; words: string[] } | { t: 'before' } | { t: 'dates' } | { t: 'bad'; text: string; why: string }
export interface SummarySpan { text: string; tone?: 'good' | 'bad' | 'neutral' }
export interface SummaryResult { spans: SummarySpan[]; notes: string[]; dates?: string }

/** The sentence cut into words and figures. A mark that can't be read is kept as it is, with the reason. */
export function readTemplate(template: string, figs: SummaryFigure[]): SummaryPart[] {
  const out: SummaryPart[] = []
  let at = 0
  for (const m of template.matchAll(/\{([^{}]*)\}/g)) {
    if (m.index > at) out.push({ t: 'text', text: template.slice(at, m.index) })
    at = m.index + m[0].length
    const body = m[1].trim(), call = /^([A-Za-z]+)\s*\(([^()]*)\)$/.exec(body)
    const bad = (why: string) => out.push({ t: 'bad', text: m[0], why })
    if (!call) {
      if (findFigure(figs, body)) out.push({ t: 'fig', word: 'value', name: body, words: [] })
      else if (/^before$/i.test(body)) out.push({ t: 'before' })
      else if (/^dates$/i.test(body)) out.push({ t: 'dates' })
      else bad(body ? `There is no figure called “${body}”.` : 'There is nothing between the { }.')
      continue
    }
    const word = call[1].toLowerCase() as Word, [name, ...words] = call[2].split(',').map((x) => x.trim())
    if (!SUMMARY_WORDS.includes(word)) bad(`“${call[1]}” is not one of ${SUMMARY_WORDS.join(', ')}.`)
    else if (!name || !findFigure(figs, name)) bad(name ? `There is no figure called “${name}”.` : `“${call[1]}( )” needs the name of a figure.`)
    else out.push({ t: 'fig', word, name, words })
  }
  if (at < template.length) out.push({ t: 'text', text: template.slice(at) })
  return out
}
/** What is wrong with a sentence, for the settings. */
export const templateProblems = (template: string, figs: SummaryFigure[]): string[] => [...new Set(readTemplate(template, figs).flatMap((p) => (p.t === 'bad' ? [`${p.text}: ${p.why}`] : [])))]

const COMPARES: Word[] = ['prev', 'dir', 'pct', 'change']
/** One figure as a super sum of its own, so its dates, its change and its currency follow exactly the same rules as a tile's. */
export function asTile(f: SummaryFigure, against: 'prev' | 'lastYear' = 'prev'): SuperSumConfig {
  const { format, decimals, currency, currencyField, goodWhen, ...fig } = f
  return { figures: [fig], mode: 'code', code: `[${f.name}]`, format, decimals, currency, currencyField, delta: { against, show: 'percent', ...(goodWhen ? { goodWhen } : {}) } }
}
/** The figures the sentence uses, and of those the ones whose change it speaks about. */
export function usedInTemplate(cfg: SummaryConfig): { used: SummaryFigure[]; compared: SummaryFigure[] } {
  const parts = readTemplate(cfg.template ?? '', cfg.figures), of = (ps: SummaryPart[]) => cfg.figures.filter((f) => ps.some((p) => p.t === 'fig' && findFigure(cfg.figures, p.name)?.id === f.id))
  return { used: of(parts), compared: of(parts.filter((p) => p.t === 'fig' && COMPARES.includes(p.word))) }
}
export const summaryPlan = (f: SummaryFigure, cfg: SummaryConfig, scope: DateScope | undefined, sel: RangeSel | null, now: number): DeltaPlan | undefined => deltaPlan(asTile(f, cfg.against), scope, sel, now)

/** The sentence written out. `rows` / `earlier` hold each figure's rows by id (undefined = still being read). */
export function writeSummary(cfg: SummaryConfig, scope: DateScope | undefined, sel: RangeSel | null, compare: 'none' | 'prev' | 'lastYear' | undefined, now: number, rows: Record<string, Row[] | undefined>, earlier: Record<string, Row[] | undefined>): SummaryResult {
  const notes: string[] = [], figs = cfg.figures, parts = readTemplate(cfg.template ?? '', figs)
  const note = (s: string) => { if (!notes.includes(s)) notes.push(s) }
  const { compared } = usedInTemplate(cfg)
  let before = '', dates: string | undefined
  const known = new Map<string, { value: string; prev: string; dir: -1 | 0 | 1; pct: string; change: string; tone?: SummarySpan['tone']; none?: boolean }>()
  for (const f of usedInTemplate(cfg).used) {
    const name = f.label || f.name, tile = asTile(f, cfg.against), own = { [f.id]: rows[f.id] ?? [] }, r = figureValue(f, own[f.id])
    const cur = tileCurrency(tile, own), look = cur ? { ...tile, prefix: cur.sign } : tile, say = (n: number) => formatResult(n, look)
    dates ??= tileDates(tile, scope, sel, compare, now)
    if (r.error) note(`${name}: ${r.error}`)
    if (r.truncated && !r.error) note(`${name}: only the first ${r.rows.toLocaleString('en-IE')} rows were read, so this number may be too low.`)
    if (cur?.mixed) note(`${name}: ${cur.mixed}`)
    const k = { value: cur?.mixed ? '—' : say(r.value), prev: '—', dir: 0 as -1 | 0 | 1, pct: '—', change: '—', none: true } as NonNullable<ReturnType<typeof known.get>>
    known.set(f.id, k)
    if (!compared.includes(f) || cur?.mixed || r.error) continue
    const plan = summaryPlan(f, cfg, scope, sel, now)
    if (!plan) { note(`${name}: a change needs dates. Choose which dates this element shows.`); continue }
    const out = deltaResult(tile, scope, plan, own, { [f.id]: earlier[f.id] ?? [] }, cur?.sign)
    if (!out) continue
    if ('note' in out) { note(`${name}: ${out.note.charAt(0).toLowerCase()}${out.note.slice(1)}.`); continue }
    before = plan.windows!.phrase
    if (plan.windows!.soFar) note('Changes compare finished days only.')
    const was = figureValue(f, earlier[f.id] ?? []).value
    k.none = false
    k.prev = say(was)
    if (out.delta.isNew) { k.dir = r.value > 0 ? 1 : 0; k.pct = 'from nothing'; k.change = 'from nothing'; continue }
    const amount = deltaResult({ ...tile, delta: { ...tile.delta!, show: 'amount' } }, scope, plan, own, { [f.id]: earlier[f.id] ?? [] }, cur?.sign)
    const bare = (s: string) => s.replace(/^[▲▼]\s*/, '').replace(/^[+−-]\s*/, '')
    k.dir = Math.sign(out.delta.dir) as -1 | 0 | 1; k.pct = bare(out.delta.text); k.change = amount && 'delta' in amount ? bare(amount.delta.text) : changeText(0, look, cur?.sign)
    if (f.goodWhen) k.tone = out.delta.tone
  }
  const spans: SummarySpan[] = []
  parts.forEach((p, i) => {
    if (p.t === 'text' || p.t === 'bad') { spans.push({ text: p.text }); return }
    if (p.t === 'before') { spans.push({ text: before || 'the period before' }); return }
    if (p.t === 'dates') { spans.push({ text: dates ?? 'all dates' }); return }
    const f = findFigure(figs, p.name)!, k = known.get(f.id)!, tone = COMPARES.includes(p.word) && p.word !== 'prev' ? k.tone : undefined
    if (p.word === 'value') { spans.push({ text: k.value }); return }
    if (p.word === 'dir') { spans.push({ text: k.none ? 'not compared' : k.dir > 0 ? p.words[0] || 'up' : k.dir < 0 ? p.words[1] || 'down' : p.words[2] || 'flat', ...(tone ? { tone } : {}) }); return }
    // "orders are flat 0% on last week" says it twice: right after its own "flat" (or "not compared") the size is left out
    const said = parts.slice(0, i).reverse().find((x) => !(x.t === 'text' && !x.text.trim()))
    if ((k.dir === 0 || k.none) && p.word !== 'prev' && said?.t === 'fig' && said.word === 'dir' && findFigure(figs, said.name)?.id === f.id) {
      const last = spans[spans.length - 1]
      if (last && /\s$/.test(last.text)) last.text = last.text.replace(/\s+$/, '')
      return
    }
    spans.push({ text: p.word === 'prev' ? k.prev : p.word === 'pct' ? k.pct : k.change, ...(tone ? { tone } : {}) })
  })
  return { spans: spans.filter((s) => s.text), notes, dates }
}
/** A first sentence to start from: each figure, and how it changed. */
export function starterTemplate(figs: SummaryFigure[]): string {
  const say = (f: SummaryFigure) => (f.label || f.name).trim(), low = (s: string) => (s.slice(0, 2) === s.slice(0, 2).toUpperCase() ? s : s.charAt(0).toLowerCase() + s.slice(1))
  if (!figs.length) return ''
  const list = figs.slice(0, 3).map((f, i) => `${i ? low(say(f)) : say(f).charAt(0).toUpperCase() + say(f).slice(1)}: {${f.name}}, {dir(${f.name})} {pct(${f.name})}`)
  return `${list.join('; ')} on {before}.`
}
