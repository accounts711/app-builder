// What people see while something is being read: a turning ring beside a few words, or grey shapes where the rows, cards or
// bars are about to be. Both wait a moment before they appear, so a quick answer never makes the screen flicker.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import './css/loading.css'

/** A small turning ring, the colour of the text it stands beside. The words beside it say what is going on. */
export const Spinner = () => <i className="ld-spin" aria-hidden="true" />

/** A ring and a few words. `inline` = inside a line that is announced already; `big` = alone in the middle of the screen. */
export function Loading({ children = 'Loading…', inline, big }: { children?: ReactNode; inline?: boolean; big?: boolean }) {
  return <span className={'ld' + (inline ? ' in' : '') + (big ? ' big' : '')} role={inline ? undefined : 'status'}><Spinner /><span>{children}</span></span>
}

/** A short grey piece where a number or a few words are about to be, inside a line. */
export const Grey = ({ w = 48 }: { w?: number }) => <i className="sk line" style={{ width: w }} role="img" aria-label="Loading" />

export type Shape = 'table' | 'board' | 'cards' | 'timeline' | 'list' | 'bars' | 'chart' | 'apps' | 'page' | 'text'
/** Widths that look like words of different lengths, the same every time (nothing jumps when it is drawn again). */
const W = [72, 48, 86, 60, 38, 78, 54, 92, 44, 66]
const Bar = ({ i, h }: { i: number; h?: number }) => <i className="sk" style={{ width: `${W[i % W.length]}%`, ...(h ? { height: h } : {}) }} />
const times = (n: number) => Array.from({ length: n }, (_, i) => i)

function shapeOf(kind: Shape): ReactNode {
  switch (kind) {
    case 'table': return times(7).map((r) => <div key={r} className={'sk-tr' + (r ? '' : ' head')}>{times(5).map((c) => <span key={c}><Bar i={r * 3 + c} /></span>)}</div>)
    case 'board': return times(4).map((l) => <div key={l} className="sk-lane"><Bar i={l + 1} />{times(3 - (l % 2)).map((c) => <div key={c} className="sk-card"><Bar i={l + c} /><Bar i={l + c + 4} /></div>)}</div>)
    case 'cards': return times(6).map((c) => <div key={c} className="sk-card"><i className="sk pic" /><Bar i={c} /><Bar i={c + 3} /></div>)
    case 'timeline': return times(6).map((r) => <div key={r} className="sk-tl"><i className="sk" style={{ marginLeft: `${(r * 23) % 55}%`, width: `${22 + ((r * 13) % 22)}%` }} /></div>)
    case 'list': return times(4).map((r) => <div key={r} className="sk-li"><i className="sk dot" /><span><Bar i={r} /><Bar i={r + 4} h={9} /></span></div>)
    case 'bars': return times(5).map((r) => <div key={r} className="sk-bar"><Bar i={r + 1} /><i className="sk" style={{ width: `${90 - r * 14}%` }} /></div>)
    case 'chart': return times(12).map((c) => <i key={c} className="sk" style={{ height: `${28 + ((c * 37) % 64)}%` }} />)
    case 'text': return <><i className="sk" style={{ width: '94%' }} /><i className="sk" style={{ width: '61%' }} /></>
    case 'apps': return times(3).map((c) => <div key={c} className="sk-card"><i className="sk icon" /><Bar i={c} /><Bar i={c + 4} /></div>)
    case 'page': return <><div className="sk-nav"><i className="sk icon" />{times(7).map((r) => <Bar key={r} i={r} />)}</div><div className="sk-main"><i className="sk title" />{times(2).map((b) => <div key={b} className="sk-card">{times(5).map((r) => <Bar key={r} i={b * 4 + r} />)}</div>)}</div></>
  }
}

/**
 * Grey shapes of what is on its way. `say` is read out by screen readers and, when it takes long, shown underneath;
 * `note` always shows (how far it has got).
 */
export function Skeleton({ kind, say = 'Loading…', note }: { kind: Shape; say?: string; note?: ReactNode }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = window.setTimeout(() => setSlow(true), 8000); return () => window.clearTimeout(t) }, [])
  return (
    <div className={'skel sk-' + kind} role="status">
      <div className="sk-in" aria-hidden="true">{shapeOf(kind)}</div>
      {note ? <p className="sk-say"><Spinner /><span>{note}</span></p>
        : slow ? <p className="sk-say"><Spinner /><span>Still loading. This is taking longer than usual.</span></p>
        : <span className="ld-only">{say}</span>}
    </div>
  )
}
