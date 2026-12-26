// The apps a person last loaded, remembered so an app (or the list of apps) can be drawn at once while it is read again.
// In memory only: nothing is stored on the device, and a reload starts from nothing. What is kept belongs to one person: asking
// as anyone else finds nothing, so a shared tablet never shows one person's apps to the next. Sensitive pages are safe here
// because the server sends them empty until the PIN is typed. Pure (no React, no relative imports) so it runs under node --test.

/** Who is looking, for the memory: the same person in the same role, signed in the same way. */
export const whoKey = (s: { role?: string | null; user?: string; account?: { kind?: string } }) => `${s.role ?? ''}|${s.user ?? ''}|${s.account?.kind ?? ''}`

export function createAppsMemory<T extends { rowId?: number }>() {
  let kept: { who: string; list: T[]; text: Map<number, string> } | undefined
  return {
    /** What this person loaded last, or undefined. */
    peek: (who: string): T[] | undefined => (kept?.who === who ? kept.list : undefined),
    /**
     * Remembers a fresh list. An app that did not change comes back as the very object handed out before, so a screen already
     * showing it has nothing to redraw (and its data is not read a second time).
     */
    keep(who: string, list: T[]): T[] {
      const before = kept?.who === who ? kept : undefined, text = new Map<number, string>()
      const out = list.map((row) => {
        if (row.rowId === undefined) return row
        const t = JSON.stringify(row), old = before?.list.find((x) => x.rowId === row.rowId)
        text.set(row.rowId, t)
        return old && before!.text.get(row.rowId) === t ? old : row
      })
      kept = { who, list: out, text }
      return out
    },
    /** Forget everything: signed out, another person, or an app was saved or deleted. */
    drop() { kept = undefined },
  }
}
