// "Matching fields": the app's shared field map, edited full screen on a copy (the approved mockup's sheet). One column per
// table, one row per common field; each cell says which field of that table it is, shows a real value after it is read, and
// says what is wrong with it. Amber cells were guessed: "Looks right" clears them. Nothing changes until "Done".
import { Loading } from './Loading'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './css/charts-editor.css'
import { countRecords, getColumns, getRecords } from './nocodb'
import {
  cellOf, cellReport, cleanFieldMap, DATE_FORMAT_LABELS, deptNameFor, departmentsOf, distinctValues, fieldLooks, fieldText, fmtInt,
  guessCount, guessFieldMap, guessFormat, looksCents, OTHER_COLOR, plainType, TC_PALETTE, tableKey,
  type FieldMap, type TcCell, type TcCommon, type TcDateFormat, type TcTableMap,
} from './timechart-core'
import type { ColumnMeta, NcRecord } from './types'

/** A table's columns and a sample of its newest rows (oldest first), as the sheet reads them. */
interface TableData { columns: ColumnMeta[]; rows: NcRecord[]; count?: number; error?: string; loading: boolean }
const SAMPLE = 200
const NO_DATA: TableData = { columns: [], rows: [], loading: false }
const NUM_TYPES = ['currency', 'decimal', 'number']
const own = <T,>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined)
const titleOf = (tm: TcTableMap) => tm.title ?? tm.name ?? tm.tableId
const colorName = (hex: string) => TC_PALETTE.find((p) => p.hex.toLowerCase() === hex.toLowerCase())?.label ?? hex
const channelOf = (v: string): string | null =>
  /online|web|internet|app/i.test(v) ? 'Online' : /desk|front|box office|in person|shop|till|counter|phone/i.test(v) ? 'Desk' : null
const cssq = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'))
const deepCopy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** Reads every table of the map: its fields, its newest rows (a sample) and how many rows it has. */
function useTableData(tables: TcTableMap[]): Record<string, TableData> {
  const [data, setData] = useState<Record<string, TableData>>({})
  const keys = tables.map(tableKey).join(',')
  useEffect(() => {
    let live = true
    const put = (k: string, d: Partial<TableData>) => { if (live) setData((cur) => ({ ...cur, [k]: { ...NO_DATA, ...cur[k], ...d } })) }
    for (const tm of tables) {
      const k = tableKey(tm), conn = tm.connectionId
      put(k, { loading: true })
      ;(async () => {
        try {
          const columns = await getColumns(tm.tableId, conn)
          put(k, { columns })
          const pk = columns.find((c) => c.pk)?.title
          const rows = await getRecords(tm.tableId, SAMPLE, { conn, sort: pk ? { field: pk, dir: 'desc' } : undefined })
          put(k, { rows: pk ? [...rows].reverse() : rows, loading: false })
          countRecords(tm.tableId, { conn }).then((count) => put(k, { count })).catch(() => {})
        } catch (e) {
          put(k, { loading: false, error: (e as Error).message || 'It could not be read.' })
        }
      })()
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys])
  return data
}

/** The fields a drop-down offers for a kind: a text field only when its values look right for it (the chosen one always stays). */
function fieldsFor(d: TableData | undefined, kind: TcCommon['kind'], cur?: string): ColumnMeta[] {
  const cols = d?.columns ?? []
  const out = cols.filter((col) => {
    if (col.title === cur) return true
    const t = plainType(col); if (!t) return false
    const L = () => fieldLooks(d?.rows ?? [], col.title)
    if (kind === 'date') return t === 'datetime' || t === 'date' || (t === 'text' && L().date > 0.5)
    if (kind === 'money' || kind === 'number') return NUM_TYPES.includes(t) || (t === 'text' && L().num > 0.5)
    return (t === 'select' || t === 'text') && L().distinct <= 12 && L().num <= 0.5 && L().date <= 0.5
  })
  if (cur && !out.some((c) => c.title === cur)) out.push({ title: cur, uidt: '' })
  return out
}
const optText = (col: ColumnMeta) => (col.uidt ? fieldText(col) : `${col.title} (not found in the table)`)

export function FieldMapEditor({ fieldMap, onDone, onCancel }: { fieldMap: FieldMap; onDone: (fm: FieldMap) => void; onCancel: () => void }) {
  const start = useMemo(() => cleanFieldMap(fieldMap), [fieldMap])
  const [draft, setDraft] = useState<FieldMap>(() => deepCopy(start))
  const [ask, setAsk] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<'money' | 'number'>('money')
  const [addErr, setAddErr] = useState('')
  // tables with guesses first (kept while the sheet is open)
  const [order] = useState(() => [...start.tables].sort((a, b) => Number(guessCount(start, b) > 0) - Number(guessCount(start, a) > 0)).map(tableKey))
  const data = useTableData(start.tables)
  const root = useRef<HTMLDivElement>(null)
  const dirty = JSON.stringify(draft) !== JSON.stringify(start)

  const edit = (fn: (d: FieldMap) => void) => setDraft((d) => { const n = deepCopy(d); fn(n); return n })
  const editTable = (k: string, fn: (tm: TcTableMap, d: FieldMap) => void) => edit((d) => { const tm = d.tables.find((t) => tableKey(t) === k); if (tm) fn(tm, d) })
  const cancel = () => { if (dirty) setAsk(true); else onCancel() }
  const done = () => {
    const out = deepCopy(draft)
    for (const tm of out.tables) if (!tm.deptField && !tm.name.trim()) tm.name = titleOf(tm)
    onDone(cleanFieldMap(out))
  }

  // Escape: with changes made, ask first instead of throwing them away
  const cancelRef = useRef(cancel); cancelRef.current = cancel
  const askRef = useRef(ask); askRef.current = ask
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      if (askRef.current) setAsk(false); else cancelRef.current()
    }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [])
  useEffect(() => {
    const el = root.current?.querySelector<HTMLElement>('[data-fieldmap-guess] select') ?? root.current?.querySelector<HTMLElement>('select')
    el?.focus()
  }, [])
  useEffect(() => { if (ask) root.current?.querySelector<HTMLElement>('[data-fieldmap-action="keep"]')?.focus() }, [ask])

  const tables = order.map((k) => draft.tables.find((t) => tableKey(t) === k)).filter((t): t is TcTableMap => !!t)
  const total = guessCount(draft)
  const withGuesses = tables.filter((t) => guessCount(draft, t))
  const goto = (tm: TcTableMap) => {
    const cell = root.current?.querySelector<HTMLElement>(`[data-fm-table="${cssq(tableKey(tm))}"] [data-fieldmap-guess]`)
    if (!cell) return
    cell.scrollIntoView({ block: 'nearest', inline: 'center' })
    cell.querySelector<HTMLElement>('select, input')?.focus({ preventScroll: true })
  }
  const confirm = (tm: TcTableMap) => editTable(tableKey(tm), (t) => {
    for (const c of Object.values(t.cells)) if (c) delete c.guessed
    delete t.deptGuessed
    t.confirmed = true
  })

  const custom = draft.common.filter((c) => !c.builtIn)
  const addCommon = () => {
    const name = newName.trim()
    if (!name) { setAddErr('Type a name for the common field first.'); return }
    if (draft.common.some((c) => c.label.toLowerCase() === name.toLowerCase())) { setAddErr(`There is already a common field called “${name}”.`); return }
    let n = 1
    while (draft.common.some((c) => c.key === 'c' + n)) n++
    const key = 'c' + n, c: TcCommon = { key, label: name, kind: newKind }
    edit((d) => {
      d.common.push(c)
      for (const tm of d.tables) {
        const td = data[tableKey(tm)]
        if (!td || !td.columns.length) continue
        const g = guessFieldMap([{ connectionId: tm.connectionId, tableId: tm.tableId, title: titleOf(tm), columns: td.columns, sample: td.rows }], { common: d.common, tables: [] })
        const cell = g.tables[0]?.cells[key]
        if (cell) tm.cells[key] = cell
      }
    })
    setAdding(false); setAddErr(''); setNewName('')
  }
  const removeCommon = (key: string) => edit((d) => { d.common = d.common.filter((c) => c.key !== key); for (const t of d.tables) delete t.cells[key] })

  const sheet = (
    <div className="editor-bg fms-bg">
      <div className="editor fms-sheet" role="dialog" aria-modal="true" aria-labelledby="fms-h" data-fieldmap ref={root}>
        <header className="fms-head">
          <h2 id="fms-h">Matching fields</h2>
          <p className="fmstat" data-fieldmap-sheet-status aria-live="polite">
            Matching fields: {draft.tables.length} table{draft.tables.length === 1 ? '' : 's'} · {total ? <b>{total} guess{total === 1 ? '' : 'es'} to check</b> : 'all checked'}
          </p>
          {withGuesses.length > 0 && (
            <div className="fms-goto" role="group" aria-label="Go to the guesses">
              {withGuesses.map((tm) => { const g = guessCount(draft, tm); return (
                <button key={tableKey(tm)} type="button" className="mini" data-fieldmap-goto={tm.tableId} onClick={() => goto(tm)}>{titleOf(tm)}: {g} guess{g === 1 ? '' : 'es'}</button>
              ) })}
            </div>
          )}
        </header>
        <div className="fms-body">
          <div className="fms-intro">
            <p>Your tables use different names for the same things. Tell the app once which field is the sale date, the money and the number of tickets in each table, and every chart can use them together.</p>
            <p className="hint">Shared by every chart in this app — change it once. <span className="wide-only">One column per table, one row per common field</span><span className="narrow-only">One card per table</span>; each cell shows a real value after it is read. Amber cells were guessed: check the sample, then “Looks right”.</p>
          </div>
          {!tables.length && <p className="hint">No tables yet. Add one with “+ Add a table” under “Tables in this chart”.</p>}
          {tables.length > 0 && (
            <div className="fms-grid" style={{ gridTemplateRows: `repeat(${draft.common.length + 1}, auto)` }}>
              {tables.map((tm) => {
                const k = tableKey(tm), td = data[k], g = guessCount(draft, tm), title = titleOf(tm)
                return (
                  <div key={k} className="fms-col" role="group" aria-label={title} data-fm-table={k}>
                    <div className="fms-h">
                      <b>{title}</b>
                      <span className="hint">{td?.loading ? <Loading inline>Reading the table…</Loading> : td?.error ? 'Couldn’t read this table' : `${td?.count != null ? fmtInt(td.count) : fmtInt(td?.rows.length ?? 0) + '+'} rows · ${td?.columns.length ?? 0} fields`}</span>
                      {td?.error && <span className="fms-prob">{td.error}</span>}
                      {g ? <span className="fms-prob">{g} guess{g === 1 ? '' : 'es'} to check</span> : <span className="fms-ok">✓ All checked</span>}
                      <div className="fms-row">
                        <button type="button" className="mini" data-fieldmap-confirm={tm.tableId} aria-label={`Looks right: ${title}`} disabled={!g} onClick={() => confirm(tm)}>Looks right</button>
                      </div>
                    </div>
                    {draft.common.map((c) => (
                      <FmCell key={c.key} tm={tm} c={c} td={td} draft={draft} onEdit={(fn) => editTable(k, fn)} />
                    ))}
                  </div>
                )
              })}
            </div>
          )}
          <section className="fms-add" aria-labelledby="fms-add-h">
            <h3 id="fms-add-h" className="sect-h">More common fields</h3>
            {custom.length > 0 && (
              <div className="fms-row">
                {custom.map((c) => <button key={c.key} type="button" className="mini" data-fieldmap-remove={c.key} onClick={() => removeCommon(c.key)}>Remove {c.label}</button>)}
              </div>
            )}
            {adding ? (
              <>
                <div className="fms-frow">
                  <label className="fld"><span>Name</span>
                    <input type="text" data-fieldmap-new="name" aria-label="Name" placeholder="e.g. Firing fee" autoFocus value={newName}
                      onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCommon() } }} />
                  </label>
                  <label className="fld"><span>Kind</span>
                    <select data-fieldmap-new="kind" aria-label="Kind" value={newKind} onChange={(e) => setNewKind(e.target.value as 'money' | 'number')}>
                      <option value="money">Money</option><option value="number">Number</option>
                    </select>
                  </label>
                  <button type="button" className="primary" data-fieldmap-action="add-confirm" onClick={addCommon}>Add</button>
                  <button type="button" data-fieldmap-action="add-cancel" onClick={() => { setAdding(false); setAddErr('') }}>Don’t add</button>
                </div>
                {addErr && <p className="err" role="alert">{addErr}</p>}
              </>
            ) : (
              <div className="fms-row"><button type="button" data-fieldmap-action="add" onClick={() => setAdding(true)}>+ Add a common field</button></div>
            )}
            <p className="hint">An added field can be measured in every chart (“Total of …”). Each table says which of its fields it is, or “Not in this table”.</p>
          </section>
        </div>
        <footer className="fms-foot">
          {ask ? (
            <div className="fms-ask" role="alert" data-fieldmap-ask>
              Throw away your changes?
              <button type="button" data-fieldmap-action="keep" onClick={() => setAsk(false)}>Keep editing</button>
              <button type="button" data-fieldmap-action="discard" onClick={onCancel}>Throw away</button>
            </div>
          ) : (
            <>
              <p className="hint">Nothing changes until you click “Done”.</p>
              <button type="button" data-fieldmap-action="cancel" onClick={cancel}>Cancel</button>
              <button type="button" className="primary" data-fieldmap-action="done" onClick={done}>Done</button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
  return typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet
}

// ---------------------------------------- one cell: a table × a common field ----------------------------------------
function FmCell({ tm, c, td, draft, onEdit }: { tm: TcTableMap; c: TcCommon; td?: TableData; draft: FieldMap; onEdit: (fn: (tm: TcTableMap, d: FieldMap) => void) => void }) {
  const title = titleOf(tm), key = `${tm.tableId}:${c.key}`
  const al = (what: string) => `${title} · ${what}`   // every control names its table, so it can be told apart from the same control in another column
  const rows = td?.rows ?? [], cols = td?.columns ?? []
  const colOf = (f?: string) => cols.find((x) => x.title === f)
  const typeOf = (f?: string) => { const col = colOf(f); return col ? plainType(col) : null }
  const raw = own(tm.cells, c.key)
  const cell = cellOf(tm, c.key)
  const isLabel = c.kind === 'label'
  const guess = isLabel ? !!tm.deptGuessed : !!raw?.guessed
  const more: string[] = []
  let list: [string, string][] = [], cur = 'none'
  let extra: ReactNode = null

  /** The cell after the owner picks something in its drop-down (an owner's choice is never "Guessed"). */
  const pick = (value: string) => onEdit((t, d) => {
    if (isLabel) {
      if (value === 'whole') {
        const wasWhole = !t.deptField
        delete t.deptField; delete t.deptGuessed; delete t.deptColors
        if (!wasWhole || !t.name.trim()) t.name = deptNameFor(titleOf(t))
        if (!t.color || t.color === OTHER_COLOR) t.color = freeColor(d, t)
      } else if (value.startsWith('field:')) {
        const f = value.slice(6)
        t.deptField = f; delete t.deptGuessed
        t.name = titleOf(t); t.color = OTHER_COLOR
        // colours for its values that no table of their own has
        const used = new Set(d.tables.filter((x) => !x.deptField).map((x) => x.color.toLowerCase()))
        const dc: Record<string, string> = {}
        for (const [v] of distinctValues(rows, f)) {
          const name = String(v ?? '').trim(); if (!name) continue
          if (d.tables.some((x) => !x.deptField && x.name.toLowerCase() === name.toLowerCase())) continue
          const keep = own(t.deptColors, name)
          const col = keep ?? (TC_PALETTE.find((p) => !used.has(p.hex.toLowerCase())) ?? TC_PALETTE[used.size % TC_PALETTE.length]).hex
          used.add(col.toLowerCase()); dc[name] = col
        }
        if (Object.keys(dc).length) t.deptColors = dc; else delete t.deptColors
      }
      return
    }
    const prev = own(t.cells, c.key)
    let next: TcCell
    if (value === 'none') next = { how: 'none' }
    else if (value === 'each') next = { how: 'each' }
    else if (value === 'calc') {
      const nums = cols.filter((x) => NUM_TYPES.includes(plainType(x) ?? ''))
      const p = nums.find((x) => /price|fee|value|amount/i.test(x.title)) ?? nums[0]
      const q = nums.find((x) => plainType(x) === 'number' && x !== p) ?? nums.find((x) => x !== p) ?? p
      next = p && q ? { how: 'calc', field: p.title, qty: q.title } : { how: 'none' }
    } else {
      const f = value.slice(6), ty = typeOf(f), col = rows.map((r) => r[f])
      next = { how: 'field', field: f }
      if (c.kind === 'date' && ty === 'text') next.format = prev?.field === f && prev.format ? prev.format : guessFormat(col)
      else if (c.kind === 'choice') {
        if (prev?.field === f && prev.values) next.values = { ...prev.values }
        else {
          const values: Record<string, string> = {}
          for (const [v] of distinctValues(rows, f)) {
            const s = String(v ?? ''); if (!s) continue
            const m = c.key === 'channel' ? channelOf(s) : (c.values ?? []).find((x) => x.toLowerCase() === s.trim().toLowerCase()) ?? null
            if (m && (c.values ?? []).includes(m)) values[s] = m
          }
          next.values = values
        }
      } else if (c.kind === 'money' && ty !== 'text' && ((prev?.field === f && prev.cents) || looksCents(col))) next.cents = true   // choosing the same field again keeps "Stored in cents"
    }
    t.cells[c.key] = next
  })
  const change = (fn: (cell: TcCell) => void) => onEdit((t) => { const x = own(t.cells, c.key); if (x) { fn(x); delete x.guessed } })

  if (c.kind === 'date') {
    list = fieldsFor(td, 'date', cell?.field).map((f) => [`field:${f.title}`, optText(f)] as [string, string]).concat([['none', 'Not matched yet']])
    cur = cell?.field ? `field:${cell.field}` : 'none'
    if (cell?.field && typeOf(cell.field) === 'text') extra = (
      <label className="fld"><span>Read dates written like</span>
        <select data-fieldmap-format={key} aria-label={al('Read dates written like')} value={cell.format ?? 'dmy'} onChange={(e) => change((x) => { x.format = e.target.value as TcDateFormat })}>
          {(Object.keys(DATE_FORMAT_LABELS) as TcDateFormat[]).map((f) => <option key={f} value={f}>{DATE_FORMAT_LABELS[f]}</option>)}
        </select>
      </label>
    )
  } else if (c.kind === 'money' || c.kind === 'number') {
    list = fieldsFor(td, c.kind, cell?.how === 'field' ? cell.field : undefined).map((f) => [`field:${f.title}`, optText(f)] as [string, string])
      .concat(c.kind === 'money' ? [['calc', 'Price × quantity (calculated)']] : [['each', 'Count each row as 1']]).concat([['none', 'Not in this table']])
    cur = !cell ? 'none' : cell.how === 'each' ? 'each' : cell.how === 'calc' ? 'calc' : `field:${cell.field}`
    if (cell?.how === 'calc' && !list.some((x) => x[0] === 'calc')) list.splice(list.length - 1, 0, ['calc', 'Price × quantity (calculated)'])
    if (cell?.how === 'each' && !list.some((x) => x[0] === 'each')) list.splice(list.length - 1, 0, ['each', 'Count each row as 1'])
    if (cell?.how === 'calc') {
      const nums = cols.filter((x) => NUM_TYPES.includes(plainType(x) ?? ''))
      const opts = (curF?: string) => [...nums, ...(curF && !nums.some((x) => x.title === curF) ? [{ title: curF, uidt: '' }] : [])]
      extra = (
        <div className="fms-frow">
          <label className="fld"><span>Price</span>
            <select data-fieldmap-price={key} aria-label={al('Price')} value={cell.field ?? ''} onChange={(e) => change((x) => { x.field = e.target.value })}>
              {opts(cell.field).map((f) => <option key={f.title} value={f.title}>{optText(f)}</option>)}
            </select>
          </label>
          <label className="fld"><span>Quantity</span>
            <select data-fieldmap-qty={key} aria-label={al('Quantity')} value={cell.qty ?? ''} onChange={(e) => change((x) => { x.qty = e.target.value })}>
              {opts(cell.qty).map((f) => <option key={f.title} value={f.title}>{optText(f)}</option>)}
            </select>
          </label>
        </div>
      )
    } else if (cell?.how === 'field' && typeOf(cell.field) === 'text') extra = <p className="fms-sample">Reads text like ‘€45.00’, ‘45’ or ‘45,00’.</p>
    else if (cell?.how === 'field' && c.kind === 'money') extra = (
      <label className="check">
        <input type="checkbox" data-fieldmap-cents={key} aria-label={al('Stored in cents (÷100)')} checked={!!cell.cents} onChange={(e) => change((x) => { if (e.target.checked) x.cents = true; else delete x.cents })} />
        <span>Stored in cents (÷100)</span>
      </label>
    )
  } else if (c.kind === 'choice') {
    list = fieldsFor(td, 'choice', cell?.field).map((f) => [`field:${f.title}`, optText(f)] as [string, string]).concat([['none', 'Not in this table']])
    cur = cell?.field ? `field:${cell.field}` : 'none'
    const d = cell?.field ? distinctValues(rows, cell.field) : []
    if (cell?.field && d.length <= 12) extra = (
      <div className="fms-vals" role="group" aria-label={`${title}: match the values`}>
        {d.map(([v]) => {
          const s = String(v ?? '')
          return (
            <label key={s} className="fld"><span>‘{s}’ →</span>
              <select data-fieldmap-value={`${key}:${s}`} aria-label={al(`‘${s}’`)} value={own(cell.values, s) || 'Other'}
                onChange={(e) => change((x) => { const vals = { ...(x.values ?? {}) }; if (e.target.value === 'Other') delete vals[s]; else vals[s] = e.target.value; x.values = vals })}>
                {[...(c.values ?? []), 'Other'].map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          )
        })}
      </div>
    )
    else if (cell?.field) extra = <p className="fms-prob">This field has too many different values to match one by one.</p>
  } else {
    // the department: the whole table is one, or it is taken from a field
    list = [['whole', 'The whole table is one department'] as [string, string]].concat(fieldsFor(td, 'label', tm.deptField).map((f) => [`field:${f.title}`, `Take it from a field: ${f.title}`] as [string, string]))
    cur = tm.deptField ? `field:${tm.deptField}` : 'whole'
    const others = draft.tables.filter((t) => tableKey(t) !== tableKey(tm) && !t.deptField)
    if (!tm.deptField) {
      // the other tables that are one whole department: their colours and names, so two departments don't look the same or become one line
      const usedBy = (hex: string) => others.filter((t) => t.color.toLowerCase() === hex.toLowerCase()).map((t) => t.name || titleOf(t))
      const inPalette = TC_PALETTE.some((p) => p.hex.toLowerCase() === tm.color.toLowerCase())
      extra = (
        <>
          <label className="fld"><span>Department name</span>
            <input type="text" data-fieldmap-dept-name={tm.tableId} aria-label={al('Department name')} value={tm.name}
              onChange={(e) => onEdit((t) => { t.name = e.target.value; delete t.deptGuessed })} />
          </label>
          <fieldset className="fms-colors"><legend>Colour</legend>
            {TC_PALETTE.map((p) => {
              const u = usedBy(p.hex), lab = 'Colour ' + p.label + (u.length ? ` (used by ${u.join(', ')})` : '')
              return (
                <label key={p.key} className="check">
                  <input type="radio" name={`col-${tableKey(tm)}`} value={p.key} data-fieldmap-color={tm.tableId} aria-label={al(lab)}
                    checked={tm.color.toLowerCase() === p.hex.toLowerCase()} onChange={() => onEdit((t) => { t.color = p.hex; delete t.deptGuessed })} />
                  <i className="fms-sw" style={{ background: p.hex }} /><span>{p.label}{u.length > 0 && <small> (used by {u.join(', ')})</small>}</span>
                </label>
              )
            })}
            {!inPalette && tm.color && (
              <label className="check"><input type="radio" name={`col-${tableKey(tm)}`} value="custom" aria-label={al('Colour ' + tm.color)} checked readOnly />
                <i className="fms-sw" style={{ background: tm.color }} /><span>{tm.color}</span></label>
            )}
          </fieldset>
        </>
      )
      const same = usedBy(tm.color)
      if (same.length) more.push(`${same.join(' and ')} ${same.length === 1 ? 'is' : 'are'} also ${colorName(tm.color)} — their lines will look the same. Pick another colour.`)
      const twin = others.find((t) => t.name.trim().toLowerCase() === tm.name.trim().toLowerCase() && tm.name.trim())
      if (twin) more.push(`${titleOf(twin)} is also called ${tm.name}: both tables become one line.`)
    } else {
      const depts = departmentsOf(draft, [{ id: 'x', connectionId: tm.connectionId, tableId: tm.tableId }], { x: rows })
      const vals = distinctValues(rows, tm.deptField).map(([v]) => String(v ?? '').trim() || 'No department')
      extra = (
        <>
          <div className="fms-vals" role="group" aria-label={`${title}: department colours`}>
            {vals.map((v) => {
              const whole = others.find((t) => t.name.toLowerCase() === v.toLowerCase())
              const col = whole?.color ?? own(tm.deptColors, v) ?? depts.find((d) => d.name.toLowerCase() === v.toLowerCase())?.color ?? OTHER_COLOR
              return whole ? (
                <p key={v} className="fms-sample fms-dept"><i className="fms-sw" style={{ background: col }} /> {v}</p>
              ) : (
                <label key={v} className="fld"><span><i className="fms-sw" style={{ background: col }} /> {v}</span>
                  <select aria-label={al(`Colour for ${v}`)} data-fieldmap-dept-color={`${tm.tableId}:${v}`} value={TC_PALETTE.some((p) => p.hex === col) ? col : ''}
                    onChange={(e) => onEdit((t) => { t.deptColors = { ...(t.deptColors ?? {}), [v]: e.target.value }; delete t.deptGuessed })}>
                    {!TC_PALETTE.some((p) => p.hex === col) && <option value="">{col}</option>}
                    {TC_PALETTE.map((p) => <option key={p.key} value={p.hex}>{p.label}</option>)}
                  </select>
                </label>
              )
            })}
          </div>
          <p className="fms-sample">Colours come from the department with the same name.</p>
        </>
      )
    }
  }

  const rep = td && !td.loading && !td.error ? cellReport(tm, c, { columns: cols, rows }) : { sample: td?.loading ? 'Reading…' : '', problems: [], warns: [], info: [] }
  const capText = isLabel ? 'Department' : c.label
  return (
    <div className={`fms-c${guess ? ' guess' : ''}`} data-fieldmap-cell={key} data-fieldmap-guess={guess ? 'true' : undefined}>
      <label className="fld"><span className="fms-cap">{capText}{c.key === 'date' && <small> (needed)</small>}</span>
        <select data-fieldmap-select={key} aria-label={al(capText)} value={cur} onChange={(e) => pick(e.target.value)}>
          {!list.some((x) => x[0] === cur) && <option value={cur}>{cur.replace(/^field:/, '')}</option>}
          {list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      {guess && <span className="fms-guess">Guessed — check</span>}
      {extra}
      {rep.sample && <p className="fms-sample" data-fieldmap-sample={key}>{rep.sample}</p>}
      {rep.info.map((t) => <p key={t} className="fms-sample" data-fieldmap-dates={key}>{t}</p>)}
      {[...rep.problems, ...rep.warns, ...more].map((t) => <p key={t} className="fms-prob">{t}</p>)}
    </div>
  )
}

/** A palette colour no other whole-table department uses yet. */
function freeColor(d: FieldMap, self: TcTableMap): string {
  const used = new Set(d.tables.filter((t) => t !== self && !t.deptField).map((t) => t.color.toLowerCase()))
  return (TC_PALETTE.find((p) => !used.has(p.hex.toLowerCase())) ?? TC_PALETTE[0]).hex
}
