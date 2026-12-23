import { useContext } from 'react'
import { canSayDate, dateNote, dateWords, datesUsed } from './date-basis-core'
import { scopeSel } from './daterange-core'
import { DateRangeCtx } from './daterange-ctx'
import { cleanFieldMap } from './timechart-core'
import { FieldMapCtx } from './timechart-ctx'
import type { Block } from './types'
import './css/daterange.css'

/** Under an element's title: which date decides what it shows. */
export function DateNote({ block }: { block: Block }) {
  const page = useContext(DateRangeCtx), map = useContext(FieldMapCtx)
  if (!block.config.dateNote || !canSayDate(block.type)) return null
  const text = dateNote(block, !!scopeSel(block.config.dateScope, page?.sel), cleanFieldMap(map))
  return text ? <div className="dr-note date-basis">{text}</div> : null
}

/** The setting for it. */
export function DateNoteControl({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  const map = useContext(FieldMapCtx), n = block.config.dateNote, on = !!n
  if (!canSayDate(block.type)) return null
  const set = (v: true | string | undefined) => { const { dateNote: _was, ...rest } = block.config; onChange({ ...block, config: v ? { ...rest, dateNote: v } : rest }) }
  const dated = ['page', 'fixed'].includes(block.config.dateScope?.mode ?? 'none'), auto = dateWords(datesUsed(block, dated, cleanFieldMap(map)))
  return (
    <details className="sect" open={on} data-date-note="">
      <summary>Which date counts{on ? ' · said on screen' : ''}</summary>
      <div className="stack">
        <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked || undefined)} />Say it under the title</label>
        {on && <label>In your own words (optional)
          <input value={typeof n === 'string' ? n : ''} placeholder={auto || 'e.g. Counted on the day of the class'} onChange={(e) => set(e.target.value || true)} />
        </label>}
        <small className="hint">{auto ? `Without words of your own it says: ${auto}.` : 'This element goes by no date yet, so nothing is said unless you write it.'} Always say it when an element goes by the day of an event and not the day of the sale.</small>
      </div>
    </details>
  )
}
