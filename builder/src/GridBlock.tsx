import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { heightOf, heightPx } from './height-core'
import { ActionBtn } from './Actions'
import { cardFields } from './card-core'
import { CardRows } from './CardRows'
import { isAttachmentValue, linkAtt, Thumbs } from './attachments'
import { BulkBar, useSelection } from './BulkBar'
import { cellText, formatCell, resolveColumns, ruleMatches } from './data'
import { headingText, sectionsOf } from './heading-core'
import { PrintCtx } from './page-ctx'
import { CellEditor, KeptCtx, QuickSelect, clickFor, editKind, editTip, isTicked, TouchEditor } from './editing'
import type { EditApi } from './editing'
import { Chip, GroupLabel } from './KanbanBlock'
import { toggled } from './kanban-core'
import { LINKABLE_TYPES, linksIn } from './link-core'
import { notSaved, useSaving } from './saving'
import { inOldGroup } from './kept-core'
import { soft } from './select-colors'
import { oneTap, SAME } from './one-tap'
import { textHas } from './search-core'
import { useTouch } from './touch'
import type { Block, ColumnMeta, NcRecord } from './types'
import './css/boards.css'
import './css/touch-grid.css'

const ROW = { compact: 60, normal: 72, comfortable: 72 }   // how tall a row is for a finger
const PAD = { compact: '3px 8px', normal: '7px 10px', comfortable: '12px 14px' }
type Lead = 'actions' | 'tick' | 'open' | 'num'   // the small columns that can sit before the data columns

/** With a finger a tick box sits in a 48px area that takes the tap. */
const TickBox = ({ touch, children }: { touch: boolean; children: React.ReactNode }) => (touch ? <label className="tick-tap">{children}</label> : <>{children}</>)

export function GridBlock({ block, rows, columns, onOpen, editing, onSearch, matching }: {
  block: Block; rows: NcRecord[]; columns: ColumnMeta[]; onOpen: (r: NcRecord) => void; editing?: EditApi
  onSearch?: (text: string) => void   // the search text, so the whole table can be asked (the rows here are searched at once)
  matching?: number                   // how many rows match in all, when that is more than are here
}) {
  const c = block.config
  const s = c.style ?? {}
  const cols = resolveColumns(c, columns)
  const gridActions = (c.actions ?? []).filter((a) => a.inGrid !== false)
  const first = gridActions.length > 0 && c.actionsPos === 'first'
  const last = gridActions.length > 0 && !first
  const [q, setQ] = useState('')
  // With a finger one tap on a value that can be changed opens a big sheet for it (TouchEditor), and a tap anywhere else on the
  // row opens the record at once. With a mouse nothing of this applies.
  const touch = useTouch()
  useSaving()   // a value being saved shows as the new one, with a quiet mark
  const kept = useContext(KeptCtx)   // rows changed a moment ago: they keep their place, grey when they no longer belong here
  // Inline editing: double-click a value (a single click still opens the record, after a short wait so a double-click can
  // win; a dropdown opens with one click), or with one-click editing a click on an editable value edits it and the row's ⤢ button opens the record.
  const keyField = columns.find((x) => x.pk)?.title
  const [ed, setEd] = useState<{ key: unknown; field: string; row?: NcRecord }>()
  const [flash, setFlash] = useState<string>()
  const timer = useRef<number | undefined>(undefined)
  // tick boxes (and, with a finger, any value) being saved: a second click waits for the first save instead of saving again
  const [ticking, setTicking] = useState<ReadonlySet<string>>(new Set())
  const tick = async (r: NcRecord, field: string, cid: string, v: unknown) => {
    if (ticking.has(cid)) return
    setTicking((t) => new Set(t).add(cid))
    try { await commit(r, field, v) } finally { setTicking((t) => { const n = new Set(t); n.delete(cid); return n }) }
  }
  const commit = async (r: NcRecord, field: string, v: unknown, again?: boolean): Promise<void> => {
    setEd(undefined)
    try {
      await editing!.save(r, field, v, false, again)
      const id = `${String(r[keyField!])}|${field}`
      setFlash(id); window.setTimeout(() => setFlash((f) => (f === id ? undefined : f)), 1200)
    } catch (e) { notSaved(cols.find((k) => k.field === field)?.label || field, v, e, () => commit(r, field, v, true)) }
  }
  useEffect(() => () => onSearch?.(''), [onSearch])   // the search box goes (an error took its place): so does what it asked
  const [page, setPage] = useState(0)
  const bulk = !!c.bulk && !!keyField
  const sel = useSelection()
  const [closed, setClosed] = useState<Set<string>>(() => new Set())

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    // what the cell shows (dates with times written out) and the value itself both match
    const shows = (r: NcRecord, k: (typeof cols)[number]) => `${cellText(r[k.field])}\n${formatCell(r[k.field], k, columns.find((x) => x.title === k.field), r)}`.toLowerCase()
    // (a phone number typed as digits finds it however it is spaced)
    const look = [...cols, ...[...cardFields(c.cards), ...(c.searchFields ?? [])].filter((f) => !cols.some((k) => k.field === f)).map((field) => ({ field }))]
    return t ? rows.filter((r) => look.some((k) => textHas(shows(r, k), t))) : rows
  }, [rows, q, cols, columns, c.searchFields, c.cards])
  const printing = useContext(PrintCtx)   // on paper: every row, every group open
  const size = printing ? 0 : s.pageSize ?? 0
  const pages = size ? Math.max(1, Math.ceil(shown.length / size)) : 1
  const pg = Math.min(page, pages - 1)
  // (with no page size every row handed in is drawn: the element's limit, and "Load more", decide how many that is)
  const visible = size ? shown.slice(pg * size, pg * size + size) : shown
  // The value being changed with a finger. Its row is kept: a live reload that drops it must not close what someone is typing in.
  const edRow = (ed && (rows.find((r) => r[keyField!] === ed.key) ?? ed.row)) || {}
  const edCol = ed && columns.find((x) => x.title === ed.field)
  const turn = (to: number) => {
    setPage(to)
    if (!touch) return
    // the next page starts at its first row, also when the arrows were reached by scrolling down
    scrollRef.current?.scrollTo({ top: 0 })
    if ((scrollRef.current?.getBoundingClientRect().top ?? 0) < 0) scrollRef.current?.scrollIntoView({ block: 'start' })
  }
  const picked = bulk ? visible.filter((r) => sel.has(r[keyField!])).length : 0

  // Grouping: the rows on this page, in sections by the group-by field (a dropdown's choices keep their order).
  const groupCol = c.groupBy ? columns.find((x) => x.title === c.groupBy) : undefined
  const sections = useMemo(() => {
    if (!c.groupBy) return undefined
    const old = inOldGroup(visible, kept, keyField, [c.groupBy, c.groupFallback])
    return sectionsOf(old.rows, c.groupBy, groupCol, c.groupFallback, !!(c.groupHeading || c.groupFallback)).map((g) => ({ ...g, rows: g.rows.map(old.back) }))
  }, [visible, c.groupBy, groupCol, c.groupFallback, c.groupHeading, kept, keyField])
  const index = useMemo(() => new Map(visible.map((r, i) => [r, i])), [visible])

  // Frozen first column: the small leading columns and the first data column stay put when scrolling sideways. Their left
  // offsets are measured from the table itself, so column widths (set or automatic) are always right.
  // One-click editing takes the click on a value, so each row gets a small "open" button for its record.
  // (So does a dropdown or a tick box always: a table with nothing else in it needs the button too.)
  const oneClick = (f: string) => !!editing?.can(f) && clickFor(editing.click, columns.find((x) => x.title === f)) === 'single'
  const noPlain = !!editing && cols.length > 0 && cols.every((k) => oneClick(k.field) || (editing.can(k.field) && editKind(columns.find((x) => x.title === k.field)) === 'check'))
  const openBtn = (editing?.click === 'single' || noPlain) && s.rowClick !== 'none' && !touch
  const chev = touch && s.rowClick !== 'none'   // for a finger: a › at the end of every row, always in view to open it by
  const lead: Lead[] = [...(first ? ['actions' as const] : []), ...(bulk ? ['tick' as const] : []), ...(openBtn ? ['open' as const] : []), ...(s.showRowNumbers ? ['num' as const] : [])]
  const frozenN = s.freezeFirst && cols.length ? lead.length + 1 : 0
  const [lefts, setLefts] = useState<number[]>([])
  const tableRef = useRef<HTMLTableElement>(null)
  // "Fill the screen height": the list reaches down to the bottom of the window (leaving room for the pager), on any screen.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [fillH, setFillH] = useState<number>()
  useLayoutEffect(() => {
    if (!s.fillHeight) { setFillH(undefined); return }
    const el = scrollRef.current
    if (!el) return
    // the area that scrolls (the page's main area in the editor and the app, else the window)
    let scroller: HTMLElement | null = el.parentElement
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    const block = el.closest('.block') as HTMLElement | null
    const canvas = el.closest('.view-canvas') as HTMLElement | null   // (watched: elements above or below may change size)
    const fit = () => {
      const r = el.getBoundingClientRect()
      const box = scroller ? scroller.getBoundingClientRect() : { top: 0 }
      const top = r.top - box.top + (scroller?.scrollTop ?? window.scrollY)        // from the top of the scrolling content
      const room = scroller?.clientHeight ?? window.innerHeight
      // Everything that comes after the list, level by level up to the scrolling area: the pager and the bar for ticked records,
      // paddings, elements below it, the editor's "+ Add element" bar. (Measured, not the containers' heights: a page area that
      // stretches to the window would otherwise look full already.)
      const num = (v: string) => parseFloat(v) || 0
      let below = 0
      let node: HTMLElement = el
      const host = scroller ?? document.body
      while (node !== host && node.parentElement) {
        const parent = node.parentElement
        const nb = node.getBoundingClientRect().bottom
        let after = 0, sticky = 0, seen = false
        for (const c of parent.children) {
          if (c === node) { seen = true; continue }
          if (!seen) continue
          const cs = getComputedStyle(c)
          if (cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none') continue
          const h = c.getBoundingClientRect()
          // a sticky bar reports where it is stuck on screen; in the page it comes after what is above it
          if (cs.position === 'sticky') sticky += num(cs.marginTop) + h.height + num(cs.marginBottom)
          else after = Math.max(after, h.bottom + num(cs.marginBottom) - nb)
        }
        const ps = getComputedStyle(parent)
        below += after + sticky + num(ps.paddingBottom) + (parent === host ? 0 : num(ps.borderBottomWidth)) + num(getComputedStyle(node).marginBottom)
        node = parent
      }
      setFillH(Math.max(240, Math.floor(room - top - below)))
    }
    fit()
    // refit when the window, or anything above or below the list, changes size (a text growing, the ticked bar appearing)
    addEventListener('resize', fit)
    const ro = new ResizeObserver(fit)
    for (const n of [document.documentElement, scroller, el.parentElement, block, canvas, ...(canvas ? [...canvas.children] : [])]) if (n) ro.observe(n)
    // elements added to (or removed from) the page later: watch them too, and refit
    const mo = canvas ? new MutationObserver((changes) => {
      for (const c of changes) c.addedNodes.forEach((n) => { if (n instanceof Element) ro.observe(n) })
      fit()
    }) : undefined
    if (canvas) mo!.observe(canvas, { childList: true })
    return () => { removeEventListener('resize', fit); ro.disconnect(); mo?.disconnect() }
  }, [s.fillHeight])
  useLayoutEffect(() => {
    if (!frozenN) { if (lefts.length) setLefts([]); return }
    const tr = tableRef.current?.querySelector('tr:not(.group-row)')
    if (!tr) return
    const next: number[] = []
    let x = 0
    for (let j = 0; j < frozenN; j++) { next.push(x); x += (tr.children[j] as HTMLElement | undefined)?.offsetWidth ?? 0 }
    if (next.join() !== lefts.join()) setLefts(next)
  })
  const frozen = (j: number): string => (j < frozenN ? ' frozen' + (j === frozenN - 1 ? ' frozen-last' : '') : '')
  const frz = (j: number, bg: string | undefined, head = false): React.CSSProperties =>
    j < frozenN ? { position: 'sticky', left: lefts[j] ?? 0, top: head ? (s.stickyHeader === false ? 'auto' : 0) : undefined, zIndex: head ? 3 : 1, background: bg ?? 'var(--panel)' } : {}

  const border = s.borders === 'none' ? 'none' : '1px solid var(--line)'
  const cell = (extra: React.CSSProperties = {}): React.CSSProperties => ({
    padding: touch ? '6px var(--cell-x, 12px)' : PAD[s.density ?? 'normal'],
    borderBottom: border,
    borderRight: s.borders === 'all' ? border : undefined,
    ...extra,
  })
  const head = (extra: React.CSSProperties = {}): React.CSSProperties => cell({ background: s.headerBg, color: s.headerFg, position: s.stickyHeader === false ? 'static' : 'sticky', top: 0, ...extra })
  const actionCell = (r: NcRecord, j: number, bg?: string) => (
    <td key="actions" className={'actions-cell' + frozen(j)} style={cell({ whiteSpace: 'nowrap', ...frz(j, bg) })}>
      {gridActions.map((a) => <ActionBtn key={a.id} button={a} block={block} row={r} />)}
    </td>
  )
  const colCount = lead.length + cols.length + (last ? 1 : 0) + (chev ? 1 : 0)

  const row = (r: NcRecord) => {
    const i = index.get(r) ?? 0
    const hits = (c.rules ?? []).filter((x) => x.field && ruleMatches(r, x))
    const rowRule = hits.find((x) => x.wholeRow)
    const base = rowRule?.bg ?? (s.striped && i % 2 ? s.stripeBg || 'rgba(127,127,127,.08)' : s.rowBg)
    const key = keyField ? r[keyField] : undefined, gone = keyField ? kept.get(String(key)) : undefined
    return (
      <tr key={keyField ? String(key) : i} className={(s.rowClick === 'none' ? '' : touch ? 'tap-row' : 'clickable') + (bulk && sel.has(key) ? ' picked' : '') + (gone?.left ? ' row-left' : '')} style={{ background: base, color: rowRule?.fg }}
        onClick={(e) => {
          if (s.rowClick === 'none') return
          e.stopPropagation()
          if (editing && !touch) { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => onOpen(r), 250) } else onOpen(r)
        }}>
        {lead.map((l, j) => l === 'actions' ? actionCell(r, j, base)
          : l === 'tick' ? (
            <td key="tick" className={'tick-cell' + frozen(j)} style={cell(frz(j, base))} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              <TickBox touch={touch}><input type="checkbox" checked={sel.has(key)} onChange={() => sel.toggle(key)} aria-label="Select this row" /></TickBox>
            </td>
          ) : l === 'open' ? (
            <td key="open" className={'open-cell' + frozen(j)} style={cell(frz(j, base))} onDoubleClick={(e) => e.stopPropagation()}>
              <button type="button" className="row-open" title="Open this record" aria-label="Open this record" onClick={(e) => { e.stopPropagation(); onOpen(r) }}>⤢</button>
            </td>
          ) : <td key="num" className={frozen(j).trim()} style={cell({ color: 'var(--mute)', ...frz(j, base) })}>{pg * size + i + 1}</td>)}
        {cols.map((k, n) => {
          const j = lead.length + n
          const cellRule = hits.find((x) => !x.wholeRow && x.field === k.field)
          const held = editing?.can(k.field) ? editing.now(r, k.field) : undefined, raw = held ? held.v : r[k.field], wait = held ? ' is-saving' : ''
          const pics = isAttachmentValue(raw)
          const col = columns.find((x) => x.title === k.field)
          // Web links (a URL field, or text/formula/lookup holding only addresses) show as pictures or short link chips, only
          // in a plain-text column: a number/date/badge format keeps its own look. Prefix and suffix don't apply to them.
          const links = !pics && (k.format ?? 'text') === 'text' && k.links !== 'text' && (!col || LINKABLE_TYPES.has(col.uidt))
            ? linksIn(raw, k.links ?? 'auto').map(linkAtt) : []
          const text = pics || links.length ? '' : formatCell(raw, k, col, r)
          const canEd = !!editing && !!keyField && editing.can(k.field)
          const cid = canEd ? `${String(r[keyField!])}|${k.field}` : ''
          const isEd = canEd && !!ed && ed.key === r[keyField!] && ed.field === k.field
          const kind = canEd ? editKind(col) : undefined, one = canEd && oneClick(k.field)
          const startEd = (e: React.MouseEvent) => { e.stopPropagation(); window.clearTimeout(timer.current); setEd({ key: r[keyField!], field: k.field }) }
          if (touch && canEd && col) {
            const busy = ticking.has(cid) || !!held, name = k.label || k.field, cls = 'tv-cell' + (flash === cid ? ' flash' : '') + frozen(j)
            const look = cell({ background: cellRule?.bg, color: cellRule?.fg, fontWeight: k.bold ? 700 : undefined, ...frz(j, cellRule?.bg ?? base) })
            if (kind === 'check') {
              const on = isTicked(raw)
              return (
                <td key={k.field} className={cls} style={look} onClick={(e) => e.stopPropagation()}>
                  <label className={'tick-tap' + (busy ? ' busy' : '')}>
                    <input type="checkbox" checked={on} disabled={busy} aria-label={name} onChange={() => { oneTap(undefined, SAME); void tick(r, k.field, cid, !on) }} />{busy && <i className="tg-spin" role="status" aria-label="Saving" />}
                  </label>
                </td>
              )
            }
            const shown = kind === 'select' ? cellText(raw) : text
            const color = kind === 'select' ? soft(col.colors?.[shown], true) : undefined
            return (
              <td key={k.field} className={cls} style={look} onClick={(e) => { e.stopPropagation(); if (!busy) setEd({ key: r[keyField!], field: k.field, row: r }) }}>
                <button type="button" className={'tv' + (kind === 'select' ? ' chip' : '') + (busy ? ' busy' : '') + (isEd ? ' on' : '')} aria-haspopup="dialog" aria-busy={busy || undefined}
                  aria-label={`Change ${name}${shown ? `, now ${shown}` : ''}`} style={{ justifyContent: k.align === 'right' ? 'flex-end' : k.align, ...(color ? { background: color.bg, color: color.fg } : {}) }}>
                  {/* inert: pictures and links in a value that can be changed do not open by themselves, the tap changes the value */}
                  <span className="tv-in" inert>
                    {pics ? <Thumbs value={raw} size={k.imgSize} /> : links.length ? <Thumbs items={links} size={k.imgSize} /> : shown || <em>{kind === 'select' ? 'Choose' : kind === 'files' ? 'Add' : 'Empty'}</em>}
                  </span>
                  {busy ? <i className="tg-spin" role="status" aria-label="Saving" /> : kind === 'select' && <i className="tv-arrow" aria-hidden="true" />}
                </button>
              </td>
            )
          }
          // A tick box that can be changed is a real tick box: one click ticks it and saves, in either editing mode.
          if (kind === 'check' && !isEd) {
            const on = isTicked(raw)
            return (
              <td key={k.field} className={'ed-cell ed-check-cell ' + (flash === cid && cid ? 'flash' : '') + wait + frozen(j)} data-ed="check"
                onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                style={cell({ textAlign: k.align ?? 'center', background: cellRule?.bg, color: cellRule?.fg, verticalAlign: 'middle', ...frz(j, cellRule?.bg ?? base) })}>
                <input type="checkbox" checked={on} disabled={ticking.has(cid)} aria-label={k.label || k.field} onChange={() => { oneTap(undefined, SAME); void tick(r, k.field, cid, !on) }} />
              </td>
            )
          }
          const shows = pics ? <Thumbs value={raw} size={k.imgSize} />
            : links.length ? <Thumbs items={links} size={k.imgSize} />
            : k.format === 'badge' && text ? <Chip color={col?.colors?.[cellText(raw)]}>{text}</Chip> : text
          const pick = isEd && kind === 'select' && col?.uidt !== 'MultiSelect'   // a dropdown lies over its cell, so nothing in the table moves
          return (
            <td key={k.field} className={(canEd ? 'ed-cell ' + (one ? 'one ' : '') : '') + (pick ? 'picking ' : isEd ? 'editing ' : '') + (flash === cid && cid ? 'flash' : '') + wait + frozen(j)} aria-busy={!!held || undefined}
              data-ed={isEd && !pick ? undefined : kind}
              title={canEd && !isEd ? editTip(one ? 'single' : 'double') : undefined}
              onClick={one && !isEd ? startEd : undefined}
              onDoubleClick={canEd && !isEd ? startEd : undefined}
              style={cell({ textAlign: k.align, fontWeight: k.bold ? 700 : undefined, background: cellRule?.bg, color: cellRule?.fg, verticalAlign: pics || links.length ? 'middle' : undefined, ...frz(j, cellRule?.bg ?? base) })}>
              {/* `block` is an optional prop CellEditor is gaining (pickers for link and picture fields); passed as a spread so this compiles before and after */}
              {n === 0 && gone?.left && <small className="left-note">{gone.said}</small>}
              {(!isEd || pick) && shows}
              {!isEd && one && <QuickSelect col={col} value={raw} onPick={(v) => void commit(r, k.field, v)} />}
              {isEd && col && <CellEditor col={col} value={raw} onCancel={() => setEd(undefined)} onCommit={(v) => commit(r, k.field, v)} {...{ block }} row={r} />}
            </td>
          )
        })}
        {last && actionCell(r, colCount - 1, base)}
        {chev && <td className="chev-cell" style={cell({ background: base ? `linear-gradient(${base}, ${base}) var(--panel)` : 'var(--panel)' })}><button type="button" className="row-chev" aria-label="Open this record" onClick={(e) => { e.stopPropagation(); onOpen(r) }}>›</button></td>}
      </tr>
    )
  }

  return (
    <div className={touch ? 'tgrid' : undefined} style={{ ...(touch ? { ['--row-h' as string]: `${ROW[s.density ?? 'normal']}px` } : {}), fontSize: s.fontSize, color: s.textColor, borderRadius: s.radius, overflow: touch ? 'clip' : 'hidden' /* clip: the bar for ticked rows can stick to the bottom of the screen */ }}>
      {s.search && <input className="grid-search" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); onSearch?.(e.target.value) }} />}
      <div className={'scroll' + (c.cards ? ' cr-scroll' : '')} ref={scrollRef} style={s.fillHeight ? { height: fillH, maxHeight: fillH } : { maxHeight: touch && !heightOf(block).value ? (size ? 'none' : '75vh') : heightPx(block) }}>
        {c.cards ? <CardRows block={block} rows={visible} columns={columns} sections={sections} actions={gridActions} onOpen={s.rowClick === 'none' ? undefined : onOpen}
          isOpen={(k) => printing || !closed.has(k)} onToggle={(k) => setClosed((x) => toggled(x, k))} tick={bulk ? { has: (r) => sel.has(r[keyField!]), toggle: (r) => sel.toggle(r[keyField!]) } : undefined} />
        : <table ref={tableRef} className="grid" style={{ width: '100%' }}>
          {s.showHeader !== false && (
            <thead>
              <tr>
                {lead.map((l, j) => l === 'actions' ? <th key="actions" className={frozen(j).trim()} style={head({ width: 1, ...frz(j, s.headerBg, true) })}>Actions</th>
                  : l === 'tick' ? (
                    <th key="tick" className={'tick-cell' + frozen(j)} style={head({ width: 34, ...frz(j, s.headerBg, true) })} onClick={(e) => e.stopPropagation()}>
                      <TickBox touch={touch}><input type="checkbox" checked={visible.length > 0 && picked >= visible.length} ref={(el) => { if (el) el.indeterminate = picked > 0 && picked < visible.length }}
                        title={picked >= visible.length && visible.length ? 'Select none' : 'Select all shown'} aria-label="Select all shown"
                        onChange={(e) => (e.target.checked ? sel.setAll(visible.map((r) => r[keyField!])) : sel.clear())} /></TickBox>
                    </th>
                  ) : l === 'open' ? <th key="open" className={'open-cell' + frozen(j)} style={head({ width: 30, ...frz(j, s.headerBg, true) })} aria-label="Open" />
                  : <th key="num" className={frozen(j).trim()} style={head({ width: 36, ...frz(j, s.headerBg, true) })}>#</th>)}
                {cols.map((k, n) => (
                  <th key={k.field} className={frozen(lead.length + n).trim()} style={head({ width: k.width, textAlign: k.align, ...frz(lead.length + n, s.headerBg, true) })}>
                    {k.label || k.field}{editing?.can(k.field) && <span className="edit-flag" title={touch ? undefined : `You can edit this column: ${oneClick(k.field) ? 'click' : 'double-click'} a value`}>✎</span>}
                  </th>
                ))}
                {last && <th style={head({ width: 1 })}>Actions</th>}
                {chev && <th className="chev-cell" style={head({ width: 48, right: 0, zIndex: 3 })} aria-label="Open" />}
              </tr>
            </thead>
          )}
          <tbody>
            {sections
              ? sections.map((g) => {
                const open = printing || !closed.has(g.key)
                return [
                  <tr key={'g|' + g.key} className="group-row">
                    <td colSpan={colCount} style={{ borderBottom: border }}>
                      <GroupLabel name={g.name} heading={c.groupHeading && headingText(c.groupHeading, g.name, g.rows, columns)} count={g.rows.length} color={groupCol?.colors?.[g.name]} open={open} onToggle={() => setClosed((x) => toggled(x, g.key))} />
                    </td>
                  </tr>,
                  ...(open ? g.rows.map(row) : []),
                ]
              })
              : visible.map(row)}
          </tbody>
        </table>}
      </div>
      {size > 0 && (
        <div className="pager">
          <button disabled={pg === 0} aria-label={touch ? 'Page before' : undefined} onClick={(e) => { e.stopPropagation(); turn(pg - 1) }}>‹</button>
          <span>{touch ? `Page ${pg + 1} of ${pages}` : `${pg + 1} / ${pages}`} · {matching !== undefined && matching > shown.length ? `${shown.length.toLocaleString()} of ${matching.toLocaleString()}` : shown.length} rows</span>
          <button disabled={pg >= pages - 1} aria-label={touch ? 'Next page' : undefined} onClick={(e) => { e.stopPropagation(); turn(pg + 1) }}>›</button>
        </div>
      )}
      {touch && ed && edCol && <TouchEditor key={`${String(ed.key)}|${ed.field}`} col={edCol} title={cols.find((x) => x.field === ed.field)?.label} value={editing?.now(edRow, ed.field)?.v ?? edRow[ed.field]} row={edRow} block={block}
        onClose={() => setEd(undefined)} onCommit={(v) => { void tick(edRow, ed.field, `${String(ed.key)}|${ed.field}`, v) }} />}
      {bulk && <BulkBar block={block} rows={kept.size ? shown.filter((r) => !kept.get(String(r[keyField!]))?.left) : shown} selected={sel.set} keyField={keyField!} onClear={sel.clear} />}
    </div>
  )
}
