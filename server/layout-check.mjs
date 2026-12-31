// Checks a design before it is saved: settings of the wrong kind (a word where a list belongs) are refused, naming the page,
// the element and the setting. Only the kind is checked: unknown settings and element types are left alone, because a newer
// builder may have made them, and parts that are merely missing are filled in when the element is drawn (normalize-core.ts).
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const LISTS = ['actions', 'filterBar', 'editRoles', 'editFields', 'popupEditFields', 'allowFilterFields', 'columns', 'rules', 'filters', 'fields', 'laneOrder', 'hiddenLanes', 'moveSet', 'subtitleFields', 'sources', 'searchFields', 'lineFields']
const OBJECTS = ['record', 'style', 'sort', 'button', 'tile', 'calendar', 'timeline', 'supersum', 'form', 'review', 'timechart', 'dateScope', 'drill', 'summary', 'related', 'alert', 'times', 'paste', 'startHidden', 'cards']
/** Lists of objects inside an element's own settings: [settings key, list key]. */
const INNER = [['calendar', 'sources'], ['supersum', 'figures'], ['supersum', 'terms'], ['supersum', 'colors'], ['review', 'sources'], ['timechart', 'sources'], ['timechart', 'measures'], ['timechart', 'targets'], ['summary', 'figures'], ['drill', 'filters'], ['alert', 'figures'], ['alert', 'showWhen'], ['alert', 'texts'], ['startHidden', 'filters'], ['related', 'filters'], ['related', 'sort']]
/** Settings inside a group that must be a list, a group or some text: [group, setting, kind]. */
const PARTS = [['drill', 'columns', 'list'], ['calendar', 'heat', 'group'], ['supersum', 'spark', 'group'], ['supersum', 'breakdown', 'group'], ['summary', 'template', 'text'], ['related', 'paths', 'list'], ['related', 'fields', 'list'], ['related', 'editFields', 'list'], ['related', 'searchFields', 'list'], ['related', 'countBy', 'group'], ['tile', 'from', 'group'], ['tile', 'sub', 'group'], ['alert', 'template', 'text'], ['paste', 'fields', 'list'], ['times', 'weekly', 'group'], ['times', 'blocked', 'group'], ['times', 'roles', 'list'], ['related', 'people', 'group'], ['cards', 'photo', 'text'], ['cards', 'title', 'text'], ['cards', 'lines', 'text'], ['cards', 'pill', 'text'], ['cards', 'tag', 'text'], ['cards', 'groupLead', 'text'], ['cards', 'groupSub', 'text'], ['cards', 'groupNote', 'text']]
const KINDS = { list: [Array.isArray, 'a list'], group: [isObj, 'a group of settings ({ … })'], text: [(v) => typeof v === 'string', 'some text'] }
/** What a super sum's `breakdown` must look like: each setting's test, and how to say it. (The same tests as splitFit in normalize-core.ts.) */
const SPLIT_SHOW = ['amount', 'share', 'change']
const SPLIT = {
  by: [(v) => typeof v === 'string', 'the name of a column'], items: [(v) => Array.isArray(v) && v.every((x) => isObj(x) || typeof x === 'string'), 'a list such as [{ "value": "…", "label": "…" }]'],
  show: [(v) => Array.isArray(v) && v.every((x) => SPLIT_SHOW.includes(x)), `a list of ${SPLIT_SHOW.join(', ')}`], rest: KINDS.text, linkPage: KINDS.group,
}
/** What some settings of a chart over time must look like. (The same tests as CHART in normalize-core.ts.) */
const whole = (lo, hi) => [(v) => Number.isInteger(v) && v >= lo && v <= hi, `a whole number from ${lo} to ${hi}`], oneOf = (list) => [(v) => list.includes(v), `one of ${list.join(', ')}`]
const names = (v) => isObj(v) && Object.values(v).every((x) => typeof x === 'string'), yesNo = [(v) => typeof v === 'boolean', 'true or false']
const CHART = {
  showAs: oneOf(['amount', 'share', 'index', 'difference', 'differencePct']),
  gapFill: [(v) => isObj(v) && typeof v.a === 'string' && typeof v.b === 'string' && (v.good === undefined || v.good === null || ['aAbove', 'bAbove'].includes(v.good)), 'a group such as { "a": "sales", "b": "costs", "good": "aAbove" }'],
  maxGroups: whole(2, 15), startShown: whole(1, 15), legendOrder: oneOf(['size', 'az', 'fixed']), autoSummary: yesNo, viewerDates: yesNo,
  splitExclude: [(v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), 'a list of names'], labels: [names, 'a group such as { "The long name": "Short" }'],
  linkPage: [(v) => typeof v === 'string' || names(v), 'the id of a page, or a group with a page for each value'],
}
const HEX = /^#[0-9a-f]{6}$/i
const RANGES = ['today', 'last7', 'last28', 'last30', 'thisWeek', 'lastWeek', 'last12w', 'thisMonth', 'lastMonth', 'last3m', 'thisYear', 'ytd', 'last12m', 'custom']
const STEPS = ['week', 'month', 'auto']

/**
 * What is wrong: a sentence for people, and a key that stays the same when the page or element is renamed or moved (so a problem
 * a stored app already has can be told from a new one).
 */
export function layoutIssues(layout) {
  const out = []
  if (!isObj(layout) || !Array.isArray(layout.pages)) return [{ key: 'pages', text: 'The design has no list of pages.' }]
  const idOf = (x, i) => (typeof x?.id === 'string' && x.id ? x.id : `#${i + 1}`)
  if (layout.sensitiveSections !== undefined && layout.sensitiveSections !== null && !(Array.isArray(layout.sensitiveSections) && layout.sensitiveSections.every((s) => typeof s === 'string'))) out.push({ key: 'sensitiveSections', text: '"sensitiveSections" must be a list of section names.' })
  const colours = layout.departmentColours
  if (colours !== undefined && colours !== null && !(isObj(colours) && Object.values(colours).every((v) => typeof v === 'string' && HEX.test(v)))) out.push({ key: 'departmentColours', text: '"departmentColours" must be a group such as { "Classes": "#166ee1" }.' })
  layout.pages.forEach((p, pi) => {
    const pk = idOf(p, pi), add = (key, text) => out.push({ key: `${pk}|${key}`, text })
    if (!isObj(p)) { add('page', `Page ${pi + 1} is not a page.`); return }
    const page = `page “${typeof p.name === 'string' && p.name ? p.name : pi + 1}”`
    if (typeof p.id !== 'string' || !p.id) add('id', `On ${page}: "id" is missing.`)
    if (p.sensitive !== undefined && p.sensitive !== null && typeof p.sensitive !== 'boolean') add('sensitive', `On ${page}: "sensitive" must be true or false.`)
    if (p.dateRange !== undefined && p.dateRange !== null) {
      if (!isObj(p.dateRange)) add('dateRange', `On ${page}: "dateRange" must be a group of settings ({ … }).`)
      else {
        if (p.dateRange.presets !== undefined && !Array.isArray(p.dateRange.presets)) add('dateRange.presets', `On ${page}: "dateRange.presets" must be a list.`)
        if (p.dateRange.note !== undefined && p.dateRange.note !== null && typeof p.dateRange.note !== 'string') add('dateRange.note', `On ${page}: "dateRange.note" must be some text.`)
        if (p.dateRange.default !== undefined && !RANGES.includes(p.dateRange.default)) add('dateRange.default', `On ${page}: "dateRange.default" must be one of ${RANGES.join(', ')}.`)
        if (p.dateRange.step !== undefined && p.dateRange.step !== null && typeof p.dateRange.step !== 'boolean') add('dateRange.step', `On ${page}: "dateRange.step" must be true or false.`)
        if (p.dateRange.stepBy !== undefined && p.dateRange.stepBy !== null && !STEPS.includes(p.dateRange.stepBy)) add('dateRange.stepBy', `On ${page}: "dateRange.stepBy" must be one of ${STEPS.join(', ')}.`)
      }
    }
    const words = (o, k) => o[k] === undefined || o[k] === null || typeof o[k] === 'string'
    if (p.search !== undefined && p.search !== null && !(isObj(p.search) && words(p.search, 'placeholder'))) add('search', `On ${page}: "search" must be a group such as { "enabled": true, "placeholder": "…" }.`)
    if (p.print !== undefined && p.print !== null && !(isObj(p.print) && words(p.print, 'label') && [undefined, null, 'lists', 'marked'].includes(p.print.breaks))) add('print', `On ${page}: "print" must be a group such as { "enabled": true, "breaks": "lists" }.`)
    if (p.blocks === undefined && p.portal) return
    if (!Array.isArray(p.blocks)) { add('blocks', `On ${page}: "blocks" must be a list.`); return }
    const ids = new Set()
    p.blocks.forEach((b, bi) => {
      if (!isObj(b)) { add(`block${bi}`, `On ${page}: element ${bi + 1} is not an element.`); return }
      const bk = idOf(b, bi)
      const at = `“${typeof b.title === 'string' && b.title ? b.title : typeof b.id === 'string' && b.id ? b.id : 'element ' + (bi + 1)}” on ${page}`
      // `k` = the setting's place by the ids of list entries, which stay the same when a list is put in another order
      const bad = (setting, what, k = setting) => add(`${bk}|${k}`, `${at}: "${setting}" must be ${what}.`)
      if (typeof b.id !== 'string' || !b.id) bad('id', 'some text')
      else if (ids.has(b.id)) add(`${bk}|same id`, `${at}: another element on the page has the same "id" (${b.id}).`)
      else ids.add(b.id)
      if (typeof b.type !== 'string' || !b.type) bad('type', 'the kind of element, such as "grid"')
      if (b.under !== undefined && b.under !== null && typeof b.under !== 'boolean') bad('under', 'true or false')
      if (b.sensitive !== undefined && b.sensitive !== null && typeof b.sensitive !== 'boolean') bad('sensitive', 'true or false')
      if (b.config === undefined || b.config === null) return
      if (!isObj(b.config)) { bad('config', 'a group of settings ({ … })'); return }
      const c = b.config
      for (const k of LISTS) if (c[k] !== undefined && c[k] !== null && !Array.isArray(c[k])) bad(k, 'a list')
      for (const k of OBJECTS) if (c[k] !== undefined && c[k] !== null && !isObj(c[k])) bad(k, 'a group of settings ({ … })')
      if (c.emptyState !== undefined && c.emptyState !== null && typeof c.emptyState !== 'string') bad('emptyState', KINDS.text[1])
      if (c.dateNote !== undefined && c.dateNote !== null && !['boolean', 'string'].includes(typeof c.dateNote)) bad('dateNote', 'true, false or some text')
      for (const k of ['titleTemplate', 'groupHeading', 'groupFallback', 'countLabel', 'startField', 'endField', 'headNote', 'gapNote', 'placesField', 'headLead', 'headSub']) if (c[k] !== undefined && c[k] !== null && typeof c[k] !== 'string') bad(k, KINDS.text[1])
      if (Array.isArray(c.actions)) c.actions.forEach((a, i) => { if (isObj(a) && a.prompts !== undefined && a.prompts !== null && !(Array.isArray(a.prompts) && a.prompts.every((q) => isObj(q) && typeof q.field === 'string'))) bad(`actions[${i}].prompts`, 'a list such as [{ "field": "Stage", "required": true }]', `actions[${idOf(a, i)}].prompts`) })
      if (c.accent !== undefined && c.accent !== null && typeof c.accent !== 'string') bad('accent', 'a colour such as "#7c3aed"')
      for (const k of ['action', 'second']) {
        const act = isObj(c.related) ? c.related[k] : undefined
        if (act === undefined || act === null) continue
        const also = isObj(act) ? act.alsoUpdate : undefined
        if (!isObj(act) || typeof act.label !== 'string' || !isObj(act.doneWhen) || typeof act.doneWhen.field !== 'string' || !isObj(act.set) || (act.undo !== undefined && !isObj(act.undo)) || (act.confirm !== undefined && typeof act.confirm !== 'string')) bad(`related.${k}`, 'a group such as { "label": "Check in", "doneWhen": { "field": "Arrived", "op": "eq", "value": "Yes" }, "set": { "Arrived": "Yes" }, "undo": { "Arrived": "No" } }')
        else if (also !== undefined && !(isObj(also) && isObj(also.match) && isObj(also.set) && (also.onlyFrom === undefined || Array.isArray(also.onlyFrom)))) bad(`related.${k}.alsoUpdate`, 'a group with "tableId", "match", "set" and perhaps "onlyFrom" (a list) and "undo"')
      }
      for (const [g, k, kind] of PARTS) {
        const v = isObj(c[g]) ? c[g][k] : undefined
        if (v !== undefined && v !== null && !KINDS[kind][0](v)) bad(`${g}.${k}`, KINDS[kind][1])
      }
      const split = isObj(c.supersum) && isObj(c.supersum.breakdown) ? c.supersum.breakdown : {}
      for (const [k, [ok, what]] of Object.entries(SPLIT)) if (split[k] !== undefined && split[k] !== null && !ok(split[k])) bad(`supersum.breakdown.${k}`, what)
      const chart = isObj(c.timechart) ? c.timechart : {}
      for (const [k, [ok, what]] of Object.entries(CHART)) if (chart[k] !== undefined && chart[k] !== null && !ok(chart[k])) bad(`timechart.${k}`, what)
      const heat = isObj(c.calendar) && isObj(c.calendar.heat) ? c.calendar.heat : undefined
      if (heat && heat.filters !== undefined && heat.filters !== null && !(Array.isArray(heat.filters) && heat.filters.every(isObj))) bad('calendar.heat.filters', 'a list of filters')
      for (const [g, k] of INNER) {
        const v = isObj(c[g]) ? c[g][k] : undefined
        if (v === undefined || v === null) continue
        if (!Array.isArray(v)) bad(`${g}.${k}`, 'a list')
        else v.forEach((x, i) => {
          if (!isObj(x)) bad(`${g}.${k}[${i}]`, 'a group of settings ({ … })')
          else if (x.filters !== undefined && x.filters !== null && !Array.isArray(x.filters)) bad(`${g}.${k}[${i}].filters`, 'a list', `${g}.${k}[${idOf(x, i)}].filters`)
          else if (g === 'calendar' && x.searchFields !== undefined && x.searchFields !== null && !Array.isArray(x.searchFields)) bad(`${g}.${k}[${i}].searchFields`, 'a list', `${g}.${k}[${idOf(x, i)}].searchFields`)
        })
      }
    })
  })
  return out
}
/** What is wrong, as sentences; an empty list when nothing is. */
export const layoutProblems = (layout) => layoutIssues(layout).map((x) => x.text)
