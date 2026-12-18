import { useEffect, useState } from 'react'
import { getConnections, isDb } from './api'
import type { ConnInfo } from './api'
import { ColorInput } from './CalendarInspector'
import { ActionsInspector } from './Actions'
import { getColumns, getRecords, listTables, listViews } from './nocodb'
import { EditingInspector, sourceAsBlock } from './editing'
import { FiltersEditor } from './FilterEditor'
import { FilterBarInspector } from './FilterBar'
import { TablePicker } from './TablePicker'
import { RecordInspector } from './RecordView'
import { pictureFieldOptions, PICTURE_LINK_HINT } from './record-core'
import { BADGE_SLOTS, badgeUsed, cleanEmoji, fiveBadges, mergeColumns, newReviewSource, REVIEW_PALETTE } from './review-core'
import { Badge, BADGE_ICON_KEYS, BADGE_ICONS, BadgeGlyph } from './review-icons'
import { FILTER_OPS, OP_LABELS } from './types'
import type { Block, BlockConfig, ColumnMeta, Filter, NcRecord, PopupView, ReviewBadge, ReviewConfig, ReviewSource, TableMeta, ViewMeta } from './types'

const hasValue = (op: string) => !['blank', 'notblank'].includes(op)

const QUICK_EMOJI = ['✅', '⚠️', '🔥', '⭐', '💶', '📦', '🚚', '🧪', '📷', '🔒', '❤️', '🏺', '🎨', '⏰', '👤', '🚩']

/** One condition of a badge: "Status is Ready", "Paid is ticked", "Collect by is less than today". */
function Condition({ f, columns, names, onChange, onRemove }: { f: Filter; columns: ColumnMeta[]; names: string[]; onChange: (f: Filter) => void; onRemove: () => void }) {
  const col = columns.find((c) => c.title === f.field)
  const tick = col?.uidt === 'Checkbox'
  const choices = col?.options
  return (
    <div className="frow rv-cond">
      <select value={f.field} onChange={(e) => onChange({ ...f, field: e.target.value, value: '' })} aria-label="Field">
        <option value="">field…</option>{names.map((n) => <option key={n}>{n}</option>)}
      </select>
      {tick ? (
        <select className="rv-wide" value={f.op === 'neq' ? 'no' : 'yes'} onChange={(e) => onChange({ ...f, op: e.target.value === 'no' ? 'neq' : 'eq', value: 'true' })} aria-label="Ticked or not">
          <option value="yes">is ticked</option><option value="no">is not ticked</option>
        </select>
      ) : (
        <>
          <select value={f.op} onChange={(e) => onChange({ ...f, op: e.target.value as Filter['op'] })} aria-label="Condition">
            {FILTER_OPS.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
          </select>
          {hasValue(f.op) && (choices?.length && ['eq', 'neq'].includes(f.op)
            ? <select value={f.value ?? ''} onChange={(e) => onChange({ ...f, value: e.target.value })} aria-label="Value"><option value="">choose…</option>{choices.map((o) => <option key={o}>{o}</option>)}</select>
            : <input value={f.value ?? ''} placeholder="value" onChange={(e) => onChange({ ...f, value: e.target.value })} aria-label="Value" />)}
        </>
      )}
      <button type="button" onClick={onRemove} aria-label="Remove this condition">✕</button>
    </div>
  )
}

function BadgeEditor({ badge, index, columns, names, onChange }: { badge: ReviewBadge; index: number; columns: ColumnMeta[]; names: string[]; onChange: (b: ReviewBadge) => void }) {
  const [pickIcon, setPickIcon] = useState(false)
  const when = badge.when ?? []
  const set = (p: Partial<ReviewBadge>) => onChange({ ...badge, ...p })
  const updWhen = (i: number, f: Filter) => set({ when: when.map((x, j) => (j === i ? f : x)) })
  const used = badgeUsed(badge)
  return (
    <details className="fcard rv-bedit" open={!used && index === 0}>
      <summary>
        <Badge icon={badge.icon} emoji={badge.emoji} label={badge.label} color={badge.color} on={used} size={20} />
        <b>{badge.label || `Badge ${index + 1}`}</b>
        <span className="mute">{used ? `${when.filter((f) => f.field).length} condition${when.filter((f) => f.field).length === 1 ? '' : 's'}` : 'not used'}</span>
      </summary>
      <div className="stack">
        <label>Name<input value={badge.label} onChange={(e) => set({ label: e.target.value })} placeholder="e.g. Paid" /></label>
        <div className="frow">
          <button type="button" onClick={() => setPickIcon(!pickIcon)} aria-expanded={pickIcon} title="Choose the picture">{badge.emoji ? <span className="rv-emoji">{badge.emoji}</span> : <BadgeGlyph icon={badge.icon} size={16} />} Picture ▾</button>
          <label className="grow">{badge.emoji ? 'Ring colour when filled in' : 'When filled in, colour'}<ColorInput value={badge.color} onChange={(v) => set({ color: v || undefined })} /></label>
        </div>
        <label>Or use your own emoji
          <span className="frow">
            <input className="rv-emoji-in" value={badge.emoji ?? ''} placeholder="paste or type one, e.g. 🔥" aria-label="Custom emoji" onChange={(e) => set({ emoji: cleanEmoji(e.target.value) })} />
            {badge.emoji && <button type="button" onClick={() => set({ emoji: undefined })} title="Go back to the picture">✕</button>}
          </span>
          <small>Filled in, it shows in full colour. Hollow, it is greyed out.</small>
        </label>
        <div className="rv-quick" aria-label="Quick emoji">
          {QUICK_EMOJI.map((e) => <button type="button" key={e} className={badge.emoji === e ? 'on' : ''} onClick={() => set({ emoji: e })} aria-label={`Use ${e}`}>{e}</button>)}
        </div>
        {pickIcon && (
          <div className="rv-icons" role="listbox" aria-label="Badge pictures">
            {BADGE_ICON_KEYS.map((k) => (
              <button type="button" key={k} className={badge.icon === k ? 'on' : ''} title={BADGE_ICONS[k].label} aria-label={BADGE_ICONS[k].label} aria-selected={badge.icon === k}
                onClick={() => { set({ icon: k, emoji: undefined }); setPickIcon(false) }}><BadgeGlyph icon={k} size={18} /></button>
            ))}
          </div>
        )}
        <fieldset><legend>Filled in when…</legend>
          {when.map((f, i) => <Condition key={i} f={f} columns={columns} names={names} onChange={(n) => updWhen(i, n)} onRemove={() => set({ when: when.filter((_, j) => j !== i) })} />)}
          {when.length > 1 && (
            <label>Needs
              <select value={badge.match ?? 'all'} onChange={(e) => set({ match: e.target.value as 'all' | 'any' })}>
                <option value="all">all of these</option><option value="any">any one of these</option>
              </select>
            </label>
          )}
          <button type="button" onClick={() => set({ when: [...when, { field: columns.find((c) => !c.pk)?.title ?? names[0] ?? '', op: 'eq', value: '' }] })}>+ Condition</button>
          {!used && <small className="hint">No condition yet, so this badge is hidden. Add one to switch it on.</small>}
          <small className="hint">Dates can be compared with <code>today</code>: “Collect by is less than today” fills the badge when something is overdue. Number fields can be compared too.</small>
        </fieldset>
      </div>
    </details>
  )
}

function SourceCard({ block, src, index, conns, popupViews, onViewsChange, onChange, onRemove }: {
  block: Block; src: ReviewSource; index: number; conns: ConnInfo[]; popupViews: PopupView[]; onViewsChange: (v: PopupView[]) => void; onChange: (s: ReviewSource) => void; onRemove: () => void
}) {
  const [tables, setTables] = useState<TableMeta[]>([])
  const [columns, setColumns] = useState<ColumnMeta[]>([])
  const [views, setViews] = useState<ViewMeta[]>([])
  const [sample, setSample] = useState<NcRecord>()
  useEffect(() => { listTables(src.connectionId).then(setTables).catch(() => setTables([])) }, [src.connectionId])
  useEffect(() => {
    setColumns([]); setViews([]); setSample(undefined)
    if (!src.tableId) return
    getRecords(src.tableId, 1, { viewId: src.viewId, conn: src.connectionId }).then((r) => setSample(r[0])).catch(() => {})
    getColumns(src.tableId, src.connectionId).then(setColumns).catch(() => {})
    listViews(src.tableId, src.connectionId).then(setViews).catch(() => {})
  }, [src.tableId, src.connectionId, src.viewId])

  const set = (p: Partial<ReviewSource>) => onChange({ ...src, ...p })
  const names = columns.map((c) => c.title)
  const pictures = pictureFieldOptions(columns, sample, src.imageField)
  const pictureLinks = pictures.some((n) => columns.find((c) => c.title === n)?.uidt !== 'Attachment')
  const dbs = conns.filter((x) => isDb(x.type))
  const defaultDb = dbs.find((x) => x.isDefault)
  const filters = src.filters ?? []
  const updFilter = (i: number, p: Partial<Filter>) => set({ filters: filters.map((f, j) => (j === i ? { ...f, ...p } : f)) })
  const badges = fiveBadges(src.badges)
  // The same shape a grid block has, so the popup layout editor can be reused as it is.
  const editBlock = sourceAsBlock(block, src)
  editBlock.config = { ...editBlock.config, editFields: src.editFields, popupEditFields: undefined } // not ticked yet = the inspector offers every editable field
  const pseudo: Block = { id: `review-${src.id}`, type: 'grid', title: src.label, span: 12, tableId: src.tableId, connectionId: src.connectionId, viewId: src.viewId, config: { record: src.record, recordViewId: src.recordViewId, actions: src.actions } }
  const reset = { editStyle: undefined, editClick: undefined, editable: undefined, editRoles: undefined, editFields: undefined, record: undefined, actions: undefined, recordViewId: undefined, viewId: undefined, titleField: undefined, subtitleFields: [], imageField: undefined, sort: undefined, filters: [], badges: badges.map((b) => ({ ...b, when: [] })) }

  return (
    <details className="fcard calsrc" open={index === 0 || !src.tableId}>
      <summary>
        <span className="cal-sw" style={{ background: src.color ?? REVIEW_PALETTE[index % REVIEW_PALETTE.length] }} />
        <b>{src.label || `Table ${index + 1}`}</b>
        <span className="mute">{src.tableId ? tables.find((t) => t.id === src.tableId)?.title ?? '' : 'choose a table'}</span>
        <button type="button" onClick={(e) => { e.preventDefault(); onRemove() }} aria-label="Remove this table">✕</button>
      </summary>
      <div className="stack">
        <label>Name in the list<input value={src.label} onChange={(e) => set({ label: e.target.value })} /></label>
        <label>Colour<ColorInput value={src.color} onChange={(v) => set({ color: v || undefined })} /></label>
        {dbs.length > 1 && (
          <label>Database connection
            <select value={src.connectionId ?? ''} onChange={(e) => set({ connectionId: e.target.value || undefined, tableId: undefined, ...reset })}>
              <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
              {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label>Table
          <TablePicker value={src.tableId} tables={tables} conn={src.connectionId} onChange={(id) => set({ tableId: id, ...reset })} />
        </label>

        {src.tableId && (
          <>
            <label>Source view
              <select value={src.viewId ?? ''} onChange={(e) => set({ viewId: e.target.value || undefined })}>
                <option value="">Table (all rows)</option>
                {views.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
              </select>
            </label>

            <fieldset><legend>Each record in the list</legend>
              <label>Title
                <select value={src.titleField ?? ''} onChange={(e) => set({ titleField: e.target.value || undefined })}>
                  <option value="">— first text field —</option>{names.map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
              <label>Or build the title<input placeholder="{Customer} · {Item}" value={src.titleTemplate ?? ''} onChange={(e) => set({ titleTemplate: e.target.value || undefined })} />
                <small>Use {'{Field name}'} to insert values. This overrides the title field.</small></label>
              <details className="sect"><summary>Small lines under the title{src.subtitleFields?.length ? ` · ${src.subtitleFields.length}` : ''}</summary>
                <div className="stack">
                  {names.map((n) => (
                    <label key={n} className="check"><input type="checkbox" checked={src.subtitleFields?.includes(n) ?? false}
                      onChange={(e) => { const cur = src.subtitleFields ?? []; set({ subtitleFields: e.target.checked ? [...cur, n] : cur.filter((x) => x !== n) }) }} />{n}</label>
                  ))}
                </div>
              </details>
              <label>Thumbnail picture
                <select value={src.imageField ?? ''} onChange={(e) => set({ imageField: e.target.value || undefined })}>
                  <option value="">{pictures.length ? '— none —' : '— no picture fields or picture links in this table —'}</option>{pictures.map((n) => <option key={n}>{n}</option>)}
                </select>
                {pictureLinks && <small>{PICTURE_LINK_HINT}</small>}
              </label>
              <div className="frow">
                <select value={src.sort?.field ?? ''} onChange={(e) => set({ sort: e.target.value ? { field: e.target.value, dir: src.sort?.dir ?? 'asc' } : undefined })} aria-label="Sort by">
                  <option value="">Order: as the table gives them</option>{names.map((n) => <option key={n}>{n}</option>)}
                </select>
                {src.sort && (
                  <select value={src.sort.dir} onChange={(e) => set({ sort: { ...src.sort!, dir: e.target.value as 'asc' | 'desc' } })} aria-label="Direction">
                    <option value="asc">A → Z</option><option value="desc">Z → A</option>
                  </select>
                )}
              </div>
            </fieldset>

            <fieldset className="rv-badgeset"><legend>The five badges under each record</legend>
              <small className="hint">Each badge is filled in with its colour when the record matches, and hollow when it does not. A badge with no condition is not shown.</small>
              {badges.map((b, i) => (
                <BadgeEditor key={b.id} badge={b} index={i} columns={columns} names={names}
                  onChange={(nb) => set({ badges: badges.map((x, j) => (j === i ? nb : x)) })} />
              ))}
              <small className="hint">{badges.filter(badgeUsed).length} of {BADGE_SLOTS} in use.</small>
            </fieldset>

            <FiltersEditor filters={filters} columns={columns} onChange={(fs) => set({ filters: fs })} legend="Extra filters (all must match)" hint="Only matching records are loaded into the list." />

            <small className="hint">The panel on the right shows the chosen record. Design it below, just like the record popup of a grid.</small>
            <RecordInspector block={pseudo} columns={columns} sample={sample} popupViews={popupViews} onViewsChange={onViewsChange}
              onChange={(b) => set({ record: b.config.record, recordViewId: b.config.recordViewId, actions: b.config.actions })} />
            <EditingInspector block={editBlock} columns={columns} panelOnly
              onChange={(b) => set({ editable: b.config.editable || undefined, editRoles: b.config.editRoles, editFields: b.config.editFields, editStyle: b.config.editStyle, editClick: b.config.editClick })} />
            <ActionsInspector block={pseudo} sample={sample} noBulk onChange={(b) => set({ actions: b.config.actions })} />
            <label>Most records loaded
              <input type="number" min={20} max={1000} step={20} value={src.limit ?? 300} onChange={(e) => set({ limit: Math.max(20, Math.min(1000, +e.target.value || 300)) })} />
            </label>
          </>
        )}
      </div>
    </details>
  )
}

export function ReviewInspector({ block, popupViews, onViewsChange, onChange }: { block: Block; popupViews: PopupView[]; onViewsChange: (v: PopupView[]) => void; onChange: (b: Block) => void }) {
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c = block.config
  const rv: ReviewConfig = c.review ?? { sources: [] }
  const setRv = (p: Partial<ReviewConfig>) => onChange({ ...block, config: { ...c, review: { ...rv, ...p } } as BlockConfig })
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  const sources = rv.sources
  // Every table's fields, for the filters people can change (one bar above the list, over all the tables).
  const [allCols, setAllCols] = useState<ColumnMeta[]>([])
  const colsKey = sources.map((s) => `${s.connectionId ?? ''}|${s.tableId ?? ''}`).join(',')
  useEffect(() => {
    let off = false
    const used = sources.filter((s) => s.tableId)
    Promise.all(used.map((s) => getColumns(s.tableId!, s.connectionId).catch(() => [] as ColumnMeta[])))
      .then((lists) => { if (!off) setAllCols(mergeColumns(lists)) })
    return () => { off = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colsKey])

  return (
    <>
      <small className="hint">Browse records from one or more tables in a list on the left, with the chosen record on the right. Each record in the list shows up to five badges that are filled in or hollow depending on its data.</small>
      {sources.map((s, i) => (
        <SourceCard key={s.id} block={block} src={s} index={i} conns={conns} popupViews={popupViews} onViewsChange={onViewsChange}
          onChange={(n) => setRv({ sources: sources.map((x) => (x.id === s.id ? n : x)) })}
          onRemove={() => setRv({ sources: sources.filter((x) => x.id !== s.id) })} />
      ))}
      <button type="button" onClick={() => setRv({ sources: [...sources, newReviewSource(sources.length)] })}>+ Add a table</button>

      {sources.some((s) => s.tableId) && <FilterBarInspector block={block} columns={allCols} onChange={onChange} />}
      {sources.length > 1 && (c.filterBar?.length || c.allowFilters) ? <small className="hint">With several tables, the filters work on fields by name. A table without that field counts as empty there: “Status is Ready” leaves it out, “Status is empty” keeps it.</small> : null}

      <details className="sect" open>
        <summary>Review options</summary>
        <div className="stack">
          <label className="check"><input type="checkbox" checked={rv.search ?? true} onChange={(e) => setRv({ search: e.target.checked })} />Search box</label>
          <label className="check"><input type="checkbox" checked={rv.legend ?? true} onChange={(e) => setRv({ legend: e.target.checked })} />Table chips above the list (when there are several tables)</label>
          <label className="check"><input type="checkbox" checked={rv.allowHide ?? true} onChange={(e) => setRv({ allowHide: e.target.checked })} />People can hide/show a table with its chip</label>
          <label className="check"><input type="checkbox" checked={rv.badgeLabels ?? true} onChange={(e) => setRv({ badgeLabels: e.target.checked })} />Name each badge in the record panel</label>
          <label>List width: {rv.listWidth ?? 320}px<input type="range" min={220} max={520} step={10} value={rv.listWidth ?? 320} onChange={(e) => setRv({ listWidth: +e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={rv.fill ?? false} onChange={(e) => setRv({ fill: e.target.checked })} />Fill the screen height (a full-page record review)</label>
          {!rv.fill && <label>Height: {rv.height ?? 560}px<input type="range" min={320} max={1000} step={20} value={rv.height ?? 560} onChange={(e) => setRv({ height: +e.target.value })} /></label>}
          <label className="check"><input type="checkbox" checked={c.history ?? false} onChange={(e) => setC({ history: e.target.checked || undefined })} />Show each record's edit history on the side (who changed what)</label>
          {c.history && <label className="check"><input type="checkbox" checked={c.historyNocodb ?? false} onChange={(e) => setC({ historyNocodb: e.target.checked || undefined })} />Also show changes made in NocoDB itself</label>}
          {c.history && c.historyNocodb && <small className="hint">This shows the email address of whoever changed it in NocoDB. NocoDB connections only; use Settings → Test record history to check that your NocoDB allows it.</small>}
          {c.history && <small className="hint">Everyone who can see this element can read the history: names, times, and the before and after of each change. It covers changes made through this app, as far back as the activity log is kept.</small>}
          <label>Live updates
            <select value={c.refreshSec ?? 'auto'} onChange={(e) => setC({ refreshSec: e.target.value === 'auto' ? undefined : +e.target.value })}>
              <option value="auto">Instant (as fast as the database connection checks)</option><option value={0}>Off (manual reload)</option><option value={10}>Check every 10 seconds</option><option value={30}>Check every 30 seconds</option><option value={60}>Check every minute</option>
            </select>
          </label>
          <small className="hint">Tip: ↑ ↓ (or j / k) move through the list when it is focused.</small>
        </div>
      </details>
    </>
  )
}
