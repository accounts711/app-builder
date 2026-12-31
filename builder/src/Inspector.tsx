import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ActionsInspector, ButtonInspector } from './Actions'
import { CalendarInspector } from './CalendarInspector'
import { DrillInspector, EmptyStateControl } from './DrillInspector'
import { DateNoteControl } from './DateNote'
import { SourceTagsControl } from './SourceTags'
import { SummaryInspector } from './SummaryInspector'
import { FormInspector } from './FormInspector'
import { ReviewInspector } from './ReviewInspector'
import { pictureFieldOptions, PICTURE_LINK_HINT } from './record-core'
import { SuperSumInspector } from './SuperSumInspector'
import { EditingInspector } from './editing'
import { FilterBarInspector } from './FilterBar'
import { findConn, getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { getRecords, listTables } from './nocodb'
import { DateScopeControl } from './DateScopeInspector'
import { FILTERED_TYPES, withoutField } from './datescope-core'
import { FiltersEditor } from './FilterEditor'
import { TablePicker } from './TablePicker'
import { TimelineInspector } from './TimelineInspector'
import { TimeChartInspector } from './TimeChartInspector'
import type { FieldMap } from './timechart-core'
import { GalleryInspector, KanbanInspector } from './KanbanInspector'
import { LookupInspector, PrintSettings } from './ListInspector'
import { TimesInspector } from './TimesInspector'
import { AlertInspector } from './AlertInspector'
import { RelatedListInspector } from './RelatedListInspector'
import { TextInspector } from './TextInspector'
import { TileInspector, TileMoney, TileSource } from './TileInspector'
import { GridInspector } from './GridInspector'
import { HEIGHTS, heightOf, withFill, withHeight } from './height-core'
import { RecordInspector } from './RecordView'
import { SettingsBoundary } from './BlockBoundary'
import { normalizeBlock } from './normalize-core'
import { BLOCK_LABELS, isKnownBlockType } from './types'
import type { Agg, Block, BlockConfig, ColumnMeta, NcRecord, PopupView, TableMeta, ViewMeta } from './types'

interface Props {
  block: Block
  /** The "Ask for PIN" switch (the builder draws it: it needs the page and the app). */
  sensitive?: ReactNode
  tables: TableMeta[]
  columns: ColumnMeta[]
  views: ViewMeta[]
  siblings: Block[]
  pages: { id: string; name: string; blocks?: Block[] }[]
  popupViews: PopupView[]
  onViewsChange: (v: PopupView[]) => void
  onChange: (b: Block) => void
  /** The app's shared "Matching fields" (layout.fieldMap), used by charts over time. */
  fieldMap?: FieldMap
  onFieldMapChange?: (fm: FieldMap) => void
  /** The app's own colour for each department (layout.departmentColours). */
  colours?: Record<string, string>
  onColours?: (c: Record<string, string> | undefined) => void
  /** The page has a date range its elements can follow. */
  pageHasRange?: boolean
  pageHasSearch?: boolean
  pageHasPrint?: boolean
  /** Take this element out as text (to the clipboard) or as a file. */
  onTake?: (how: 'copy' | 'file') => void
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
  return <SettingsBoundary block={props.block}><KnownInspector {...props} block={normalizeBlock(props.block)} /></SettingsBoundary>
}

function KnownInspector({ block, tables, columns, views, siblings, pages, popupViews, onViewsChange, onChange, fieldMap, onFieldMapChange, colours, onColours, pageHasRange = false, pageHasSearch = false, pageHasPrint = false, onTake, sensitive }: Props) {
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
  // another table: its dates stay on the same range, but the old table's date field means nothing there
  const keptDates: Partial<BlockConfig> = c.dateScope ? { dateScope: withoutField(c.dateScope) } : {}
  // Gallery and kanban covers: attachment fields, then fields holding picture links (see pictureFieldOptions).
  const pictureFields = pictureFieldOptions(columns, sample, c.imageField)
  const pictureLinks = pictureFields.some((n) => columns.find((x) => x.title === n)?.uidt !== 'Attachment')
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
      <label>Title<input value={block.title} onChange={(e) => set({ title: e.target.value })}
        {...(block.type === 'timechart' ? { 'data-chart-setting': 'title', 'aria-label': 'Title' } : {})} /></label>
      <label>Width: {block.span}/12
        <input type="range" min={2} max={12} value={block.span} onChange={(e) => set({ span: +e.target.value })} />
      </label>
      {siblings.findIndex((b) => b.id === block.id) > 0 && <label className="check"><input type="checkbox" checked={!!block.under} onChange={(e) => { const { under: _u, newRow: _n, ...rest } = block; onChange(e.target.checked ? { ...rest, under: true } : { ...rest, newRow: true }) }} />Under the element before it, in the same column</label>}
      {block.under && <small className="hint">It is as wide as the first element of its column.</small>}
      <HeightControl block={block} onChange={onChange} />
      {!['divider', 'text', 'notes', 'button', 'alert', 'supersum'].includes(block.type) && <div className="frow"><label className="check"><input type="checkbox" checked={!!c.accent} onChange={(e) => setC({ accent: e.target.checked ? '#7c3aed' : undefined })} />{block.type === 'number' ? 'A coloured edge' : 'A coloured heading bar'}</label>{c.accent && <input type="color" aria-label="Colour" value={/^#[0-9a-f]{6}$/i.test(c.accent) ? c.accent : '#7c3aed'} onChange={(e) => setC({ accent: e.target.value })} />}</div>}
      {['grid', 'gallery', 'kanban', 'timeline', 'relatedlist'].includes(block.type) && <label>Beside the title<input value={c.headNote ?? ''} placeholder={block.type === 'relatedlist' ? '{lists session/sessions} · {count person/people}' : '{count piece/pieces} · {unique:Email|customer/customers}'} onChange={(e) => setC({ headNote: e.target.value || undefined })} />
        <small>{block.type === 'relatedlist' ? <>Numbers of this list: <code>{'{lists}'}</code> <code>{'{count}'}</code> <code>{'{done}'}</code> <code>{'{left}'}</code> <code>{'{next}'}</code></> : <><code>{'{count}'}</code>, <code>{'{unique:Field}'}</code> or <code>{'{sum:Field}'}</code></>}. Write both words for one and many: <code>{'{count piece/pieces}'}</code></small></label>}
      {sensitive}
      {(block.type === 'calendar' || block.type === 'timechart') && <DateScopeControl block={block} columns={[]} onChange={onChange} pageHasRange={pageHasRange} />}

      {block.type === 'divider' ? (
        <small className="hint">A line that separates sections. Use Custom CSS below to restyle it.</small>
      ) : block.type === 'text' ? (
        <TextInspector block={block} onChange={onChange} />
      ) : block.type === 'notes' ? (
        <TextInspector block={block} onChange={onChange} plain />
      ) : block.type === 'button' ? (
        <ButtonInspector block={block} siblings={siblings} onChange={onChange} />
      ) : block.type === 'calendar' ? (
        <CalendarInspector block={block} popupViews={popupViews} onChange={onChange} pageHasSearch={pageHasSearch} />
      ) : block.type === 'supersum' ? (
        <SuperSumInspector block={block} onChange={onChange} pageHasRange={pageHasRange} pages={pages} />
      ) : block.type === 'summary' ? (
        <SummaryInspector block={block} onChange={onChange} pageHasRange={pageHasRange} />
      ) : block.type === 'times' ? (
        <TimesInspector key={block.id} block={block} onChange={onChange} />
      ) : block.type === 'alert' ? (
        <AlertInspector block={block} onChange={onChange} pageHasRange={pageHasRange} />
      ) : block.type === 'form' ? (
        <FormInspector block={block} columns={columns} blockTables={blockTables} conns={conns} onChange={onChange} />
      ) : block.type === 'review' ? (
        <ReviewInspector block={block} popupViews={popupViews} onViewsChange={onViewsChange} onChange={onChange} />
      ) : block.type === 'timechart' ? (
        <TimeChartInspector block={block} onChange={onChange} fieldMap={fieldMap} onFieldMapChange={onFieldMapChange ?? (() => {})} colours={colours} onColours={onColours} pages={pages} />
      ) : (
        <>
          {block.type === 'number' && <TileSource block={block} siblings={siblings} onChange={onChange} />}
          {block.type === 'number' && c.tile?.from && <TileInspector block={block} columns={[]} pages={pages} onChange={onChange} />}
          {!(block.type === 'number' && c.tile?.from) && <>
          {dbs.length > 1 && (
            <label>Database connection
              <select value={findConn(conns, block.connectionId)?.id ?? block.connectionId ?? ''} onChange={(e) => onChange({ ...block, connectionId: e.target.value || undefined, tableId: undefined, viewId: undefined, config: { limit: c.limit, actions: c.actions, css: c.css, ...keptDates } })}>
                <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
                {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          <label>Table
            <TablePicker value={block.tableId} tables={blockTables} conn={block.connectionId} onChange={(id) => onChange({ ...block, tableId: id, viewId: undefined, config: { limit: c.limit, actions: c.actions, recordViewId: c.recordViewId, css: c.css, ...keptDates } })} />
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
              {FILTERED_TYPES.includes(block.type) && <DateScopeControl block={block} columns={columns} onChange={onChange} pageHasRange={pageHasRange} />}
              <FiltersEditor filters={c.filters ?? []} columns={columns} onChange={(filters) => setC({ filters })} legend="Extra filters (all must match)" />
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
          {block.tableId && ['grid', 'kanban', 'gallery', 'timeline'].includes(block.type) && <LookupInspector key={`find-${block.id}`} block={block} columns={columns} onChange={onChange} pageHasSearch={pageHasSearch} />}
          {block.tableId && ['grid', 'kanban', 'gallery', 'timeline'].includes(block.type) && (
            <RecordInspector block={block} columns={columns} sample={sample} popupViews={popupViews} onViewsChange={onViewsChange} onChange={onChange} />
          )}
          {block.tableId && ['grid', 'kanban', 'gallery', 'timeline'].includes(block.type) && <EditingInspector block={block} columns={columns} onChange={onChange} />}
          {block.tableId && ['grid', 'kanban', 'gallery', 'timeline'].includes(block.type) && (
            <ActionsInspector block={block} sample={sample} onChange={onChange} />
          )}
          {block.tableId && block.type === 'grid' && <GridInspector key={block.id} block={block} columns={columns} onChange={onChange} />}
          {block.tableId && block.type === 'relatedlist' && <RelatedListInspector key={block.id} block={block} columns={columns} popupViews={popupViews} onChange={onChange} pageHasSearch={pageHasSearch} />}
          {block.tableId && block.type === 'timeline' && <TimelineInspector block={block} columns={columns} onChange={onChange} />}

          {block.tableId && (block.type === 'kanban' || block.type === 'bar') && (
            <Select label="Group by" value={c.groupBy} opts={names} onPick={(v) => setC({ groupBy: v })} />
          )}
          {block.tableId && block.type === 'kanban' && <KanbanInspector block={block} columns={columns} onChange={onChange} />}
          {block.tableId && block.type === 'gallery' && <GalleryInspector block={block} columns={columns} onChange={onChange} />}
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
              <Select label={block.type === 'kanban' ? 'Cover picture field' : 'Picture field'} value={c.imageField} opts={pictureFields} onPick={(v) => setC({ imageField: v })} none={pictureFields.length ? '— none —' : '— no picture fields or picture links in this table —'} />
              {pictureLinks && <small className="hint">{PICTURE_LINK_HINT}</small>}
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
              {block.type === 'number' && <TileInspector block={block} columns={columns} pages={pages} onChange={onChange} />}
              {block.type === 'bar' && <TileMoney block={block} columns={columns} onChange={onChange} />}
            </>
          )}
          </>}
        </>
      )}

      {['number', 'supersum', 'summary'].includes(block.type) && <EmptyStateControl block={block} onChange={onChange} />}
      {(['timechart', 'supersum'].includes(block.type) || (['number', 'grid'].includes(block.type) && block.tableId)) && <DrillInspector block={block} popupViews={popupViews} columns={columns} onChange={onChange} />}
      {(pageHasPrint || block.config.printBreak || block.config.printHide) && block.type !== 'notes' && <PrintSettings block={block} onChange={onChange} />}
      <DateNoteControl block={block} onChange={onChange} />
      {!['text', 'divider', 'button', 'notes'].includes(block.type) && <SourceTagsControl block={block} onChange={onChange} />}
      {onTake && (
        <details className="sect" data-take="">
          <summary>Use this element somewhere else</summary>
          <div className="stack">
            <div className="frow"><button type="button" onClick={() => onTake('copy')}>Copy as text</button><button type="button" onClick={() => onTake('file')}>Save as a file</button></div>
            <small className="hint">To put it on another page or in another app, open that page and choose “Page” → “Add from a file or text”. It holds no passwords and no rows.</small>
          </div>
        </details>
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

/** The height slider under "Width", for elements that have one (height-core.ts says which, and what it does for each). */
function HeightControl({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  const spec = HEIGHTS[block.type]
  if (!spec) return null
  const { value, fill } = heightOf(block)
  const shown = value ?? spec.def
  const auto = shown === undefined
  return (
    <div className="height-ctl" data-height-control={block.type}>
      {spec.fill && (
        <label className="check"><input type="checkbox" checked={fill} onChange={(e) => onChange(withFill(block, e.target.checked))} />Fill the screen height (a page that is just this element)</label>
      )}
      {!fill && (
        <>
          <label>{spec.label}: {auto ? 'Automatic' : `${shown}px`}{value === undefined && !auto ? ' (standard)' : ''}
            <input type="range" min={spec.min} max={spec.max} step={spec.step} aria-label={spec.label}
              value={Math.max(spec.min, Math.min(spec.max, shown ?? Math.round((spec.min + spec.max) / 2 / spec.step) * spec.step))}
              className={auto ? 'auto' : undefined}
              onChange={(e) => onChange(withHeight(block, +e.target.value))} />
          </label>
          <span className="height-row">
            <small className="hint">{spec.hint}</small>
            {value !== undefined && <button type="button" className="linkbtn" onClick={() => onChange(withHeight(block, undefined))}>{spec.def === undefined ? 'Automatic' : 'Standard'}</button>}
          </span>
        </>
      )}
    </div>
  )
}
