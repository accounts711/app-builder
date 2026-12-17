// The page list in the side bar, with pages gathered under headings ("sections"). A page names its section in `group`; pages
// that share a section are shown together under one collapsible heading, placed where the section's first page is. Pages
// without a section stay at the top level, in order. Pure functions with no runtime imports, so the tests can load this file directly.
import type { Page } from './types'

export type NavItem = { kind: 'page'; page: Page } | { kind: 'group'; name: string; pages: Page[] }

/** Sections are matched without caring about capitals or stray spaces ("Setup " and "setup" are one). */
export const groupKey = (p: Pick<Page, 'group'>): string => (p.group ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
export const cleanGroup = (s: string | undefined): string | undefined => { const t = (s ?? '').trim().replace(/\s+/g, ' ').slice(0, 40); return t || undefined }

/** The side bar as a list of single pages and sections (a section sits where its first page is). */
export function navItems(pages: Page[]): NavItem[] {
  const out: NavItem[] = []
  const at = new Map<string, Extract<NavItem, { kind: 'group' }>>()
  for (const page of pages) {
    const k = groupKey(page)
    if (!k) { out.push({ kind: 'page', page }); continue }
    let g = at.get(k)
    if (!g) { g = { kind: 'group', name: cleanGroup(page.group)!, pages: [] }; at.set(k, g); out.push(g) }
    g.pages.push(page)
  }
  return out
}

/** The section names in use, in side bar order (for the picker). */
export const groupNames = (pages: Page[]): string[] => navItems(pages).filter((i): i is Extract<NavItem, { kind: 'group' }> => i.kind === 'group').map((g) => g.name)

/** Every page back in one list, in the order the side bar shows them (a section's pages together). */
export const flatten = (items: NavItem[]): Page[] => items.flatMap((i) => (i.kind === 'page' ? [i.page] : i.pages))

const swap = <T,>(a: T[], i: number, j: number): T[] => { if (j < 0 || j >= a.length) return a; const c = [...a]; [c[i], c[j]] = [c[j], c[i]]; return c }

/** Moves a page up or down among its neighbours: inside its section, or among the top-level pages and sections. */
export function movePage(pages: Page[], id: string, dir: -1 | 1): Page[] {
  const items = navItems(pages)
  const gi = items.findIndex((i) => i.kind === 'group' && i.pages.some((p) => p.id === id))
  if (gi >= 0) {
    const g = items[gi] as Extract<NavItem, { kind: 'group' }>
    const i = g.pages.findIndex((p) => p.id === id)
    items[gi] = { ...g, pages: swap(g.pages, i, i + dir) }
    return flatten(items)
  }
  const i = items.findIndex((x) => x.kind === 'page' && x.page.id === id)
  return i < 0 ? pages : flatten(swap(items, i, i + dir))
}

/** Moves a whole section up or down among the top-level pages and sections. */
export function moveGroup(pages: Page[], name: string, dir: -1 | 1): Page[] {
  const items = navItems(pages), k = name.trim().toLowerCase()
  const i = items.findIndex((x) => x.kind === 'group' && x.name.toLowerCase() === k)
  return i < 0 ? pages : flatten(swap(items, i, i + dir))
}

/** Renames a section for all its pages (an empty name takes the pages out of the section). */
export function renameGroup(pages: Page[], from: string, to: string): Page[] {
  const k = from.trim().toLowerCase(), name = cleanGroup(to)
  return pages.map((p) => {
    if (groupKey(p) !== k) return p
    const { group: _g, ...rest } = p
    return name ? { ...rest, group: name } : rest
  })
}

/**
 * Moves a page into a section (an existing one, matched whatever the capitals, or a new one), or out to the top level (no
 * name), without other sections jumping about. `before`: the page it goes in front of, in that section or at the top level;
 * missing = at the end of an existing section. A new section, or a page taken out to the top level, goes where the page was
 * (just after the section it left, if that section still has pages).
 */
export function placePage(pages: Page[], id: string, to: { group?: string; before?: string }): Page[] {
  const page = pages.find((p) => p.id === id)
  if (!page || to.before === id) return pages
  const clean = cleanGroup(to.group)
  const name = clean ? groupNames(pages).find((n) => n.toLowerCase() === clean.toLowerCase()) ?? clean : undefined
  const { group: _g, ...rest } = page
  const moved: Page = name ? { ...rest, group: name } : rest
  const before = navItems(pages)
  const was = before.findIndex((i) => (i.kind === 'page' ? i.page.id === id : i.pages.some((p) => p.id === id)))
  const left = before[was]
  const items = navItems(pages.filter((p) => p.id !== id))
  const here = left.kind === 'group' && left.pages.length > 1 ? was + 1 : was // where the page was, among what is left
  if (name) {
    const k = name.toLowerCase()
    const gi = items.findIndex((i) => i.kind === 'group' && i.name.toLowerCase() === k)
    if (gi >= 0) {
      const g = items[gi] as Extract<NavItem, { kind: 'group' }>
      const at = to.before ? g.pages.findIndex((p) => p.id === to.before) : -1
      const list = [...g.pages]
      list.splice(at < 0 ? list.length : at, 0, moved)
      items[gi] = { ...g, pages: list }
    } else items.splice(Math.min(here, items.length), 0, { kind: 'group', name, pages: [moved] })
  } else {
    const at = to.before ? items.findIndex((i) => i.kind === 'page' && i.page.id === to.before) : -1
    items.splice(at >= 0 ? at : Math.min(here, items.length), 0, { kind: 'page', page: moved })
  }
  return flatten(items)
}

/** Puts one page in a section (or none). Typing the name of an existing section joins it (at its end), whatever the capitals. */
export const setGroup = (pages: Page[], id: string, name: string | undefined): Page[] => placePage(pages, id, { group: name })
