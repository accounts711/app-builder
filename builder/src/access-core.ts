// Who a setting lets through. Pages, apps, edit rights, forms and update buttons all keep their audience as a list whose entries are
// a whole role ('supervisor', 'floor') or one named person ('user:sam'). A person gets in if their role OR their name is on the list.
// The server makes the real decision (server/access.mjs says the same); this file only decides what to show. Types only at run time, so tests can load it.
import type { PageRole, Who } from './types'

export const PERSON = 'user:'
export const ROLE_CHOICES: { id: PageRole; label: string }[] = [{ id: 'supervisor', label: 'Supervisors' }, { id: 'floor', label: 'Floor staff' }]

export const personEntry = (username: string): Who => `${PERSON}${username.trim().toLowerCase()}`
export const isPerson = (w: string): w is `user:${string}` => w.startsWith(PERSON)
export const personName = (w: Who) => w.slice(PERSON.length)

/** Does the list let this signed-in person through? Admins are decided by whoever asks. A missing list lets nobody through. */
export function allows(list: readonly Who[] | undefined, role?: string, user?: string): boolean {
  if (!list) return false
  return list.some((w) => w === role) || (!!user && list.includes(personEntry(user)))
}

export const rolesIn = (list: readonly Who[] = []): PageRole[] => list.filter((w): w is PageRole => !isPerson(w))
export const peopleIn = (list: readonly Who[] = []): string[] => list.filter(isPerson).map(personName)

/** The list with a role added or taken out (no repeats, other entries untouched and in the same order). */
export function withRole(list: readonly Who[] = [], role: PageRole, on: boolean): Who[] {
  if (on && list.includes(role)) return [...list]
  const rest = list.filter((w) => w !== role)
  return on ? [...rest, role].sort(roleFirst) : rest
}
export function withPerson(list: readonly Who[] = [], username: string, on: boolean): Who[] {
  const entry = personEntry(username)
  if (on && list.includes(entry)) return [...list]
  const rest = list.filter((w) => w !== entry)
  return on ? [...rest, entry].sort(roleFirst) : rest
}
// Roles first, then people in the order they were added.
const roleFirst = (a: Who, b: Who) => Number(isPerson(a)) - Number(isPerson(b))

/** Short words for who a list lets in, e.g. "Supervisors + Sam" or "Floor staff + 3 people". Nothing on the list: "Admins only". */
export function describe(list: readonly Who[] | undefined): string {
  if (!list || list.length === 0) return 'Admins only'
  const roles = rolesIn(list).map((r) => ROLE_CHOICES.find((c) => c.id === r)?.label ?? r)
  const people = peopleIn(list)
  const who = people.length === 1 ? people[0] : people.length > 1 ? `${people.length} people` : ''
  return [...roles, who].filter(Boolean).join(' + ')
}

/** The text on a page's access button: no list means everyone who can open the app. */
export const pageLabel = (list: readonly Who[] | undefined) => (list ? '🔒 ' + describe(list) : '👁 Everyone')
/** The text on an app's access button: no list means whoever was given the app in Settings → People. */
export const appLabel = (list: readonly Who[] | undefined) => (list ? '🔒 ' + describe(list) : '👥 Set in People')

/** May this person open the app? An app with its own list lets in exactly that list; without one, the apps given to the person decide. */
export function opensApp(user: { username: string; role: string; apps: 'all' | number[] }, app: { rowId: number; access?: readonly Who[] }): boolean {
  if (app.access) return allows(app.access, user.role, user.username)
  return user.apps === 'all' || user.apps.includes(app.rowId)
}

/** Only well-formed entries, once each. Anything that is not a list gives undefined. (The server does the same when it saves.) */
const VALID = /^(supervisor|floor|user:[a-z0-9][a-z0-9._@-]{1,39})$/
export const cleanWho = (list: unknown): Who[] | undefined => (Array.isArray(list) ? ([...new Set(list.filter((x): x is string => typeof x === 'string' && VALID.test(x)))] as Who[]) : undefined)
