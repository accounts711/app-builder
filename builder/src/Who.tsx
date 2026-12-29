// The "who" picker: whole roles plus named people. One control for every place an audience is chosen
// (a page, an app, who may edit, who may add records, who may press a button). The list it edits is described in access-core.ts.
import { Loading } from './Loading'
import { useEffect, useState } from 'react'
import { listUsers, PERSON_ROLE_LABELS } from './api'
import type { UserInfo } from './api'
import { DEMO } from './demo'
import { peopleIn, personEntry, ROLE_CHOICES, rolesIn, withPerson, withRole } from './access-core'
import type { Who } from './types'

const SAMPLE: UserInfo[] = [
  { username: 'sam', role: 'supervisor', apps: 'all', disabled: false },
  { username: 'flo', role: 'floor', apps: 'all', disabled: false },
  { username: 'kim', role: 'floor', apps: 'all', disabled: false },
]

// People are read once and shared by every picker on the screen. After a short while they are read again, so a person added in
// Settings shows up when the admin comes back to the builder.
let cache: { at: number; list: Promise<UserInfo[]> } | undefined
function people(): Promise<UserInfo[]> {
  if (!cache || Date.now() - cache.at > 15000) {
    const list = DEMO ? Promise.resolve(SAMPLE) : listUsers().catch(() => { cache = undefined; return [] as UserInfo[] })
    cache = { at: Date.now(), list }
  }
  return cache.list
}
/** The people who can sign in (undefined while they are being read). */
export function usePeople(): UserInfo[] | undefined {
  const [list, setList] = useState<UserInfo[]>()
  useEffect(() => {
    let on = true
    people().then((l) => { if (on) setList(l) })
    return () => { on = false }
  }, [])
  return list
}

/** Roles to tick, then the named people to tick. `value` is the whole list; every change hands back the whole list. */
export function WhoPicker({ value, onChange }: { value: Who[]; onChange: (v: Who[]) => void }) {
  const everyone = usePeople()
  const [find, setFind] = useState('')
  const named = peopleIn(value)
  const chosenRoles = rolesIn(value)
  const known = new Set((everyone ?? []).map((u) => u.username))
  const gone = everyone ? named.filter((n) => !known.has(n)) : []            // ticked once, removed from Settings since
  const shown = (everyone ?? []).filter((u) => !find.trim() || u.username.includes(find.trim().toLowerCase()))
  return (
    <div className="whopick">
      {ROLE_CHOICES.map((r) => (
        <label key={r.id} className="check pop-check"><input type="checkbox" checked={chosenRoles.includes(r.id)} onChange={(e) => onChange(withRole(value, r.id, e.target.checked))} />All {r.label.toLowerCase()}</label>
      ))}
      <div className="who-people">
        <span className="lbl">Or only these people</span>
        {everyone === undefined && <Loading>Loading people…</Loading>}
        {everyone && everyone.length === 0 && <small className="hint">Nobody has been added yet. Add people in Settings → People.</small>}
        {everyone && everyone.length > 8 && <input className="who-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a person" aria-label="Find a person" />}
        {everyone && everyone.length > 0 && (
          <div className="checklist who-list">
            {shown.map((u) => (
              <label key={u.username} className="check">
                <input type="checkbox" checked={named.includes(u.username)} onChange={(e) => onChange(withPerson(value, u.username, e.target.checked))} />
                {u.username}<small className="mute"> {PERSON_ROLE_LABELS[u.role]}{u.disabled ? ' · disabled' : ''}</small>
              </label>
            ))}
            {shown.length === 0 && <small className="hint">No one by that name.</small>}
          </div>
        )}
        {gone.map((n) => (
          <label key={n} className="check who-gone" title="This person has been removed. Untick them to clear it.">
            <input type="checkbox" checked onChange={() => onChange(value.filter((w) => w !== personEntry(n)))} />{n}<small> (removed)</small>
          </label>
        ))}
      </div>
    </div>
  )
}
