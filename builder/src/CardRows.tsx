// A grid's rows drawn as cards (config.cards): a photo, a bold title with a coloured label, smaller lines, a dark label at the
// right and the row's buttons. Grouped rows sit together in one card with a tinted top. Search, pages, ticking and colour rules
// are the grid's own (GridBlock).
import { useContext } from 'react'
import { ActionBtn } from './Actions'
import { attachments, ConnContext, Thumbs } from './attachments'
import { acrossOf, linesOf, wordsOf } from './card-core'
import { cellText, resolveColumns, ruleMatches } from './data'
import { KeptCtx } from './editing'
import type { Section } from './heading-core'
import { soft } from './select-colors'
import type { ActionButton, Block, ColumnMeta, NcRecord } from './types'
import './css/cards.css'

interface Props {
  block: Block; rows: NcRecord[]; columns: ColumnMeta[]; sections?: Section[]; actions: ActionButton[]
  onOpen?: (r: NcRecord) => void
  isOpen: (key: string) => boolean; onToggle: (key: string) => void
  tick?: { has: (r: NcRecord) => boolean; toggle: (r: NcRecord) => void }
}
export function CardRows({ block, rows, columns, sections, actions, onOpen, isOpen, onToggle, tick }: Props) {
  const c = block.config, k = c.cards!, conn = useContext(ConnContext), kept = useContext(KeptCtx), pk = columns.find((x) => x.pk)?.title
  const first = resolveColumns(c, columns)[0]?.field ?? columns.find((x) => !x.pk && !x.system)?.title, pillCol = columns.find((x) => x.title === k.pill)
  // a stage dropdown belongs beside the title; buttons go to the right
  const picks = actions.filter((a) => a.look === 'dropdown'), buttons = actions.filter((a) => a.look !== 'dropdown')
  const card = (r: NcRecord, i: number) => {
    const title = wordsOf(k.title, '', [r], columns, first ? cellText(r[first]) : '') || '(no name)', lines = linesOf(k.lines, '', [r], columns)
    const hits = (c.rules ?? []).filter((x) => x.field && ruleMatches(r, x)), whole = hits.find((x) => x.wholeRow)
    const pill = k.pill ? cellText(r[k.pill]).trim() : '', paint = pill ? soft(pillCol?.colors?.[pill], true) : undefined
    const tag = k.tag ? cellText(r[k.tag]).trim() : '', tagRule = hits.find((x) => !x.wholeRow && x.field === k.tag), pic = k.photo ? attachments(r[k.photo], conn).slice(0, 1) : []
    const gone = pk ? kept.get(String(r[pk])) : undefined   // changed a moment ago and no longer of this list: it stays a little
    return (
      <article key={pk ? String(r[pk]) : i} className={'cr' + (gone?.left ? ' row-left' : '') + (onOpen ? ' go' : '') + (tick?.has(r) ? ' picked' : '')} style={whole ? { background: whole.bg, color: whole.fg } : undefined} onClick={onOpen ? (e) => { e.stopPropagation(); onOpen(r) } : undefined}>
        {tick && <label className="cr-tick" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={tick.has(r)} onChange={() => tick.toggle(r)} aria-label={`Select ${title}`} /></label>}
        {k.photo && <div className={'cr-pic ' + (k.photoSize ?? 'small')}>{pic.length ? <Thumbs items={pic} /> : <span>No photo</span>}</div>}
        <div className="cr-main">
          <div className="cr-title">
            {onOpen ? <button type="button" className="cr-name" title="Open this record" onClick={(e) => { e.stopPropagation(); onOpen(r) }}>{title}</button> : <b className="cr-name">{title}</b>}
            {pill && <span className="cr-pill" style={paint ? { background: paint.bg, color: paint.fg } : undefined}>{pill}</span>}
            {picks.map((a) => <ActionBtn key={a.id} button={a} block={block} row={r} />)}
          </div>
          {gone?.left && <small className="left-note">{gone.said}</small>}
          {lines.map((l, n) => <p key={n} className="cr-line">{l}</p>)}
        </div>
        {tag && <span className="cr-tag" style={tagRule ? { background: tagRule.bg, color: tagRule.fg } : undefined}>{tag}</span>}
        {buttons.length > 0 && <div className="cr-acts" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>{buttons.map((a) => <ActionBtn key={a.id} button={a} block={block} row={r} />)}</div>}
      </article>
    )
  }
  const style = { ['--across' as string]: acrossOf(k.across) }
  if (!rows.length) return <div className="empty">{c.emptyState?.trim() || 'Nothing here.'}</div>
  if (!sections) return <div className="crs" style={style}>{rows.map(card)}</div>
  return (
    <div className="crs grouped" style={style}>
      {sections.map((g) => {
        const on = isOpen(g.key), lead = wordsOf(k.groupLead, g.name, g.rows, columns), sub = linesOf(k.groupSub, g.name, g.rows, columns)
        return (
          <section key={g.key} className="cr-group">
            <button type="button" className="cr-head" aria-expanded={on} onClick={(e) => { e.stopPropagation(); onToggle(g.key) }}>
              <span className="group-chev" aria-hidden="true">▾</span>
              {lead && <span className="cr-lead">{lead}</span>}
              <span className="cr-who"><b>{wordsOf(c.groupHeading, g.name, g.rows, columns, g.name)}</b>{sub.map((l, n) => <small key={n}>{l}</small>)}</span>
              <span className="cr-note">{wordsOf(k.groupNote, g.name, g.rows, columns, String(g.rows.length))}</span>
            </button>
            {on && g.rows.map(card)}
          </section>
        )
      })}
    </div>
  )
}
