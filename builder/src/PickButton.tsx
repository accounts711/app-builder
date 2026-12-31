// An "Update the record" button drawn as a coloured dropdown: it shows what the field is now, and a choice is saved straight away
// with an Undo. The same button, rules and server check as one that asks in a window; that window still opens when the choice
// needs another answer too (a box, say).
import { useContext, useEffect, useRef, useState } from 'react'
import { runRecordAction } from './api'
import { canPress, conditionText, holdsAll, rulesOf } from './action-core'
import { cellText } from './data'
import { askConfirm } from './dialogs'
import { Dropdown } from './Dropdown'
import { ActionCtx, EditCtx } from './editing'
import { nextStep, notify } from './n8n'
import { pressDone, recordId, STRAY, strayPress } from './one-tap'
import { notSaved } from './saving'
import { btnStyle, shapeCls } from './button-look'
import { getColumns } from './nocodb'
import { usePromptForm } from './PromptForm'
import { offered, promptConfirms, promptProblems, promptsOf, ruleHolds, seenOf } from './prompts-core'
import { soft, solid } from './select-colors'
import type { ActionButton, Block, ColumnMeta, NcRecord } from './types'
import { saved } from './undo'
import './css/lists.css'

/** Saving a button's answers for one record: the record on screen, the Undo and the workflow afterwards. It says what went wrong by throwing. */
function useSaving(button: ActionButton, block: Block, row: NcRecord) {
  const ctx = useContext(EditCtx), scope = useContext(ActionCtx)
  const [cols, setCols] = useState<ColumnMeta[]>([]), [busy, setBusy] = useState(false), lock = useRef(false)
  useEffect(() => { let on = true; getColumns(block.tableId ?? '', block.connectionId).then((c) => on && setCols(c), () => {}); return () => { on = false } }, [block.tableId, block.connectionId])
  const save = async (answers: Record<string, string>, said: string): Promise<boolean> => {
    setBusy(true)
    try {
      const pk = cols.find((c) => c.pk)?.title
      if (!pk) throw new Error('This table has no primary key, so its records cannot be changed.')
      const key = row[pk]
      const res = await runRecordAction(ctx.appId!, scope.blockId!, button, key, block.tableId, scope.sourceId ? { id: scope.sourceId } : undefined, answers, seenOf(button, row))
        // somebody else was quicker: nothing was saved, and the record is shown as it is now
        .catch((e: Error & { row?: NcRecord }) => { if (e.row) { scope.applyRow?.(key, e.row, 'Changed by someone else'); throw e } notSaved(said, undefined, e, () => save(answers, said)) })
      if (!res) return false
      scope.applyRow?.(key, res.row, said)
      pressDone(recordId(block.tableId, key))
      if (res.changed) saved(`Saved: ${said}.`, res.undo, (r) => scope.applyRow?.(key, r))
      if (button.webhook && res.changed) await nextStep(button, block, res.row, true)   // (the record is saved either way; it says so when this does not work)
      return true
    } finally { setBusy(false) }
  }
  return { cols, busy, lock, save }
}

const dot = (c?: string) => solid(c)?.bg

export function PickButton({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const ctx = useContext(EditCtx), scope = useContext(ActionCtx), { cols, busy, lock, save } = useSaving(button, block, row)
  const form = usePromptForm({ appId: ctx.appId, block: { ...block, id: scope.blockId ?? block.id }, sourceId: scope.sourceId })
  const prompts = promptsOf(button), first = prompts[0], now = cellText(row[first.field]).trim(), col = cols.find((c) => c.title === first.field)
  const [going, setGoing] = useState<string>()   // the choice being saved: shown at once
  const same = (a: string) => a.trim().toLowerCase() === now.toLowerCase()
  const own = offered(first), here = own.find((o) => same(o.value)), choices = (own.length ? offered(first, { value: row[first.field] }) : (col?.options ?? []).map((value) => ({ value, label: undefined }))).filter((o) => !same(o.value))
  const paint = soft(here?.color ?? col?.colors?.[now], true), shown = here?.label || now || 'Choose…'
  const look = paint ? { background: paint.bg, color: paint.fg } : undefined
  if (!canPress(button, ctx.role, ctx.user)) return <span className="pick plain" style={look}>{shown}</span>   // they may see it, not change it
  const fits = holdsAll(button, row)

  const choose = async (value: string) => {
    if (lock.current || !value) return
    if (ctx.appId == null || !scope.blockId) { notify('This button changes the record. Use it in the finished app or in Preview.', 'error'); return }
    lock.current = true
    try {
      if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Update' }))) return
      let answers: Record<string, string> | undefined = { [first.field]: value }
      if (Object.keys(promptProblems(prompts, answers, row)).length) {
        answers = await form.ask(button, cols, row, undefined, answers)   // (asks its own "are you sure")
        if (!answers || !Object.keys(answers).length) return
      } else for (const q of promptConfirms(prompts, answers)) if (!(await askConfirm(q, { title: button.label, ok: 'Yes, change it' }))) return
      const to = answers[first.field] ?? value
      const said = own.find((o) => o.value === to)?.label || to
      setGoing(said)
      await save(answers, said)
    } catch (e) { notify(String((e as Error).message), 'error') } finally { setGoing(undefined); lock.current = false }
  }
  return (
    <span className={'pick-wrap' + (busy ? ' is-saving' : '')} aria-busy={busy || undefined} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <Dropdown className="pick" style={look} value="" label={button.label || first.label || first.field} disabled={disabled || busy || !fits || !cols.length}
        title={fits ? undefined : `Only works when ${conditionText(rulesOf(button))}`} onPick={(v) => void choose(v)}
        options={[{ value: '', label: busy ? going ?? 'Saving…' : shown, color: dot(here?.color ?? col?.colors?.[now]) }, ...choices.map((o) => ({ value: o.value, label: o.label || o.value, color: dot(own.find((x) => x.value === o.value)?.color ?? col?.colors?.[o.value]) }))]} />
      {form.window}
    </span>
  )
}

/** Kinds of field that fit in a small box beside a button. */
const BOX: Record<string, string> = { SingleLineText: 'text', Email: 'email', PhoneNumber: 'tel', URL: 'url', Number: 'number', Decimal: 'number', Date: 'date' }
/**
 * The same button with its questions standing beside it ("Pick a box" [In its box]): one choice and one press, no window. It can be
 * pressed once every answer it needs is there. A question that needs more room (a scan, a link, a long text) keeps the window.
 */
export function InlineButton({ button, block, row, disabled, window: otherwise }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean; window: React.ReactNode }) {
  const ctx = useContext(EditCtx), scope = useContext(ActionCtx), { cols, busy, lock, save } = useSaving(button, block, row)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const asks = promptsOf(button).map((p) => {
    const col = cols.find((c) => c.title === p.field), own = offered(p, { value: row[p.field] })
    const list = p.options?.length ? own.map((o) => ({ value: o.value, label: o.label || o.value })) : col?.uidt === 'SingleSelect' ? (col.options ?? []).map((o) => ({ value: o, label: o })) : undefined
    return { p, list, box: BOX[col?.uidt ?? ''], now: cellText(row[p.field]).trim() }
  })
  if (!canPress(button, ctx.role, ctx.user)) return null
  if (!cols.length) return <button type="button" className={'action-btn' + shapeCls(button)} style={btnStyle(button)} disabled>{button.label}</button>
  if (asks.some((a) => a.p.scan || !(a.list || a.box))) return <>{otherwise}</>
  const answers = Object.fromEntries(asks.filter((a) => typed[a.p.field] !== undefined && typed[a.p.field] !== a.now).map((a) => [a.p.field, typed[a.p.field]]))
  // the button's own values count too: "In Storage" is what makes the box needed
  const after: NcRecord = { ...row, ...Object.fromEntries((button.set ?? []).map((x) => [x.field, x.value])) }, get = (f: string) => (f in answers ? answers[f] : after[f])
  const wrong = Object.values(promptProblems(promptsOf(button), answers, after))[0], fits = holdsAll(button, row), nothing = !button.set?.length && !Object.keys(answers).length
  const press = async (at?: { x: number; y: number }) => {
    if (lock.current) return
    if (scope.keyField && strayPress(recordId(block.tableId, row[scope.keyField]), at)) { notify(STRAY); return }
    if (ctx.appId == null || !scope.blockId) { notify('This button changes the record. Use it in the finished app or in Preview.', 'error'); return }
    lock.current = true
    try {
      if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Update' }))) return
      for (const q of promptConfirms(promptsOf(button), answers)) if (!(await askConfirm(q, { title: button.label, ok: 'Yes, change it' }))) return
      if (await save(answers, button.label || 'done')) setTyped({})   // (not saved: the answers stay)
    } catch (e) { notify(String((e as Error).message), 'error') } finally { lock.current = false }
  }
  return (
    <span className="ask-inline" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {asks.map(({ p, list, box, now }) => {
        const label = p.label || p.field, v = typed[p.field] ?? now, on = (e: { target: { value: string } }) => setTyped((t) => ({ ...t, [p.field]: e.target.value })), need = !!p.required || ruleHolds(p.requiredWhen, get)
        const known = list?.find((o) => o.value.toLowerCase() === v.toLowerCase())
        return list ? (
          <Dropdown key={p.field} label={label} required={need} disabled={busy || disabled || !fits} value={known?.value ?? ''} onPick={(value) => on({ target: { value } })} options={[{ value: '', label }, ...list]} />
        ) : <input key={p.field} type={box} aria-label={label} aria-required={need} placeholder={label} disabled={busy || disabled || !fits} value={v} onChange={on} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !wrong && !nothing) void press() }} />
      })}
      <button type="button" className={'action-btn' + shapeCls(button)} style={btnStyle(button)} disabled={busy || disabled || !fits || !!wrong || nothing} title={!fits ? `Only works when ${conditionText(rulesOf(button))}` : wrong} onClick={(e) => void press(e.detail ? { x: e.clientX, y: e.clientY } : undefined)}>{busy ? 'Saving…' : button.label}</button>
    </span>
  )
}
