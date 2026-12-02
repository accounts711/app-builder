import { useEffect, useState } from 'react'
import { ActionsInspector, ButtonInspector } from './Actions'
import { CalendarInspector } from './CalendarInspector'
import { FormInspector } from './FormInspector'
import { ReviewInspector } from './ReviewInspector'
import { SuperSumInspector } from './SuperSumInspector'
import { EditingInspector } from './editing'
import { FilterBarInspector } from './FilterBar'
import { getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { getRecords, listTables } from './nocodb'
import { GridInspector } from './GridInspector'
import { RecordInspector } from './RecordView'
import { BLOCK_LABELS, FILTER_OPS, isKnownBlockType, OP_LABELS } from './types'
import type { Agg, Block, BlockConfig, ColumnMeta, Filter, NcRecord, PopupView, TableMeta, ViewMeta } from './types'

interface Props {
  block: Block
  tables: TableMeta[]
  columns: ColumnMeta[]
  views: ViewMeta[]
  siblings: Block[]
  popupViews: PopupView[]
  onViewsChange: (v: PopupView[]) => void
  onChange: (b: Block) => void
}

const AGGS: Agg[] = ['count', 'sum', 'avg', 'min', 'max']

export function Inspector(props: Props) {
  if (!isKnownBlockType(props.block.type)) {
    return (
      <div className="inspector">
        <h3>Unknown element</h3>
        <p className="hint">This element (“{String(props.block.type)}”) was made by a newer version of the builder, so it can’t be edited here. It is kept as it is when you save. You can still move or delete it with the arrows above it.</p>
      </div>
    )
  }
  return <KnownInspector {...props} />
}

function KnownInspector({ block, tables, columns, views, siblings, popupViews, onViewsChange, onChange }: Props) {
  const c = block.config
  const [sample, setSample] = useState<NcRecord>()
  const [conns, setConns] = useState<ConnInfo[]>([])
  const [blockTables, setBlockTables] = useState<TableMeta[]>(tables)
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  // Tables of this block's own connection (falls back to the builder's list for the default connection).
  useEffect(() => {
    if (!block.connectionId) { setBlockTables(tables); return }
    listTables(block.connectionId).then(setBlockTables).catch(() => setBlockTables([]))
  }, [block.connectionId, tables])
  useEffect(() => {
    setSample(undefined)
    if (block.tableId) getRecords(block.tableId, 1, { viewId: block.viewId, conn: block.connectionId }).then((r) => setSample(r[0])).catch(() => {})
  }, [block.tableId, block.viewId, block.connectionId])
  const dbs = conns.filter((x) => isDb(x.type))
  const defaultDb = dbs.find((x) => x.isDefault)
  const set = (patch: Partial<Block>) => onChange({ ...block, ...patch })
  const setC = (patch: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...patch } })
  const names = columns.map((x) => x.title)
  const attachments = columns.filter((x) => x.uidt === 'Attachment').map((x) => x.title)
  const numeric = columns.filter((x) => ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration'].includes(x.uidt)).map((x) => x.title)

  const Select = ({ label, value, opts, onPick, none = '— none —' }: { label: string; value?: string; opts: string[]; onPick: (v?: string) => void; none?: string }) => (
    <label>{label}
      <select value={value ?? ''} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">{none}</option>
        {opts.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  )

  return (
    <div className="inspector">
      <h3>{BLOCK_LABELS[block.type]}</h3>
      <label>Title<input value={block.title} onChange={(e) => set({ title: e.target.value })} /></label>
      <label>Width: {block.span}/12
        <input type="range" min={2} max={12} value={block.span} onChange={(e) => set({ span: +e.target.value })} />
      </label>

      {block.type === 'divider' ? (
        <small className="hint">A line that separates sections. Use Custom CSS below to restyle it.</small>
      ) : block.type === 'text' ? (
        <label>Text<textarea rows={5} value={c.text ?? ''} onChange={(e) => setC({ text: e.target.value })} /></label>
      ) : block.type === 'button' ? (
        <ButtonInspector block={block} siblings={siblings} onChange={onChange} />
      ) : block.type === 'calendar' ? (
        <CalendarInspector block={block} popupViews={popupViews} onChange={onChange} />
      ) : block.type === 'supersum' ? (
        <SuperSumInspector block={block} onChange={onChange} />
      ) : block.type === 'form' ? (
        <FormInspector block={block} columns={columns} blockTables={blockTables} conns={conns} onChange={onChange} />
      ) : block.type === 'review' ? (
        <ReviewInspector block={block} popupViews={popupViews} onViewsChange={onViewsChange} onChange={onChange} />
      ) : (
        <>
          {dbs.length > 1 && (
            <label>Database connection
              <select value={block.connectionId ?? ''} onChange={(e) => onChange({ ...block, connectionId: e.target.value || undefined, tableId: undefined, viewId: undefined, config: { limit: c.limit, actions: c.actions, css: c.css } })}>
                <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
                {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          <label>Table
            <select value={block.tableId ?? ''} onChange={(e) => onChange({ ...block, tableId: e.target.value || undefined, viewId: undefined, config: { limit: c.limit, actions: c.actions, recordViewId: c.recordViewId, css: c.css } })}>
              <option value="">— choose —</option>
              {blockTables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </label>

          {block.tableId && (
            <>
              <label>Source view
                <select value={block.viewId ?? ''} onChange={(e) => set({ viewId: e.target.value || undefined })}>
                  <option value="">Table (all rows)</option>
                  {views.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                </select>
                <small>Rows come from this NocoDB view and respect its filters and sort. Extra filters below apply on top.</small>
              </label>
              <fieldset><legend>Extra filters (AND)</legend>
                {(c.filters ?? []).map((f, i) => {
                  const upd = (p: Partial<Filter>) => setC({ filters: (c.filters ?? []).map((x, j) => (j === i ? { ...x, ...p } : x)) })
                  return (
                    <div className="frow" key={i}>
                      <select value={f.field} onChange={(e) => upd({ field: e.target.value })}>
                        <option value="">field…</option>{names.map((n) => <option key={n}>{n}</option>)}
                      </select>
                      <select value={f.op} onChange={(e) => upd({ op: e.target.value as Filter['op'] })}>
                        {FILTER_OPS.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
                      </select>
                      {!['blank', 'notblank'].includes(f.op) && <input value={f.value ?? ''} placeholder="value" onChange={(e) => upd({ value: e.target.value })} />}
                      <button onClick={() => setC({ filters: (c.filters ?? []).filter((_, j) => j !== i) })}>✕</button>
                    </div>
                  )
                })}
                <button onClick={() => setC({ filters: [...(c.filters ?? []), { field: names[0] ?? '', op: 'eq', value: '' }] })}>+ Filter</button>
              </fieldset>
              <div className="frow">
                <select value={c.sort?.field ?? ''} onChange={(e) => setC({ sort: e.target.value ? { field: e.target.value, dir: c.sort?.dir ?? 'asc' } : undefined })}>
                  <option value="">Sort: view default</option>{names.map((n) => <option key={n}>{n}</option>)}
                </select>
                {c.sort && (
                  <select value={c.sort.dir} onChange={(e) => setC({ sort: { ...c.sort!, dir: e.target.value as 'asc' | 'desc' } })}>
                    <option value="asc">asc</option><option value="desc">desc</option>
                  </select>
                )}
              </div>
            </>
          )}

          {block.tableId && (
            <label>Live updates
              <select value={c.refreshSec ?? 'auto'} onChange={(e) => setC({ refreshSec: e.target.value === 'auto' ? undefined : +e.target.value })}>
                <option value="auto">Instant (as fast as the database connection checks)</option><option value={0}>Off (manual reload)</option>
                <option value={10}>Check every 10 seconds</option>
                <option value={30}>Check every 30 seconds</option>
                <option value={60}>Check every minute</option>
              </select>
              <small>Instant: the server watches the table and tells every open screen the moment it changes (how often it asks the database is set per connection in Settings). A fixed interval makes this screen check by itself instead. It pauses when the tab is hidden.</small>
            </label>
          )}
          {block.tableId && <FilterBarInspector block={block} columns={columns} onChange={onChange} />}
          {block.tableId && ['grid', 'kanban', 'gallery'].includes(block.type) && (
            <RecordInspector block={block} columns={columns} sample={sample} popupViews={popupViews} onViewsChange={onViewsChange} onChange={onChange} />
          )}
          {block.tableId && ['grid', 'kanban', 'gallery'].includes(block.type) && <EditingInspector block={block} columns={columns} onChange={onChange} />}
          {block.tableId && ['grid', 'kanban', 'gallery'].includes(block.type) && (
            <ActionsInspector block={block} sample={sample} onChange={onChange} />
          )}
          {block.tableId && block.type === 'grid' && <GridInspector key={block.id} block={block} columns={columns} onChange={onChange} />}

          {block.tableId && (block.type === 'kanban' || block.type === 'bar') && (
            <Select label="Group by" value={c.groupBy} opts={names} onPick={(v) => setC({ groupBy: v })} />
          )}
          {block.tableId && (block.type === 'kanban' || block.type === 'gallery') && (
            <>
              <Select label="Card title" value={c.titleField} opts={names} onPick={(v) => setC({ titleField: v })} />
              <fieldset><legend>Card details</legend>
                {names.map((n) => (
                  <label key={n} className="check"><input type="checkbox" checked={c.subtitleFields?.includes(n) ?? false}
                    onChange={(e) => {
                      const cur = c.subtitleFields ?? []
                      setC({ subtitleFields: e.target.checked ? [...cur, n] : cur.filter((x) => x !== n) })
                    }} />{n}</label>
                ))}
              </fieldset>
            </>
          )}
          {block.tableId && (block.type === 'gallery' || block.type === 'kanban') && (
            <>
              <Select label={block.type === 'kanban' ? 'Cover picture field' : 'Picture field'} value={c.imageField} opts={attachments} onPick={(v) => setC({ imageField: v })} none={attachments.length ? '— none —' : '— no picture fields in this table —'} />
              {c.imageField && (
                <label>Picture fit
                  <select value={c.imageFit ?? 'cover'} onChange={(e) => setC({ imageFit: e.target.value as 'cover' | 'contain' })}>
                    <option value="cover">Fill the frame (crop)</option><option value="contain">Show whole picture</option>
                  </select>
                </label>
              )}
            </>
          )}
          {block.tableId && (block.type === 'number' || block.type === 'bar') && (
            <>
              <label>Summarise
                <select value={c.agg ?? 'count'} onChange={(e) => setC({ agg: e.target.value as Agg })}>
                  {AGGS.map((a) => <option key={a}>{a}</option>)}
                </select>
              </label>
              {(c.agg ?? 'count') !== 'count' && (
                <Select label="Field" value={c.field} opts={numeric.length ? numeric : names} onPick={(v) => setC({ field: v })} />
              )}
            </>
          )}
        </>
      )}

      <details className="sect" open={!!c.css}>
        <summary>Custom CSS{c.css ? ' · on' : ''}</summary>
        <div className="stack">
          <small>
            Applies to this block only. Plain rules style the block itself, nested selectors style inside it, e.g.{' '}
            <code>background: #fff7ed;</code> or <code>.grid th {'{'} text-transform: uppercase; {'}'}</code>.
          </small>
          <textarea className="code" spellCheck={false} rows={8} value={c.css ?? ''} placeholder={'border-radius: 16px;\n.grid td { padding: 12px; }'}
            onChange={(e) => setC({ css: e.target.value || undefined })} />
        </div>
      </details>
    </div>
  )
}
