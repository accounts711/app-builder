import { useId, useState } from 'react'
import type { MouseEvent } from 'react'
import type { SplitLine, SplitResult } from './breakdown-core'
import './css/results.css'

/**
 * How much each department adds, under a tile's number: its name, its amount, its share (also a bar behind it) and its own change.
 * A line that opens something is a button; a screen reader hears each line as one sentence. `all` = every line, without "Show all".
 */
export function Breakdown({ split, max, all, label, busy, onLine }: { split: SplitResult; max: number; all?: boolean; label: string; busy?: boolean; onLine?: (l: SplitLine) => (() => void) | undefined }) {
  const [open, setOpen] = useState(false), id = useId()
  const { lines, missing, note } = split, more = !all && lines.length > max, shown = more && !open ? lines.slice(0, max) : lines
  if (!lines.length && !missing) return null
  const compared = lines.some((l) => l.change), shared = lines.some((l) => l.share !== undefined)
  return (
    <div className="ss-split" aria-busy={busy || undefined}>
      <ul id={id} aria-label={label} className={(shared ? 'has-share' : '') + (compared ? ' has-change' : '')}>
        {shown.map((l) => {
          const go = onLine?.(l), body = (
            <>
              {l.bar !== undefined && <i className="sp-bar" style={{ width: `${l.bar}%` }} />}
              <span className="sp-n">{l.label}</span>
              {l.warn ? <span className="sp-w">⚠ {l.warn}</span> : <>
                {l.amount !== undefined && <b className="sp-v">{l.amount}</b>}
                {(shared || compared) && <span className="sp-m">
                  {shared && <span className="sp-s">{l.share}</span>}
                  {compared && <span className={'sp-c ' + (l.change?.tone ?? '')}>{l.change?.text}</span>}
                </span>}
              </>}
            </>
          )
          return (
            <li key={l.key} className={l.rest ? 'rest' : undefined}>
              {go ? <button type="button" className="sp-line" aria-label={l.spoken} title={l.spoken} onClick={(e: MouseEvent) => { e.stopPropagation(); go() }}>{body}</button>
                : <div className="sp-line" title={l.spoken}><span className="sr-only">{l.spoken}</span><span className="sp-in" aria-hidden="true">{body}</span></div>}
            </li>
          )
        })}
      </ul>
      {more && <button type="button" className="sp-all" aria-expanded={open} aria-controls={id} onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>{open ? 'Show fewer' : `Show all (${lines.length})`}</button>}
      {missing && <p className="sp-note">{missing}</p>}
      {note && <p className="sp-note">{note}</p>}
    </div>
  )
}
