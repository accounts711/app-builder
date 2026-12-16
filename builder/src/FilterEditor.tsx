import { FILTER_OPS, NO_VALUE_OPS, OP_LABELS, WITHIN_PRESETS } from './types'
import type { ColumnMeta, Filter, FilterOp } from './types'

/** Operators that make sense for a field of this type (every operator when the type is unknown). */
export function opsFor(col?: ColumnMeta): FilterOp[] {
  if (!col) return FILTER_OPS
  const t = col.uidt
  if (t === 'Checkbox') return ['checked', 'unchecked']
  if (['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime'].includes(t)) return ['within', 'eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank']
  if (t === 'SingleSelect' || t === 'MultiSelect') return ['eq', 'neq', 'anyof', 'noneof', 'blank', 'notblank']
  if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'Year'].includes(t)) return ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank']
  return ['eq', 'neq', 'like', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank', 'anyof', 'noneof']
}

/**
 * The operator and value controls of one fixed filter (or grid rule, badge condition, calendar rule). The value box follows the
 * operator: a preset list for "is within", tick boxes of the field's choices for "is any of", nothing for "is empty".
 */
export function FilterOpValue({ f, col, onChange }: { f: { op: FilterOp; value?: string; values?: string[] }; col?: ColumnMeta; onChange: (p: { op?: FilterOp; value?: string; values?: string[] }) => void }) {
  const ops = opsFor(col)
  const list = ops.includes(f.op) ? ops : [f.op, ...ops]
  const choices = col?.options ?? []
  const vals = f.values ?? []
  return (
    <>
      <select value={f.op} aria-label="Condition" onChange={(e) => {
        const op = e.target.value as FilterOp
        onChange({ op, value: op === 'within' || NO_VALUE_OPS.includes(op) ? undefined : f.value, values: op === 'anyof' || op === 'noneof' ? vals : undefined })
      }}>
        {list.map((o) => <option key={o} value={o}>{OP_LABELS[o] ?? o}</option>)}
      </select>
      {NO_VALUE_OPS.includes(f.op) ? null : f.op === 'within' ? (
        <select value={f.value ?? ''} aria-label="When" onChange={(e) => onChange({ value: e.target.value })}>
          <option value="">choose…</option>
          {WITHIN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          {f.value && !WITHIN_PRESETS.some((p) => p.id === f.value) && <option value={f.value}>{f.value}</option>}
        </select>
      ) : f.op === 'anyof' || f.op === 'noneof' ? (
        choices.length ? (
          <span className="fvals">
            {choices.map((o) => (
              <label key={o} className="check"><input type="checkbox" checked={vals.includes(o)} onChange={(e) => onChange({ values: e.target.checked ? [...vals, o] : vals.filter((x) => x !== o) })} />{o}</label>
            ))}
          </span>
        ) : <input value={vals.join(', ')} placeholder="a, b, c" aria-label="Values" onChange={(e) => onChange({ values: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
      ) : col?.uidt === 'SingleSelect' && choices.length && (f.op === 'eq' || f.op === 'neq') ? (
        <select value={f.value ?? ''} aria-label="Value" onChange={(e) => onChange({ value: e.target.value })}>
          <option value="">choose…</option>
          {choices.map((o) => <option key={o}>{o}</option>)}
          {f.value && !choices.includes(f.value) && <option value={f.value}>{f.value}</option>}
        </select>
      ) : (
        <input value={f.value ?? ''} placeholder={['Date', 'DateTime'].includes(col?.uidt ?? '') ? 'YYYY-MM-DD or today' : 'value'} aria-label="Value" onChange={(e) => onChange({ value: e.target.value })} />
      )}
    </>
  )
}

/** The row for one filter in a list of fixed filters (AND): field, operator, value, and the "or" group editor. */
export function FilterRow({ f, columns, onChange, onRemove, allowGroup }: { f: Filter; columns: ColumnMeta[]; onChange: (f: Filter) => void; onRemove: () => void; allowGroup?: boolean }) {
  const names = columns.map((x) => x.title)
  if (f.any) {
    return (
      <fieldset className="forgroup">
        <legend>Any of these (OR)</legend>
        {f.any.map((x, i) => (
          <FilterRow key={i} f={x} columns={columns} onChange={(n) => onChange({ ...f, any: f.any!.map((y, j) => (j === i ? n : y)) })} onRemove={() => onChange({ ...f, any: f.any!.filter((_, j) => j !== i) })} />
        ))}
        <div className="row">
          <button type="button" onClick={() => onChange({ ...f, any: [...f.any!, { field: names[0] ?? '', op: 'eq', value: '' }] })}>+ Or…</button>
          <button type="button" onClick={onRemove}>Remove group</button>
        </div>
      </fieldset>
    )
  }
  const col = columns.find((x) => x.title === f.field)
  return (
    <div className="frow">
      <select value={f.field} aria-label="Field" onChange={(e) => { const c = columns.find((x) => x.title === e.target.value); const ops = opsFor(c); onChange({ ...f, field: e.target.value, op: ops.includes(f.op) ? f.op : ops[0], value: ops.includes(f.op) ? f.value : undefined, values: undefined }) }}>
        <option value="">field…</option>{names.map((n) => <option key={n}>{n}</option>)}
      </select>
      <FilterOpValue f={f} col={col} onChange={(p) => onChange({ ...f, ...p })} />
      {allowGroup && <button type="button" title="Turn into an OR group" onClick={() => onChange({ field: '', op: 'eq', any: [{ ...f }, { field: f.field, op: f.op, value: '' }] })}>or</button>}
      <button type="button" onClick={onRemove} aria-label="Remove filter">✕</button>
    </div>
  )
}

/** A whole list of fixed filters (AND) with an add button. */
export function FiltersEditor({ filters, columns, onChange, legend = 'Fixed filters (all must match)', hint }: { filters: Filter[]; columns: ColumnMeta[]; onChange: (f: Filter[]) => void; legend?: string; hint?: string }) {
  const names = columns.map((x) => x.title)
  return (
    <fieldset><legend>{legend}</legend>
      {filters.map((f, i) => (
        <FilterRow key={i} f={f} columns={columns} allowGroup onChange={(n) => onChange(filters.map((x, j) => (j === i ? n : x)))} onRemove={() => onChange(filters.filter((_, j) => j !== i))} />
      ))}
      <button type="button" onClick={() => onChange([...filters, { field: names[0] ?? '', op: 'eq', value: '' }])}>+ Filter</button>
      <small className="hint">{hint ?? 'Applied by the database before rows are loaded.'} “Is within” follows today’s date; “is any of” takes several choices; “or” groups filters where any one may match.</small>
    </fieldset>
  )
}
