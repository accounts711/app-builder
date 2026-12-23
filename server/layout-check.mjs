// Checks a design before it is saved: settings of the wrong kind (a word where a list belongs) are refused, naming the page,
// the element and the setting. Only the kind is checked: unknown settings and element types are left alone, because a newer
// builder may have made them, and parts that are merely missing are filled in when the element is drawn (normalize-core.ts).
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const LISTS = ['actions', 'filterBar', 'editRoles', 'editFields', 'popupEditFields', 'allowFilterFields', 'columns', 'rules', 'filters', 'fields', 'laneOrder', 'hiddenLanes', 'subtitleFields']
const OBJECTS = ['record', 'style', 'sort', 'button', 'tile', 'calendar', 'timeline', 'supersum', 'form', 'review', 'timechart', 'dateScope']
/** Lists of objects inside an element's own settings: [settings key, list key]. */
const INNER = [['calendar', 'sources'], ['supersum', 'figures'], ['supersum', 'terms'], ['supersum', 'colors'], ['review', 'sources'], ['timechart', 'sources'], ['timechart', 'measures']]
const RANGES = ['today', 'last7', 'last28', 'last30', 'thisWeek', 'lastWeek', 'last12w', 'thisMonth', 'lastMonth', 'last3m', 'thisYear', 'ytd', 'last12m', 'custom']

/**
 * What is wrong: a sentence for people, and a key that stays the same when the page or element is renamed or moved (so a problem
 * a stored app already has can be told from a new one).
 */
export function layoutIssues(layout) {
  const out = []
  if (!isObj(layout) || !Array.isArray(layout.pages)) return [{ key: 'pages', text: 'The design has no list of pages.' }]
  const idOf = (x, i) => (typeof x?.id === 'string' && x.id ? x.id : `#${i + 1}`)
  layout.pages.forEach((p, pi) => {
    const pk = idOf(p, pi), add = (key, text) => out.push({ key: `${pk}|${key}`, text })
    if (!isObj(p)) { add('page', `Page ${pi + 1} is not a page.`); return }
    const page = `page “${typeof p.name === 'string' && p.name ? p.name : pi + 1}”`
    if (typeof p.id !== 'string' || !p.id) add('id', `On ${page}: "id" is missing.`)
    if (p.dateRange !== undefined && p.dateRange !== null) {
      if (!isObj(p.dateRange)) add('dateRange', `On ${page}: "dateRange" must be a group of settings ({ … }).`)
      else {
        if (p.dateRange.presets !== undefined && !Array.isArray(p.dateRange.presets)) add('dateRange.presets', `On ${page}: "dateRange.presets" must be a list.`)
        if (p.dateRange.default !== undefined && !RANGES.includes(p.dateRange.default)) add('dateRange.default', `On ${page}: "dateRange.default" must be one of ${RANGES.join(', ')}.`)
      }
    }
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
      if (b.config === undefined || b.config === null) return
      if (!isObj(b.config)) { bad('config', 'a group of settings ({ … })'); return }
      const c = b.config
      for (const k of LISTS) if (c[k] !== undefined && c[k] !== null && !Array.isArray(c[k])) bad(k, 'a list')
      for (const k of OBJECTS) if (c[k] !== undefined && c[k] !== null && !isObj(c[k])) bad(k, 'a group of settings ({ … })')
      for (const [g, k] of INNER) {
        const v = isObj(c[g]) ? c[g][k] : undefined
        if (v === undefined || v === null) continue
        if (!Array.isArray(v)) bad(`${g}.${k}`, 'a list')
        else v.forEach((x, i) => {
          if (!isObj(x)) bad(`${g}.${k}[${i}]`, 'a group of settings ({ … })')
          else if (x.filters !== undefined && x.filters !== null && !Array.isArray(x.filters)) bad(`${g}.${k}[${i}].filters`, 'a list', `${g}.${k}[${idOf(x, i)}].filters`)
        })
      }
    })
  })
  return out
}
/** What is wrong, as sentences; an empty list when nothing is. */
export const layoutProblems = (layout) => layoutIssues(layout).map((x) => x.text)
