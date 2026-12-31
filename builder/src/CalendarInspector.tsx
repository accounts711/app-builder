import { HeatInspector } from './HeatInspector'
import { FiltersEditor } from './FilterEditor'
import { Fields, LOOKUP } from './ListInspector'
import { usualFields } from './calendar-search-core'
import { useEffect, useRef, useState } from 'react'
import { ActionsInspector } from './Actions'
import { findConn, getConnections, isDb } from './api'
import { EditingInspector, sourceAsBlock } from './editing'
import type { ConnInfo } from './api'
import { CAL_PALETTE, cleanColor, newSource } from './calendar'
import { displayName, nameAfterTableChange } from './calendar-core'
import { cellText } from './data'
import { linkColumns, looksLikeMoney } from './duplicate-core'
import { getColumns, getRecords, listTables, listViews } from './nocodb'
import { FILTER_OPS, OP_LABELS } from './types'
import type { Block, BlockConfig, CalColor, CalColorMode, CalendarConfig, CalRule, CalSource, ColumnMeta, Filter, LinkedRecord, PopupView, TableMeta, ViewMeta } from './types'

const DATE_TYPES = ['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime']
/** Choices for "entries per day" (0 = all). */
const PER_DAY = [2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 0]
/** The choices, plus the number saved before (the old slider allowed 1 to 10), so it still shows. */
const perDayChoices = (cur?: number) => (cur === undefined || PER_DAY.includes(cur) ? PER_DAY : [...PER_DAY.slice(0, -1), cur, 0].sort((a, b) => (a || 1e9) - (b || 1e9)))
const TEXTISH = ['SingleLineText', 'LongText', 'SingleSelect', 'Email', 'URL', 'PhoneNumber', 'Formula', 'Lookup']

/** A colour picker that also takes a pasted value (#hex, rgb(), or a colour name). */
export function ColorInput({ value, onChange, title }: { value?: string; onChange: (v: string) => void; title?: string }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value ?? '') ? value! : '#2563eb'
  const bad = !!value && !cleanColor(value)
  return (
    <span className="colorin" title={title}>
      <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} />
      <input className={bad ? 'bad' : ''} value={value ?? ''} placeholder="#hex or name" onChange={(e) => onChange(e.target.value)} />
    </span>
  )
}

/** Where one colour (fill, border or text) comes from: a fixed colour, a field holding each entry's own colour, or a colour per choice. */
function ColorSource({ label, spec, onChange, columns, rows, modes, hint }: {
  label: string; spec: CalColor; onChange: (c: CalColor) => void; columns: ColumnMeta[]; rows: Record<string, unknown>[]
  modes: CalColorMode[]; hint?: string
}) {
  const NAMES: Record<string, string> = {
    auto: 'Automatic (readable)', none: 'None', same: 'Same as fill', fixed: 'One colour', field: 'Each entry’s own colour (from a field)', option: 'Colour per choice',
  }
  const textFields = columns.filter((c) => TEXTISH.includes(c.uidt))
  const choiceFields = columns.filter((c) => !c.pk && !['Attachment'].includes(c.uidt))
  const optionField = columns.find((c) => c.title === spec.field)
  // Choices for "colour per choice": the field's own options, or the distinct values found in the table.
  const values = (() => {
    if (!spec.field) return []
    if (optionField?.options?.length) return optionField.options
    return [...new Set(rows.map((r) => cellText(r[spec.field!])).filter(Boolean))].slice(0, 40)
  })()
  const set = (p: Partial<CalColor>) => onChange({ ...spec, ...p })
  // The colours NocoDB itself gives the choices: they start the map off, and fill any choice left without one.
  const own = (field?: string) => columns.find((c) => c.title === field)?.colors ?? {}
  const palette = (v: string, i: number) => spec.map?.[v] ?? own(spec.field)[v] ?? CAL_PALETTE[i % CAL_PALETTE.length]
  return (
    <div className="colsrc">
      <label>{label}
        <select value={spec.mode} onChange={(e) => onChange({ ...spec, mode: e.target.value as CalColorMode })}>
          {modes.map((m) => <option key={m} value={m}>{NAMES[m]}</option>)}
        </select>
      </label>
      {spec.mode === 'fixed' && <ColorInput value={spec.color} onChange={(v) => set({ color: v })} />}
      {spec.mode === 'field' && (
        <>
          <select value={spec.field ?? ''} onChange={(e) => set({ field: e.target.value || undefined })}>
            <option value="">choose the field holding the colour…</option>
            {textFields.map((c) => <option key={c.title}>{c.title}</option>)}
          </select>
          <small className="hint">Put a colour in that field for each record: <code>#e03131</code>, <code>rgb(224,49,49)</code> or <code>tomato</code>. Records with nothing there use the table’s fill colour.</small>
        </>
      )}
      {spec.mode === 'option' && (
        <>
          <select value={spec.field ?? ''} onChange={(e) => set({ field: e.target.value || undefined, map: { ...own(e.target.value) } })}>
            <option value="">choose the field…</option>
            {choiceFields.map((c) => <option key={c.title}>{c.title}</option>)}
          </select>
          {spec.field && (
            <div className="optmap">
              {values.length === 0 && <small className="hint">No values found yet in this field.</small>}
              {values.map((v) => (
                <div className="optrow" key={v}>
                  <span>{v}</span>
                  <ColorInput value={spec.map?.[v] ?? own(spec.field)[v]} onChange={(c) => set({ map: { ...spec.map, [v]: c } })} />
                </div>
              ))}
              {values.length > 0 && (
                <button type="button" onClick={() => set({ map: Object.fromEntries(values.map((v, i) => [v, palette(v, i)])) })}>Fill empty ones with a palette</button>
              )}
              {Object.keys(own(spec.field)).length > 0 && <small className="hint">Choices start with the colours set for them in NocoDB; change any you like.</small>}
            </div>
          )}
        </>
      )}
      {hint && <small className="hint">{hint}</small>}
    </div>
  )
}

function SourceCard({ src, index, conns, popupViews, blockAllowsHide, legendOn, searchOn, onChange, onRemove }: {
  src: CalSource; index: number; conns: ConnInfo[]; popupViews: PopupView[]; blockAllowsHide: boolean; legendOn: boolean; searchOn: boolean; onChange: (s: CalSource) => void; onRemove: () => void
}) {
  const [tables, setTables] = useState<TableMeta[]>([])
  const [columns, setColumns] = useState<ColumnMeta[]>([])
  const [views, setViews] = useState<ViewMeta[]>([])
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  useEffect(() => { listTables(src.connectionId).then(setTables).catch(() => setTables([])) }, [src.connectionId])
  useEffect(() => {
    setColumns([]); setViews([]); setRows([])
    if (!src.tableId) return
    getColumns(src.tableId, src.connectionId).then(setColumns).catch(() => {})
    listViews(src.tableId, src.connectionId).then(setViews).catch(() => {})
    getRecords(src.tableId, 200, { viewId: src.viewId, conn: src.connectionId }).then(setRows).catch(() => {})
  }, [src.tableId, src.connectionId, src.viewId])

  const set = (p: Partial<CalSource>) => onChange({ ...src, ...p })
  const typedName = useRef(false)   // the name is filled back in on leaving the box only after the person cleared it
  /** This table seen as a block of its own, for the Buttons and Editing sections (which work per block). */
  const pseudo: Block = { id: `cal-${src.id}`, type: 'calendar', title: displayName(src, index), span: 12, tableId: src.tableId, connectionId: src.connectionId, config: { actions: src.actions } }
  const names = columns.map((c) => c.title)
  const dates = columns.filter((c) => DATE_TYPES.includes(c.uidt)).map((c) => c.title)
  const dbs = conns.filter((x) => isDb(x.type))
  const defaultDb = dbs.find((x) => x.isDefault)
  const rules = src.rules ?? []
  const updRule = (i: number, p: Partial<CalRule>) => set({ rules: rules.map((r, j) => (j === i ? { ...r, ...p } : r)) })
  const filters = src.filters ?? []
  const updFilter = (i: number, p: Partial<Filter>) => set({ filters: filters.map((f, j) => (j === i ? { ...f, ...p } : f)) })
  const Pick = ({ label, value, opts, onPick, none = '— none —' }: { label: string; value?: string; opts: string[]; onPick: (v?: string) => void; none?: string }) => (
    <label>{label}
      <select value={value ?? ''} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">{none}</option>
        {opts.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  )

  return (
    <details className="fcard calsrc" open={index === 0 || !src.tableId}>
      <summary>
        <span className="cal-sw" style={{ background: src.fill.mode === 'fixed' ? cleanColor(src.fill.color) ?? '#999' : 'conic-gradient(#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7,#ef4444)' }} />
        <b>{displayName(src, index)}</b>
        <span className="mute">{src.tableId ? tables.find((t) => t.id === src.tableId)?.title ?? '' : 'choose a table'}</span>
        <button type="button" onClick={(e) => { e.preventDefault(); onRemove() }} aria-label="Remove this table">✕</button>
      </summary>
      <div className="stack">
        <label>Calendar name
          <input value={src.label} placeholder={tables.find((t) => t.id === src.tableId)?.title ?? 'The table’s own name'}
            onChange={(e) => { typedName.current = true; set({ label: e.target.value }) }}
            onBlur={() => { const typed = typedName.current; typedName.current = false; if (typed && !(src.label ?? '').trim()) set({ label: nameAfterTableChange('', undefined, tables.find((t) => t.id === src.tableId)?.title, index) }) }} />
          <small>Starts as the table’s name; type your own nickname to change it. Only you can set names, people using the app can’t rename a calendar.</small>
        </label>
        <label className="check"><input type="checkbox" checked={src.allowHide ?? true} disabled={!blockAllowsHide} onChange={(e) => set({ allowHide: e.target.checked ? undefined : false })} />People can hide/show this calendar{!blockAllowsHide ? ' (switched off for the whole calendar block, below)' : ''}</label>
        <label className="check"><input type="checkbox" checked={!!src.startHidden} disabled={!blockAllowsHide || src.allowHide === false || !legendOn}
          onChange={(e) => set({ startHidden: e.target.checked || undefined })} />Hidden when the page opens (people show it from the legend)</label>
        {(!blockAllowsHide || src.allowHide === false || !legendOn) && (
          <small className="hint">{src.startHidden ? 'Shown anyway: ' : 'Can’t start hidden: '}people need to be able to hide/show it{!legendOn ? ' and see the legend (“Show the legend” is off below)' : !blockAllowsHide ? ' (switch it on for the whole calendar below)' : ''} to switch it on.</small>
        )}
        {dbs.length > 1 && (
          <label>Database connection
            <select value={findConn(conns, src.connectionId)?.id ?? src.connectionId ?? ''} onChange={(e) => set({ connectionId: e.target.value || undefined, tableId: undefined, viewId: undefined, startField: undefined, endField: undefined, titleField: undefined, actions: undefined, linked: undefined })}>
              <option value="">Default{defaultDb ? ` (${defaultDb.name})` : ''}</option>
              {dbs.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label>Table
          <select value={src.tableId ?? ''} onChange={(e) => set({ label: nameAfterTableChange(src.label, tables.find((t) => t.id === src.tableId)?.title, tables.find((t) => t.id === e.target.value)?.title, index), tableId: e.target.value || undefined, viewId: undefined, startField: undefined, endField: undefined, titleField: undefined, filters: [], rules: [], detailFields: [], searchFields: undefined, actions: undefined, linked: undefined, fill: src.fill.mode === 'fixed' ? src.fill : { mode: 'fixed', color: CAL_PALETTE[index % CAL_PALETTE.length] }, border: { mode: 'none' }, text: { mode: 'auto' } })}>
            <option value="">— choose —</option>
            {tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>

        {src.tableId && (
          <>
            <label>Source view
              <select value={src.viewId ?? ''} onChange={(e) => set({ viewId: e.target.value || undefined })}>
                <option value="">Table (all rows)</option>
                {views.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
              </select>
            </label>
            <fieldset><legend>Which fields</legend>
              <Pick label="Date (start)" value={src.startField} opts={dates.length ? dates : names} onPick={(v) => set({ startField: v })} none="— choose a date field —" />
              {src.startField && !dates.includes(src.startField) && <small className="hint">That is not a date field, so entries may not appear.</small>}
              {dates.length === 0 && columns.length > 0 && <small className="hint">This table has no date fields. Showing all fields.</small>}
              <Pick label="End date (optional, for multi-day entries)" value={src.endField} opts={dates.filter((d) => d !== src.startField)} onPick={(v) => set({ endField: v })} />
              <Pick label="Title" value={src.titleField} opts={names} onPick={(v) => set({ titleField: v })} none="— first text field —" />
              <label>Or build the title<input placeholder="{Customer} · {Item}" value={src.titleTemplate ?? ''} onChange={(e) => set({ titleTemplate: e.target.value || undefined })} />
                <small>Use {'{Field name}'} to insert values. This overrides the title field.</small></label>
              <details className="sect"><summary>Extra details{src.detailFields?.length ? ` · ${src.detailFields.length}` : ''}</summary>
                <div className="stack">
                  {names.map((n) => (
                    <label key={n} className="check"><input type="checkbox" checked={src.detailFields?.includes(n) ?? false}
                      onChange={(e) => { const cur = src.detailFields ?? []; set({ detailFields: e.target.checked ? [...cur, n] : cur.filter((x) => x !== n) }) }} />{n}</label>
                  ))}
                  <small className="hint">Shown when hovering an entry and under each entry in the Agenda view.</small>
                </div>
              </details>
              {searchOn && <details className="sect"><summary>Also search in{(src.searchFields ?? usualFields(columns)).length ? ` · ${(src.searchFields ?? usualFields(columns)).length}` : ''}</summary>
                <Fields legend="Fields to search" hint="A search always looks through the title and the extra details. Tick others people should be found by. Phone, email, booking and order numbers start ticked."
                  columns={columns.filter((c) => LOOKUP.has(c.uidt))} picked={src.searchFields ?? usualFields(columns)} onChange={(searchFields) => set({ searchFields })} />
              </details>}
            </fieldset>

            <LinkedCfg src={src} columns={columns} tables={tables} onChange={(linked) => set({ linked })} />

            <ActionsInspector sample={rows[0]}
              block={pseudo}
              onChange={(b) => set({ actions: b.config.actions?.length ? b.config.actions : undefined })} />

            <EditingInspector block={sourceAsBlock(pseudo, src)} columns={columns} panelOnly
              onChange={(b) => set({ editable: b.config.editable || undefined, editRoles: b.config.editRoles, editFields: b.config.editFields, editStyle: b.config.editStyle, editClick: b.config.editClick, checkPairs: b.config.checkPairs })} />

            <FiltersEditor filters={filters} columns={columns} onChange={(fs) => set({ filters: fs })} legend="Extra filters (all must match)" hint="Only matching entries are loaded onto the calendar." />

            <fieldset className="colorbox"><legend>Fill colour</legend>
              <ColorSource label="Colour comes from" spec={src.fill} onChange={(fill) => set({ fill })} columns={columns} rows={rows} modes={['fixed', 'field', 'option']} />
              <label>Fill style
                <select value={src.fillStyle ?? 'solid'} onChange={(e) => set({ fillStyle: e.target.value as CalSource['fillStyle'] })}>
                  <option value="solid">Solid (colour behind the text)</option>
                  <option value="soft">Soft (light tint, coloured text)</option>
                  <option value="outline">Outline only (needs a border)</option>
                </select>
              </label>
            </fieldset>

            <fieldset className="colorbox"><legend>Border</legend>
              <ColorSource label="Border colour comes from" spec={src.border} onChange={(border) => set({ border })} columns={columns} rows={rows} modes={['none', 'same', 'fixed', 'field', 'option']} />
              {src.border.mode !== 'none' && (
                <>
                  <label>Thickness: {src.borderWidth ?? 1}px<input type="range" min={1} max={6} value={src.borderWidth ?? 1} onChange={(e) => set({ borderWidth: +e.target.value })} /></label>
                  <label>Line
                    <select value={src.borderStyle ?? 'solid'} onChange={(e) => set({ borderStyle: e.target.value as CalSource['borderStyle'] })}>
                      <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option><option value="double">Double</option>
                    </select>
                  </label>
                  <label>Where
                    <select value={src.borderSide ?? 'all'} onChange={(e) => set({ borderSide: e.target.value as CalSource['borderSide'] })}>
                      <option value="all">All the way round</option><option value="left">A bar down the left edge</option>
                    </select>
                  </label>
                </>
              )}
            </fieldset>

            <fieldset className="colorbox"><legend>Text colour</legend>
              <ColorSource label="Text colour" spec={src.text} onChange={(text) => set({ text })} columns={columns} rows={rows} modes={['auto', 'fixed', 'field', 'option']} />
              <label className="check"><input type="checkbox" checked={!!src.bold} onChange={(e) => set({ bold: e.target.checked || undefined })} />Bold titles</label>
            </fieldset>

            <fieldset><legend>Colour rules (override the above)</legend>
              {rules.map((r, i) => (
                <div className="fcard" key={i}>
                  <div className="frow">
                    <select value={r.field} onChange={(e) => updRule(i, { field: e.target.value })}><option value="">When…</option>{names.map((n) => <option key={n}>{n}</option>)}</select>
                    <select value={r.op} onChange={(e) => updRule(i, { op: e.target.value as CalRule['op'] })}>{FILTER_OPS.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}</select>
                    {!['blank', 'notblank'].includes(r.op) && <input value={r.value ?? ''} placeholder="value" onChange={(e) => updRule(i, { value: e.target.value })} />}
                    <button type="button" onClick={() => set({ rules: rules.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                  <div className="rulecolors">
                    <label>Fill<ColorInput value={r.fill} onChange={(v) => updRule(i, { fill: v || undefined })} /></label>
                    <label>Border<ColorInput value={r.border} onChange={(v) => updRule(i, { border: v || undefined })} /></label>
                    <label>Text<ColorInput value={r.text} onChange={(v) => updRule(i, { text: v || undefined })} /></label>
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => set({ rules: [...rules, { field: names[0] ?? '', op: 'eq', value: '' }] })}>+ Colour rule</button>
              <small className="hint">Example: when Status is “Late”, border red. Later rules win over earlier ones.</small>
            </fieldset>

            {popupViews.length > 0 && (
              <label>Record popup layout
                <select value={src.recordViewId ?? ''} onChange={(e) => set({ recordViewId: e.target.value || undefined })}>
                  <option value="">Default (all fields)</option>
                  {popupViews.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </label>
            )}
            <label>Newest rows loaded
              <input type="number" min={50} max={1000} step={50} value={src.limit ?? 500} onChange={(e) => set({ limit: Math.max(50, Math.min(1000, +e.target.value || 500)) })} />
              <small>Rows are loaded newest first (by the start date), so busy tables keep the entries around today.</small>
            </label>
          </>
        )}
      </div>
    </details>
  )
}

/** For rows that belong to a main record (the extra days of an event): which of its fields to show, read live from it. */
function LinkedCfg({ src, columns, tables, onChange }: { src: CalSource; columns: ColumnMeta[]; tables: TableMeta[]; onChange: (l?: LinkedRecord) => void }) {
  const l = src.linked ?? {}
  const [mainCols, setMainCols] = useState<ColumnMeta[]>([])
  useEffect(() => {
    setMainCols([])
    if (l.tableId) getColumns(l.tableId, src.connectionId).then(setMainCols).catch(() => {})
  }, [l.tableId, src.connectionId])
  const fields = l.fields ?? []
  const shown = fields.length
  return (
    <details className="sect">
      <summary>Details from a main record{shown ? ` · ${shown}` : ''}</summary>
      <div className="stack">
        <small>For rows that belong to a main record, such as the extra days of an event. Fields ticked here are read live from the main record and shown on the entry. People see only those fields, never the rest of that table.</small>
        <label>Column in this table holding the main record’s number
          <select value={l.linkField ?? ''} onChange={(e) => onChange(e.target.value ? { ...l, linkField: e.target.value, connectionId: src.connectionId } : undefined)}>
            <option value="">— none —</option>
            {linkColumns(columns).map((c) => <option key={c.title}>{c.title}</option>)}
          </select>
        </label>
        {l.linkField && (
          <label>Main table
            <select value={l.tableId ?? ''} onChange={(e) => onChange({ ...l, connectionId: src.connectionId, tableId: e.target.value || undefined, fields: [] })}>
              <option value="">— choose —</option>
              {tables.filter((t) => t.id !== src.tableId).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </label>
        )}
        {l.linkField && l.tableId && (
          <fieldset><legend>Fields to show</legend>
            {mainCols.filter((c) => !c.pk).map((c) => (
              <label key={c.title} className="check">
                <input type="checkbox" checked={fields.includes(c.title)} onChange={(e) => onChange({ ...l, fields: e.target.checked ? [...fields, c.title] : fields.filter((f) => f !== c.title) })} />
                {c.title}{looksLikeMoney(c) ? ' (looks like money)' : ''}
              </label>
            ))}
            {mainCols.some((c) => fields.includes(c.title) && looksLikeMoney(c)) && <small className="hint">You have ticked a field that looks like money: everyone who sees this calendar will see it.</small>}
          </fieldset>
        )}
      </div>
    </details>
  )
}

export function CalendarInspector({ block, popupViews, onChange, pageHasSearch = false }: { block: Block; popupViews: PopupView[]; onChange: (b: Block) => void; pageHasSearch?: boolean }) {
  const [conns, setConns] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then(setConns).catch(() => {}) }, [])
  const c = block.config
  const cal: CalendarConfig = c.calendar ?? { sources: [] }
  const setCal = (p: Partial<CalendarConfig>) => onChange({ ...block, config: { ...c, calendar: { ...cal, ...p } } as BlockConfig })
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  const sources = cal.sources
  const kind = (
    <label>This calendar shows
      <select value={cal.mode ?? 'entries'} data-calendar-mode="" onChange={(e) => { const { mode: _was, ...rest } = cal; onChange({ ...block, config: { ...c, calendar: e.target.value === 'heat' ? { ...rest, mode: 'heat' } : rest } }) }}>
        <option value="entries">Entries from one or more tables</option><option value="heat">One number per day, in colours</option>
      </select>
    </label>
  )
  if (cal.mode === 'heat') return <>{kind}<HeatInspector block={block} popupViews={popupViews} onChange={onChange} /></>

  return (
    <>
      {kind}
      <small className="hint">Show rows from one or more tables on one calendar. Each table gets its own colours.</small>
      {sources.map((s, i) => (
        <SourceCard key={s.id} src={s} index={i} conns={conns} popupViews={popupViews} blockAllowsHide={cal.allowHide ?? true} legendOn={cal.legend ?? true} searchOn={!!cal.search || (pageHasSearch && c.pageSearch !== false)}
          onChange={(n) => setCal({ sources: sources.map((x) => (x.id === s.id ? n : x)) })}
          onRemove={() => setCal({ sources: sources.filter((x) => x.id !== s.id) })} />
      ))}
      <button type="button" onClick={() => setCal({ sources: [...sources, newSource(sources.length)] })}>+ Add a table</button>

      <details className="sect" open>
        <summary>Calendar options</summary>
        <div className="stack">
          <label>Opens in
            <select value={cal.view ?? 'month'} onChange={(e) => setCal({ view: e.target.value as CalendarConfig['view'] })}>
              <option value="month">Month</option><option value="week">Week</option><option value="agenda">Agenda (list)</option>
            </select>
          </label>
          <label>Week starts on
            <select value={cal.weekStart ?? 1} onChange={(e) => setCal({ weekStart: +e.target.value as 0 | 1 })}><option value={1}>Monday</option><option value={0}>Sunday</option></select>
          </label>
          <label className="check"><input type="checkbox" checked={!!cal.search} data-calendar-search="" onChange={(e) => setCal({ search: e.target.checked || undefined })} />Search box (finds entries in every month)</label>
          {pageHasSearch && <label className="check"><input type="checkbox" checked={c.pageSearch !== false} onChange={(e) => setC({ pageSearch: e.target.checked ? undefined : false })} />The page’s search box works on this calendar</label>}
          <label className="check"><input type="checkbox" checked={cal.showWeekends ?? true} onChange={(e) => setCal({ showWeekends: e.target.checked })} />Show weekends</label>
          <label className="check"><input type="checkbox" checked={cal.showTime ?? true} onChange={(e) => setCal({ showTime: e.target.checked })} />Show start times</label>
          <label className="check"><input type="checkbox" checked={cal.legend ?? true} onChange={(e) => setCal({ legend: e.target.checked })} />Show the legend</label>
          <label className="check"><input type="checkbox" checked={cal.allowHide ?? true} onChange={(e) => setCal({ allowHide: e.target.checked })} />People can hide/show calendars from the legend (you can still lock single calendars above)</label>
          <label>Entries per day in month view
            <select value={cal.maxPerDay ?? 4} onChange={(e) => setCal({ maxPerDay: +e.target.value })}>
              {perDayChoices(cal.maxPerDay).map((n) => <option key={n} value={n}>{n === 0 ? 'All (the day grows)' : `${n}, then “+ more”`}</option>)}
            </select>
          </label>
          <fieldset className="tall"><legend>Week view</legend>
            <label>Entries look
              <select value={cal.weekChip ?? 'compact'} onChange={(e) => setCal({ weekChip: e.target.value === 'compact' ? undefined : e.target.value as CalendarConfig['weekChip'] })}>
                <option value="compact">Compact: one line each</option>
                <option value="two">Bigger: title on two lines, time and table below</option>
                <option value="card">Card: title, time, table and the “Extra details” fields</option>
              </select>
            </label>
            <label>Text size
              <select value={cal.weekText ?? 'normal'} onChange={(e) => setCal({ weekText: e.target.value === 'large' ? 'large' : undefined })}>
                <option value="normal">Normal</option><option value="large">Large</option>
              </select>
            </label>
            <label>Entries per day
              <select value={cal.weekMaxPerDay ?? ''} onChange={(e) => setCal({ weekMaxPerDay: e.target.value === '' ? undefined : +e.target.value })}>
                <option value="">Same as month view</option>
                {perDayChoices(cal.weekMaxPerDay).map((n) => <option key={n} value={n}>{n === 0 ? 'All (the day grows)' : `${n}, then “+ more”`}</option>)}
              </select>
            </label>
            <small className="hint">A card shows each table's “Extra details” fields under the title (set them per table above).</small>
          </fieldset>
          <label>Corner roundness: {cal.radius ?? 6}px<input type="range" min={0} max={16} value={cal.radius ?? 6} onChange={(e) => setCal({ radius: +e.target.value })} /></label>
          <label>Live updates
            <select value={c.refreshSec ?? 'auto'} onChange={(e) => setC({ refreshSec: e.target.value === 'auto' ? undefined : +e.target.value })}>
              <option value="auto">Instant (as fast as the database connection checks)</option><option value={0}>Off (manual reload)</option><option value={10}>Check every 10 seconds</option><option value={30}>Check every 30 seconds</option><option value={60}>Check every minute</option>
            </select>
          </label>
        </div>
      </details>
    </>
  )
}
