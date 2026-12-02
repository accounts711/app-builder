import { ActionBtn } from './Actions'
import { aggregate, cellText, fmt, groupRows } from './data'
import type { EditApi } from './editing'
import { GridBlock } from './GridBlock'
import { attachments, firstImage } from './attachments'
import type { Block, ColumnMeta, NcRecord } from './types'

interface Props {
  block: Block
  rows: NcRecord[]
  columns: ColumnMeta[]
  onOpen: (r: NcRecord) => void
  editing?: EditApi
}

/** n8n buttons shown on kanban / gallery cards (same buttons as the grid's action column). */
function CardButtons({ block, row }: { block: Block; row: NcRecord }) {
  const list = (block.config.actions ?? []).filter((a) => a.inGrid !== false)
  if (!list.length) return null
  return <div className="card-actions" onClick={(e) => e.stopPropagation()}>{list.map((a) => <ActionBtn key={a.id} button={a} block={block} row={row} />)}</div>
}

export function BlockView({ block, rows, columns, onOpen, editing }: Props) {
  const c = block.config
  if (block.type === 'calendar' || block.type === 'supersum' || block.type === 'review' || block.type === 'form') return null // drawn by LiveBlock (they load their own tables)
  if (block.type === 'divider') return <hr className="divider" />
  if (block.type === 'text') return <p className="text-block">{c.text || 'Empty text block'}</p>
  if (!block.tableId) return <div className="empty">Pick a table in the inspector →</div>

  switch (block.type) {
    case 'grid':
      return <GridBlock block={block} rows={rows} columns={columns} onOpen={onOpen} editing={editing} />
    case 'kanban': {
      if (!c.groupBy) return <div className="empty">Choose a "group by" field →</div>
      const groups = groupRows(rows, c.groupBy)
      return (
        <div className="kanban">
          {[...groups].map(([k, rs]) => (
            <div className="lane" key={k}>
              <div className="lane-h">{k} <span>{rs.length}</span></div>
              {rs.map((r, i) => (
                <div className="card" key={i} onClick={(e) => { e.stopPropagation(); onOpen(r) }}>
                  {c.imageField && (() => { const im = firstImage(r[c.imageField!], block.connectionId); return im ? <img className="cover" src={im.thumb} alt="" loading="lazy" style={{ objectFit: c.imageFit ?? 'cover' }} /> : null })()}
                  <b>{cellText(r[c.titleField ?? columns.find((x) => !x.pk)?.title ?? ''])}</b>
                  {(c.subtitleFields ?? []).map((f) => <small key={f}>{cellText(r[f])}</small>)}
                  <CardButtons block={block} row={r} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )
    }
    case 'gallery':
      return (
        <div className="gallery">
          {rows.slice(0, c.limit ?? 24).map((r, i) => {
            const img = c.imageField ? firstImage(r[c.imageField], block.connectionId) : undefined
            const count = c.imageField ? attachments(r[c.imageField], block.connectionId).filter((a) => a.image).length : 0
            return (
              <div className="card g" key={i} onClick={(e) => { e.stopPropagation(); onOpen(r) }}>
                <div className="picwrap">
                  {img ? <img src={img.thumb} alt={img.title} loading="lazy" style={{ objectFit: c.imageFit ?? 'cover' }} /> : <div className="ph" />}
                  {count > 1 && <span className="piccount">{count}</span>}
                </div>
                <b>{cellText(r[c.titleField ?? columns.find((x) => !x.pk)?.title ?? ''])}</b>
                {(c.subtitleFields ?? []).map((f) => <small key={f}>{cellText(r[f])}</small>)}
                <CardButtons block={block} row={r} />
              </div>
            )
          })}
        </div>
      )
    case 'number': {
      const v = aggregate(rows, c.agg ?? 'count', c.field)
      return (
        <div className="stat">
          <div className="stat-v">{fmt(v)}</div>
          <div className="stat-l">{(c.agg ?? 'count')}{c.field && c.agg !== 'count' ? ` of ${c.field}` : ''}</div>
        </div>
      )
    }
    case 'bar': {
      if (!c.groupBy) return <div className="empty">Choose a "group by" field →</div>
      const data = [...groupRows(rows, c.groupBy)].map(([k, rs]) => [k, aggregate(rs, c.agg ?? 'count', c.field)] as const)
      const max = Math.max(1, ...data.map((d) => d[1]))
      return (
        <div className="bars">
          {data.map(([k, v]) => (
            <div className="bar-row" key={k}>
              <span className="bar-k">{k}</span>
              <div className="bar-t"><div className="bar-f" style={{ width: `${(v / max) * 100}%` }} /></div>
              <span className="bar-v">{fmt(v)}</span>
            </div>
          ))}
        </div>
      )
    }
  }
}
