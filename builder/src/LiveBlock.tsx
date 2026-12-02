import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { PageButton } from './Actions'
import { ConnContext } from './attachments'
import { updateRecord } from './api'
import { BlockView } from './blocks'
import { CalendarBlock } from './CalendarBlock'
import { FormBlock } from './FormBlock'
import { ReviewBlock } from './ReviewBlock'
import { SuperSumBlock } from './SuperSumBlock'
import { ActionCtx, canEditBlock, EditCtx, makeEditApi } from './editing'
import type { EditApi } from './editing'
import { applyBar, emptyBar, FilterBar } from './FilterBar'
import type { BarState } from './FilterBar'
import type { HistoryCtx } from './RecordHistory'
import { RecordView, resolveRecord } from './RecordView'
import { startLive } from './live'
import { getColumns, getRecords, getSignature } from './nocodb'
import { isKnownBlockType } from './types'
import type { Block, ColumnMeta, NcRecord, PopupView } from './types'

function RecordModal({ row, cols, block, views, onClose, editing, history }: { row: NcRecord; cols: ColumnMeta[]; block: Block; views: PopupView[]; onClose: () => void; editing?: EditApi; history?: HistoryCtx }) {
  const r = resolveRecord(block, views)
  return (
    <div className="modal-bg" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header><b>Record</b><button onClick={onClose}>✕</button></header>
        <RecordView row={row} cols={cols} layout={r.layout} block={r.block} editing={editing} history={history} />
      </div>
    </div>
  )
}

/** Editing chrome: only passed in the builder. Without it the block is a plain, live app block. */
export interface EditProps {
  selected: boolean
  onSelect: () => void
  onMove: (d: -1 | 1) => void
  onDelete: () => void
  onDragStart: () => void
  onDropOn: () => void
}

/** Per-block custom CSS, nested under the block so `.grid th { ... }` or `background: #fff` both work. */
export function BlockCss({ block }: { block: Block }) {
  const css = block.config.css?.trim()
  if (!css) return null
  return <style>{`[data-block="${block.id}"] { ${css} }`}</style>
}

interface LiveBlockProps {
  block: Block; pageName: string; popupViews: PopupView[]; edit?: EditProps
  onRows: (id: string, rows: NcRecord[]) => void; getRows: (id: string) => NcRecord[]
}

/** An element type this version has never heard of (the design came from a newer builder): kept exactly as it is, not drawn. */
function UnknownBlock({ block, edit }: { block: Block; edit?: EditProps }) {
  return (
    <section data-block={block.id} className={'block' + (edit ? ' editable' : '') + (edit?.selected ? ' sel' : '')} style={{ gridColumn: `span ${block.span || 12}` }}
      onClick={edit ? (e) => { e.stopPropagation(); edit.onSelect() } : undefined}>
      {edit && (
        <header>
          <span>⋮⋮ {block.title || 'Element'}</span>
          {edit.selected && (
            <span className="tools">
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(-1) }} title="Move earlier">↑</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(1) }} title="Move later">↓</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onDelete() }} title="Delete element">✕</button>
            </span>
          )}
        </header>
      )}
      <div className="empty">
        This element (“{String(block.type)}”) comes from a newer version of the builder, so it can’t be shown here.
        It is kept exactly as it is and will be there when you open the app in a newer version.
      </div>
    </section>
  )
}

export function LiveBlock(props: LiveBlockProps) {
  return isKnownBlockType(props.block.type) ? <KnownLiveBlock {...props} /> : <UnknownBlock block={props.block} edit={props.edit} />
}

function KnownLiveBlock({ block, pageName, popupViews, edit, onRows, getRows }: LiveBlockProps) {
  const [rows, setRows] = useState<NcRecord[]>([])
  const [cols, setCols] = useState<ColumnMeta[]>([])
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<NcRecord>()
  const [over, setOver] = useState(false)
  const [bar, setBar] = useState<BarState>(emptyBar)
  const [synced, setSynced] = useState<Date>()
  const qkey = JSON.stringify([block.connectionId, block.tableId, block.viewId, block.config.filters, block.config.sort, block.config.limit])
  const sec = block.config.refreshSec   // undefined = follow the database connection's rate (instant)
  const q = { viewId: block.viewId, filters: block.config.filters, sort: block.config.sort, conn: block.connectionId }

  const load = useCallback(() => {
    if (!block.tableId || block.type === 'form') { setRows([]); setCols([]); return } // a form loads its own columns, and needs no rows
    setErr('')
    Promise.all([getColumns(block.tableId, block.connectionId), getRecords(block.tableId, block.config.limit ?? 200, q)])
      .then(([c, r]) => { setCols(c); setRows(r); setSynced(new Date()) })
      .catch((e) => setErr(String(e.message ?? e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey])
  useEffect(load, [load])

  // Live updates: the server tells us when the table changes (or we check every `refreshSec` seconds when the block asks for that).
  useEffect(() => {
    if (!block.tableId || block.type === 'form') return
    return startLive([{
      id: block.id, tableId: block.tableId, conn: block.connectionId, reload: load,
      signature: () => getSignature(block.tableId!, { viewId: block.viewId, filters: block.config.filters, conn: block.connectionId }),
    }], sec)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey, sec, load])

  // Inline editing (only in the finished app and Preview, never on the builder canvas).
  const ctx = useContext(EditCtx)
  const keyField = cols.find((c) => c.pk)?.title
  const save = useCallback(async (row: NcRecord, field: string, value: unknown, where: 'grid' | 'popup') => {
    if (!keyField || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[keyField]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, where)
    setRows((rs) => rs.map((r) => (r[keyField] === key ? { ...r, ...res.row } : r)))
    setOpen((o) => (o && o[keyField] === key ? { ...o, ...res.row } : o))
  }, [keyField, ctx.appId, block])
  // Record buttons that change a record (not n8n ones) tell the block, so the row on screen shows the new values at once.
  const actionScope = useMemo(() => ({
    blockId: block.id,
    applyRow: (key: unknown, row: NcRecord) => {
      if (!keyField) return
      setRows((rs) => rs.map((r) => (r[keyField] === key ? { ...r, ...row } : r)))
      setOpen((o) => (o && o[keyField] === key ? { ...o, ...row } : o))
    },
  }), [block.id, keyField])
  const allowed = !edit && ctx.appId != null && canEditBlock(block, ctx.role, ctx.user)
  const editing = allowed ? makeEditApi(block, cols, (r, f, v) => save(r, f, v, 'grid'), 'grid') : undefined
  const popupEditing = allowed ? makeEditApi(block, cols, (r, f, v) => save(r, f, v, 'popup'), 'popup') : undefined

  const shown = useMemo(() => applyBar(rows, block.config, bar, cols), [rows, block.config, bar, cols])
  useEffect(() => { onRows(block.id, shown) }, [shown, block.id, onRows])

  const bare = ['text', 'divider', 'button'].includes(block.type)
  const live = block.tableId && block.type !== 'form' && sec !== 0 && !err && (
    <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}>●</span>
  )

  return (
    <ConnContext.Provider value={block.connectionId}>
    <ActionCtx.Provider value={actionScope}>
    <section data-block={block.id}
      className={'block' + (bare ? ' bare' : '') + (edit ? ' editable' : '') + (edit?.selected ? ' sel' : '') + (over ? ' over' : '')}
      style={{ gridColumn: `span ${block.span}` }}
      onClick={edit ? (e) => { e.stopPropagation(); edit.onSelect() } : undefined}
      onDragOver={edit ? (e) => { e.preventDefault(); setOver(true) } : undefined}
      onDragLeave={edit ? () => setOver(false) : undefined}
      onDrop={edit ? (e) => { e.preventDefault(); setOver(false); edit.onDropOn() } : undefined}>
      <BlockCss block={block} />
      {open && <RecordModal row={open} cols={cols} block={block} views={popupViews} onClose={() => setOpen(undefined)} editing={popupEditing}
        history={{ appId: ctx.appId ?? null, block, recordKey: keyField ? open[keyField] : undefined, version: JSON.stringify(open) }} />}
      {(edit || (!bare && block.title)) && (
        <header draggable={!!edit} onDragStart={edit?.onDragStart} title={edit ? 'Drag to move this element' : undefined}>
          <span>{edit ? '⋮⋮' : ''}{!bare && <> {block.title}</>}</span>
          {live}
          {editing && <span className="editchip" title="Double-click a value to edit it. Changes save straight to the database.">✎ Editable</span>}
          {edit?.selected && (
            <span className="tools">
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(-1) }} title="Move earlier">↑</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(1) }} title="Move later">↓</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onDelete() }} title="Delete element">✕</button>
            </span>
          )}
        </header>
      )}
      {block.type === 'button' ? <PageButton block={block} getRows={getRows} pageName={pageName} /> :
        block.type === 'calendar' ? <CalendarBlock block={block} popupViews={popupViews} /> :
        block.type === 'supersum' ? <SuperSumBlock block={block} /> :
        block.type === 'review' ? <ReviewBlock block={block} popupViews={popupViews} /> :
        block.type === 'form' ? <FormBlock block={block} /> :
        err ? <div className="empty err">{err}</div> : <>
          {block.config.filterBar?.length || block.config.allowFilters ? <FilterBar block={block} columns={cols} rows={rows} state={bar} onChange={setBar} /> : null}
          <BlockView block={block} rows={shown} columns={cols} onOpen={setOpen} editing={editing} />
        </>}
    </section>
    </ActionCtx.Provider>
    </ConnContext.Provider>
  )
}
