import { useMemo, useRef, useState } from 'react'
import { ActionBtn } from './Actions'
import { isAttachmentValue, Thumbs } from './attachments'
import { cellText, formatCell, resolveColumns, ruleMatches } from './data'
import { CellEditor } from './editing'
import type { EditApi } from './editing'
import { notify } from './n8n'
import type { Block, ColumnMeta, NcRecord } from './types'

const PAD = { compact: '3px 8px', normal: '7px 10px', comfortable: '12px 14px' }

export function GridBlock({ block, rows, columns, onOpen, editing }: {
  block: Block; rows: NcRecord[]; columns: ColumnMeta[]; onOpen: (r: NcRecord) => void; editing?: EditApi
}) {
  const c = block.config
  const s = c.style ?? {}
  const cols = resolveColumns(c, columns)
  const gridActions = (c.actions ?? []).filter((a) => a.inGrid !== false)
  const first = gridActions.length > 0 && c.actionsPos === 'first'
  const last = gridActions.length > 0 && !first
  const actionCell = (r: NcRecord) => (
    <td style={{ padding: PAD[s.density ?? 'normal'], borderBottom: s.borders === 'none' ? 'none' : '1px solid var(--line)', whiteSpace: 'nowrap' }}>
      {gridActions.map((a) => <ActionBtn key={a.id} button={a} block={block} row={r} />)}
    </td>
  )
  const [q, setQ] = useState('')
  // Inline editing: double-click a value. A single click still opens the record, after a short wait so a double-click can win.
  const keyField = columns.find((x) => x.pk)?.title
  const [ed, setEd] = useState<{ key: unknown; field: string }>()
  const [flash, setFlash] = useState<string>()
  const timer = useRef<number | undefined>(undefined)
  const commit = async (r: NcRecord, field: string, v: unknown) => {
    setEd(undefined)
    try {
      await editing!.save(r, field, v)
      const id = `${String(r[keyField!])}|${field}`
      setFlash(id); window.setTimeout(() => setFlash((f) => (f === id ? undefined : f)), 1200)
    } catch (e) { notify((e as Error).message, 'error') }
  }
  const [page, setPage] = useState(0)

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t ? rows.filter((r) => cols.some((k) => cellText(r[k.field]).toLowerCase().includes(t))) : rows
  }, [rows, q, cols])
  const size = s.pageSize ?? 0
  const pages = size ? Math.max(1, Math.ceil(shown.length / size)) : 1
  const pg = Math.min(page, pages - 1)
  const visible = size ? shown.slice(pg * size, pg * size + size) : shown.slice(0, c.limit ?? 200)

  const border = s.borders === 'none' ? 'none' : '1px solid var(--line)'
  const cell = (extra: React.CSSProperties = {}): React.CSSProperties => ({
    padding: PAD[s.density ?? 'normal'],
    borderBottom: border,
    borderRight: s.borders === 'all' ? border : undefined,
    ...extra,
  })

  return (
    <div style={{ fontSize: s.fontSize, color: s.textColor, borderRadius: s.radius, overflow: 'hidden' }}>
      {s.search && <input className="grid-search" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />}
      <div className="scroll" style={{ maxHeight: s.maxHeight ?? 360 }}>
        <table className="grid" style={{ width: '100%' }}>
          {s.showHeader !== false && (
            <thead>
              <tr>
                {first && <th style={cell({ background: s.headerBg, color: s.headerFg, width: 1 })}>Actions</th>}
                {s.showRowNumbers && <th style={cell({ background: s.headerBg, color: s.headerFg, width: 36 })}>#</th>}
                {cols.map((k) => (
                  <th key={k.field} style={cell({ background: s.headerBg, color: s.headerFg, width: k.width, textAlign: k.align, position: s.stickyHeader === false ? 'static' : 'sticky', top: 0 })}>
                    {k.label || k.field}{editing?.can(k.field) && <span className="edit-flag" title="You can edit this column: double-click a value">✎</span>}
                  </th>
                ))}
                {last && <th style={cell({ background: s.headerBg, color: s.headerFg, width: 1 })}>Actions</th>}
              </tr>
            </thead>
          )}
          <tbody>
            {visible.map((r, i) => {
              const hits = (c.rules ?? []).filter((x) => x.field && ruleMatches(r, x))
              const rowRule = hits.find((x) => x.wholeRow)
              const base = rowRule?.bg ?? (s.striped && i % 2 ? s.stripeBg || 'rgba(127,127,127,.08)' : s.rowBg)
              return (
                <tr key={i} className={s.rowClick === 'none' ? '' : 'clickable'} style={{ background: base, color: rowRule?.fg }}
                  onClick={(e) => {
                    if (s.rowClick === 'none') return
                    e.stopPropagation()
                    if (editing) { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => onOpen(r), 250) } else onOpen(r)
                  }}>
                  {first && actionCell(r)}
                  {s.showRowNumbers && <td style={cell({ color: 'var(--mute)' })}>{pg * size + i + 1}</td>}
                  {cols.map((k) => {
                    const cellRule = hits.find((x) => !x.wholeRow && x.field === k.field)
                    const raw = r[k.field]
                    const pics = isAttachmentValue(raw)
                    const text = pics ? '' : formatCell(raw, k)
                    const canEd = !!editing && !!keyField && editing.can(k.field)
                    const col = columns.find((x) => x.title === k.field)
                    const cid = canEd ? `${String(r[keyField!])}|${k.field}` : ''
                    const isEd = canEd && !!ed && ed.key === r[keyField!] && ed.field === k.field
                    return (
                      <td key={k.field} className={(canEd ? 'ed-cell ' : '') + (isEd ? 'editing ' : '') + (flash === cid && cid ? 'flash' : '')}
                        title={canEd && !isEd ? 'Double-click to edit' : undefined}
                        onDoubleClick={canEd ? (e) => { e.stopPropagation(); window.clearTimeout(timer.current); setEd({ key: r[keyField!], field: k.field }) } : undefined}
                        style={cell({ textAlign: k.align, fontWeight: k.bold ? 700 : undefined, background: cellRule?.bg, color: cellRule?.fg, verticalAlign: pics ? 'middle' : undefined })}>
                        {isEd && col ? <CellEditor col={col} value={raw} onCancel={() => setEd(undefined)} onCommit={(v) => commit(r, k.field, v)} />
                          : pics ? <Thumbs value={raw} size={k.imgSize} /> : k.format === 'badge' && text ? <span className="badge">{text}</span> : text}
                      </td>
                    )
                  })}
                  {last && actionCell(r)}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {size > 0 && (
        <div className="pager">
          <button disabled={pg === 0} onClick={(e) => { e.stopPropagation(); setPage(pg - 1) }}>‹</button>
          <span>{pg + 1} / {pages} · {shown.length} rows</span>
          <button disabled={pg >= pages - 1} onClick={(e) => { e.stopPropagation(); setPage(pg + 1) }}>›</button>
        </div>
      )}
    </div>
  )
}
