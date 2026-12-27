import { HexInput } from './chrome'
import { canScan, widgetOf } from './form-core'
import { optionOf } from './prompts-core'
import type { ActionButton, ButtonPrompt, ColumnMeta, PromptOption, PromptRule } from './types'

const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
/** An answer with nothing extra set is kept as plain text, as people write it by hand. */
const plain = (o: PromptOption): string | PromptOption => { const t = tidy({ ...o, from: o.from?.length ? o.from : undefined, confirm: o.confirm || undefined, label: o.label || undefined, color: o.color || undefined }); return Object.keys(t).length === 1 ? t.value : t }

/** Settings of a button that asks several questions in one window: the fields, the answers allowed, and when each is needed. */
export function PromptsCfg({ a, cols, upd }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void }) {
  const qs = a.prompts ?? [], left = cols.filter((c) => c.uidt !== 'Attachment' && !qs.some((q) => q.field === c.title))
  const save = (l: ButtonPrompt[]) => upd({ prompts: l.length ? l : undefined })
  const put = (i: number, p: Partial<ButtonPrompt>) => save(qs.map((q, j) => (j === i ? tidy({ ...q, ...p }) : q)))
  const move = (i: number, d: number) => { const l = [...qs], [x] = l.splice(i, 1); l.splice(i + d, 0, x); save(l) }
  return (
    <fieldset className="fm-fields"><legend>Ask several questions when pressed (optional)</legend>
      {qs.map((q, i) => {
        const col = cols.find((c) => c.title === q.field), opts = (q.options ?? []).map(optionOf), known = (col?.options ?? []).filter((o) => !opts.some((x) => x.value === o)), when = q.requiredWhen
        const setOpts = (l: PromptOption[]) => put(i, { options: l.length ? l.map(plain) : undefined })
        const setWhen = (p: Partial<PromptRule>) => put(i, { requiredWhen: tidy({ field: when?.field ?? '', op: when?.op ?? 'eq', value: when?.value, ...p }) })
        return (
          <div key={q.field} className="pq" data-question={q.field}>
            <div className="frow"><b className="upd-field">{q.field}{!col && cols.length > 0 && ' (missing)'}</b>
              <button type="button" aria-label="Move up" disabled={!i} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label="Move down" disabled={i === qs.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" aria-label={`Stop asking for ${q.field}`} onClick={() => save(qs.filter((_, j) => j !== i))}>✕</button></div>
            <input value={q.label ?? ''} placeholder={`Question shown (default: ${q.field})`} aria-label="Question shown" onChange={(e) => put(i, { label: e.target.value || undefined })} />
            <label>Must be answered
              <select value={q.required ? 'yes' : when ? 'when' : ''} onChange={(e) => put(i, { required: e.target.value === 'yes' || undefined, requiredWhen: e.target.value === 'when' ? { field: qs.find((x) => x.field !== q.field)?.field ?? '', op: 'eq', value: '' } : undefined })}>
                <option value="">No</option><option value="yes">Always</option><option value="when">Only when…</option>
              </select>
            </label>
            {when && !q.required && <div className="frow">
              <select aria-label="Field to check" value={when.field} onChange={(e) => setWhen({ field: e.target.value })}>
                <option value="">Choose a field</option>{[...new Set([...qs.map((x) => x.field), when.field, ...cols.map((c) => c.title)])].filter((f) => f && f !== q.field).map((f) => <option key={f}>{f}</option>)}
              </select>
              <select aria-label="Condition" value={when.op} onChange={(e) => setWhen({ op: e.target.value as PromptRule['op'] })}><option value="eq">is</option><option value="neq">is not</option><option value="empty">is empty</option><option value="nempty">is not empty</option></select>
              {(when.op === 'eq' || when.op === 'neq') && <input aria-label="Value to check" placeholder="Value" value={when.value ?? ''} onChange={(e) => setWhen({ value: e.target.value })} />}
            </div>}
            {opts.length > 0 && <small>Only these answers are offered:</small>}
            {opts.map((o, j) => {
              const set = (p: Partial<PromptOption>) => setOpts(opts.map((x, k) => (k === j ? { ...x, ...p } : x)))
              return (
                <div key={j} className="pq-opt">
                  <div className="frow"><input aria-label="Answer" value={o.value} onChange={(e) => set({ value: e.target.value })} /><button type="button" aria-label={`Remove ${o.value}`} onClick={() => setOpts(opts.filter((_, k) => k !== j))}>✕</button></div>
                  {a.look === 'dropdown' && i === 0 && <div className="frow"><input aria-label={`${o.value}: shown as`} placeholder="Shown as, e.g. ✓ Ready" value={o.label ?? ''} onChange={(e) => set({ label: e.target.value })} /><HexInput value={o.color} onChange={(color) => set({ color })} /></div>}
                  <input aria-label={`${o.value}: only offered when it is now`} placeholder="Only when it is now… (separate with commas)" defaultValue={(o.from ?? []).join(', ')} onBlur={(e) => set({ from: list(e.target.value) })} />
                  <input aria-label={`${o.value}: ask before saving`} placeholder="Ask before saving, e.g. Are you sure?" value={o.confirm ?? ''} onChange={(e) => set({ confirm: e.target.value })} />
                </div>
              )
            })}
            {col?.options?.length
              ? <select value="" aria-label="Add an answer" onChange={(e) => { if (e.target.value) setOpts([...opts, { value: e.target.value }]) }}><option value="">{opts.length ? '+ Another answer…' : 'Every choice of the field is offered. Limit it to…'}</option>{known.map((o) => <option key={o}>{o}</option>)}</select>
              : <button type="button" onClick={() => setOpts([...opts, { value: `Answer ${opts.length + 1}` }])}>{opts.length ? '+ Another answer' : 'Offer a list of answers'}</button>}
            {col && canScan(widgetOf(col)) && !opts.length && <label className="check"><input type="checkbox" checked={q.scan ?? false} onChange={(e) => put(i, { scan: e.target.checked || undefined })} />Scan button (barcode or QR code)</label>}
          </div>
        )
      })}
      <select value="" aria-label="Add a question" onChange={(e) => { if (e.target.value) save([...qs, { field: e.target.value }]) }}>
        <option value="">{!cols.length ? 'Choose a table first' : qs.length ? '+ Another question…' : '+ Ask for a field…'}</option>{left.map((c) => <option key={c.title}>{c.title}</option>)}
      </select>
      <small>One window asks everything, and all the answers are saved together in one go. If somebody else has changed one of these fields meanwhile, nothing is saved and the new value is shown.{a.prompt?.field && !qs.length ? ' These take the place of the single value below.' : ''}</small>
    </fieldset>
  )
}
