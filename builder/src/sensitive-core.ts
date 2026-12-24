// Sensitive pages, sections and elements: which parts of an app ask for the person's PIN on every visit. The server enforces the
// same rules (server/visits.mjs); here they decide what to show. Pure functions, so the tests can load this file directly.
import type { AppLayout, Block, Page } from './types'

/** As the side bar shows a section's name (nav-core.ts cleanGroup): no stray spaces, 40 letters, capitals or not. */
export const sectionKey = (name?: string) => String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 40).trim().toLowerCase()
/** Anything but a clear "no" counts as sensitive, as on the server. */
const on = (v: unknown) => v !== undefined && v !== null && v !== false
type Rules = Pick<AppLayout, 'sensitiveSections'>

export const sectionSensitive = (layout: Rules, name?: string): boolean => {
  const k = sectionKey(name), list: unknown = layout.sensitiveSections
  if (!k || !on(list)) return false
  return Array.isArray(list) ? list.some((s) => sectionKey(s) === k) : true   // a damaged list never opens a section
}
/** The whole page is behind the PIN: by itself, or because its section is. */
export const pageSensitive = (layout: Rules, page?: Pick<Page, 'sensitive' | 'group'>): boolean => on(page?.sensitive) || sectionSensitive(layout, page?.group)
export const blockSensitive = (b?: Pick<Block, 'sensitive'>): boolean => on(b?.sensitive)
/** Does visiting this page ask for a PIN, for all or a part of it? */
export const pageAsks = (layout: Rules, page?: Page): boolean => pageSensitive(layout, page) || !!page?.blocks?.some(blockSensitive)

/** Switches a section's protection on or off. */
export function setSectionSensitive(layout: AppLayout, name: string, yes: boolean): AppLayout {
  const k = sectionKey(name), rest = (Array.isArray(layout.sensitiveSections) ? layout.sensitiveSections : []).filter((s) => sectionKey(s) !== k)
  const list = yes && k ? [...rest, k] : rest
  const { sensitiveSections: _was, ...out } = layout
  return list.length ? { ...out, sensitiveSections: list } : out
}
/** A section got another name: its protection goes with it. (Joining another section, or taken apart: the pages keep theirs themselves.) */
export function sectionRenamed(layout: AppLayout, from: string, to: string | undefined): AppLayout {
  if (!sectionSensitive(layout, from) || sectionKey(from) === sectionKey(to)) return layout
  const joins = !sectionKey(to) || layout.pages.some((p) => sectionKey(p.group) === sectionKey(to))
  const off = setSectionSensitive(layout, from, false)
  if (!joins) return setSectionSensitive(off, to!, true)
  if (sectionSensitive(layout, to)) return off
  return { ...off, pages: off.pages.map((p) => (sectionKey(p.group) === sectionKey(from) ? { ...p, sensitive: true } : p)) }
}

/**
 * The tables a sensitive page (or one element of it) shows that a part of the app without a PIN shows too: there, anyone who can open
 * that page still reads them. `tablesOf` gives the tables some elements use; returns table -> the pages it is open on.
 */
export function alsoOpenOn(layout: AppLayout, page: Page, block: Block | undefined, tablesOf: (blocks: Block[]) => string[]): Map<string, string[]> {
  const mine = new Set(tablesOf(block ? [block] : page.blocks)), out = new Map<string, string[]>()
  if (!mine.size) return out
  for (const p of layout.pages) {
    if ((!block && p.id === page.id) || pageSensitive(layout, p)) continue
    for (const t of new Set(tablesOf((p.blocks ?? []).filter((b) => !blockSensitive(b) && b.id !== block?.id)))) if (mine.has(t)) out.set(t, [...(out.get(t) ?? []), p.name])
  }
  return out
}
