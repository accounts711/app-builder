// What the related lists on the page say about themselves, by element id, so a number tile can show the very number its list
// shows (the list's count follows links, refunds and all; a tile counting the table by itself could differ).
import { useMemo, useSyncExternalStore } from 'react'
import { addTotals } from './relatedlist-core'
import type { ListTotals } from './relatedlist-core'

/** `undefined` = no such list on the page (or still being read); `bad` = it could not be read. */
export type ListSays = ListTotals | 'bad'
const all = new Map<string, ListSays>(), ears = new Set<() => void>()
const tell = () => { for (const f of [...ears]) f() }

export function sayTotals(id: string, t: ListSays | undefined) {
  if (JSON.stringify(all.get(id)) === JSON.stringify(t)) return
  if (t === undefined) all.delete(id); else all.set(id, t)
  tell()
}
const listen = (f: () => void) => { ears.add(f); return () => { ears.delete(f) } }
/** What one list says, or several taken together. */
export function useTotals(ids: (string | undefined)[]): ListSays | undefined {
  const key = ids.filter(Boolean).join('\n')
  // (the answer is compared as text, so a list that says the same again draws nothing anew)
  const said = useSyncExternalStore(listen, () => { const t = key ? addTotals(key.split('\n').map((id) => all.get(id))) : undefined; return t ? JSON.stringify(t) : '' })
  return useMemo(() => (said ? (JSON.parse(said) as ListSays) : undefined), [said])
}
