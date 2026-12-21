import { useState } from 'react'
import { ActionBtn } from './Actions'
import { Thumbs, firstImage, isAttachmentValue, linkAtt } from './attachments'
import { BulkBar, BulkHead, CardTick, useSelection } from './BulkBar'
import { cellText, groupRows, showText } from './data'
import type { EditApi } from './editing'
import { heightPx } from './height-core'
import { EMPTY_LANE, laneOrder, laneValue } from './kanban-core'
import { LINKABLE_TYPES, linksIn } from './link-core'
import { notify } from './n8n'
import { soft } from './select-colors'
import type { Block, BlockConfig, ColumnMeta, NcRecord } from './types'
import './css/boards.css'

/** Buttons shown on kanban / gallery cards (the same buttons as the grid's action column). */
export function CardButtons({ block, row }: { block: Block; row: NcRecord }) {
  const list = (block.config.actions ?? []).filter((a) => a.inGrid !== false)
  if (!list.length) return null
  return <div className="card-actions" onClick={(e) => e.stopPropagation()}>{list.map((a) => <ActionBtn key={a.id} button={a} block={block} row={row} />)}</div>
}

/** A value in its NocoDB choice colour (a soft tint). Without a colour it is a plain badge, as before. */
export function Chip({ color, children }: { color?: string; children: React.ReactNode }) {
  const sh = soft(color)
  return <span className={'badge' + (sh ? ' tinted' : '')} style={sh ? { background: sh.bg, color: sh.fg } : undefined}>{children}</span>
}

/** The card's title: the chosen field, or the first field that is not the key. */
export const cardTitle = (c: BlockConfig, row: NcRecord, columns: ColumnMeta[]): string => cellText(row[c.titleField ?? columns.find((x) => !x.pk)?.title ?? ''])

/** The small lines under a card title. A select field with colours shows as a coloured chip; a field holding only web links
 * shows small pictures and link chips (they open only themselves, not the card, and cannot be dragged off the card). */
export function CardLines({ fields, row, columns }: { fields: string[]; row: NcRecord; columns: ColumnMeta[] }) {
  return (
    <>
      {fields.map((f) => {
        const v = row[f]
        const text = cellText(v)
        const col = columns.find((x) => x.title === f)
        const color = col?.colors?.[text]
        if (text && color) return <small key={f}><Chip color={color}>{text}</Chip></small>
        // attachment fields keep their usual text here (the cover shows their picture)
        const links = (col ? LINKABLE_TYPES.has(col.uidt) : !isAttachmentValue(v)) ? linksIn(v).map(linkAtt) : []
        return <small key={f}>{links.length ? <Thumbs items={links} size="small" /> : showText(v, col)}</small>
      })}
    </>
  )
}

/** The clickable heading of a collapsible group: a chevron, the name (coloured when the field has colours) and a count. */
export function GroupLabel({ name, count, color, open, onToggle }: { name: string; count: number; color?: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={'group-head' + (open ? '' : ' closed')} aria-expanded={open} title={open ? 'Collapse' : 'Expand'}
      onClick={(e) => { e.stopPropagation(); onToggle() }}>
      <span className="group-chev">▾</span>
      {color ? <Chip color={color}>{name}</Chip> : <span className="group-name">{name}</span>}
      <span className="group-count">{count}</span>
    </button>
  )
}

/**
 * Cards in lanes, one lane per value of the group-by field. Lanes follow the saved order and hidden list; every choice of the
 * field gets a lane even when empty. With editing on for that field, cards can be dragged to another lane, which saves the value.
 */
export function KanbanBlock({ block, rows, columns, onOpen, editing }: {
  block: Block; rows: NcRecord[]; columns: ColumnMeta[]; onOpen: (r: NcRecord) => void; editing?: EditApi
}) {
  const c = block.config
  const groupBy = c.groupBy
  const keyField = columns.find((x) => x.pk)?.title
  const sel = useSelection()
  const [moves, setMoves] = useState<Map<unknown, string>>(() => new Map())   // cards moved by hand that the database has not answered about yet
  const [drag, setDrag] = useState<unknown>()
  const [over, setOver] = useState<string>()
  if (!groupBy) return <div className="empty">Choose a "group by" field →</div>

  const col = columns.find((x) => x.title === groupBy)
  const shown = moves.size && keyField ? rows.map((r) => (moves.has(r[keyField]) ? { ...r, [groupBy]: moves.get(r[keyField]) } : r)) : rows
  const groups = groupRows(shown, groupBy)
  const lanes = laneOrder([...groups.keys()], col?.options, c.laneOrder, c.hiddenLanes)
  const canDrag = !!editing && !!keyField && editing.can(groupBy)
  const bulk = !!c.bulk && !!keyField
  const picked = bulk ? shown.filter((r) => sel.has(r[keyField!])).length : 0

  const drop = async (lane: string) => {
    setOver(undefined)
    const key = drag
    setDrag(undefined)
    if (key === undefined || !canDrag || !keyField) return
    const row = rows.find((r) => r[keyField] === key)
    if (!row || (cellText(row[groupBy]) || EMPTY_LANE) === lane) return
    const to = laneValue(lane)
    setMoves((m) => new Map(m).set(key, to ?? ''))   // show it in the new lane straight away
    try { await editing!.save(row, groupBy, to) } catch (e) { notify((e as Error).message, 'error') }
    setMoves((m) => { const n = new Map(m); n.delete(key); return n })   // the database's answer (or, if it failed, the old value) now shows
  }

  return (
    <div className="board">
      {bulk && <BulkHead total={shown.length} picked={picked} onAll={() => sel.setAll(shown.map((r) => r[keyField!]))} onNone={sel.clear} />}
      <div className={'kanban' + (heightPx(block) ? ' fixed-h' : '')} style={heightPx(block) ? { height: heightPx(block) } : undefined}>
        {lanes.map((k) => {
          const rs = groups.get(k) ?? []
          const sh = soft(col?.colors?.[k])
          return (
            <div className={'lane' + (over === k && drag !== undefined ? ' over' : '')} key={k}
              onDragOver={canDrag ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== k) setOver(k) } : undefined}
              onDragLeave={canDrag ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === k ? undefined : o)) } : undefined}
              onDrop={canDrag ? (e) => { e.preventDefault(); e.stopPropagation(); void drop(k) } : undefined}>
              <div className={'lane-h' + (sh ? ' tinted' : '')} style={sh ? { background: sh.bg, color: sh.fg } : undefined}>
                <span className="lane-name">{k}</span>
                <span className="lane-count" title={`${rs.length} ${rs.length === 1 ? 'record' : 'records'}`}>{rs.length}</span>
              </div>
              {rs.map((r, i) => {
                const key = keyField ? r[keyField] : i
                return (
                  <div className={'card' + (drag !== undefined && drag === key ? ' dragging' : '') + (bulk && sel.has(key) ? ' picked' : '')} key={String(key)}
                    draggable={canDrag || undefined}
                    onDragStart={canDrag ? (e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(key)); setDrag(key) } : undefined}
                    onDragEnd={canDrag ? () => { setDrag(undefined); setOver(undefined) } : undefined}
                    onClick={(e) => { e.stopPropagation(); onOpen(r) }}>
                    {bulk && <CardTick on={sel.has(key)} onToggle={() => sel.toggle(key)} />}
                    {c.imageField && (() => { const im = firstImage(r[c.imageField!], block.connectionId); return im ? <img key={im.thumb} className="cover" src={im.thumb} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" style={{ objectFit: c.imageFit ?? 'cover' }} onError={(e) => { e.currentTarget.style.display = 'none' }} /> : null })()}
                    <b>{cardTitle(c, r, columns)}</b>
                    <CardLines fields={c.subtitleFields ?? []} row={r} columns={columns} />
                    <CardButtons block={block} row={r} />
                  </div>
                )
              })}
              {!rs.length && <div className="lane-empty">{canDrag ? 'Drop cards here' : 'Nothing here'}</div>}
            </div>
          )
        })}
      </div>
      {bulk && <BulkBar block={block} rows={shown} selected={sel.set} keyField={keyField!} onClear={sel.clear} />}
    </div>
  )
}
