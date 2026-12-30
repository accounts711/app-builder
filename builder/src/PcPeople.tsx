import { useEffect, useRef } from 'react'
import type { PcPerson } from './api'
import { initialOf } from './people-core'

/** Along the bottom of the lock screen: everyone who used this PC lately. Only to look at: their PIN alone says who it is. */
export function PcPeople({ people, days }: { people: PcPerson[]; days: number }) {
  return (
    <div className="lk-people">
      <p id="lk-people">Used this PC in the last {days} days</p>
      {/* (can be scrolled with the keyboard when there are many) */}
      <ul aria-labelledby="lk-people" tabIndex={people.length > 5 ? 0 : undefined}>
        {people.map((p) => <li key={p.username} title={p.name}><span className="lk-who" aria-hidden="true">{initialOf(p.name)}</span><span>{p.name}</span></li>)}
      </ul>
    </div>
  )
}

/** Two wrong PINs: before the last try, who is it? They may simply never have signed in on this PC. */
export function LastTry({ people, shared, onPick, onLeave }: { people: PcPerson[]; /** the shared password that is signed in here, if it is no person: its name */ shared?: string; onPick: (p: PcPerson) => void; onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  const keys = (e: React.KeyboardEvent) => {   // Tab stays inside
    if (e.key !== 'Tab') return
    const all = [...box.current!.querySelectorAll<HTMLElement>('button')], first = all[0], last = all[all.length - 1], at = document.activeElement
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus() } else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }
  return (
    <div className="lk-warnbg">
      <div className="lk-warn" ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="lk-wt" aria-describedby="lk-wd" onKeyDown={keys}>
        <h2 id="lk-wt"><span aria-hidden="true">⚠️</span> Last try</h2>
        <p id="lk-wd">That PIN was wrong twice. The person you’re trying to log in as may not be logged in on this PC.</p>
        <b>Who are you logging in as?</b>
        <div className="lk-pick">
          {[...(shared ? [{ username: '', name: shared, pin: false as const }] : []), ...people].map((p) => (
            <button key={p.username} type="button" onClick={() => onPick(p)}><span className="lk-who sm" aria-hidden="true">{initialOf(p.name)}</span><span>{p.name}{p.pin === false && <small>{p.username ? 'normal sign-in' : 'with the password'}</small>}</span></button>
          ))}
        </div>
        <button type="button" className="lk-wide" onClick={onLeave}>I’m not here: sign in the normal way</button>
      </div>
    </div>
  )
}
