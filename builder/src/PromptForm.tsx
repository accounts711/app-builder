import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { askConfirm } from './dialogs'
import { Field } from './FormBlock'
import type { FormValue } from './form-core'
import { oneTap } from './one-tap'
import { promptAnswer, promptStart } from './prompt-core'
import { offered, promptConfirms, promptProblems, promptsOf, ruleHolds } from './prompts-core'
import { useKeyboardRoom, useOver, useTouch } from './touch'
import type { ActionButton, Block, ButtonPrompt, ColumnMeta, NcRecord } from './types'
import './css/record.css'

interface Ask { button: ActionButton; cols: ColumnMeta[]; row?: NcRecord; count?: number; preset?: Record<string, string>; resolve: (v?: Record<string, string>) => void }
/** The field as the question shows it: with choices of its own it is a list, whatever kind of field it is. */
const asked = (p: ButtonPrompt, cols: ColumnMeta[], row?: NcRecord): ColumnMeta => {
  const col = cols.find((c) => c.title === p.field) ?? { title: p.field, uidt: 'SingleLineText' }, opts = offered(p, row && { value: row[p.field] })
  return p.options?.length ? { ...col, uidt: 'SingleSelect', options: opts.map((o) => o.value) } : col
}

/** One window with all of a button's questions. Nothing is saved from here: it hands back the answers that differ from what the record has. */
function PromptForm({ ask: { button, cols, row, count, preset, resolve }, appId, block, sourceId, done }: { ask: Ask; appId?: number; block: Block; sourceId?: string; done: () => void }) {
  const prompts = promptsOf(button), touch = useTouch(), form = useRef<HTMLFormElement>(null)
  useOver(); useKeyboardRoom(touch)
  useLayoutEffect(() => { oneTap(); return () => { oneTap() } }, [])
  const [start] = useState<Record<string, FormValue>>(() => Object.fromEntries(prompts.map((p) => {
    const col = asked(p, cols, row), v = row?.[p.field]
    if (col.uidt === 'Checkbox') return [p.field, v === true || v === 1 || v === 'true']
    const s = promptStart(col, v)
    return [p.field, col.uidt === 'SingleSelect' ? col.options?.find((o) => o.toLowerCase() === s.trim().toLowerCase()) ?? '' : s]
  })))
  const [values, setValues] = useState<Record<string, FormValue>>(() => ({ ...start, ...preset })), [errs, setErrs] = useState<Record<string, string>>({})
  const answersOf = (v: Record<string, FormValue>) => Object.fromEntries(prompts.filter((p) => v[p.field] !== start[p.field]).map((p) => [p.field, typeof v[p.field] === 'boolean' ? String(v[p.field]) : promptAnswer(asked(p, cols, row), String(v[p.field] ?? '').trim())]))
  const finish = (v?: Record<string, string>) => { done(); resolve(v) }
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('form.dialog:not(.ask-form)')) { e.stopPropagation(); finish() } }
    const over = () => finish()                       // a sensitive page was closed: its questions go with it
    document.addEventListener('keydown', k); window.addEventListener('app-visit-ended', over)
    return () => { document.removeEventListener('keydown', k); window.removeEventListener('app-visit-ended', over) }
  })
  useEffect(() => { if (!touch) form.current?.querySelector<HTMLElement>('input, select, textarea, .dd')?.focus() }, [touch])
  const get = (f: string) => { const a = answersOf(values); return f in a ? a[f] : row?.[f] }
  const save = async () => {
    const answers = answersOf(values), bad = promptProblems(prompts, answers, row ?? {})
    for (const el of form.current?.querySelectorAll<HTMLInputElement>('.fm-field input') ?? []) { const f = el.validity.badInput ? el.closest<HTMLElement>('.fm-field')?.dataset.field : undefined; if (f) bad[f] = `That is not ${el.type === 'number' ? 'a number' : 'a full date'}.` }
    setErrs(bad)
    if (Object.keys(bad).length) { form.current?.querySelector(`[data-field="${CSS.escape(Object.keys(bad)[0])}"]`)?.scrollIntoView({ block: 'center' }); return }
    for (const q of promptConfirms(prompts, answers)) if (!(await askConfirm(q, { title: button.label, ok: 'Yes, go on' }))) return
    finish(answers)
  }
  return createPortal(
    <div className="dialog-bg" onClick={(e) => { e.stopPropagation(); finish() }}>
      <form ref={form} className="dialog ask-form fm" role="dialog" aria-modal="true" aria-label={button.label || 'Questions'} noValidate onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void save() }}>
        <h3>{button.label || 'Update'}{count ? <small> · {count} records</small> : null}</h3>
        <div className="ask-fields">
          {prompts.map((p) => {
            const need = !!p.required || ruleHolds(p.requiredWhen, get)
            return <Field key={p.field} f={{ id: p.field, field: p.field, label: p.label, required: need, scan: p.scan }} col={asked(p, cols, row)} value={values[p.field]} error={errs[p.field]} block={block} appId={appId} sourceId={sourceId}
              onChange={(v) => { setValues((o) => ({ ...o, [p.field]: v })); setErrs({}) }} />
          })}
        </div>
        <div className="dialog-btns"><button type="button" onClick={() => finish()}>Cancel</button><button type="submit" className="primary">Save</button></div>
      </form>
    </div>, document.body)
}

/** `ask` opens the window and resolves with the answers by field (only the changed ones), or undefined when it was cancelled. Draw `window` somewhere. */
export function usePromptForm(at: { appId?: number; block: Block; sourceId?: string }) {
  const [cur, setCur] = useState<Ask>()
  const ask = (button: ActionButton, cols: ColumnMeta[], row?: NcRecord, count?: number, preset?: Record<string, string>) => new Promise<Record<string, string> | undefined>((resolve) => setCur({ button, cols, row, count, preset, resolve }))
  return { ask, window: cur ? <PromptForm key={cur.button.id} ask={cur} {...at} done={() => setCur(undefined)} /> : null }
}
