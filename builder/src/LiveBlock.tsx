import { Loading, Skeleton } from './Loading'
import type { Shape } from './Loading'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { BlockBoundary } from './BlockBoundary'
import { normalizeBlock } from './normalize-core'
import { gridColumnOf, sideAt, type DropSide } from './page-layout-core'
import { boxHeight } from './height-core'
import { PageButton } from './Actions'
import { ConnContext } from './attachments'
import { updateRecord } from './api'
import { BlockView, defaultCaption } from './blocks'
import { CalendarBlock } from './CalendarBlock'
import { drillReady, rowDays } from './drill-core'
import type { DrillAt } from './drill-core'
import { DrillPanel } from './DrillPanel'
import { HeatCalendarBlock } from './HeatCalendarBlock'
import { cleanColor, contrastOn } from './calendar'
import { AlertBlock } from './AlertBlock'
import { TimesBlock } from './TimesBlock'
import { RelatedListBlock } from './RelatedListBlock'
import { PARENTS, startFieldOf, totalsText } from './relatedlist-core'
import { DateNote } from './DateNote'
import { SourceTags } from './SourceTags'
import { SummaryBlock } from './SummaryBlock'
import { FormBlock } from './FormBlock'
import { ReviewBlock } from './ReviewBlock'
import { SuperSumBlock } from './SuperSumBlock'
import { TimeChartBlock } from './TimeChartBlock'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { daysOf, FILTERED_TYPES, rowsOfDays, scopeFilters } from './datescope-core'
import { ActionCtx, canEditBlock, EditCtx, KeptCtx, makeEditApi } from './editing'
import { KEEP, keepRow, NONE_KEPT, withKept } from './kept-core'
import type { Kept, KeptRows } from './kept-core'
import { rowsMoved } from './one-tap'
import type { EditApi } from './editing'
import { applyBar, emptyBar, FilterBar, liveConds } from './FilterBar'
import { barNode, searchNode } from './bar-where'
import { clashText } from './filters'
import { wideFields, wideFieldsKey } from './wide-core'
import type { BarState } from './FilterBar'
import type { HistoryCtx } from './RecordHistory'
import { RecordSheet, RecordView, resolveRecord, saidValue } from './RecordView'
import { RelatedEditCtx } from './RelatedRecords'
import { startLive } from './live'
import { cellText, formatCell, groupRows, resolveColumns } from './data'
import { rowsWarning } from './supersum-dates-core'
import { filterMatches, markDateFilters } from './filter-core'
import { hideNode, notFound, numberKey, numberNodes, numbersIn, pageHit, pageNode, splitNumbers, startsHidden } from './lookup-core'
import { headingFields, headingText } from './heading-core'
import { sayTotals, useTotals } from './list-totals'
import { HiddenToggle, PasteBox, PasteResult } from './ListTools'
import { cardFields } from './card-core'
import { LiveScopeCtx, PageSearchCtx } from './page-ctx'
import { finishRows } from './related-core'
import { NavCtx } from './navctx'
import { EVERY_FIELD, gridFields, gridFieldsKey, isSlim, markSlim, waitingRow, wholeRow } from './grid-fields'
import { countRecords, fullRow, getAllRecords, getColumns, getPage, questionSignature, getTableTitle } from './nocodb'
import type { WhereNode } from './where'
import { TimelineBlock } from './TimelineBlock'
import { isKnownBlockType, OP_LABELS } from './types'
import type { Block, ColumnMeta, Filter, NcRecord, PopupView } from './types'
import { isRealDateField } from './timechart-core'
import { useTouch } from './touch'
import { saved, savedText } from './undo'
import './css/daterange.css'

/**
 * The record popup. `at` / `count` and the arrows step through the records the block is showing (the same list a "then go to
 * the next record" button follows). The popup's own header is small: the record layout draws the title and buttons itself.
 * For a finger it is a panel at the side instead (RecordSheet).
 */
function RecordModal({ row, cols, block, views, onClose, editing, history, at, count, onStep, waiting }: {
  row: NcRecord; cols: ColumnMeta[]; block: Block; views: PopupView[]; onClose: () => void; editing?: EditApi; history?: HistoryCtx
  at: number; count: number; onStep: (d: -1 | 1) => void
  waiting?: React.ReactNode   // some fields are still being read (or could not be): said above the record, and no buttons meanwhile
}) {
  const r = resolveRecord(block, views)
  const ownClose = r.layout?.headerButtons === false   // the record layout's own sticky header has the ✕ unless it is turned off
  const touch = useTouch()
  useEffect(() => {
    if (touch) return   // the panel has its own keys
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight' && at < count - 1) onStep(1)
      if (e.key === 'ArrowLeft' && at > 0) onStep(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [touch, at, count, onClose, onStep])
  if (touch) return <RecordSheet row={row} cols={cols} layout={r.layout} block={waiting ? { ...r.block, config: { ...r.block.config, actions: [] } } : r.block} editing={editing} history={history} at={at} count={count} onStep={onStep} note={waiting} onClose={onClose} />
  return (
    <div className="modal-bg" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {(count > 1 && at >= 0) || ownClose ? (
          <header className="modal-nav">
            {count > 1 && at >= 0 ? (
              <span className="modal-steps">
                <button type="button" onClick={() => onStep(-1)} disabled={at <= 0} title="Previous record (←)">‹</button>
                <small>{at + 1} of {count}</small>
                <button type="button" onClick={() => onStep(1)} disabled={at >= count - 1} title="Next record (→)">›</button>
              </span>
            ) : <span />}
            {ownClose && <button type="button" onClick={onClose} aria-label="Close">✕</button>}
          </header>
        ) : null}
        {waiting && <p className="hint" role="status">{waiting}</p>}
        {/* keyed by the record: stepping to the next one starts its lists, chips and popups on top afresh */}
        <RecordView key={String(row[cols.find((c) => c.pk)?.title ?? ''] ?? '')} row={row} cols={cols} layout={r.layout} block={waiting ? { ...r.block, config: { ...r.block.config, actions: [] } } : r.block} editing={editing} history={history} onClose={ownClose ? undefined : onClose} />
      </div>
    </div>
  )
}

/** Plain words instead of a raw 404 when a block's table is not there (yet). `admin`: also which element and table, and what to do. */
function friendlyError(e: unknown, block: Block, tableTitle: string | undefined, admin: boolean): string {
  const msg = String((e as Error)?.message ?? e), gone = !!(e as { noTable?: boolean })?.noTable
  if (gone && !admin) return msg
  if (gone || /NocoDB 404\b|Cannot GET|table not found|not found in schema/i.test(msg)) {
    const name = tableTitle ?? `${block.title ? `“${block.title}”, ` : ''}table ${block.tableId}`
    return !admin ? 'This part of the page is not set up here yet.' : `This table isn’t in ${gone || /schema/i.test(msg) ? 'the database' : 'NocoDB'} yet (${name}). Create it, or pick another table in the inspector. Everything set up here is kept.`
  }
  return msg
}

const filterText = (f: Filter): string => f.any ? f.any.map(filterText).filter(Boolean).join(' or ') : `${f.field} ${OP_LABELS[f.op] ?? f.op}${f.values?.length ? ' ' + f.values.join(', ') : f.value ? ' ' + f.value : ''}`

/** Elements that list rows: they answer the page's search box, can take pasted numbers and can start with some rows hidden. */
const LISTS = ['grid', 'gallery', 'kanban', 'timeline']
/** The fields a page's search looks through in a list: those it shows, and the ones added in its settings. */
function searchedCols(block: Block, cols: ColumnMeta[]): ColumnMeta[] {
  const c = block.config, first = cols.find((x) => !x.pk && !x.system)?.title
  const shown = block.type === 'grid' ? resolveColumns(c, cols).map((k) => k.field)
    : block.type === 'timeline' ? [c.timeline?.titleField, ...headingFields(c.timeline?.titleTemplate), c.timeline?.groupField, first] : [c.titleField ?? first, ...(c.subtitleFields ?? []), c.groupBy, c.groupFallback]
  const want = new Set([...shown, ...(block.type === 'grid' ? cardFields(c.cards) : []), ...(c.searchFields ?? [])])
  return cols.filter((x) => want.has(x.title))
}
const NONE: string[] = []
/** What an element looks like before its first rows are in. (A number has a grey tile of its own.) */
const SHAPES: Partial<Record<Block['type'], Shape>> = { grid: 'table', kanban: 'board', gallery: 'cards', timeline: 'timeline', bar: 'bars' }

/** Editing chrome: only passed in the builder. Without it the block is a plain, live app block. */
export interface EditProps {
  selected: boolean
  onSelect: () => void
  onMove: (d: -1 | 1) => void
  onDelete: () => void
  onDragStart: () => void
  onDragEnd?: () => void
  /** Another element of this page is being dragged, so this one shows where it would land. */
  dropTarget?: boolean
  onDropOn: (side: DropSide) => void
}

/** Per-block custom CSS, nested under the block so `.grid th { ... }` or `background: #fff` both work. */
export function BlockCss({ block }: { block: Block }) {
  const css = block.config.css?.trim()
  if (!css) return null
  return <style>{`[data-block="${block.id}"] { ${css} }`}</style>
}

interface LiveBlockProps {
  block: Block; pageName: string; popupViews: PopupView[]; edit?: EditProps
  onRows: (id: string, rows: NcRecord[] | null) => void; getRows: (id: string) => NcRecord[] | null
  sent?: boolean   // a page button sends this element's rows to a workflow, so they are read whole (sendsRowsOf in grid-fields.ts)
}

/** In the editor: why the dates do nothing yet, or may not do what they say. */
function DateHint({ field, columns }: { field?: string; columns: ColumnMeta[] }) {
  if (!columns.length || (field && isRealDateField(columns.find((c) => c.title === field)))) return null
  return <div className="dr-note warn">{field ? `“${field}” is not a date field in this table, so these dates can’t be relied on. Pick another one under Dates in the settings.` : 'Every date is shown: pick the date field under Dates in the settings.'}</div>
}

/** The words at the right of an element's name: how many there are, of how many people. */
function HeadNote({ block, rows, columns, part }: { block: Block; rows: NcRecord[]; columns: ColumnMeta[]; part: boolean }) {
  const list = block.type === 'relatedlist', says = useTotals(list ? [block.id] : []), text = block.config.headNote!
  const t = list ? (says && says !== 'bad' ? totalsText(text, says) : '') : (part ? 'first ' : '') + headingText(text, '', rows, columns)
  return t ? <span className="head-note">{t}</span> : null
}

/** An element type this version has never heard of (the design came from a newer builder): kept exactly as it is, not drawn. */
function UnknownBlock({ block, edit }: { block: Block; edit?: EditProps }) {
  return (
    <section data-block={block.id} className={'block' + (block.newRow ? ' row-start' : '') + (edit ? ' editable' : '') + (edit?.selected ? ' sel' : '')} style={{ gridColumn: gridColumnOf({ span: block.span || 12, newRow: block.newRow }), ['--span' as string]: block.span || 12 }}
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
  // an element whose settings can't be drawn shows a box in its place; the rest of the page (and the editor) carries on
  const block = normalizeBlock(props.block)
  return (
    <BlockBoundary block={props.block} edit={props.edit}>
      {isKnownBlockType(block.type) ? <KnownLiveBlock {...props} block={block} /> : <UnknownBlock block={block} edit={props.edit} />}
    </BlockBoundary>
  )
}

function KnownLiveBlock({ block, pageName, popupViews, edit, onRows, getRows, sent }: LiveBlockProps) {
  const [rows, setRows] = useState<NcRecord[]>([])
  const [cols, setCols] = useState<ColumnMeta[]>([])
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(!!block.tableId && block.type !== 'form')
  const [total, setTotal] = useState<number>()   // the server's own count for a count tile (so the row limit cannot cap it)
  const [open, setOpen] = useState<NcRecord>()
  const follow = useRef(false)
  /** An open record shows what the list shows, also after a colleague changed it. (With a mouse the popup stays as it was opened.) */
  const refreshOpen = (c: ColumnMeta[], list: NcRecord[]) => {
    const pk = c.find((x) => x.pk)?.title
    if (pk) setOpen((o) => {
      const now = o && list.find((x) => x[pk] === o[pk])
      if (!now || Object.keys(now).every((k) => JSON.stringify(now[k]) === JSON.stringify(o[k]))) return o
      return isSlim(o) ? { ...o, ...now } : wholeRow(o, now)   // (a list of only some fields leaves the others as they are)
    })
  }
  const isAdmin = useRef(false)
  isAdmin.current = useContext(EditCtx).role === 'editor'
  const [over, setOver] = useState<DropSide>()
  const dropTarget = !!edit?.dropTarget
  const sideOf = (e: React.DragEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); return sideAt(e.clientX - r.left, e.clientY - r.top, r.width, r.height) }
  useEffect(() => { if (!dropTarget) setOver(undefined) }, [dropTarget])   // a drag that ended elsewhere leaves no marker behind
  const [bar, setBar] = useState<BarState>(emptyBar)
  const [search, setSearch] = useState('')   // what is typed in a table's search box
  // The filters people set above the list and what they type in the search box are asked of the database too (a moment after
  // the last change), so a record far down a big table is found. The browser keeps filtering the rows it holds, as before.
  const isList = LISTS.includes(block.type)
  const pageSearch = useContext(PageSearchCtx), pageText = isList && block.config.pageSearch !== false ? pageSearch.trim() : ''
  const pasteCfg = isList && block.config.paste?.fields?.length ? block.config.paste : undefined
  const [pasted, setPasted] = useState('')          // many numbers pasted at once
  const [showAll, setShowAll] = useState(false)     // the rows that start hidden are shown too
  const [asking, setAsking] = useState<{ bar: BarState; search: string; page: string; pasted: string }>({ bar: emptyBar, search: '', page: pageText, pasted: '' })
  useEffect(() => { const t = window.setTimeout(() => setAsking({ bar, search, page: pageText, pasted }), 300); return () => window.clearTimeout(t) }, [bar, search, pageText, pasted])
  const numbers = useMemo(() => (pasteCfg ? splitNumbers(pasted).numbers : NONE), [pasteCfg, pasted])
  const askedNumbers = useMemo(() => (pasteCfg ? splitNumbers(asking.pasted).numbers : NONE), [pasteCfg, asking.pasted])
  const [more, setMore] = useState(0)        // "Load more" was pressed this many times
  // What the rows on screen are part of: how many rows there are in all, how many match the filters and the search, and whether
  // the database could be asked those at all.
  // (`foundRows` = how many of the matching rows were read)
  const [info, setInfo] = useState<{ numbersCut?: boolean; total?: number; baseRows?: number; found?: number; foundRows?: number; local?: boolean; all?: boolean; cap?: number }>({})
  const [laneTotals, setLaneTotals] = useState<{ key: string; counts: Record<string, number> }>()
  const [synced, setSynced] = useState<Date>()
  // A filter handed over by a tile on another page ("open Pieces with Stage = Painted"): once the columns show this table has
  // that field, the rows are asked for again with it, so the database does the filtering (not just the 200 rows loaded).
  const nav = useContext(NavCtx)
  const incoming = nav.incoming && (!nav.only || nav.only === block.id) && cols.some((c) => c.title === nav.incoming!.field) ? nav.incoming : undefined
  // The dates this element shows (the page's range, or its own): a condition on its date field, asked of the database like any
  // other filter. Elements without date settings get none, so their requests are exactly what they were.
  const pageDates = useContext(DateRangeCtx)
  const scope = block.config.dateScope
  const sel = FILTERED_TYPES.includes(block.type) ? scopeSel(scope, pageDates?.sel) : null
  const today = useToday(!!sel)
  const dated = scopeFilters(scope, sel, today)
  const days = dated && sel && scope?.field ? { field: scope.field, ...daysOf(sel, today) } : undefined
  const filters = incoming || dated ? [...(block.config.filters ?? []), ...(incoming ? [incoming] : []), ...(dated ?? [])] : block.config.filters
  // A timeline with no sort of its own loads the newest starts first, so a busy table keeps the entries around today within its limit.
  const sort = block.config.sort ?? (block.type === 'timeline' && block.config.timeline?.startField ? { field: block.config.timeline.startField, dir: 'desc' as const } : block.type === 'relatedlist' && startFieldOf(block.config) ? { field: startFieldOf(block.config)!, dir: 'asc' as const } : undefined)
  // fields a table's rows need from outside its own settings: the filter a tile hands over; all of them when a page button sends them
  const extra = [...(nav.incoming ? [nav.incoming.field] : []), ...(sent ? [EVERY_FIELD] : [])]
  // The filters in force and the search text as conditions for the database: the first try, and a second one that leaves out
  // fields the database works out itself, for when the first is refused.
  const narrow = useMemo(() => {
    if (!cols.length || !['grid', 'gallery', 'kanban', 'timeline', 'number', 'bar', 'relatedlist'].includes(block.type)) return { wanted: false, about: false, none: false, tries: [] as WhereNode[], numbers: undefined as WhereNode[] | undefined, key: '' }
    // pasted numbers are asked for by themselves (each matches a row or two): the filters then work on what was found
    if (askedNumbers.length) {
      const nodes = numberNodes(askedNumbers, cols.filter((x) => pasteCfg!.fields.includes(x.title)))
      return { wanted: true, about: true, none: !nodes.length, tries: [] as WhereNode[], numbers: nodes, key: JSON.stringify(['numbers', nodes]) }
    }
    const { live, any } = liveConds(block.config, asking.bar, cols)
    const asked = live.length ? barNode(live, any, cols) : {}
    const fromBar = asked.node
    const text = block.type === 'grid' && block.config.style?.search ? asking.search.trim() : ''
    const shownCols = text ? searchedCols(block, cols) : []
    const page = asking.page, pageCols = page ? searchedCols(block, cols) : []
    const tries: WhereNode[] = []
    for (const safe of [false, true]) {
      const kids = [fromBar, text ? searchNode(text, shownCols, safe) : undefined, page ? pageNode(page, pageCols, safe) : undefined].filter((x): x is WhereNode => !!x)
      // (when the search can't be asked at all, the filters alone would find rows the search then hides: not asked either)
      if (!kids.length || kids.length < (fromBar ? 1 : 0) + (text ? 1 : 0) + (page ? 1 : 0)) continue
      const node: WhereNode = kids.length === 1 ? kids[0] : { t: 'and', kids }
      if (!tries.some((t) => JSON.stringify(t) === JSON.stringify(node))) tries.push(node)
    }
    // (the same key as before the fields were known when nothing is asked, so a page that opens reads its rows once)
    // (`none`: a filter on a field the table does not have, which no row passes)
    return { wanted: live.length > 0 || !!text || !!page, about: !!asked.wide || !!text || !!page, none: !!asked.none, tries, numbers: undefined, key: live.length > 0 || text || page ? JSON.stringify([tries[0] ?? null, live.length > 0, text, !!asked.none, ...(page ? [page] : [])]) : '' }
  }, [cols, block, asking, askedNumbers, pasteCfg])
  // Rows that start hidden stay out of the question too, or a list of 200 could be all hidden ones. Pasted numbers are always shown.
  const hideCfg = isList && block.config.startHidden?.filters?.length ? block.config.startHidden : undefined
  const hiding = !!hideCfg && !showAll && !askedNumbers.length
  const narrowKey = narrow.key
  useEffect(() => { setMore(0) }, [narrowKey])
  const baseLimit = block.config.limit ?? (block.type === 'relatedlist' ? PARENTS : 200)
  const limit = Math.min(Math.max(baseLimit, 5000), baseLimit * (1 + more))
  // A bar chart, and a tile that adds up or averages, are worked out from every row (only the fields they use), unless the
  // element has a row limit of its own. So is a tile that counts while filters above it are in force (the database counts the
  // unfiltered ones itself). Not when a page button sends this element's rows: those are read whole.
  const countTile = block.type === 'number' && (block.config.agg ?? 'count') === 'count'
  const everyRow = (block.type === 'bar' || (block.type === 'number' && (!countTile || narrow.wanted))) && block.config.limit == null && !sent
  const fewFields = everyRow || (countTile && !sent)   // (a tile that counts needs none of its rows' fields but those its filters use)
  const wideExtra = [...(nav.incoming ? [nav.incoming.field] : []), ...(scope?.field ? [scope.field] : [])]
  // (every row is filtered here, so a change of filter is no new question; a change of the fields it needs is)
  const qkey = JSON.stringify([block.connectionId, block.tableId, block.viewId, filters, sort, limit, fewFields ? (everyRow ? '' : '~') + wideFieldsKey(block, wideExtra) : false, gridFieldsKey(block, extra), everyRow ? '' : narrowKey, ...(hideCfg ? [hiding, hideCfg.filters] : [])])
  const sec = block.config.refreshSec   // undefined = follow the database connection's rate (instant)
  const q = { viewId: block.viewId, filters, sort, conn: block.connectionId, saved: !edit }   // (drawn at once from this person's last copy, then read)

  // Answers can land out of order when the dates are changed quickly: only the ones for the current question count, and among
  // those never an older one over a newer one.
  const asked = useRef({ key: '', n: 0, landed: 0 })
  const [rowsKey, setRowsKey] = useState('')   // the question the rows held here answer
  const heldKey = useRef('')
  heldKey.current = rowsKey
  const load = useCallback(() => {
    if (!block.tableId || block.type === 'form') { setRows([]); setCols([]); setLoading(false); return } // a form loads its own columns, and needs no rows
    setErr('')
    const tableId = block.tableId
    const n = ++asked.current.n
    const mine = () => asked.current.key === qkey && n > asked.current.landed
    const landed = () => { asked.current.landed = n; setLoading(false) }
    let cut = false   // the days were cut here, at midnight here (see rowsOfDays)
    const EVERY = 100000
    /** The rows asked for, and how many match in all. `node`: also the filters people set and the search (see `narrow`). */
    let hide: WhereNode | undefined   // leaves out the rows that start hidden (known once the table's fields are)
    const read = async (fields?: string[], also?: WhereNode, all = false, most = limit) => {
      const node: WhereNode | undefined = hide && also ? { t: 'and', kids: [hide, also] } : hide ?? also
      let total: number | undefined
      const ask = async (filters?: Filter[]) => {
        const opts = { ...q, saved: q.saved && !also, filters, ...(fields ? { fields } : {}), ...(node ? { extra: node } : {}) }
        const got = all ? await getAllRecords(tableId, { ...opts, cap: EVERY }) : await getPage(tableId, most, opts)
        total = got.total
        return got.rows
      }
      const r = days ? await rowsOfDays(ask, filters ?? [], days, all ? EVERY : most) : { rows: await ask(filters), cut: false }
      cut ||= r.cut
      return { rows: r.rows, total: r.cut ? undefined : total }   // (cut here: the database's count is of other days)
    }
    const columns = getColumns(tableId, block.connectionId, !edit)
    const rowsOf = async () => {
      const c = await columns
      hide = hiding ? hideNode(markDateFilters(hideCfg!.filters, c)) : undefined
      // a table element asks only for the fields it uses (known once the table's fields are); so does a chart of every row
      const fields = block.type === 'grid' ? gridFields(block, c, extra) : fewFields ? wideFields(block, c, wideExtra) : undefined
      if (everyRow) { const got = await read(fields, undefined, true); return { rows: got.rows, total: got.total, all: true, cap: EVERY } }
      // The filters and the search: asked of the database, first with every field and then without the worked-out ones. When
      // neither can be asked, the rows loaded are filtered here as they always were (and the list says so).
      const narrowed = async () => {
        if (narrow.none) return { rows: [] as NcRecord[], total: 0 }
        if (narrow.numbers) {
          try {
            const got = await Promise.all(narrow.numbers.map((n) => read(fields, n, false, 1000)))
            const all = got.flatMap((g) => g.rows)
            // (asked a few at a time, so they are put back in the list's own order here)
            return { rows: sort ? finishRows(all.map((row) => ({ row })), { sort: [sort], limit: all.length || 1 }).rows.map((x) => x.row) : all, total: undefined, cut: got.some((g) => g.total !== undefined && g.total > g.rows.length) }
          } catch (e) { if ([401, 403].includes((e as { status?: number }).status ?? 0)) throw e; return undefined }
        }
        for (const node of narrow.tries) {
          try { return await read(fields, node) } catch (e) { if ([401, 403].includes((e as { status?: number }).status ?? 0)) throw e }
        }
        return undefined
      }
      const [base, found] = await Promise.all([read(fields), narrow.wanted ? narrowed() : undefined])
      // the rows that match come first; the rows loaded anyway follow, so nothing that showed before is lost
      // (told apart by their key, or by everything in them when the table has none: both reads ask for the same fields)
      const pks = c.filter((x) => x.pk).map((x) => x.title)
      const id = (r: NcRecord) => (pks.some((k) => r[k] != null) ? JSON.stringify(pks.map((k) => r[k])) : JSON.stringify(r))
      const seen = found ? new Set(found.rows.map(id)) : undefined
      const once = new Set<string>()   // (a number can be found by two questions)
      if (found && narrow.numbers) found.rows = found.rows.filter((r) => { const k = id(r); return !once.has(k) && !!once.add(k) })
      const list = found ? [...found.rows, ...base.rows.filter((r) => !seen!.has(id(r)))] : base.rows
      return { rows: block.type === 'grid' ? markSlim(list, fields) : list, total: base.total, baseRows: base.rows.length, found: found?.total, foundRows: found?.rows.length, local: narrow.wanted && !found, numbersCut: !!found && 'cut' in found && !!found.cut }
    }
    Promise.all([
      columns,
      rowsOf(),
      countTile ? countRecords(tableId, q).catch(() => undefined) : Promise.resolve(undefined), // no count route (old NocoDB, Postgres without it): the rows are counted instead
    ])
      .then(([c, got, count]) => { if (!mine()) return; landed(); const r = got.rows; setCols(c); setRows(r); { const { rows: _rows, ...about } = got; setInfo(cut ? { numbersCut: about.local || about.numbersCut } : about) } if (follow.current) refreshOpen(c, r); setRowsKey(qkey); setTotal(cut ? undefined : count); setErr(''); setSynced(new Date()) })
      .catch(async (e) => { const title = await getTableTitle(tableId, block.connectionId).catch(() => undefined); if (!mine()) return; landed(); setErr(friendlyError(e, block, title, !!edit || isAdmin.current)); 
        // rows of other dates are not these ('-' = they answer no question at all, also not the one asked before)
        if (dated && heldKey.current !== qkey) { setRows([]); setTotal(undefined); setInfo({}); setRowsKey('-') } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey, countTile])
  useEffect(() => { asked.current.key = qkey; load() }, [load])   // eslint-disable-line react-hooks/exhaustive-deps
  const firstLoad = loading && !rows.length ? (block.type === 'grid' && block.config.cards ? 'cards' : SHAPES[block.type]) : undefined   // nothing to show yet: grey shapes, not an empty list
  const updating = !!dated && !err && !!rowsKey && rowsKey !== qkey   // new dates: what was there stays, faded, until the new rows land
  const looking = narrow.wanted && !err && (rowsKey !== qkey || (!everyRow && (asking.bar !== bar || asking.search !== search || asking.page !== pageText || asking.pasted !== pasted)))   // the database is being asked the filters / the search

  // A board whose table has more rows than were loaded: each lane's own count comes from the database, so "Ready" reads
  // 40 of 300 instead of passing 40 off as all of them. (Only for a choice field: its lanes are known.)
  const laneField = block.type === 'kanban' ? block.config.groupBy : undefined
  const laneOptions = laneField ? cols.find((c) => c.title === laneField && c.uidt === 'SingleSelect')?.options : undefined
  // (not when the question asked is wider than the filters mean: its counts would be of other cards too)
  const cutBoard = !!laneOptions?.length && laneOptions.length <= 40 && rowsKey === qkey && !days && !info.local && (narrow.wanted ? !narrow.about && (info.found ?? 0) > (info.foundRows ?? 0) : (info.total ?? 0) > (info.baseRows ?? rows.length))
  const laneKey = cutBoard ? qkey : ''
  useEffect(() => {
    if (!laneKey || !block.tableId || !laneField || !laneOptions) { setLaneTotals(undefined); return }
    let on = true
    const hide = hiding ? hideNode(markDateFilters(hideCfg!.filters, cols)) : undefined, also = narrow.tries[0]
    const node: WhereNode | undefined = hide && also ? { t: 'and', kids: [hide, also] } : hide ?? also
    const count = (f: Filter) => countRecords(block.tableId!, { ...q, filters: [...(filters ?? []), f], ...(node ? { extra: node } : {}) })
    Promise.all([...laneOptions.map((o) => count({ field: laneField, op: 'eq', value: o })), count({ field: laneField, op: 'blank' })])
      .then((ns) => { if (on) setLaneTotals({ key: laneKey, counts: Object.fromEntries([...laneOptions.map((o, i) => [o, ns[i]] as const), ['(empty)', ns[ns.length - 1]] as const]) }) })
      .catch(() => { if (on) setLaneTotals(undefined) })   // no count route: the lanes show what was loaded, and the line under the board says how much that is
    return () => { on = false }
    // (counted again whenever the rows were read again: cards moved, by this person or a colleague)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laneKey, synced])

  // Live updates: the server tells us when the table changes (or we check every `refreshSec` seconds when the block asks for that).
  // Nothing is read while the page is kept in the background; a change made meanwhile is read when it is shown again.
  const liveScope = useContext(LiveScopeCtx)
  useEffect(() => {
    if (!block.tableId || block.type === 'form') return
    return startLive([{
      id: block.id, tableId: block.tableId, conn: block.connectionId, reload: load,
      signature: () => questionSignature(block.tableId!, { viewId: block.viewId, filters, conn: block.connectionId }),
    }], sec, liveScope)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qkey, sec, load])

  // Inline editing (only in the finished app and Preview, never on the builder canvas).
  const ctx = useContext(EditCtx)
  const touch = useTouch()
  follow.current = touch
  const keyField = cols.find((c) => c.pk)?.title
  // A record changed here keeps its place for a moment, also when it no longer belongs in this list (kept-core.ts).
  const [kept, setKept] = useState<Kept[]>([]), drawnNow = useRef<NcRecord[]>([])
  const keeps = !edit && ['grid', 'gallery', 'kanban'].includes(block.type)
  const keep = useCallback((key: unknown, now: NcRecord, said?: string) => { if (keeps && keyField) setKept((k) => keepRow(k, drawnNow.current, keyField, key, now, said, Date.now())) }, [keeps, keyField])
  const save = useCallback(async (row: NcRecord, field: string, value: unknown, where: 'grid' | 'popup', move?: boolean, again?: boolean) => {
    if (!keyField || ctx.appId == null) throw new Error('Save the app first, then open it to edit records.')
    const key = row[keyField]
    const res = await updateRecord(ctx.appId, block, key, { [field]: value }, where, undefined, move && !!block.config.moveSet?.length, again ? { [field]: row[field] ?? null } : undefined)
    const show = (now: NcRecord) => {
      setRows((rs) => rs.map((r) => (r[keyField] === key ? { ...r, ...now } : r)))
      setOpen((o) => (o && o[keyField] === key ? { ...o, ...now } : o))
    }
    const said = savedText(field, saidValue(cols.find((c) => c.title === field), value))
    // (a card dragged to another lane goes there; one that was changed any other way stays)
    if (block.type === 'kanban' && field === block.config.groupBy) setKept((k) => k.filter((x) => x.key !== key)); else keep(key, res.row, said)
    show(res.row)
    if (touch) saved(said, res.undo, (r) => { keep(key, r, 'Undone'); show(r) })
  }, [keyField, ctx.appId, block, cols, touch, keep])
  const allowed = !edit && ctx.appId != null && canEditBlock(block, ctx.role, ctx.user)
  const editing = allowed ? makeEditApi(block, cols, (r, f, v, move, again) => save(r, f, v, 'grid', move, again), 'grid') : undefined
  const popupEditing = allowed ? makeEditApi(block, cols, (r, f, v, _, again) => save(r, f, v, 'popup', false, again), 'popup') : undefined

  // The incoming filter is applied to the loaded rows as well, so the list is right even before the filtered reload lands.
  const shown = useMemo(() => {
    let list = applyBar(rows, block.config, bar, cols)
    if (incoming) list = list.filter((r) => filterMatches(r, incoming))
    if (hideCfg && !showAll && !numbers.length) { const fs = markDateFilters(hideCfg.filters, cols); list = list.filter((r) => !startsHidden(r, fs)) }
    if (numbers.length) { const keys = new Set(numbers.map(numberKey)); list = list.filter((r) => numbersIn(r, pasteCfg!.fields, keys).length > 0) }
    if (pageText) {
      const at = searchedCols(block, cols).map((c) => ({ c, k: block.config.columns?.find((x) => x.field === c.title) ?? { field: c.title } }))
      list = list.filter((r) => pageHit(at.map(({ c, k }) => `${cellText(r[c.title])}\n${formatCell(r[c.title], k, c, r)}`), pageText))
    }
    return list
  }, [rows, block, bar, cols, incoming, hideCfg, showAll, numbers, pasteCfg, pageText])
  // (null = not the rows of the dates chosen: a page button must not send those)
  const current = !dated || rowsKey === qkey
  useEffect(() => { onRows(block.id, current ? shown : null) }, [shown, current, block.id, onRows])

  const questionOf = JSON.stringify([qkey, bar, search, pageText, pasted, showAll])
  useEffect(() => { setKept((k) => (k.length ? [] : k)) }, [questionOf])   // another question: the list starts afresh
  const drawnList = useMemo(() => (kept.length && keyField ? withKept(shown, rows, kept, keyField) : { rows: shown, left: new Set<unknown>() }), [shown, rows, kept, keyField])
  drawnNow.current = drawnList.rows
  const keptRows = useMemo<KeptRows>(() => (kept.length ? new Map(kept.map((k) => [String(k.key), { was: k.was, said: k.said, left: drawnList.left.has(k.key) }])) : NONE_KEPT), [kept, drawnList])
  const openNow = open && keyField ? open[keyField] : undefined
  useEffect(() => {
    if (!kept.length) return
    const t = window.setTimeout(() => {
      const at = Date.now(), stay = kept.flatMap((k) => (k.until > at ? [k] : k.key === openNow ? [{ ...k, until: at + KEEP / 2 }] : []))   // (not while it is open)
      if (stay.length < kept.length) rowsMoved(block.tableId)
      setKept(stay)
    }, Math.max(50, Math.min(...kept.map((k) => k.until)) - Date.now()))
    return () => window.clearTimeout(t)
  }, [kept, openNow, block.tableId])

  // The popup steps through the shown records; "then go to the next record" buttons use the same order.
  const inList = drawnList.rows
  const openAt = open && keyField ? inList.findIndex((r) => r[keyField] === open[keyField]) : -1
  // A row read with only some of its fields is completed when it opens: until then the popup shows "…" for the rest, with no
  // buttons and no editing, so nothing is ever sent or changed from half a record.
  const waitRow = useMemo(() => (isSlim(open) ? waitingRow(open!, cols) : undefined), [open, cols])
  const slim = isSlim(open), openKey = open && keyField ? open[keyField] : undefined
  const [openErr, setOpenErr] = useState('')
  useEffect(() => {
    if (!slim || !keyField || !block.tableId) return
    let on = true
    setOpenErr('')
    fullRow(block.tableId, keyField, openKey, { viewId: block.viewId, conn: block.connectionId })
      .then((r) => { if (on) setOpen((o) => (o && o[keyField] === openKey ? wholeRow(o, r) : o)) })
      .catch((e) => { if (on) setOpenErr(String((e as Error).message)) })
    return () => { on = false }
  }, [slim, openKey, keyField, block.tableId, block.viewId, block.connectionId])
  const step = useCallback((d: -1 | 1) => {
    setOpen((o) => {
      if (!o || !keyField) return o
      const i = inList.findIndex((r) => r[keyField] === o[keyField])
      return inList[i + d] ?? o
    })
  }, [inList, keyField])
  // Record buttons that change a record (not n8n ones) tell the block, so the row on screen shows the new values at once.
  const actionScope = useMemo(() => ({
    blockId: block.id,
    reload: load,            // after copies are made
    keyField,
    applyRow: (key: unknown, row: NcRecord, said?: string) => {
      if (!keyField) return
      keep(key, row, said)
      setRows((rs) => rs.map((r) => (r[keyField] === key ? { ...r, ...row } : r)))
      setOpen((o) => (o && o[keyField] === key ? { ...o, ...row } : o))
    },
    next: () => step(1),
    addRow: (row: NcRecord) => setRows((rs) => [row, ...rs]),
  }), [block.id, keyField, load, step, keep])

  // A click on a number tile, or on a row of a table, lists the rows behind it instead of opening anything else. Never in the editor.
  const [drill, setDrill] = useState<DrillAt>()
  const drillCfg = !edit && (block.type === 'grid' || block.type === 'number') && drillReady(block.config.drill) ? block.config.drill : undefined
  const drillRow = drillCfg && block.type === 'grid' ? (r: NcRecord) => {
    const at = rowDays(drillCfg, r, scope?.field, block.config.columns)
    if (!at) { setOpen(r); return }      // no date in this row: its record opens, as without the setting
    const v = drillCfg.match ? r[drillCfg.match] : undefined
    setDrill({ title: block.title || 'Rows', ...at, ...(drillCfg.match ? { value: v == null ? '' : String(v) } : {}) })
  } : undefined
  // (a list whose rows open nothing still answers the click this setting asks for)
  const drawn = useMemo(() => (drillRow && block.config.style?.rowClick === 'none' ? { ...block, config: { ...block.config, style: { ...block.config.style, rowClick: 'detail' as const } } } : block), [block, !!drillRow])   // eslint-disable-line react-hooks/exhaustive-deps
  const drillTile = drillCfg && block.type === 'number' ? () => { const w = sel ? daysOf(sel, today) : undefined; setDrill({ title: block.title || 'Rows', ...(w ? { start: w.start, end: w.end } : {}) }) } : undefined

  // What the rows on screen are part of, said under the list: "200 of 12,000", with a button to load more.
  const listed = ['grid', 'gallery', 'kanban', 'timeline', 'relatedlist'].includes(block.type)
  const part = (() => {
    if (err || loading || rowsKey !== qkey || numbers.length) return undefined   // (pasted numbers say themselves what was found)
    const n = (x: number) => x.toLocaleString()
    const loaded = info.baseRows ?? rows.length
    if (info.all) return info.total !== undefined && info.cap !== undefined && info.total > info.cap ? { text: `Worked out from ${n(info.cap)} of ${n(info.total)} rows.` } : undefined
    const canMore = limit < Math.max(baseLimit, 5000)
    if (!listed) {
      // a chart or tile with a row limit of its own: said when it is worked out from part of the rows
      if (block.config.limit == null || !(block.type === 'bar' || block.type === 'number') || (countTile && !narrow.wanted)) return undefined
      if (narrow.wanted && !info.local) {
        const found = info.found, got = info.foundRows
        return found !== undefined && got !== undefined && found > got ? { text: `Worked out from ${n(got)} of ${narrow.about ? 'about ' : ''}${n(found)} rows that ${narrow.about ? 'may ' : ''}match (this element’s row limit).` } : undefined
      }
      return info.total !== undefined && info.total > loaded ? { text: `Worked out from ${n(loaded)} of ${n(info.total)} rows (this element’s row limit).` } : undefined
    }
    if (narrow.wanted) {
      if (info.local) return info.total !== undefined && info.total > loaded ? { text: `Only the first ${n(loaded)} of ${n(info.total)} rows could be looked through.`, more: canMore } : undefined
      const found = info.found, got = info.foundRows
      if (found === undefined || got === undefined || found <= got) return undefined
      // the count is exact only when the database was asked just what the filters mean (see bar-where.ts)
      return narrow.about ? { text: `The first ${n(got)} of about ${n(found)} that may match were looked through.`, more: canMore, of: undefined } : { text: `Showing ${n(got)} of ${n(found)} that match.`, more: canMore, of: found }
    }
    return info.total !== undefined && info.total > loaded ? { text: `Showing ${n(loaded)} of ${n(info.total)}.`, more: canMore, of: info.total } : undefined
  })()
  const loadMore = useCallback(() => setMore((m) => m + 1), [])
  // (a list whose rows can't be read is not drawn, so it is said here: a tile that shows its count must not wait for ever)
  const lost = block.type === 'relatedlist' && !!err && !rows.length
  useEffect(() => { if (!lost) return; sayTotals(block.id, 'bad'); return () => sayTotals(block.id, undefined) }, [lost, block.id])
  // (a tile's own count from the database stands only while no filter above it is in force, now or a moment ago)
  const filtering = useMemo(() => narrow.wanted || (cols.length > 0 && liveConds(block.config, bar, cols).live.length > 0), [narrow.wanted, cols, block.config, bar])
  // A tile opened this list with a filter the list's own filters can never agree with: said in words, not just "no records".
  // the tools above a list, together in one panel when the element asks for it
  const panel = (tools: React.ReactNode) => (block.config.toolsPanel && (block.config.filterBar?.length || block.config.allowFilters || pasteCfg || hideCfg) ? <div className="tools-panel">{tools}</div> : tools)
  const clash = incoming && !shown.length ? clashText(incoming, block.config.filters) : undefined

  // in the editor: a sum that takes euros and pounds together (what people see stays as it was saved)
  const adds = edit && (block.type === 'number' || block.type === 'bar') ? rowsWarning(block.config.tile, block.config.agg ?? 'count', block.config.field, block.type === 'bar' && block.config.groupBy ? [...groupRows(shown, block.config.groupBy).values()] : [shown]) : undefined
  const bare = ['text', 'divider', 'button', 'notes', 'alert'].includes(block.type)
  const box = boxHeight(block)   // tiles, super sums, text, buttons, forms, dividers: a height for the whole element (height-core.ts)
  if (block.type === 'notes' && !edit) return null   // notes are for whoever edits the app; people using it never see them
  const accent = cleanColor(block.config.accent)
  const live = block.tableId && block.type !== 'form' && sec !== 0 && !err && (
    <span className="live" title={`Live: ${sec === undefined ? 'updates as soon as the database changes' : `checks every ${sec}s`}${synced ? ` · last loaded ${synced.toLocaleTimeString()}` : ''}`}>●</span>
  )

  return (
    <ConnContext.Provider value={block.connectionId}>
    <ActionCtx.Provider value={actionScope}>
    <section data-block={block.id}
      className={'block' + (block.newRow ? ' row-start' : '') + (box ? ' box-h box-' + box.align : '') + (bare ? ' bare' : '') + (accent ? ' has-accent b-' + block.type : '') + (block.type === 'alert' ? ' alert-b' : '') + (block.config.printBreak ? ' print-break' : '') + (block.config.printHide ? ' print-hide' : '') + (isList || block.type === 'relatedlist' ? ' is-list' : '') + (updating ? ' dr-updating' : '') + (edit ? ' editable' : '') + (edit?.selected ? ' sel' : '') + (over && edit?.dropTarget ? ' over drop-' + over : '')}
      style={{ gridColumn: gridColumnOf(block), ['--span' as string]: block.span, ...(accent ? { ['--sec' as string]: accent, ['--sec-ink' as string]: contrastOn(accent) } : {}), ...(box ? { height: box.px, ['--box-h' as string]: `${box.px}px` } : {}) }}
      onClick={edit ? (e) => { e.stopPropagation(); edit.onSelect() } : undefined}
      // every drag over an element in the editor is caught, so a file or link dropped by mistake can't open in the tab; only an
      // element of this page being dragged shows where it would land, and the side is read from the drop itself (not a render behind)
      onDragOver={edit ? (e) => {
        e.preventDefault()
        if (!edit.dropTarget) { e.dataTransfer.dropEffect = 'none'; return }
        const side = sideOf(e)
        if (side !== over) setOver(side)
      } : undefined}
      onDragLeave={edit ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined) } : undefined}
      onDrop={edit ? (e) => { e.preventDefault(); setOver(undefined); if (edit.dropTarget) edit.onDropOn(sideOf(e)) } : undefined}>
      <BlockCss block={block} />
      {open && (
        <RelatedEditCtx.Provider value={{ blockId: block.id, allowed: allowed && !slim }}>
          <RecordModal row={waitRow ?? open} waiting={!slim ? undefined : openErr ? `The rest of this record could not be loaded (${openErr}). Close it and open it again.` : <Loading inline>Loading the rest of this record…</Loading>} cols={cols} block={block} views={popupViews} onClose={() => setOpen(undefined)} editing={slim ? undefined : popupEditing}
            at={openAt} count={inList.length} onStep={step}
            history={{ appId: ctx.appId ?? null, block, recordKey: keyField ? open[keyField] : undefined, version: JSON.stringify(open) }} />
        </RelatedEditCtx.Provider>
      )}
      {(edit || (!bare && block.title)) && (
        <header draggable={!!edit} onDragStart={edit ? (e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', block.title || block.id); edit.onDragStart() } : undefined} onDragEnd={edit?.onDragEnd} title={edit ? 'Drag to move this element' : undefined}>
          <span>{edit ? '⋮⋮' : ''}{!bare && <> {block.title}</>}</span>
          {block.config.headNote?.trim() && !loading && !err && <HeadNote block={block} rows={shown} columns={cols} part={!!part} />}
          {live}
          {editing && <span className="editchip" title={`${editing.click === 'single' ? 'Click a value' : 'Click a dropdown, or double-click any other value,'} to edit it. Changes save straight to the database.`}>✎ Editable</span>}
          {edit?.selected && (
            <span className="tools">
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(-1) }} title="Move earlier">↑</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onMove(1) }} title="Move later">↓</button>
              <button onClick={(e) => { e.stopPropagation(); edit.onDelete() }} title="Delete element">✕</button>
            </span>
          )}
        </header>
      )}
      {!bare && <SourceTags sources={block.config.sources} />}
      {!bare && <DateNote block={block} />}
      {drill && drillCfg && <DrillPanel drill={drillCfg} at={drill} onClose={() => setDrill(undefined)} />}
      {block.type === 'button' ? <PageButton block={block} getRows={getRows} pageName={pageName} /> :
        block.type === 'calendar' && block.config.calendar?.mode === 'heat' ? <HeatCalendarBlock block={block} editor={!!edit} /> :
        block.type === 'summary' ? <SummaryBlock block={block} hints={!!edit} /> :
        block.type === 'times' ? <TimesBlock block={block} editor={!!edit} /> :
        block.type === 'alert' ? <AlertBlock block={block} editor={!!edit} /> :
        block.type === 'calendar' ? <CalendarBlock block={block} popupViews={popupViews} /> :
        block.type === 'supersum' ? <SuperSumBlock block={block} hints={!!edit} /> :
        block.type === 'review' ? <ReviewBlock block={block} popupViews={popupViews} /> :
        block.type === 'form' ? <FormBlock block={block} /> :
        block.type === 'timechart' ? <TimeChartBlock block={block} editor={!!edit} /> :
        err && !(block.type === 'relatedlist' && rows.length) ? <>{block.type === 'number' && <div className="stat tile"><div className="stat-v" aria-label="Not known">?</div><div className="stat-l">{block.config.tile?.caption || defaultCaption(block.config)}</div></div>}<div className="empty err" role="alert">{err}</div></> : <>
          {err && <div className="dr-note warn" role="alert">This may be out of date: {err}</div>}
          {sel && dated && <div className="dr-note">{updating ? <Loading inline>Updating…</Loading> : daysOf(sel, today).label}</div>}
          {adds && <div className="dr-note warn">{adds}</div>}
          {edit && sel && <DateHint field={scope?.field} columns={cols} />}
          {incoming && <div className="incoming-filter" title="Filtered by the tile you clicked. "><span>Showing: {filterText(incoming)}</span>{nav.go && nav.pageId && <button type="button" onClick={(e) => { e.stopPropagation(); nav.go!(nav.pageId!) }}>Show all</button>}</div>}
          {clash && <div className="dr-note warn" role="note">{clash}</div>}
          {panel(<>
          {block.config.filterBar?.length || block.config.allowFilters ? <FilterBar block={block} columns={cols} rows={rows} state={bar} onChange={setBar} fixed={block.config.filters} /> : null}
          {pasteCfg && <PasteBox cfg={pasteCfg} text={pasted} onText={setPasted} />}
          {hideCfg && !numbers.length && <HiddenToggle label={hideCfg.label} on={showAll} onChange={setShowAll} />}
          </>)}
          {numbers.length > 0 && !looking && !loading && (() => {
            const missing = notFound(rows, pasteCfg!.fields, numbers)
            return <PasteResult asked={numbers.length} missing={missing} filtered={notFound(shown, pasteCfg!.fields, numbers).filter((n) => !missing.includes(n))} sure={!info.local && !info.numbersCut} />
          })()}
          {looking && <div className="dr-note" role="status"><Loading inline>Looking through the whole table…</Loading></div>}
          {block.type === 'relatedlist' ? <RelatedListBlock block={block} rows={shown} columns={cols} loading={loading} editor={!!edit} allowed={allowed} />
            : firstLoad ? <Skeleton kind={firstLoad} say="Loading the records…" />
            : block.type === 'timeline'
            ? <TimelineBlock block={block} rows={shown} columns={cols} onOpen={setOpen} />
            : <KeptCtx.Provider value={keptRows}><BlockView block={drawn} rows={inList} columns={cols} onOpen={drillRow ?? setOpen} onDrill={drillTile} editing={editing} loading={loading} total={filtering ? undefined : total}
                onSearch={setSearch} matching={part && 'of' in part ? part.of : undefined} onMore={part && 'more' in part && part.more && !edit ? loadMore : undefined} moreNote={part?.text} laneTotals={laneTotals?.key === qkey ? laneTotals.counts : undefined} /></KeptCtx.Provider>}
          {part && block.type !== 'gallery' && (
            <div className="list-part" role="note">
              <span>{part.text}</span>
              {'more' in part && part.more && !edit && <button type="button" className="linkbtn" onClick={(e) => { e.stopPropagation(); loadMore() }}>Load more</button>}
            </div>
          )}
        </>}
    </section>
    </ActionCtx.Provider>
    </ConnContext.Provider>
  )
}
