import { DateValueInput, WithinInput } from './DateInputs'
import { FILTER_OPS, NO_VALUE_OPS, OP_LABELS } from './types'
import type { ColumnMeta, Filter, FilterOp } from './types'

const DATE_TYPES = ['Date', 'DateTime', 'CreatedTime', 'LastModifiedTime']
export const isDateCol = (col?: ColumnMeta) => DATE_TYPES.includes(col?.uidt ?? '')
/** On a date field the comparisons read like Airtable's. */
const DATE_LABELS: Partial<Record<FilterOp, string>> = { lt: 'is before', gt: 'is after', lte: 'is on or before', gte: 'is on or after' }

/** Operators that make sense for a field of this type (every operator when the type is unknown). */
export function opsFor(col?: ColumnMeta): FilterOp[] {
  if (!col) return FILTER_OPS
  const t = col.uidt
  if (t === 'Checkbox') return ['checked', 'unchecked']
  if (DATE_TYPES.includes(t)) return ['eq', 'within', 'lt', 'gt', 'lte', 'gte', 'neq', 'blank', 'notblank']
  if (t === 'SingleSelect' || t === 'MultiSelect') return ['eq', 'neq', 'anyof', 'noneof', 'blank', 'notblank']
  if (['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Duration', 'Year'].includes(t)) return ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank']
  return ['eq', 'neq', 'like', 'gt', 'lt', 'gte', 'lte', 'blank', 'notblank', 'anyof', 'noneof']
}

/**
 * The operator and value controls of one fixed filter (or grid rule, badge condition, calendar rule). The value box follows the
 * operator: a preset list for "is within", tick boxes of the field's choices for "is any of", nothing for "is empty".
 */
export function FilterOpValue({ f, col, onChange }: { f: { op: FilterOp; value?: string; values?: string[] }; col?: ColumnMeta; onChange: (p: { op?: FilterOp; value?: string; values?: string[]; date?: boolean }) => void }) {
  const ops = opsFor(col)
  const list = ops.includes(f.op) ? ops : [f.op, ...ops]
  const choices = col?.options ?? []
  const vals = f.values ?? []
  const dated = isDateCol(col)
  // A date field's value is compared as a day (exact or relative), so the filter says so: `date: true`.
  const set = (p: { op?: FilterOp; value?: string; values?: string[] }) => onChange(dated ? { ...p, date: true } : p)
  return (
    <>
      <select value={f.op} aria-label="Condition" onChange={(e) => {
        const op = e.target.value as FilterOp
        let value = f.value
        if (op === 'within' || NO_VALUE_OPS.includes(op)) value = undefined
        else if (dated && (f.op === 'within' || !value)) value = 'today'   // a period is not a day: start again from today
        set({ op, value, values: op === 'anyof' || op === 'noneof' ? vals : undefined })
      }}>
        {list.map((o) => <option key={o} value={o}>{(dated && DATE_LABELS[o]) || OP_LABELS[o] || o}</option>)}
      </select>
      {NO_VALUE_OPS.includes(f.op) ? null : f.op === 'within' ? (
        <WithinInput value={f.value} onChange={(value) => set({ value })} />
      ) : dated && ['eq', 'neq', 'lt', 'gt', 'lte', 'gte'].includes(f.op) ? (
        <DateValueInput value={f.value} onChange={(value) => set({ value })} />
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
        <input value={f.value ?? ''} placeholder="value" aria-label="Value" onChange={(e) => onChange({ value: e.target.value })} />
      )}
    </>
  )
}

const TEXT_TYPES = ['SingleLineText', 'LongText']
// 2026-12-16 (time allowed after it), 16/12/2026 or 16-12-26, and the words people type for days
const DATE_LIKE = /^(\d{4}-\d{1,2}-\d{1,2}([ T].*)?|\d{1,2}[/-]\d{1,2}[/-](\d{2}|\d{4})|today|tomorrow|yesterday)$/i
/** A field name that says it holds a date: the word "date" (Class Date, start_date, dueDate), "dob", "birthday", "deadline". */
const DATE_NAME = (title: string) => title.split(/[\s_\-./]+|(?<=[a-z])(?=[A-Z])/).some((w) => /^(date|dated|dob|birthday|deadline)$/i.test(w))
/**
 * A text field that holds dates (by its name, or the value being compared) can only be compared as text, so the date picker and
 * "is today" / "is within" are missing. Says why, and what to change in NocoDB.
 */
export function textDateHint(col: ColumnMeta | undefined, value?: string): string | undefined {
  if (!col || !TEXT_TYPES.includes(col.uidt)) return undefined
  if (!DATE_NAME(col.title) && !DATE_LIKE.test((value ?? '').trim())) return undefined
  return `“${col.title}” is a text field, so it is compared as text. To filter by date (is today, is within, before or after), make it a Date field in the database (in NocoDB: Edit field → Date).`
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
  const hint = textDateHint(col, f.value)
  return (
    <div className={'frow filt' + (isDateCol(col) ? ' wrap dated' : '')}>
      <select value={f.field} aria-label="Field" onChange={(e) => {
        const c = columns.find((x) => x.title === e.target.value)
        const ops = opsFor(c)
        const keep = ops.includes(f.op) && isDateCol(c) === isDateCol(col)   // a date's value means nothing to a text field, and back
        // A date field starts as "is today", like Airtable; anything else keeps what it can.
        onChange({ ...f, field: e.target.value, op: keep ? f.op : ops[0], value: keep ? f.value : isDateCol(c) ? 'today' : undefined, values: undefined, date: isDateCol(c) || undefined })
      }}>
        <option value="">field…</option>{names.map((n) => <option key={n}>{n}</option>)}
      </select>
      <FilterOpValue f={f} col={col} onChange={(p) => onChange({ ...f, ...p })} />
      {allowGroup && <button type="button" title="Turn into an OR group" onClick={() => onChange({ field: '', op: 'eq', any: [{ ...f }, { field: f.field, op: f.op, value: '' }] })}>or</button>}
      <button type="button" onClick={onRemove} aria-label="Remove filter">✕</button>
      {hint && <small className="hint filt-hint">{hint}</small>}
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
      <small className="hint">{hint ?? 'Applied by the database before rows are loaded.'} Dates can be relative, like Airtable: “today”, “one week ago”, a number of days ago or from now, or an exact date; “is within” the past or next week, month, year or number of days. They follow today’s date. “Is any of” takes several choices; “or” groups filters where any one may match.</small>
    </fieldset>
  )
}
