import { useContext } from 'react'
import { heightPx } from './height-core'
import type { KeyboardEvent } from 'react'
import { aggregate, chartGroups, fmt } from './data'
import { rowsCurrency } from './supersum-dates-core'
import type { EditApi } from './editing'
import { GalleryBlock } from './GalleryBlock'
import { GridBlock } from './GridBlock'
import { KanbanBlock } from './KanbanBlock'
import { Markdown } from './Markdown.tsx'   // the extension matters: markdown.ts (the reader) sits beside it on a case-blind disk
import { NavCtx } from './navctx'
import { StatusDot, StatusText } from './Spark'
import { statusOf } from './spark-core'
import { colorFor, formatResult } from './supersum-core'
import { useTotals } from './list-totals'
import { TileSubOfList, TileSubOfTable } from './TileSub'
import type { Block, BlockConfig, ColumnMeta, NcRecord, TileConfig } from './types'
import './css/theme.css'

interface Props {
  block: Block
  rows: NcRecord[]
  columns: ColumnMeta[]
  onOpen: (r: NcRecord) => void
  editing?: EditApi
  loading?: boolean          // the first load has not finished yet (number tiles show a placeholder instead of 0)
  onDrill?: () => void       // number tiles: a click lists the rows behind the number (when no page opens instead)
  total?: number             // number tiles: the database counted the rows itself, so use this instead of counting what was loaded
  onSearch?: (text: string) => void           // tables: what is typed in the search box, so the database can be asked too
  matching?: number                           // lists: how many rows match in all, when that is more than are shown
  onMore?: () => void                         // lists: read more rows of the table (there are more than were loaded)
  moreNote?: string                           // a gallery: what the cards on screen are part of, in words
  laneTotals?: Record<string, number>         // boards: each lane's count in the whole table, when only part of it is loaded
}

const CALLOUT_ICON = { info: 'ℹ️', warning: '⚠️', success: '✅' }

/** A text element: plain text as before, or Markdown when the box is ticked, inside a coloured callout when one is chosen. */
function TextBlock({ c }: { c: BlockConfig }) {
  const body = c.markdown
    ? <Markdown text={c.text || 'Empty text block'} />
    : <p className="text-block">{c.text || 'Empty text block'}</p>
  if (!c.callout) return body
  return <div className={'callout ' + c.callout} role="note"><span className="co-icon" aria-hidden="true">{CALLOUT_ICON[c.callout]}</span>{body}</div>
}

/** The default line under a number: "count", "sum of Price"... exactly as before. */
export const defaultCaption = (c: BlockConfig) => (c.agg ?? 'count') + (c.field && c.agg !== 'count' ? ` of ${c.field}` : '')
/** The number as text: the old plain style unless the tile asks for a format, prefix or suffix. */
export function tileText(v: number, t?: TileConfig, sign?: string): string {
  if (sign !== undefined) return formatResult(v, { ...t, prefix: sign })
  if (!t || (!t.format && t.decimals == null && !t.prefix && !t.suffix)) return fmt(v)
  return formatResult(v, t)
}

/** Brings an element of the page into view, once it is there (a page just opened takes a moment to draw). */
function showBlock(id: string, tries = 20) {
  const el = document.querySelector(`.view-canvas:not([hidden]) [data-block="${CSS.escape(id)}"]`)
  if (el) el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  else if (tries > 0) window.setTimeout(() => showBlock(id, tries - 1), 100)
}
function NumberTile({ block, rows, columns, loading, total, onDrill }: { block: Block; rows: NcRecord[]; columns: ColumnMeta[]; loading?: boolean; total?: number; onDrill?: () => void }) {
  const c = block.config
  const t = c.tile
  const nav = useContext(NavCtx)
  const from = t?.from?.blockId ? t.from : undefined, says = useTotals(from ? [from.blockId, ...(from.more ?? []).map((m) => m.blockId)] : []), list = from && says !== 'bad' ? says : undefined
  const v = from ? list?.[from.what] ?? 0 : total ?? aggregate(rows, c.agg ?? 'count', c.field)
  const color = t ? colorFor(v, t) : undefined
  const toPage = !!(t?.goto?.pageId && nav.go), canGo = toPage || !!onDrill
  const go = () => {
    if (!toPage) { onDrill?.(); return }
    const { pageId, filter, blockId } = t!.goto!
    if (pageId !== nav.pageId || filter || nav.incoming) nav.go!(pageId, filter, undefined, t!.goto!.only && filter ? blockId : undefined)
    if (blockId) showBlock(blockId)
  }
  const onKey = (e: KeyboardEvent) => { if (canGo && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go() } }
  const cls = 'stat tile' + (canGo ? ' go' : '') + (t?.align === 'left' ? ' left' : '')
  // Only the first load shows the placeholder: once there is a number, a reload keeps it on screen.
  const showSkel = from ? !says : loading && total === undefined && rows.length === 0
  // money in two currencies is never added together: a warning takes the place of the number
  const money = showSkel || from ? undefined : rowsCurrency(t, c.agg ?? 'count', c.field, rows), say = (n: number) => tileText(n, t, money?.sign)
  const status = t?.statusDot && !showSkel && !money?.mixed ? statusOf(v, t.colors, say) : undefined
  // not connected yet: said in words for as long as there is not a single row
  const off = !from && c.emptyState?.trim() && !loading && !rows.length && !total ? c.emptyState.trim() : ''
  return (
    <div className={cls} role={canGo ? 'button' : undefined} tabIndex={canGo ? 0 : undefined} onClick={canGo ? (e) => { e.stopPropagation(); go() } : undefined} onKeyDown={canGo ? onKey : undefined}
      title={toPage ? (t?.goto?.blockId && t.goto.pageId === nav.pageId ? 'Go to these' : 'Open the page for these') : canGo ? 'See the rows behind this number' : undefined}>
      <div className="stat-row">
        {t?.icon && <span className="stat-icon" aria-hidden="true">{t.icon}</span>}
        {says === 'bad' ? <div className="stat-v" aria-label="Not known">?</div> : off ? <div className="stat-off">{off}</div> : showSkel ? <span className="stat-skel" aria-label="Loading" /> : money?.mixed ? <div className="ss-warn" role="status">⚠ {money.mixed}</div> : <div className="stat-v" style={color ? { color } : undefined}>{status && <StatusDot color={status.color} />}{say(v)}</div>}
      </div>
      {status && !off && <StatusText text={status.text} />}
      <div className={'stat-l' + (t?.caption ? ' cap' : '')}>{t?.caption || (from ? '' : defaultCaption(c))}</div>
      {t?.sub?.text && !off && (from ? <TileSubOfList sub={t.sub} says={says} /> : block.tableId && <TileSubOfTable block={block} sub={t.sub} columns={columns} />)}
    </div>
  )
}

export function BlockView({ block, rows, columns, onOpen, editing, loading, total, onDrill, onSearch, matching, onMore, moreNote, laneTotals }: Props) {
  const c = block.config
  if (block.type === 'calendar' || block.type === 'supersum' || block.type === 'review' || block.type === 'form' || block.type === 'timechart' || block.type === 'summary' || block.type === 'relatedlist' || block.type === 'alert' || block.type === 'times') return null // drawn by LiveBlock (they load their own tables)
  if (block.type === 'divider') return <hr className="divider" />
  if (block.type === 'text') return <TextBlock c={c} />
  if (block.type === 'notes') {
    // A sticky note for whoever edits the app. The builder hides it from people using the app; here it is only drawn.
    return (
      <div className="notes" role="note">
        <Markdown text={c.text || 'Notes for whoever edits this app. Write anything here: it is never shown to the people using the app.'} />
        <small className="notes-cap">Only shown in the editor</small>
      </div>
    )
  }
  if (block.type === 'number' && c.tile?.from?.blockId) return <NumberTile block={block} rows={rows} columns={columns} />
  if (!block.tableId) return <div className="empty">Pick a table in the inspector →</div>

  switch (block.type) {
    case 'grid':
      return <GridBlock block={block} rows={rows} columns={columns} onOpen={onOpen} editing={editing} onSearch={onSearch} matching={matching} />
    case 'kanban':
      return <KanbanBlock block={block} rows={rows} columns={columns} onOpen={onOpen} editing={editing} laneTotals={laneTotals} />
    case 'gallery':
      return <GalleryBlock block={block} rows={rows} columns={columns} onOpen={onOpen} editing={editing} matching={matching} onMore={onMore} moreNote={moreNote} />
    case 'number':
      return <NumberTile block={block} rows={rows} columns={columns} loading={loading} total={total} onDrill={onDrill} />
    case 'bar': {
      if (!c.groupBy) return <div className="empty">Choose a "group by" field →</div>
      const agg = c.agg ?? 'count'
      const data = chartGroups(rows, c.groupBy, columns.find((x) => x.title === c.groupBy), new Date(), c.sort?.field === c.groupBy && c.sort.dir === 'desc').map(([k, rs]) => [k, aggregate(rs, agg, c.field), rowsCurrency(c.tile, agg, c.field, rs)] as const)
      const max = Math.max(1, ...data.filter((d) => !d[2]?.mixed).map((d) => d[1]))
      const signs = new Set(data.flatMap((d) => (d[2]?.sign ? [d[2].sign] : [])))
      return (
        <div className={'bars' + (c.tile ? ' money' : '') + (heightPx(block) ? ' fixed-h' : '')} style={heightPx(block) ? { height: heightPx(block) } : undefined}>
          {signs.size > 1 && <div className="dr-note">These bars are in different currencies: compare only the lengths of bars with the same sign.</div>}
          {data.map(([k, v, money]) => (money?.mixed ? <div className="bar-row" key={k}><span className="bar-k">{k}</span><div className="ss-warn" role="status">⚠ {money.mixed}</div></div> :
            <div className="bar-row" key={k}>
              <span className="bar-k">{k}</span>
              <div className="bar-t"><div className="bar-f" style={{ width: `${(v / max) * 100}%` }} /></div>
              <span className="bar-v">{tileText(v, c.tile, money?.sign)}</span>
            </div>
          ))}
        </div>
      )
    }
  }
}
