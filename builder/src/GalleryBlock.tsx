import { useContext, useState } from 'react'
import { Pic, allImages, firstImage } from './attachments'
import type { Att } from './attachments'
import { BulkBar, BulkHead, CardTick, useSelection } from './BulkBar'
import { headingText, sectionsOf } from './heading-core'
import { PrintCtx } from './page-ctx'
import { KeptCtx } from './editing'
import { inOldGroup } from './kept-core'
import type { EditApi } from './editing'
import { CardButtons, CardLines, GroupLabel, cardTitle } from './KanbanBlock'
import { heightPx } from './height-core'
import { toggled } from './kanban-core'
import type { Block, ColumnMeta, NcRecord } from './types'
import './css/boards.css'
import './css/touch-grid.css'

/** The picture of a card. One that cannot be loaded leaves its place empty. */
function CardPic({ a, fit }: { a: Att; fit?: 'cover' | 'contain' }) {
  const [gone, setGone] = useState(false)
  return <Pic a={a} loading="lazy" draggable={false} style={{ objectFit: fit ?? 'cover', visibility: gone ? 'hidden' : undefined }} onBroken={() => setGone(true)} />
}

/**
 * Picture cards in a grid. With a group-by field the cards sit in collapsible sections, one per value, with a count. The picture
 * area is only drawn when a picture field is chosen, so tables without pictures do not show an empty grey box.
 */
export function GalleryBlock({ block, rows, columns, onOpen, matching, onMore, moreNote }: {
  block: Block; rows: NcRecord[]; columns: ColumnMeta[]; onOpen: (r: NcRecord) => void; editing?: EditApi
  matching?: number      // how many cards there are in all, when the table holds more than were read
  onMore?: () => void    // read more of the table
  moreNote?: string      // what the rows read are part of, in words (shown once every card read is on screen)
}) {
  const c = block.config
  const keyField = columns.find((x) => x.pk)?.title
  const sel = useSelection(), kept = useContext(KeptCtx)
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  // With no limit set, 24 cards show first and a button brings the next ones: never a silent cut.
  const [extra, setExtra] = useState(0)
  const step = c.limit ?? 24
  const printing = useContext(PrintCtx)
  const shown = printing ? rows : rows.slice(0, step + extra)
  const bulk = !!c.bulk && !!keyField
  const groupCol = c.groupBy ? columns.find((x) => x.title === c.groupBy) : undefined
  const picked = bulk ? shown.filter((r) => sel.has(r[keyField!])).length : 0

  const card = (r: NcRecord, i: number) => {
    const key = keyField ? r[keyField] : i
    const gone = keyField ? kept.get(String(key)) : undefined   // changed a moment ago and no longer of this list: it stays a little
    const img = c.imageField ? firstImage(r[c.imageField], block.connectionId) : undefined
    // every picture of the field: attachments, or else its picture links (so a field of picture links counts too)
    const count = c.imageField ? allImages(r[c.imageField], block.connectionId).length : 0
    return (
      <div className={'card g' + (bulk && sel.has(key) ? ' picked' : '') + (gone?.left ? ' row-left' : '')} key={String(key)} onClick={(e) => { e.stopPropagation(); onOpen(r) }}>
        {bulk && <CardTick on={sel.has(key)} onToggle={() => sel.toggle(key)} />}
        {c.imageField && (
          <div className="picwrap">
            {img ? <CardPic key={img.thumb} a={img} fit={c.imageFit} /> : <div className="ph" />}
            {count > 1 && <span className="piccount">{count}</span>}
          </div>
        )}
        <b>{cardTitle(c, r, columns)}</b>
        {gone?.left && <small className="left-note">{gone.said}</small>}
        <CardLines fields={c.subtitleFields ?? []} row={r} columns={columns} />
        <CardButtons block={block} row={r} />
      </div>
    )
  }
  const grid = (list: NcRecord[]) => <div className="gallery">{list.map((r) => card(r, shown.indexOf(r)))}</div>

  let body: React.ReactNode
  if (c.groupBy) {
    const old = inOldGroup(shown, kept, keyField, [c.groupBy, c.groupFallback])
    body = sectionsOf(old.rows, c.groupBy, groupCol, c.groupFallback, !!(c.groupHeading || c.groupFallback)).map((g) => ({ ...g, rows: g.rows.map(old.back) })).map((g) => {
      const open = printing || !closed.has(g.key)
      return (
        <section className="gallery-group" key={g.key}>
          <GroupLabel name={g.name} heading={c.groupHeading && headingText(c.groupHeading, g.name, g.rows, columns)} count={g.rows.length} color={groupCol?.colors?.[g.name]} open={open} onToggle={() => setClosed((s) => toggled(s, g.key))} />
          {open && grid(g.rows)}
        </section>
      )
    })
  } else body = grid(shown)

  return (
    <div className="board">
      {bulk && <BulkHead total={shown.length} picked={picked} onAll={() => sel.setAll(shown.map((r) => r[keyField!]))} onNone={sel.clear} />}
      {heightPx(block) ? <div className="fixed-h-scroll" style={{ height: heightPx(block) }}>{body}</div> : body}
      {(rows.length > shown.length || (matching ?? 0) > shown.length || moreNote) && (
        <div className="list-part" role="note">
          <span>{rows.length <= shown.length && moreNote ? moreNote : `Showing ${shown.length.toLocaleString()} of ${Math.max(matching ?? 0, rows.length).toLocaleString()}.`}</span>
          {/* the next cards: from the rows already read, and from the table once those are all on screen */}
          {(rows.length > shown.length || onMore) && <button type="button" className="linkbtn" onClick={(e) => { e.stopPropagation(); if (rows.length <= shown.length + step) onMore?.(); setExtra((n) => n + step) }}>Show more</button>}
        </div>
      )}
      {bulk && <BulkBar block={block} rows={kept.size ? shown.filter((r) => !kept.get(String(r[keyField!]))?.left) : shown} selected={sel.set} keyField={keyField!} onClear={sel.clear} />}
    </div>
  )
}
