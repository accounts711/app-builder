import { useState } from 'react'
import { Popover } from './chrome'
import { uid } from './data'
import { DateValueInput, WithinInput } from './DateInputs'
import { barPeriod, choices, defaultOp, isActive, kindOf, matches, opDef, OPS, startOp } from './filters'
import type { Cond, FieldKind } from './filters'
import type { BarFilter, Block, BlockConfig, CondOp, ColumnMeta, NcRecord } from './types'

/**
 * What the person using the app has changed. Presets keep the designer's defaults until touched; `match` is their choice of
 * all / any (unset = the designer's default). Kept only while the page is open: leaving the page starts again from the defaults.
 */
export interface BarState { preset: Record<string, Partial<Cond>>; adhoc: (Cond & { id: string })[]; match?: 'all' | 'any' }
export const emptyBar: BarState = { preset: {}, adhoc: [] }
const pkey = (b: BarFilter) => b.id ?? b.field

const colOf = (columns: ColumnMeta[], field: string) => columns.find((c) => c.title === field)

/** The filter as it currently stands: the designer's setup plus whatever the person changed (including the field, if allowed). */
function effective(b: BarFilter, columns: ColumnMeta[], st: BarState): [Cond, FieldKind] {
  const p = st.preset[pkey(b)] ?? {}
  const field = b.changeField && p.field ? p.field : b.field
  const kind = kindOf(colOf(columns, field)?.uidt)
  const base: Cond = field === b.field ? { field, op: startOp(b, kind), value: b.value, values: b.values } : { field, op: defaultOp(kind) }
  const cond = { ...base, ...p, field }
  if (!OPS[kind].some((o) => o.op === cond.op)) cond.op = defaultOp(kind)
  return [cond, kind]
}
/** Fields a person may switch this filter to. */
const fieldOptions = (b: BarFilter, columns: ColumnMeta[]) => {
  const all = columns.filter((x) => !x.pk).map((x) => x.title)
  const pick = b.fieldChoices?.length ? b.fieldChoices.filter((f) => all.includes(f)) : all
  return pick.includes(b.field) ? pick : [b.field, ...pick]
}

export function applyBar(rows: NcRecord[], cfg: BlockConfig, st: BarState, columns: ColumnMeta[]): NcRecord[] {
  const conds: [Cond, FieldKind][] = []
  for (const b of cfg.filterBar ?? []) {
    if (!b.field) continue
    conds.push(effective(b, columns, st))
  }
  for (const a of st.adhoc) conds.push([a, kindOf(colOf(columns, a.field)?.uidt)])
  const live = conds.filter(([c, k]) => c.field && isActive(c, k))
  if (!live.length) return rows
  // AND (every filter) unless this person, or the designer's default, chose OR (any one filter)
  const any = (cfg.filterMatchLocked ? cfg.filterMatch : st.match ?? cfg.filterMatch) === 'any'
  return rows.filter((r) => any ? live.some(([c, k]) => matches(r, c, k)) : live.every(([c, k]) => matches(r, c, k)))
}

// ---------- value control (used by the viewer bar and the designer's "starting value") ----------
function MultiPick({ options, values, onChange }: { options: string[]; values: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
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

export function CondValue({ kind, op, value, values, options, onChange }: {
  kind: FieldKind; op: CondOp; value?: string; values?: string[]; options: string[]
  onChange: (p: { value?: string; values?: string[] }) => void
}) {
  const inp = opDef(kind, op).input
  switch (inp) {
    case 'none': return null
    case 'text': return <input placeholder="value" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'number': return <input type="number" placeholder="0" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'date': return <DateValueInput value={value} onChange={(v) => onChange({ value: v })} />
    case 'preset': return <WithinInput value={barPeriod(value)} hide={['next_week']} onChange={(v) => onChange({ value: v })} />
    case 'one':
      return options.length
        ? (
          <select value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })}>
            <option value="">choose…</option>
            {options.map((o) => <option key={o}>{o}</option>)}
          </select>
        )
        : <input placeholder="value" value={value ?? ''} onChange={(e) => onChange({ value: e.target.value })} />
    case 'many':
      return options.length
        ? <MultiPick options={options} values={values ?? []} onChange={(v) => onChange({ values: v })} />
        : <input placeholder="a, b, c" value={(values ?? []).join(', ')} onChange={(e) => onChange({ values: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
  }
}

/** Switching operator keeps the value only when the new operator takes the same kind of input. */
function opPatch(kind: FieldKind, from: CondOp, to: CondOp): Partial<Cond> {
  const same = opDef(kind, from).input === opDef(kind, to).input
  return same ? { op: to } : { op: to, value: undefined, values: undefined }
}

function Chip({ label, kind, cond, options, lockOp, fields, kindFor, onPatch, onRemove }: {
  label?: string; kind: FieldKind; cond: Cond; options: string[]; lockOp?: boolean
  fields?: string[]; kindFor?: (field: string) => FieldKind; onPatch: (p: Partial<Cond>) => void; onRemove?: () => void
}) {
  const def = opDef(kind, cond.op)
  return (
    <div className="fchip">
      {fields ? (
        <select className="ffield" value={cond.field} onChange={(e) => onPatch({ field: e.target.value, op: defaultOp(kindFor ? kindFor(e.target.value) : kind), value: undefined, values: undefined })}>
          {fields.map((f) => <option key={f}>{f}</option>)}
        </select>
      ) : <span className="flabel">{label}</span>}
      {lockOp
        ? <span className="fop">{def.label}</span>
        : (
          <select className="fopsel" value={cond.op} onChange={(e) => onPatch(opPatch(kind, cond.op, e.target.value as CondOp))}>
            {OPS[kind].map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
          </select>
        )}
      <CondValue kind={kind} op={cond.op} value={cond.value} values={cond.values} options={options} onChange={onPatch} />
      {onRemove && <button className="fx" onClick={onRemove} aria-label="Remove filter">✕</button>}
    </div>
  )
}

/** Filter controls above a block, for the person using the app. */
export function FilterBar({ block, columns, rows, state, onChange }: {
  block: Block; columns: ColumnMeta[]; rows: NcRecord[]; state: BarState; onChange: (s: BarState) => void
}) {
  const c = block.config
  const allowed = (c.allowFilterFields?.length ? c.allowFilterFields : columns.filter((x) => !x.pk).map((x) => x.title))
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
            <select value={match} aria-label="Match all or any of the filters" onChange={(e) => onChange({ ...state, match: e.target.value as 'all' | 'any' })}>
              <option value="all">all (and)</option>
              <option value="any">any (or)</option>
            </select>
          </label>
        ))}
      {(c.filterBar ?? []).filter((b) => b.field).map((b) => {
        const [cond, kind] = effective(b, columns, state)
        const col = colOf(columns, cond.field)
        return (
          <Chip key={pkey(b)} label={b.label || b.field} kind={kind} cond={cond} lockOp={b.lockOp}
            fields={b.changeField ? fieldOptions(b, columns) : undefined} kindFor={(f) => kindOf(colOf(columns, f)?.uidt)}
            options={choices(col, cond.field, rows)} onPatch={(p) => patchPreset(b, p)} />
        )
      })}
      {state.adhoc.map((a) => {
        const col = colOf(columns, a.field)
        const kind = kindOf(col?.uidt)
        return (
          <Chip key={a.id} kind={kind} cond={a} fields={allowed} kindFor={(f) => kindOf(colOf(columns, f)?.uidt)} options={choices(col, a.field, rows)}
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
