// A bar chart, or a tile that adds up or averages, is worked out from every row of its table, not the first 200. To keep that
// light only the fields the element uses are read. Pure.
import { headingFields } from './heading-core.ts'
import type { Block } from './types'

/**
 * The fields to ask for (the key among them), or undefined = every field: when people may filter by any field, or a name can't
 * be carried in a list. `extra`: fields used from outside the element's settings (a filter a tile hands over, the page's dates).
 */
function wanted(block: Block, extra: string[]): Set<string | undefined> | undefined {
  const c = block.config
  if (c.allowFilters && !c.allowFilterFields?.length) return undefined
  const bar = c.filterBar ?? []
  if (bar.some((b) => b.changeField && !b.fieldChoices?.length)) return undefined
  return new Set<string | undefined>([
    ...extra, c.groupBy, c.field, c.dateScope?.field, ...headingFields(c.headNote),
    c.tile?.currencyField || 'Currency',
    ...bar.flatMap((b) => [b.field, ...(b.changeField ? b.fieldChoices ?? [] : [])]),
    ...(c.allowFilters ? c.allowFilterFields ?? [] : []),
  ])
}
/** Changes when an edit to the element calls for other fields (part of what tells it to read its rows again). */
export const wideFieldsKey = (block: Block, extra: string[] = []): string => {
  const w = wanted(block, extra)
  return w ? [...w].filter(Boolean).sort().join('\n') : '*'
}
export function wideFields(block: Block, cols: { title: string; pk?: boolean }[], extra: string[] = []): string[] | undefined {
  const want = wanted(block, extra)
  if (!want) return undefined
  const names = cols.filter((x) => x.pk || want.has(x.title)).map((x) => x.title)
  return !names.length || names.some((f) => /[,()]/.test(f) || f !== f.trim()) ? undefined : names
}
