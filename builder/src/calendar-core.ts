// Names and hide/show rules for the calendars (tables) on a calendar block. Types only at run time, so tests can load this file.
// Only the person building the app can name a calendar; people using the app can hide or show one only when it is allowed.
import type { CalendarConfig, CalSource } from './types'

/** What a calendar is called when it has no name and no table yet. */
export const fallbackName = (index: number) => `Calendar ${index + 1}`

/** A name the builder never typed: empty, or one of the placeholders ("Table 1", "Calendar 2"). */
export const isStandardName = (label: string | undefined) => !label?.trim() || /^(Table|Calendar) \d+$/.test(label.trim())

/**
 * The name after the table changes: the new table's own name, unless the builder typed a nickname of their own
 * (a name that is not a placeholder and is not the old table's name). A nickname is never overwritten.
 */
export function nameAfterTableChange(label: string | undefined, oldTitle: string | undefined, newTitle: string | undefined, index: number): string {
  const text = label?.trim() ?? ''
  const nickname = text !== '' && !isStandardName(text) && text !== oldTitle?.trim()
  return nickname ? (label as string) : newTitle || fallbackName(index)
}

/** The name to show: the nickname, or a placeholder when it was left blank. */
export const displayName = (s: { label?: string }, index: number) => s.label?.trim() || fallbackName(index)

/**
 * May people hide and show this calendar? Both the block's switch and the calendar's own switch must allow it.
 * A switch that was never set counts as allowed, so apps built before these switches work as they did.
 */
export const canHide = (cfg: Pick<CalendarConfig, 'allowHide'> | undefined, s: Pick<CalSource, 'allowHide'>): boolean => cfg?.allowHide !== false && s.allowHide !== false

/**
 * Is this calendar hidden when the page opens? Only when people can show it again: hiding is allowed for it and the legend
 * (where they switch it on) is shown.
 */
export const startsHidden = (cfg: Pick<CalendarConfig, 'allowHide' | 'legend'> | undefined, s: Pick<CalSource, 'allowHide' | 'startHidden'>): boolean =>
  !!s.startHidden && canHide(cfg, s) && cfg?.legend !== false

/** How many entries a day shows before "+N more" (Infinity = all). The week view follows the month view unless set. */
export function perDay(cfg: Pick<CalendarConfig, 'maxPerDay' | 'weekMaxPerDay'> | undefined, view: 'month' | 'week'): number {
  const n = view === 'week' ? cfg?.weekMaxPerDay ?? cfg?.maxPerDay ?? 4 : cfg?.maxPerDay ?? 4
  return n === 0 ? Infinity : Math.max(1, n)
}
