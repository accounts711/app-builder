import { useContext, useEffect, useState } from 'react'
import { Popover } from './chrome'
import { uid } from './data'
import { DateValueInput, DayTiles, PeriodTiles, WithinInput } from './DateInputs'
import { Dropdown, MultiDropdown } from './Dropdown'
import { DATE_MODES, dateMode, filterMatches } from './filter-core'
import { barPeriod, choices, defaultOp, isActive, kindOf, matches, opDef, openChoices, OPS, startOp } from './filters'
import type { Cond, FieldKind } from './filters'
import { NavCtx } from './navctx'
import { getTableTitle } from './nocodb'
import { ChoiceSheet, Sheet } from './Sheet'
import { InAppCtx, useTouch } from './touch'
import { partsOf } from './bar-where'
import { chipText, offeredOps, opWords, pickedOf, sameOp, showWords, spanConds, switchOp, tapChoice } from './touch-forms-core'
import { Segment, Stepper, Tiles } from './TouchInputs'
import type { BarFilter, Block, BlockConfig, CondOp, ColumnMeta, Filter, NcRecord } from './types'

/**
 * What the person using the app has changed. Presets keep the designer's defaults until touched; `match` is their choice of
 * all / any (unset = the designer's default). Kept only while the page is open: leaving the page starts again from the defaults.
 * `off` (touch): the filter is set to "Any", for the ones with nothing to empty, such as a tick box.
 */
type Change = Partial<Cond> & { off?: boolean }
export interface BarState { preset: Record<string, Change>; adhoc: (Cond & { id: string })[]; match?: 'all' | 'any' }
export const emptyBar: BarState = { preset: {}, adhoc: [] }
const pkey = (b: BarFilter) => b.id ?? b.field

const colOf = (columns: ColumnMeta[], field: string) => columns.find((c) => c.title === field)

/** The filter as it currently stands: the designer's setup plus whatever the person changed (including the field, if allowed). */
function effective(b: BarFilter, columns: ColumnMeta[], st: BarState): [Cond, FieldKind] {
  const { off: _off, ...p } = st.preset[pkey(b)] ?? {}
  const field = b.changeField && p.field ? p.field : b.field
  const kind = kindOf(colOf(columns, field)?.uidt)
  const base: Cond = field === b.field ? { field, op: startOp(b, kind), value: b.value, values: b.values } : { field, op: defaultOp(kind) }
  const cond = { ...base, ...p, field }
  if (!OPS[kind].some((o) => o.op === cond.op)) cond.op = defaultOp(kind)
  return [cond, kind]
}
/** Fields a person may switch this filter to. */
const fieldOptions = (b: BarFilter, columns: ColumnMeta[]) => {
  const all = columns.filter((x) => !x.pk)
  const pick = b.fieldChoices?.length ? b.fieldChoices.filter((f) => all.some((x) => x.title === f)) : all.filter((x) => !x.system).map((x) => x.title)
  return pick.includes(b.field) ? pick : [b.field, ...pick]
}

const counts = (c: Cond, k: FieldKind) => partsOf(c).some((p) => isActive(p, k))

/** The filters in force right now (the designer's and the person's own, without the half-built ones), and whether one matching is enough. */
export function liveConds(cfg: BlockConfig, st: BarState, columns: ColumnMeta[]): { live: [Cond, FieldKind][]; any: boolean } {
  const conds: [Cond, FieldKind][] = []
  for (const b of cfg.filterBar ?? []) {
    if (!b.field || st.preset[pkey(b)]?.off) continue
    conds.push(effective(b, columns, st))
  }
  for (const a of st.adhoc) conds.push([a, kindOf(colOf(columns, a.field)?.uidt)])
  // AND (every filter) unless this person, or the designer's default, chose OR (any one filter)
  return { live: conds.filter(([c, k]) => c.field && counts(c, k)), any: (cfg.filterMatchLocked ? cfg.filterMatch : st.match ?? cfg.filterMatch) === 'any' }
}

export function applyBar(rows: NcRecord[], cfg: BlockConfig, st: BarState, columns: ColumnMeta[]): NcRecord[] {
  const { live, any } = liveConds(cfg, st, columns)
  if (!live.length) return rows
  const fits = (r: NcRecord, [c, k]: [Cond, FieldKind]) => partsOf(c).every((p) => matches(r, p, k))
  return rows.filter((r) => any ? live.some((l) => fits(r, l)) : live.every((l) => fits(r, l)))
}

// ---------- value control (used by the viewer bar and the designer's "starting value") ----------
function MultiPick({ options, values, onChange, label, colors }: { options: string[]; values: string[]; onChange: (v: string[]) => void; label: string; colors?: Record<string, string> }) {
  const [open, setOpen] = useState(false), inApp = useContext(InAppCtx)
  // (one that is on but no longer offered can still be ticked off)
  if (inApp) return <MultiDropdown className="fval" label={label} placeholder="choose…" values={values} onValues={onChange} options={[...options, ...values.filter((x) => !options.includes(x))].map((o) => ({ value: o, label: o, color: colors?.[o] }))} />
  return (
    <div className="rel">
      <button className="multibtn" onClick={() => setOpen(!open)}>
        {values.length === 0 ? 'choose…' : values.length <= 2 ? values.join(', ') : `${values.length} selected`} ▾
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down multipop">
          {options.length === 0 && <small className="hint">No choices yet</small>}
          {options.map((o) => (
            <label key={o} className="check">
              <input type="checkbox" checked={values.includes(o)} onChange={(e) => onChange(e.target.checked ? [...values, o] : values.filter((x) => x !== o))} />{o}
            </label>
          ))}
        </Popover>
      )}
    </div>
  )
}

export function CondValue({ kind, op, value, values, options, onChange, label, colors }: {
  label?: string; colors?: Record<string, string>   // the filter's name, and the colours of its choices
  kind: FieldKind; op: CondOp; value?: string; values?: string[]; options: string[]
  onChange: (p: { value?: string; values?: string[] }) => void
}) {
  const inp = opDef(kind, op).input
  switch (inp) {
    case 'none': return null
    case 'text': return <input placeholder="value" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'number': return <input type="number" placeholder="0" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'date': return <DateValueInput value={value} onChange={(v) => onChange({ value: v })} />
    case 'preset': return <WithinInput value={barPeriod(value)} hide={['next_week']} spans onChange={(v) => onChange({ value: v })} />
    case 'one':
      return options.length
        ? (
          <Dropdown className="fval" label={label ?? 'Value'} value={value ?? ''} onPick={(v) => onChange({ value: v })}
            options={[{ value: '', label: 'choose…' }, ...options.filter(Boolean).map((o) => ({ value: o, label: o, color: colors?.[o] }))]} />
        )
        : <input placeholder="value" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'many':
      return options.length
        ? <MultiPick label={label ?? 'Values'} colors={colors} options={options} values={values ?? []} onChange={(v) => onChange({ values: v })} />
        : <input placeholder="a, b, c" value={(values ?? []).join(', ')} onChange={(e) => onChange({ values: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
  }
}

/** Switching operator keeps the value only when the new operator takes the same kind of input. */
function opPatch(kind: FieldKind, from: CondOp, to: CondOp): Partial<Cond> {
  const same = opDef(kind, from).input === opDef(kind, to).input
  return same ? { op: to } : { op: to, value: undefined, values: undefined }
}

function Chip({ label, kind, cond, options, colors, lockOp, fields, kindFor, onPatch, onRemove }: {
  label?: string; kind: FieldKind; cond: Cond; options: string[]; colors?: Record<string, string>; lockOp?: boolean
  fields?: string[]; kindFor?: (field: string) => FieldKind; onPatch: (p: Partial<Cond>) => void; onRemove?: () => void
}) {
  const def = opDef(kind, cond.op)
  return (
    <div className="fchip">
      {fields ? (
        <Dropdown className="ffield" label="Field" value={cond.field} options={fields.map((f) => ({ value: f, label: f }))}
          onPick={(f) => onPatch({ field: f, op: defaultOp(kindFor ? kindFor(f) : kind), value: undefined, values: undefined })} />
      ) : <span className="flabel">{label}</span>}
      {lockOp
        ? <span className="fop">{def.label}</span>
        : (
          <Dropdown className="fopsel" label="Condition" value={cond.op} options={OPS[kind].map((o) => ({ value: o.op, label: o.label }))} onPick={(o) => onPatch(opPatch(kind, cond.op, o as CondOp))} />
        )}
      <CondValue kind={kind} op={cond.op} value={cond.value} values={cond.values} options={options} colors={colors} label={label ?? cond.field} onChange={onPatch} />
      {onRemove && <button className="fx" onClick={onRemove} aria-label="Remove filter">✕</button>}
    </div>
  )
}

interface BarProps {
  block: Block; columns: ColumnMeta[]; rows: NcRecord[]; state: BarState; onChange: (s: BarState) => void
  fixed?: Filter[]   // the list's own filters: choices they rule out are not offered
}
/** Filter controls above a block, for the person using the app: a row of small ones, or one big button and a panel with a finger. */
export function FilterBar(p: BarProps) { return useTouch() ? <TouchFilters {...p} /> : <SmallBar {...p} /> }

function SmallBar({ block, columns, rows, state, onChange, fixed }: BarProps) {
  const c = block.config
  const allowed = (c.allowFilterFields?.length ? c.allowFilterFields : columns.filter((x) => !x.pk && !x.system).map((x) => x.title))
  const dirty = state.adhoc.length > 0 || Object.keys(state.preset).length > 0 || state.match !== undefined
  // All / any: offered once there can be two filters. The designer picks the default and may lock it.
  const shown = (c.filterBar ?? []).filter((b) => b.field).length + state.adhoc.length
  const canTwo = shown >= 2 || (!!c.allowFilters && shown >= 1)
  const match = (c.filterMatchLocked ? c.filterMatch : state.match ?? c.filterMatch) ?? 'all'
  const patchPreset = (b: BarFilter, p: Partial<Cond>) => onChange({ ...state, preset: { ...state.preset, [pkey(b)]: { ...state.preset[pkey(b)], ...p } } })

  return (
    <div className="filterbar" onClick={(e) => e.stopPropagation()}>
      {canTwo && (c.filterMatchLocked
        ? (match === 'any' ? <span className="fmatch fixed">Any of these:</span> : null)
        : (
          <label className="fmatch" title="All: a record must match every filter (AND). Any: one matching filter is enough (OR).">
            <span>Match</span>
            <Dropdown label="Match all or any of the filters" value={match} options={[{ value: 'all', label: 'all (and)' }, { value: 'any', label: 'any (or)' }]} onPick={(v) => onChange({ ...state, match: v as 'all' | 'any' })} />
          </label>
        ))}
      {(c.filterBar ?? []).filter((b) => b.field).map((b) => {
        const [cond, kind] = effective(b, columns, state)
        const col = colOf(columns, cond.field)
        return (
          <Chip key={pkey(b)} label={b.label || b.field} kind={kind} cond={cond} lockOp={b.lockOp} colors={col?.colors}
            fields={b.changeField ? fieldOptions(b, columns) : undefined} kindFor={(f) => kindOf(colOf(columns, f)?.uidt)}
            options={openChoices(choices(col, cond.field, rows), cond.field, fixed, kind)} onPatch={(p) => patchPreset(b, p)} />
        )
      })}
      {state.adhoc.map((a) => {
        const col = colOf(columns, a.field)
        const kind = kindOf(col?.uidt)
        return (
          <Chip key={a.id} kind={kind} cond={a} colors={col?.colors} fields={allowed} kindFor={(f) => kindOf(colOf(columns, f)?.uidt)} options={openChoices(choices(col, a.field, rows), a.field, fixed, kind)}
            onPatch={(p) => onChange({ ...state, adhoc: state.adhoc.map((x) => (x.id === a.id ? { ...x, ...p } : x)) })}
            onRemove={() => onChange({ ...state, adhoc: state.adhoc.filter((x) => x.id !== a.id) })} />
        )
      })}
      {c.allowFilters && allowed.length > 0 && (
        <button className="addfilter" onClick={() => {
          const field = allowed[0]
          onChange({ ...state, adhoc: [...state.adhoc, { id: uid(), field, op: defaultOp(kindOf(colOf(columns, field)?.uidt)) }] })
        }}>+ Filter</button>
      )}
      {dirty && <button className="linkbtn" onClick={() => onChange(emptyBar)}>Reset</button>}
    </div>
  )
}

// ---------------------------------------- with a finger ----------------------------------------

/** One filter in the panel: how it stands now, and what may be done with it. */
interface Item {
  key: string; label: string; cond: Cond; kind: FieldKind; col?: ColumnMeta; on: boolean
  locked?: boolean                // the operator may not be changed
  fixed?: boolean                 // nothing about it may be changed (a locked "is checked")
  fields?: string[]               // the fields it may be switched to
  patch: (p: Change) => void
  clear?: () => void; remove?: () => void
}
/** Panels start date filters on a period and choice filters on "any of": the ones with tiles. */
const easyOp = (kind: FieldKind): CondOp => (kind === 'date' ? 'within' : kind === 'select' ? 'anyof' : defaultOp(kind))
const yesNo = (kind: FieldKind) => kind === 'checkbox' || kind === 'attachment'
/** What turns a filter off: its value emptied; "Any" for yes / no ones; "is empty" goes back to one that needs a value. */
const offPatch = (kind: FieldKind, op: CondOp): Change => ({ value: undefined, values: undefined, ...(opDef(kind, op).input !== 'none' ? {} : yesNo(kind) ? { off: true } : { op: easyOp(kind) }) })

function itemsOf({ block, columns, state, onChange }: BarProps, allowed: string[]): Item[] {
  const out: Item[] = []
  for (const b of block.config.filterBar ?? []) {
    if (!b.field) continue
    const k = pkey(b), mine = state.preset[k], [now, kind] = effective(b, columns, state)
    const none = opDef(kind, now.op).input === 'none', fixed = !!b.lockOp && none
    const on = !mine?.off && counts(now, kind)
    // an untouched date filter without a value: show periods, not "is" with one day
    const cond = kind === 'date' && !on && !b.lockOp && !b.op && !mine?.op ? { ...now, op: 'within' as const, value: undefined } : now
    const patch = (p: Change) => onChange({ ...state, preset: { ...state.preset, [k]: { ...mine, off: undefined, ...(cond.op !== now.op ? { op: cond.op } : {}), ...p } } })
    out.push({
      key: k, label: b.label || now.field, cond, kind, col: colOf(columns, now.field), on, locked: b.lockOp, fixed, fields: b.changeField ? fieldOptions(b, columns) : undefined, patch,
      clear: fixed ? undefined : () => patch(offPatch(kind, cond.op)),
    })
  }
  for (const a of state.adhoc) {
    const col = colOf(columns, a.field), kind = kindOf(col?.uidt), remove = () => onChange({ ...state, adhoc: state.adhoc.filter((x) => x.id !== a.id) })
    out.push({ key: a.id, label: a.field, cond: a, kind, col, on: counts(a, kind), fields: allowed, remove, clear: remove, patch: ({ off: _, ...p }) => onChange({ ...state, adhoc: state.adhoc.map((x) => (x.id === a.id ? { ...x, ...p } : x)) }) })
  }
  return out
}
const dayText = (v?: string) => { const { mode, days, date } = dateMode(v); return mode === 'days_ago' ? `${days} days ago` : mode === 'days_from_now' ? `${days} days from now` : DATE_MODES.find((m) => m.id === mode && !m.exact)?.label ?? date ?? '' }
/** The chip names the field a switched filter works on now, not the label it was given ("Search in"); "Ordered (within…)" is "Ordered". */
const chipOf = (i: Item) => chipText(i.fields ? i.cond.field : i.kind === 'date' ? i.label.replace(/\s*\([^)]*\)$/, '') || i.label : i.label, i.kind, i.cond, dayText)

/** The control under a filter's name: tiles, Any / Yes / No, periods, minus and plus, or a text box. */
function BigValue({ item: i, rows, fixed }: { item: Item; rows: NcRecord[]; fixed?: Filter[] }) {
  const { cond, kind, patch } = i, input = opDef(kind, cond.op).input
  if (yesNo(kind)) {
    const yes: CondOp = kind === 'checkbox' ? 'checked' : 'nempty', no: CondOp = kind === 'checkbox' ? 'unchecked' : 'empty'
    if (i.fixed) return <p className="flt-fixed">{cond.op === yes ? 'Yes' : 'No'} <small>(always on)</small></p>
    return <Segment label={i.label} value={!i.on ? 'any' : cond.op === yes ? 'yes' : 'no'} options={[...(i.remove ? [] : [{ value: 'any', label: 'Any' }]), { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]}
      onPick={(v) => (v === 'any' ? i.clear?.() : patch({ op: v === 'yes' ? yes : no }))} />
  }
  if (input === 'none') return null
  if (input === 'preset') return <PeriodTiles value={barPeriod(cond.value)} hide={['next_week']} onChange={(v) => patch({ value: v })} />
  if (input === 'date') return <DayTiles value={cond.value ?? ''} onChange={(v) => patch({ value: v })} />
  if (input === 'number') return <Stepper value={cond.value ?? ''} name={i.label} placeholder="Any" aria-label={`${i.label} ${opWords(cond.op, kind)}`} onChange={(v) => patch({ value: v })} />
  if (input === 'one' || input === 'many') {
    const options = openChoices(choices(i.col, cond.field, rows), cond.field, fixed, kind), picked = pickedOf(cond, input)
    // a choice that is on but no longer offered can still be tapped off
    if (options.length) return <Tiles options={[...options, ...picked.filter((x) => !options.includes(x))]} picked={picked} colors={i.col?.colors} onTap={(o) => patch(tapChoice(cond, input, o, i.locked))} />
    if (input === 'many') return <CondValue kind={kind} op={cond.op} values={cond.values} options={[]} onChange={patch} />
  }
  return <input type="text" autoCapitalize="off" autoCorrect="off" enterKeyHint="done" placeholder="Any" aria-label={i.label} value={cond.value ?? ''} onChange={(e) => patch({ value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function TouchFilters(props: BarProps) {
  const { block, columns, rows, state, onChange } = props, c = block.config
  const [open, setOpen] = useState(false)
  const allowed = c.allowFilterFields?.length ? c.allowFilterFields : columns.filter((x) => !x.pk && !x.system).map((x) => x.title)
  const items = itemsOf(props, allowed), on = items.filter((i) => i.on)
  const any = (c.filterMatchLocked ? c.filterMatch : state.match ?? c.filterMatch) === 'any'
  if (!columns.length) return <div className="flt-bar" />   // the filters depend on the kind of each field, known in a moment
  return (
    <div className="flt-bar" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={'flt-btn' + (on.length ? ' primary' : '')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 5h14M6 10h8M8.5 15h3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        Filters{on.length > 0 && ` · ${on.length}`}
      </button>
      {on.length > 1 && any && <span className="flt-any">Any of:</span>}
      {on.map((i) => (
        <span key={i.key} className={'flt-chip' + (i.clear ? '' : ' fixed')}>
          <button type="button" className="flt-text" onClick={() => setOpen(true)}>{chipOf(i)}</button>
          {i.clear && <button type="button" className="flt-x" aria-label={`Remove filter: ${chipOf(i)}`} onClick={i.clear}>✕</button>}
        </span>
      ))}
      {open && <FilterPanel {...props} items={items} allowed={allowed} count={applyBar(rows, c, state, columns)} onClose={() => setOpen(false)} />}
    </div>
  )
}

function FilterPanel({ block, columns, rows, state, onChange, fixed, items, allowed, count, onClose }: BarProps & { items: Item[]; allowed: string[]; count: NcRecord[]; onClose: () => void }) {
  const c = block.config
  const [ask, setAsk] = useState<{ what: 'field' | 'op'; key?: string }>()
  const [table, setTable] = useState('')
  useEffect(() => { let live = true; if (block.tableId) getTableTitle(block.tableId, block.connectionId).then((t) => { if (live) setTable(t) }).catch(() => {}); return () => { live = false } }, [block.tableId, block.connectionId])
  // a filter handed over by a tile on another page is applied to the list as well (LiveBlock), so it counts here too
  const { incoming, only } = useContext(NavCtx), n = incoming && (!only || only === block.id) && columns.some((x) => x.title === incoming.field) ? count.filter((r) => filterMatches(r, incoming)).length : count.length
  const canTwo = items.length >= 2 || (!!c.allowFilters && items.length >= 1)
  const match = (c.filterMatchLocked ? c.filterMatch : state.match ?? c.filterMatch) ?? 'all'
  const start = itemsOf({ block, columns, rows, state: emptyBar, onChange }, allowed)
  const changed = state.adhoc.length > 0 || Object.keys(state.preset).length > 0 || state.match !== undefined
  // everything off, also what the designer switched on to start with (going back to that is a button at the end)
  const clearAll = () => onChange({ adhoc: [], match: undefined, preset: Object.fromEntries((c.filterBar ?? []).filter((b) => b.field).flatMap((b) => {
    const i = start.find((x) => x.key === pkey(b))
    return i?.on && !i.fixed ? [[pkey(b), offPatch(i.kind, i.cond.op)]] : []
  })) })
  const it = items.find((i) => i.key === ask?.key), kindFor = (f: string) => kindOf(colOf(columns, f)?.uidt)
  const pickField = (field: string) => {
    const p = { field, op: easyOp(kindFor(field)), value: undefined, values: undefined }
    if (it) { if (field !== it.cond.field) it.patch(it.locked ? { ...p, op: defaultOp(kindFor(field)) } : p) } else onChange({ ...state, adhoc: [...state.adhoc, { id: uid(), ...p }] })
    setAsk(undefined)
  }
  return (
    <Sheet title="Filters" className="flt-sheet" onClose={onClose}
      head={<button type="button" className="flt-clear" disabled={!items.some((i) => i.on && !i.fixed) && !state.adhoc.length} onClick={clearAll}>Clear all</button>}
      footer={<button type="button" className="primary" onClick={onClose}>{showWords(n, table)}</button>}>
      {items.map((i) => {
        const words = opWords(i.cond.op, i.kind), plain = yesNo(i.kind)
        return (
          <section key={i.key} className="flt-item" aria-label={i.label}>
            <div className="flt-head">
              {i.fields
                ? <button type="button" className="flt-pick name" aria-label={`Field: ${i.cond.field}. Change it`} onClick={() => setAsk({ what: 'field', key: i.key })}>{i.label !== i.cond.field && !i.remove && <small>{i.label}</small>}<span>{i.cond.field}</span><b aria-hidden="true">▾</b></button>
                : <h3>{i.label}</h3>}
              {!plain && (i.locked
                ? !['is', 'anyof', 'hasany', 'within', 'contains'].includes(i.cond.op) && <span className="flt-op">{words}</span>
                : <button type="button" className="flt-pick" aria-label={`${i.label}: ${words}. Change it`} onClick={() => setAsk({ what: 'op', key: i.key })}><span>{words}</span><b aria-hidden="true">▾</b></button>)}
              {i.remove && <button type="button" className="flt-del" aria-label={`Remove filter on ${i.label}`} onClick={i.remove}>✕</button>}
            </div>
            <BigValue item={i} rows={rows} fixed={fixed} />
          </section>
        )
      })}
      {c.allowFilters && allowed.length > 0 && <button type="button" className="flt-add" onClick={() => setAsk({ what: 'field' })}>+ Add a filter</button>}
      {canTwo && !c.filterMatchLocked && (
        <section className="flt-item"><div className="flt-head"><h3>Show what matches</h3></div>
          <Segment label="Show what matches" value={match} options={[{ value: 'all', label: 'All filters' }, { value: 'any', label: 'Any one filter' }]} onPick={(v) => onChange({ ...state, match: v as 'all' | 'any' })} />
        </section>
      )}
      {changed && start.some((i) => i.on && !i.fixed) && <button type="button" className="flt-add" onClick={() => onChange(emptyBar)}>Back to how it was at the start</button>}
      {ask?.what === 'field' && <ChoiceSheet title={it ? 'Filter on which field?' : 'Add a filter on'} options={(it?.fields ?? allowed).map((f) => ({ value: f, label: f }))} value={it?.cond.field} onPick={pickField} onClose={() => setAsk(undefined)} />}
      {ask?.what === 'op' && it && (
        <ChoiceSheet title={it.cond.field} options={offeredOps(OPS[it.kind].map((o) => o.op), it.kind).map((o) => ({ value: o, label: opWords(o, it.kind) }))} value={sameOp(it.cond.op, it.kind)}
          onPick={(o) => { it.patch(switchOp(it.cond, opDef(it.kind, it.cond.op).input, o as CondOp, opDef(it.kind, o as CondOp).input)); setAsk(undefined) }} onClose={() => setAsk(undefined)} />
      )}
    </Sheet>
  )
}

// ---------------------------------------- designer ----------------------------------------

export function FilterBarInspector({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const c = block.config
  const bar = c.filterBar ?? []
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } as BlockConfig })
  const set = (filterBar: BarFilter[]) => setC({ filterBar })
  const upd = (i: number, p: Partial<BarFilter>) => set(bar.map((b, j) => (j === i ? { ...b, ...p } : b)))
  const fields = columns.filter((x) => !x.pk)
  const total = bar.length + (c.allowFilters ? 1 : 0)

  return (
    <details className="sect">
      <summary>Filters people can change{total ? ` · ${total}` : ''}</summary>
      <div className="stack">
        <small>Controls shown above the block. The operators offered depend on the field's type, like Airtable. They filter the rows this block has loaded (up to its row limit).</small>

        {bar.map((b, i) => {
          const col = colOf(columns, b.field)
          const kind = kindOf(col?.uidt)
          const op = startOp(b, kind)
          return (
            <div className="fcard" key={pkey(b) + i}>
              <div className="row">
                <select value={b.field} onChange={(e) => upd(i, { field: e.target.value, op: undefined, value: undefined, values: undefined, kind: undefined })}>
                  <option value="">Choose a field…</option>
                  {fields.map((x) => <option key={x.title}>{x.title}</option>)}
                </select>
                <button onClick={() => set(bar.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
              </div>
              {b.field && (
                <>
                  <label>Label<input placeholder={b.field} value={b.label ?? ''} onChange={(e) => upd(i, { label: e.target.value || undefined })} /></label>
                  <label>Starts as
                    <div className="fstart">
                      <select value={op} onChange={(e) => upd(i, { ...opPatch(kind, op, e.target.value as CondOp), kind: undefined })}>
                        {OPS[kind].map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
                      </select>
                      <CondValue kind={kind} op={op} value={b.value} values={b.values} options={choices(col, b.field, [])} onChange={(p) => upd(i, p)} />
                    </div>
                  </label>
                  <label className="check"><input type="checkbox" checked={!b.lockOp} onChange={(e) => upd(i, { lockOp: !e.target.checked })} />People can change the operator</label>
                  <label className="check"><input type="checkbox" checked={!!b.changeField} onChange={(e) => upd(i, { changeField: e.target.checked || undefined, fieldChoices: e.target.checked ? b.fieldChoices : undefined })} />People can change the field</label>
                  {b.changeField && (
                    <fieldset><legend>Fields they can switch between (none ticked = all)</legend>
                      {fields.map((x) => (
                        <label key={x.title} className="check"><input type="checkbox" checked={b.fieldChoices?.includes(x.title) ?? false}
                          onChange={(e) => {
                            const cur = b.fieldChoices ?? []
                            upd(i, { fieldChoices: e.target.checked ? [...cur, x.title] : cur.filter((f) => f !== x.title) })
                          }} />{x.title}</label>
                      ))}
                      <small className="hint">The field above is where it starts. When someone switches field, the operator and value reset to suit the new field's type.</small>
                    </fieldset>
                  )}
                </>
              )}
            </div>
          )
        })}
        <button onClick={() => set([...bar, { id: uid(), field: fields[0]?.title ?? '' }])}>+ Add filter</button>

        <label className="check"><input type="checkbox" checked={!!c.allowFilters} onChange={(e) => setC({ allowFilters: e.target.checked })} />Let people add their own filters</label>
        {(bar.length > 1 || c.allowFilters) && (
          <>
            <label>Records must match
              <select value={c.filterMatch ?? 'all'} onChange={(e) => setC({ filterMatch: e.target.value === 'any' ? 'any' : undefined })}>
                <option value="all">all of the filters (and)</option>
                <option value="any">any one of the filters (or)</option>
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={!c.filterMatchLocked} onChange={(e) => setC({ filterMatchLocked: e.target.checked ? undefined : true })} />People can switch between all and any</label>
            <small className="hint">This is where it starts. Whatever people change (filters, all / any) goes back to this when they leave the page or press Reset.</small>
          </>
        )}
        {c.allowFilters && (
          <fieldset><legend>Fields they can filter by (none ticked = all)</legend>
            {fields.map((x) => (
              <label key={x.title} className="check"><input type="checkbox" checked={c.allowFilterFields?.includes(x.title) ?? false}
                onChange={(e) => {
                  const cur = c.allowFilterFields ?? []
                  setC({ allowFilterFields: e.target.checked ? [...cur, x.title] : cur.filter((f) => f !== x.title) })
                }} />{x.title}</label>
            ))}
          </fieldset>
        )}
      </div>
    </details>
  )
}
