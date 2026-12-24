import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { buildEntries, dayKey, isWeekend, layoutRows, rangeLabel, startOfDay, textOn, tooltipOf, weekdayName, windowFor } from './timeline-core'
import { heightPx } from './height-core'
import { useTouch } from './touch'
import type { Block, ColumnMeta, NcRecord } from './types'
import './css/timeline.css'
import './css/touch-calendar.css'

/**
 * A timeline: the block's records as bars over a run of days (a week, a fortnight or a month at a time), one row per group
 * when a group field is set. Clicking a bar opens the record.
 */
export function TimelineBlock({ block, rows, columns, onOpen }: { block: Block; rows: NcRecord[]; columns: ColumnMeta[]; onOpen: (r: NcRecord) => void }) {
  const cfg = block.config.timeline
  const n = cfg?.days ?? 7
  const [offset, setOffset] = useState(0)   // days moved away from this week; the buttons move a whole window at a time
  const today = startOfDay(new Date())
  const todayKey = dayKey(today)
  const win = useMemo(() => windowFor(cfg, today, offset),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg?.days, cfg?.weekStart, offset, todayKey])
  const { entries, skipped } = useMemo(() => buildEntries(cfg, rows, columns), [cfg, rows, columns])
  const grouped = !!cfg?.groupField
  const timelineRows = useMemo(() => layoutRows(entries, win, grouped), [entries, win, grouped])

  // with a finger the days keep a width a finger can hit and the strip scrolls sideways: it opens at today when that is off to the right
  const touch = useTouch(), body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = touch ? body.current : null, day = el?.querySelector<HTMLElement>('.tl-head .tl-d.today'), first = el?.querySelector<HTMLElement>('.tl-head .tl-d')
    if (el) el.scrollLeft = day && first ? Math.max(0, day.offsetLeft - first.offsetLeft - day.offsetWidth) : 0
  }, [touch, offset, n, todayKey, cfg?.startField])

  if (!cfg?.startField) return <div className="empty">Choose the start date field →</div>

  const dayClass = (d: Date) => 'tl-d' + (dayKey(d) === todayKey ? ' today' : '') + (isWeekend(d) ? ' wkend' : '')
  const footnote = skipped > 0 ? `${skipped} record${skipped === 1 ? '' : 's'} with no start date ${skipped === 1 ? 'is' : 'are'} not shown.` : ''

  return (
    <div className="tl" style={{ '--tl-days': n, ...(touch && n > 7 ? { '--tl-day': '80px' } : {}) } as CSSProperties} onClick={(e) => e.stopPropagation()}>
      <div className="tl-bar">
        <div className="cal-nav">
          <button onClick={() => setOffset((o) => o - n)} aria-label="Previous">‹</button>
          <button onClick={() => setOffset(0)}>Today</button>
          <button onClick={() => setOffset((o) => o + n)} aria-label="Next">›</button>
        </div>
        <b className="tl-title">{rangeLabel(win.from, win.to)}</b>
        <small className="tl-count">{entries.length} record{entries.length === 1 ? '' : 's'}</small>
      </div>

      <div ref={body} className={'tl-body' + (grouped ? ' grouped' : '') + (heightPx(block) ? ' fixed-h' : '')} style={heightPx(block) ? { height: heightPx(block) } : undefined}>
        <div className="tl-head">
          {grouped && <div className="tl-corner">{cfg.groupField}</div>}
          <div className="tl-days">
            {win.days.map((d) => (
              <div key={dayKey(d)} className={dayClass(d)}>
                <span>{weekdayName(d)}</span><b>{d.getDate()}</b>
              </div>
            ))}
          </div>
        </div>

        {timelineRows.length === 0 && (
          <div className="empty">{rows.length === 0 ? 'No records yet.' : 'Nothing in these days. Use ‹ and › to look around.'}</div>
        )}
        {timelineRows.map((r) => (
          <div key={r.label} className="tl-row">
            {grouped && <div className="tl-label" title={r.label}>{r.label}</div>}
            <div className="tl-lanes">
              <div className="tl-cells" aria-hidden="true">{win.days.map((d) => <div key={dayKey(d)} className={dayClass(d)} />)}</div>
              {r.lanes.map((lane, i) => (
                <div key={i} className="tl-lane">
                  {lane.map((b) => (
                    <button key={b.entry.key} type="button" title={tooltipOf(b.entry)}
                      className={'tl-span' + (b.clipLeft ? ' cl' : '') + (b.clipRight ? ' cr' : '')}
                      style={{ left: `${b.left}%`, width: `${b.width}%`, background: b.entry.color, color: textOn(b.entry.color) }}
                      onClick={() => onOpen(b.entry.row)}>
                      {b.clipLeft && <span className="tl-arr">◂</span>}
                      <span className="tl-t">{b.entry.title}</span>
                      {b.clipRight && <span className="tl-arr">▸</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {footnote && <small className="tl-foot">{footnote}</small>}
    </div>
  )
}
