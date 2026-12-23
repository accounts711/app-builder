import { sparkPath } from './spark-core'
import './css/results.css'

/** The tiny line under a tile's number: no axes and no labels. What it says is in its tooltip, and read out as a sentence. */
export function Sparkline({ values, text }: { values: (number | null)[]; text: string }) {
  const W = 120, H = 28, { d, last } = sparkPath(values, W, H)
  if (!d) return null
  return (
    <div className="spark" title={text}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={text}>
        <path d={d} className="spark-l" />
        {last && <path d={`M${last.x} ${last.y}h.01`} className="spark-p" />}
      </svg>
    </div>
  )
}
/** A small dot beside a number, in the colour of the rule the number meets. What it means is in words under the number. */
export function StatusDot({ color }: { color: string }) {
  return <i className="status-dot" style={{ background: color }} aria-hidden="true" />
}
export function StatusText({ text }: { text: string }) {
  return <div className="status-text">{text.charAt(0).toUpperCase() + text.slice(1)}</div>
}
