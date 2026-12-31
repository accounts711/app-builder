import { Loading } from './Loading'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent as Press } from 'react'
import { copyRecord, duplicatePlan, duplicateRecord, findConn, getConnections, linkOptions, runRecordAction } from './api'
import type { ConnInfo } from './api'
import { bulkOnly, buttonProblems, canPress, conditionText, holdsAll, inBulkBar, isCopy, isUpdate, OPS, rulesOf, summary, writes } from './action-core'
import { uid } from './data'
import { askChoice, askConfirm, askText } from './dialogs'
import { askDuplicate } from './Duplicate'
import { autoConnect, dateColumns, dayTargets, defaultSetup, guessDays, isDuplicate, linkColumns, moneyFields, nameColumns, setupProblem, sourcesFor, whenOf } from './duplicate-core'
import { ActionCtx, EditCtx, isEditableType } from './editing'
import { checkN8n, nextStep, notify, runAction, webhookPath } from './n8n'
import type { ToastAction } from './n8n'
import { getColumns, listTables } from './nocodb'
import { oneTap, pressDone, recordId, STRAY, strayPress } from './one-tap'
import { notSaved, useSaving } from './saving'
import { runningNow, waitText } from './saving-core'
import { toTimeInput } from './form-core'
import { promptAnswer, promptBox, promptStart } from './prompt-core'
import { usePromptForm } from './PromptForm'
import { InlineButton, PickButton } from './PickButton'
import { btnStyle, shapeCls } from './button-look'
import { PromptsCfg } from './PromptsCfg'
import { askedFields, promptsOf, seenOf } from './prompts-core'
import { buzz, useOver, useTouch } from './touch'
import { isLinkType } from './types'
import type { ActionButton, Block, BlockConfig, ButtonCondition, ColumnMeta, DaysSetup, NcRecord, TableMeta } from './types'
import { saved } from './undo'
import { WhoPicker } from './Who'
import './css/record.css'
import './css/saving.css'
import './css/touch-kanban.css'

const blankButton = (): ActionButton => ({ id: uid(), label: 'Run automation', webhook: '' })

/** Runtime button: "update" changes the record itself, "duplicate" copies it onto days, "copy" makes one new record; any other POSTs the row to n8n. */
export function ActionBtn(props: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  if (isUpdate(props.button) && props.button.look === 'dropdown' && promptsOf(props.button).length) return <PickButton {...props} />
  if (isUpdate(props.button) && props.button.look === 'inline' && promptsOf(props.button).length) return <InlineButton {...props} window={<UpdateBtn {...props} />} />
  return isUpdate(props.button) ? <UpdateBtn {...props} /> : isDuplicate(props.button) ? <DuplicateBtn {...props} /> : isCopy(props.button) ? <CopyBtn {...props} /> : <N8nBtn {...props} />
}

/** Why a button cannot be used right now (or what it does): shown as its tooltip. */
const titleFor = (button: ActionButton, fits: boolean, appId: number | undefined, does: string) =>
  !fits ? `Only works when ${conditionText(rulesOf(button))}` : appId == null ? 'Works in the finished app and in Preview' : does


/**
 * Pressing a button, once. The lock is a ref: a double tap is quicker than the screen, so `disabled` alone lets the second one
 * through. With a finger the button also says what it is doing ("Saving"), then shows a tick; a mouse keeps the plain "…".
 * `work` may switch the busy look on and off itself (not while it waits for an answer) and returns true when there is something to tick.
 * `who`: the record it is on, so the second half of a double press never counts for the record that took its place (one-tap.ts).
 */
function usePress(word: string, who?: string) {
  const touch = useTouch()
  const lock = useRef(false)
  const [look, setLook] = useState<'busy' | 'done'>()
  const press = async (e: Press, work: (busy: (on: boolean) => void) => Promise<boolean | void>) => {
    e.stopPropagation()
    if (lock.current) return
    if (who && strayPress(who, e.detail ? { x: e.clientX, y: e.clientY } : undefined)) { notify(STRAY); return }
    lock.current = true
    const at = oneTap()
    let ok: boolean | void = false
    try { ok = await work((on) => setLook(on ? 'busy' : undefined)) } catch (err) { notify(String((err as Error).message), 'error') }
    if (who) pressDone(who)
    oneTap(at) // the record may have left its place, with the next one's button now under the finger
    if (ok && touch) { setLook('done'); await new Promise((r) => setTimeout(r, 1200)) }
    setLook(undefined)
    lock.current = false
  }
  /** The label is kept (hidden) under the word, so the button stays exactly as wide as it was. */
  const face = (label: string) => !touch ? (look ? '…' : label) : (
    <>
      <span className="btn-label">{label}</span>
      {look && <span className="btn-now">{look === 'busy' ? <><i className="btn-spin" aria-hidden="true" />{word}</> : <><i className="btn-tick" aria-hidden="true">✓</i>Done</>}</span>}
    </>
  )
  return { touch, press, face, busy: !!look, cls: touch && look ? ` is-${look}` : '' }
}

/** The record a button is on, once its list has said what the key is. */
const whoOf = (scope: { keyField?: string }, block: Block, row: NcRecord) => (scope.keyField ? recordId(block.tableId, row[scope.keyField]) : undefined)

type LinkOption = { key: string; title: string }

/** A small window to pick one record of the table a link field points at (searches as you type). */
export function LinkPickDialog({ appId, block, field, sourceId, onPick, onCancel }: {
  appId?: number; block: Block; field: string; sourceId?: string; onPick: (o: LinkOption) => void; onCancel: () => void
}) {
  useOver()
  useLayoutEffect(() => { oneTap(); return () => { oneTap() } }, [])   // a double tap must not press what opens or what lies under it
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState<LinkOption[]>()
  const [more, setMore] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    const t = window.setTimeout(() => {
      linkOptions(appId, block, field, q, sourceId ? { id: sourceId } : undefined)
        .then((r) => { if (on) { setOpts(r.options); setMore(r.more); setErr('') } })
        .catch((e) => { if (on) { setOpts([]); setErr(String((e as Error).message)) } })
    }, 150) // wait for the person to stop typing
    return () => { on = false; window.clearTimeout(t) }
  }, [appId, block, field, sourceId, q])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onCancel])
  return (
    <div className="dialog-bg" onClick={(e) => { e.stopPropagation(); onCancel() }}>
      <div className="dialog linkpick" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <h3>Choose {field}</h3>
        <input autoFocus value={q} placeholder="Search…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <div className="linkpick-list">
          {!opts && !err && <Loading>Loading…</Loading>}
          {err && <small className="hint">{err}</small>}
          {opts?.map((o) => <button type="button" key={o.key} onClick={() => onPick(o)}>{o.title || `Record ${o.key}`}</button>)}
          {opts && !opts.length && !err && <small className="hint">Nothing found.</small>}
          {more && <small className="hint">More records than shown: type to narrow the list.</small>}
        </div>
        <div className="dialog-btns"><button type="button" onClick={onCancel}>Cancel</button></div>
      </div>
    </div>
  )
}

/** Copies the record: opens the calendar, and the server makes one copy per chosen day. */
function DuplicateBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const ctx = useContext(EditCtx)
  const scope = useContext(ActionCtx)
  const b = usePress('Opening', whoOf(scope, block, row))
  if (!canPress(button, ctx.role, ctx.user)) return null // the server refuses anyone else; there is no point showing it
  const fits = holdsAll(button, row)
  const title = titleFor(button, fits, ctx.appId, button.copy?.days ? 'Add extra days for this record' : 'Copy this record to other days')
  return (
    <button
      className={'action-btn' + shapeCls(button) + b.cls}
      disabled={b.busy || disabled || !fits}
      title={title}
      style={btnStyle(button)}
      onClick={(e) => void b.press(e, async (setBusy) => {
        const appId = ctx.appId, blockId = scope.blockId
        if (appId == null || !blockId) { notify('This button copies the record. Use it in the finished app or in Preview.', 'error'); return }
        setBusy(true)
        const cols = await getColumns(block.tableId ?? '', block.connectionId)
        const pk = cols.find((c) => c.pk)?.title
        if (!pk) throw new Error('This table has no primary key, so its records cannot be duplicated.')
        const problem = setupProblem(button.copy, cols)
        if (problem) throw new Error(problem)
        const setup = button.copy!
        const when = whenOf(row[setup.dateField!])
        const key = row[pk]
        const source = scope.sourceId ? { id: scope.sourceId } : undefined
        const plan = await duplicatePlan(appId, blockId, button, key, block.tableId, source) // what to warn about, and where the days go
        askDuplicate({
          name: String(row[setup.nameField!] ?? ''), nameLabel: setup.nameField!, dateLabel: setup.dateField!, day: when?.day, time: when?.time,
          moves: (setup.moveFields ?? []).filter((f) => f !== setup.dateField && f !== setup.nameField),
          plan,
          create: async (copies, choices) => {
            const res = await duplicateRecord(appId, blockId, button, key, copies, choices, block.tableId, source)
            scope.reload?.()
            const n = res.created
            buzz()
            notify(plan.days ? `Added ${n} ${n === 1 ? 'day' : 'days'} to ${plan.days.table}.` : `Created ${n} ${n === 1 ? 'copy' : 'copies'}.`)
          },
        })
      })}
    >{b.face(button.label)}</button>
  )
}

/** Makes one new record from the ticked fields of this one (plus the button's set values). The new record shows up in the list. */
function CopyBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const ctx = useContext(EditCtx)
  const scope = useContext(ActionCtx)
  const b = usePress('Saving', whoOf(scope, block, row))
  if (!canPress(button, ctx.role, ctx.user)) return null
  const fits = holdsAll(button, row)
  const title = titleFor(button, fits, ctx.appId, summary(button))
  return (
    <button
      className={'action-btn' + shapeCls(button) + b.cls}
      disabled={b.busy || disabled || !fits}
      title={title}
      style={btnStyle(button)}
      onClick={(e) => void b.press(e, async (setBusy) => {
        if (ctx.appId == null || !scope.blockId) { notify('This button copies the record. Use it in the finished app or in Preview.', 'error'); return }
        if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Copy' }))) return
        setBusy(true)
        const cols = await getColumns(block.tableId ?? '', block.connectionId)
        const pk = cols.find((c) => c.pk)?.title
        if (!pk) throw new Error('This table has no primary key, so its records cannot be copied.')
        const res = await copyRecord(ctx.appId, scope.blockId, button, row[pk], block.tableId, scope.sourceId ? { id: scope.sourceId } : undefined)
        if (scope.addRow) scope.addRow(res.row); else scope.reload?.()
        notify('Copy made.')
        buzz()
        return true
      })}
    >{b.face(button.label)}</button>
  )
}

/** The question a button asks before it changes something, shaped like the field (not for link fields). Undefined = they cancelled. */
export async function askForValue(col: ColumnMeta | undefined, label: string, title: string, now: unknown, touch: boolean): Promise<string | undefined> {
  const t = col?.uidt
  if (t === 'SingleSelect' && col?.options?.length) {
    const v = await askChoice({ title, message: label, choices: [...col.options.map((o) => ({ label: o, value: o })), { label: 'Cancel', value: '\u0000cancel', cancel: true }], tiles: touch ? { now: String(now ?? '') } : undefined })
    return v === undefined || v === '\u0000cancel' ? undefined : v
  }
  if (t === 'Checkbox') {
    const v = await askChoice({ title, message: label, choices: [{ label: 'Cancel', value: 'cancel', cancel: true }, { label: 'Not ticked', value: 'false' }, { label: 'Ticked', value: 'true', primary: true }], tiles: touch ? { now: [true, 1, '1', 'true'].includes(now as string) ? 'true' : now === undefined ? '' : 'false' } : undefined })
    return v === undefined || v === 'cancel' ? undefined : v
  }
  if (touch) { // the box and keyboard that suit the field
    const v = await askText(label, promptStart(col, now), { title, ok: title || 'OK', box: promptBox(col) })
    return v === undefined ? undefined : promptAnswer(col, v)
  }
  const start = now == null || typeof now === 'object' ? '' : String(now)
  const placeholder = t === 'Date' ? 'YYYY-MM-DD' : t === 'DateTime' ? 'YYYY-MM-DD HH:MM' : t === 'Time' ? '13:00' : undefined
  return askText(label, start, { title, ok: title || 'OK', placeholder })
}

/**
 * Changes the record in this app: asks to confirm if needed, asks for a value if the button wants one, the server applies the
 * button's saved changes, the row updates on screen. Afterwards it can run an n8n workflow with the changed record and move on
 * to the next record.
 */
function UpdateBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const ctx = useContext(EditCtx)
  const scope = useContext(ActionCtx)
  const b = usePress('Saving', whoOf(scope, block, row))
  // What it just did to this record: shown in the button's place, with its Undo, for as long as the button cannot be pressed again.
  const [did, setDid] = useState<{ pk: string; key: unknown; at: number; undo?: () => Promise<void> }>(), width = useRef(0)
  // A link field prompt opens a picker window; this holds the promise waiting for its answer.
  const [linkAsk, setLinkAsk] = useState<{ field: string; resolve: (v?: string) => void }>()
  const form = usePromptForm({ appId: ctx.appId, block: { ...block, id: scope.blockId ?? block.id }, sourceId: scope.sourceId })
  if (!canPress(button, ctx.role, ctx.user)) return null // the server refuses anyone else; there is no point showing it
  const fits = holdsAll(button, row), several = promptsOf(button)
  const title = titleFor(button, fits, ctx.appId, summary(button))

  /** Asks the person for the prompt field's value, shaped like the field. Undefined = they cancelled. */
  const askValue = async (col: ColumnMeta | undefined): Promise<string | undefined> => {
    const p = button.prompt!
    if (isLinkType(col?.uidt)) return new Promise<string | undefined>((resolve) => setLinkAsk({ field: p.field, resolve }))
    return askForValue(col, p.label || `${p.field}?`, button.label, row[p.field], b.touch)
  }

  /** Saves the change, shows it, then starts the workflow. True when all of that went well. */
  const send = async (pk: string, input: string | Record<string, string> | undefined): Promise<boolean> => {
    const key = row[pk]
    let res
    try { res = await runRecordAction(ctx.appId!, scope.blockId!, button, key, block.tableId, scope.sourceId ? { id: scope.sourceId } : undefined, input, seenOf(button, row)) } catch (e) {
      const now = (e as { row?: NcRecord }).row
      if (now) { scope.applyRow?.(key, now, 'Changed by someone else'); throw e }   // somebody else was quicker: nothing was saved, and the record is shown as it is now
      const status = (e as { status?: number }).status
      notSaved(button.label || 'The change', typeof input === 'string' ? input : undefined, e, status === undefined || status >= 500 ? () => send(pk, input) : undefined)
      return false
    }
    const name = button.label || 'Updated'
    scope.applyRow?.(key, res.row, `✓ ${name}`)
    if (res.changed) {
      const undo = saved(`${name}: saved.`, res.undo, (r) => { setDid(undefined); scope.applyRow?.(key, r, 'Undone') })
      if (button.then !== 'next') { setDid({ pk, key, undo, at: Date.now() }); if (undo) window.setTimeout(() => setDid((d) => (d?.undo === undo ? { ...d, undo: undefined } : d)), 110000) }   // (the server keeps an Undo for two minutes)
    } else notify('Nothing to change: the record already has these values.')
    if (button.then === 'next') scope.next?.()   // (not held up by the workflow)
    const ran = !button.webhook || !(res.changed || !several.length) || await nextStep(button, block, res.row, true)
    return res.changed && ran && button.then !== 'next' // (the next record must not show this one's tick)
  }

  if (did && !fits && !b.busy && row[did.pk] === did.key) return (
    // (as wide as the button was, so nothing beside it moves; its Undo is no target for the second half of a double press)
    <span className="act-done" role="status" title={`✓ ${button.label || 'Done'}`} style={{ ['--w' as string]: `${width.current}px` }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <span>✓ {button.label || 'Done'}</span>{did.undo && <button type="button" onClick={() => { if (Date.now() - did.at > 800) void did.undo!() }}>Undo</button>}
    </span>
  )

  return (
    <>
      <button
        className={'action-btn' + shapeCls(button) + b.cls}
        disabled={b.busy || disabled || !fits}
        title={title}
        style={btnStyle(button)}
        onClick={(e) => { width.current = e.currentTarget.offsetWidth; void b.press(e, async (setBusy) => {
          if (ctx.appId == null || !scope.blockId) { notify('This button changes the record. Use it in the finished app or in Preview.', 'error'); return }
          if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Update' }))) return
          setBusy(true)
          const cols = await getColumns(block.tableId ?? '', block.connectionId)
          const pk = cols.find((c) => c.pk)?.title
          if (!pk) throw new Error('This table has no primary key, so its records cannot be changed.')
          let input: string | Record<string, string> | undefined
          if (several.length) {
            setBusy(false)
            input = await form.ask(button, cols, row)
            if (!input) return
            if (!Object.keys(input).length && !button.set?.length) { notify('Nothing to change: the answers are what the record already has.'); return }
            setBusy(true)
          } else if (button.prompt?.field) {
            if (b.touch) setBusy(false) // nothing is being saved while it asks
            input = await askValue(cols.find((c) => c.title === button.prompt!.field))
            if (input === undefined) return
            setBusy(true)
          }
          return send(pk, input)
        }) }}
      >{b.face(button.label)}</button>
      {form.window}
      {linkAsk && (
        <LinkPickDialog appId={ctx.appId} block={{ ...block, id: scope.blockId ?? block.id }} field={linkAsk.field} sourceId={scope.sourceId}
          onPick={(o) => { linkAsk.resolve(o.key); setLinkAsk(undefined) }} onCancel={() => { linkAsk.resolve(undefined); setLinkAsk(undefined) }} />
      )}
    </>
  )
}

/** Runtime n8n button: asks to confirm if needed, POSTs the row to n8n, shows a toast. */
function N8nBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const b = usePress('Sending', whoOf(useContext(ActionCtx), block, row))
  return (
    <button
      className={'action-btn' + shapeCls(button) + b.cls}
      disabled={b.busy || disabled}
      style={btnStyle(button)}
      onClick={(e) => void b.press(e, async (setBusy) => {
        if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Send' }))) return
        setBusy(true)
        if (!(await nextStep(button, block, row, false))) return
        buzz()
        return true
      })}
    >{b.face(button.label)}</button>
  )
}

interface Toast { message: string; kind: string; id: number; action?: ToastAction; about?: string }
export function Toasts() {
  const [t, setT] = useState<Toast[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as Omit<Toast, 'id'>
      const id = Date.now() + Math.random()
      // only the newest change can be undone from here: an older Undo beside it would be easy to press by mistake
      // (something that was not saved, with its "Try again", stays until it is pressed or closed)
      const stays = (y: Omit<Toast, 'id'>) => y.kind === 'error' && !!y.action
      setT((x) => [...x.filter((y) => !(d.action && y.action && !stays(y)) && !(d.about && y.about === d.about)), { ...d, id }])
      if (!stays(d)) setTimeout(() => setT((x) => x.filter((y) => y.id !== id)), d.action ? 6000 : 4500)
    }
    const over = () => setT((x) => x.filter((y) => y.kind === 'error' && !y.action))   // a sensitive page was closed: “Pay is now 33” goes with it
    const newer = (e: Event) => setT((x) => x.filter((y) => !(y.kind === 'error' && y.about === (e as CustomEvent).detail)))   // that value is being saved again: its old "Try again" would write over it
    window.addEventListener('app-toast', on); window.addEventListener('app-visit-ended', over); window.addEventListener('cell-saving', newer)
    return () => { window.removeEventListener('cell-saving', newer); window.removeEventListener('app-toast', on); window.removeEventListener('app-visit-ended', over) }
  }, [])
  // a save that takes long is said in words, with how long it has been going on
  useSaving()
  const [, tick] = useState(0), saving = runningNow(), wait = waitText(saving, Date.now()), busy = saving.length > 0
  useEffect(() => { if (!busy) return; const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t) }, [busy])
  const press = (x: Toast) => { setT((a) => a.filter((y) => y.id !== x.id)); void x.action!.run() } // gone at once, so it is pressed once
  return (
    <div className="toasts" role="status" aria-live="polite">
      {wait && <div className="toast wait"><i className="tg-spin" aria-hidden="true" /><span>{wait}</span></div>}
      {t.map((x) => <div key={x.id} className={'toast ' + x.kind + (x.action ? ' has-do' : '')}><span>{x.message}</span>{x.action && <button type="button" className="toast-do" onClick={() => press(x)}>{x.action.label}</button>}{x.action && x.kind === 'error' && <button type="button" className="toast-x" aria-label="Close this message" onClick={() => setT((a) => a.filter((y) => y.id !== x.id))}>✕</button>}</div>)}
    </div>
  )
}

/** Pick which n8n instance a button calls (only shown when there is more than one). */
export function N8nPicker({ value, onChange }: { value?: string; onChange: (v?: string) => void }) {
  const [list, setList] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then((c) => setList(c.filter((x) => x.type === 'n8n'))).catch(() => {}) }, [])
  if (list.length < 2) return null
  const def = list.find((x) => x.isDefault)
  return (
    <label>n8n instance
      <select value={findConn(list, value)?.id ?? value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Default{def ? ` (${def.name})` : ''}</option>
        {list.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </label>
  )
}

/** The value of a link field in the builder: the chosen record's name and a button to pick another one. */
function LinkValue({ block, field, value, onChange }: { block: Block; field: string; value: string; onChange: (v: string) => void }) {
  const [pick, setPick] = useState(false)
  const [name, setName] = useState<string>()
  return (
    <span className="frow linkval">
      <span className="linkval-name">{value ? (name ?? `Record ${value}`) : <i>empty</i>}</span>
      <button type="button" onClick={() => setPick(true)}>Choose…</button>
      {value && <button type="button" aria-label="Clear" onClick={() => { onChange(''); setName(undefined) }}>✕</button>}
      {pick && <LinkPickDialog block={block} field={field} onPick={(o) => { onChange(o.key); setName(o.title); setPick(false) }} onCancel={() => setPick(false)} />}
    </span>
  )
}

/** The value box for one field of an update button, shaped like the field (ticked / choices / today / now / a linked record / number / text). */
function ValueBox({ col, value, onChange, block }: { col?: ColumnMeta; value: string; onChange: (v: string) => void; block?: Block }) {
  const t = col?.uidt
  if (t === 'Checkbox') return <select value={value === 'true' ? 'true' : 'false'} onChange={(e) => onChange(e.target.value)} aria-label="New value"><option value="true">Ticked</option><option value="false">Not ticked</option></select>
  if (t === 'SingleSelect') return <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="New value"><option value="">— empty —</option>{value && !col?.options?.includes(value) && <option value={value}>{value} (not one of its choices)</option>}{(col?.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
  if (t === 'MultiSelect') {
    const on = value.split(',').map((x) => x.trim()).filter(Boolean), all = [...(col?.options ?? []), ...on.filter((x) => !col?.options?.includes(x))]
    return <span className="stack">{all.map((o) => <label key={o} className="check"><input type="checkbox" checked={on.includes(o)} onChange={(e) => onChange(all.filter((x) => (x === o ? e.target.checked : on.includes(x))).join(','))} />{o}</label>)}</span>
  }
  if (t === 'Date') {
    const today = value.toLowerCase() === 'today'
    return (
      <span className="frow">
        <select value={today ? 'today' : 'date'} onChange={(e) => onChange(e.target.value === 'today' ? 'today' : '')} aria-label="Date">
          <option value="today">Today’s date</option><option value="date">A fixed date</option>
        </select>
        {!today && <input type="date" value={value} onChange={(e) => onChange(e.target.value)} aria-label="New value" />}
      </span>
    )
  }
  if (t === 'DateTime') {
    const now = value.toLowerCase() === 'now'
    return (
      <span className="frow">
        <select value={now ? 'now' : 'fixed'} onChange={(e) => onChange(e.target.value === 'now' ? 'now' : '')} aria-label="Date and time">
          <option value="now">Now (when pressed)</option><option value="fixed">A fixed date and time</option>
        </select>
        {!now && <input type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} aria-label="New value" />}
      </span>
    )
  }
  if (t === 'Time') {
    const now = value.toLowerCase() === 'now'
    return (
      <span className="frow">
        <select value={now ? 'now' : 'fixed'} onChange={(e) => onChange(e.target.value === 'now' ? 'now' : '')} aria-label="Time">
          <option value="now">Now (when pressed)</option><option value="fixed">A fixed time</option>
        </select>
        {!now && <input type="time" value={toTimeInput(value)} onChange={(e) => onChange(e.target.value)} aria-label="New value" />}
      </span>
    )
  }
  if (isLinkType(t) && col && block) return <LinkValue block={block} field={col.title} value={value} onChange={onChange} />
  const num = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(t ?? '')
  return <input type={num ? 'number' : 'text'} value={value} placeholder="New value (empty clears it)" onChange={(e) => onChange(e.target.value)} aria-label="New value" />
}

/** Fields a button may set: everything a person could edit, plus links to other tables. */
const settable = (c: ColumnMeta) => isEditableType(c) || (!c.pk && isLinkType(c.uidt))
/** Fields a copy button can carry over: not the key, not links, pictures or anything the database works out itself. */
const COMPUTED = new Set(['Formula', 'Rollup', 'Lookup', 'CreatedTime', 'LastModifiedTime', 'CreatedBy', 'LastModifiedBy', 'AutoNumber', 'ID', 'QrCode', 'Barcode', 'Button', 'Count', 'Attachment'])
export const copyable = (c: ColumnMeta) => !c.pk && !c.system && !COMPUTED.has(c.uidt) && !isLinkType(c.uidt) && !/^((created|updated)[ _]?(at|by)|nc[ _]?order)$/i.test(c.title)

/** The list of fields a button sets and their values (shared by update and copy buttons). */
export function SetValues({ a, cols, upd, block, intro }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void; block?: Block; intro: string }) {
  const set = a.set ?? []
  const usable = cols.filter(settable)
  const used = new Set([...set.map((x) => x.field), ...askedFields(a)])
  const left = usable.filter((c) => !used.has(c.title))
  const initial = (c: ColumnMeta) => (c.uidt === 'Checkbox' ? 'true' : c.uidt === 'Date' ? 'today' : c.uidt === 'DateTime' || c.uidt === 'Time' ? 'now' : '')
  return (
    <>
      <small>{intro}</small>
      {set.map((x, i) => {
        const col = cols.find((c) => c.title === x.field)
        return (
          <div className="frow" key={x.field}>
            <b className="upd-field">{x.field}{!col && cols.length > 0 && ' (missing)'}</b>
            <ValueBox col={col} value={x.value} block={block} onChange={(v) => upd({ set: set.map((y, j) => (j === i ? { ...y, value: v } : y)) })} />
            <button type="button" aria-label={`Stop changing ${x.field}`} onClick={() => upd({ set: set.filter((_, j) => j !== i) })}>✕</button>
          </div>
        )
      })}
      <select value="" aria-label="Add a field to change" onChange={(e) => { const c = usable.find((x) => x.title === e.target.value); if (c) upd({ set: [...set, { field: c.title, value: initial(c) }] }) }}>
        <option value="">{!cols.length ? 'Choose a table first' : left.length ? '+ Field to change…' : 'No more fields'}</option>
        {left.map((c) => <option key={c.title}>{c.title}</option>)}
      </select>
    </>
  )
}

const ShapePick = ({ value, onChange }: { value: ActionButton['shape']; onChange: (v: ActionButton['shape']) => void }) => (
  <select aria-label="Button style" value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as ActionButton['shape'])}><option value="">Filled</option><option value="outline">Outline</option><option value="pill">Filled, rounded</option><option value="outline-pill">Outline, rounded</option></select>
)

/** What an "update" button does: the fields it sets, a value it asks for, the workflow it runs afterwards, who may press it, when it works. */
function UpdateCfg({ a, cols, upd, block }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void; block: Block }) {
  const usable = cols.filter(settable)
  const setFields = new Set((a.set ?? []).map((x) => x.field))
  const promptable = usable.filter((c) => c.uidt !== 'MultiSelect').filter((c) => !setFields.has(c.title) || c.title === a.prompt?.field)
  return (
    <div className="stack">
      <SetValues a={a} cols={cols} upd={upd} block={block} intro="Pressing this button sets these fields on that record. Nothing else is needed." />

      <PromptsCfg a={a} cols={promptable} upd={upd} />
      {!!a.prompts?.length && <>
        <label>Looks like<select value={a.look ?? ''} onChange={(e) => upd({ look: (e.target.value || undefined) as ActionButton['look'] })}><option value="">A button that opens a window</option><option value="inline">The questions beside the button, no window</option><option value="dropdown">A coloured dropdown that saves straight away</option></select></label>
        {a.look === 'inline' && <small className="hint">Pick an answer, press the button, done. A question with a scan button, a link or a long text still opens the window.</small>}
        {a.look === 'dropdown' && <small className="hint">It shows “{a.prompts[0].field}” as it is now. Choosing another saves at once, with an Undo. The window only opens when that choice needs one of the other answers.</small>}
      </>}
      {!a.prompts?.length && <fieldset className="fm-fields"><legend>Ask for a value when pressed (optional)</legend>
        <select value={a.prompt?.field ?? ''} aria-label="Field to ask for" onChange={(e) => upd({ prompt: e.target.value ? { field: e.target.value, label: a.prompt?.label } : undefined })}>
          <option value="">Don’t ask</option>
          {a.prompt?.field && cols.length > 0 && !promptable.some((c) => c.title === a.prompt!.field) && <option value={a.prompt.field}>{a.prompt.field} (missing)</option>}
          {promptable.map((c) => <option key={c.title}>{c.title}</option>)}
        </select>
        {a.prompt?.field && <input value={a.prompt.label ?? ''} placeholder={`Question shown, e.g. Why is it denied?`} aria-label="Question shown" onChange={(e) => upd({ prompt: { field: a.prompt!.field, label: e.target.value || undefined } })} />}
        <small>A small window asks for it, and the answer is written to that field along with the values above. Handy for a reason or a note.</small>
      </fieldset>}

      <fieldset className="fm-fields"><legend>Then also run an n8n workflow (optional)</legend>
        <input placeholder="Paste n8n webhook URL" value={a.webhook} onChange={(e) => upd({ webhook: e.target.value })} />
        {a.webhook && <small>Will call: {webhookPath(a.webhook)} on your n8n, with the record as it is after the change.</small>}
        <N8nPicker value={a.connectionId} onChange={(v) => upd({ connectionId: v })} />
        <small>For example: set Status to Denied, then email the customer. In n8n add a <b>Webhook</b> node (method POST) and paste its URL here.</small>
      </fieldset>

      <label className="check"><input type="checkbox" checked={a.then === 'next'} onChange={(e) => upd({ then: e.target.checked ? 'next' : undefined })} />Then go to the next record</label>
      <small>In a record popup, moves on to the next record in the list once this one is done (like working through a queue).</small>

      <PressRules a={a} cols={cols} upd={upd} />
      <small>It writes straight to the database (the connection must allow editing, in Settings) and is noted in the activity log and the record’s history. It works even if the field itself is not editable in the table.</small>
    </div>
  )
}

/** One rule: field, how it is compared, and the value. Choosing no field removes it (or means "always", for the first rule). */
function Rule({ cond, cols, first, onChange }: { cond?: ButtonCondition; cols: ColumnMeta[]; first?: boolean; onChange: (c?: ButtonCondition) => void }) {
  const need = !cond?.op || (OPS.find((o) => o.op === cond.op)?.needsValue ?? true)
  return (
    <>
      <div className="frow">
        <select value={cond?.field ?? ''} aria-label="Field to check" onChange={(e) => onChange(e.target.value ? { field: e.target.value, op: cond?.op ?? 'is', value: cond?.value } : undefined)}>
          <option value="">{first ? 'Always' : 'Remove this rule'}</option>
          {cond?.field && cols.length > 0 && !cols.some((c) => c.title === cond.field) && <option value={cond.field}>{cond.field} (missing)</option>}
          {cols.filter((c) => !c.pk).map((c) => <option key={c.title}>{c.title}</option>)}
        </select>
        {cond && (
          <select value={cond.op} aria-label="Condition" onChange={(e) => onChange({ ...cond, op: e.target.value as ButtonCondition['op'] })}>
            {OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
          </select>
        )}
      </div>
      {cond && need && <input value={cond.value ?? ''} placeholder="Value, e.g. Pending" aria-label="Value to check" onChange={(e) => onChange({ ...cond, value: e.target.value })} />}
    </>
  )
}

/** When a button may be used (every rule must hold), and by whom. */
function PressRules({ a, cols, upd }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void }) {
  const when = a.onlyWhen
  const conds = a.conditions ?? []
  return (
    <>
      <fieldset className="fm-fields"><legend>Only when (optional)</legend>
        <Rule cond={when} cols={cols} first onChange={(c) => upd({ onlyWhen: c, ...(c ? {} : { conditions: undefined }) })} />
        {when && conds.map((c, i) => (
          <div className="and-rule" key={i}>
            <small>and</small>
            <Rule cond={c} cols={cols} onChange={(n) => upd({ conditions: n ? conds.map((x, j) => (j === i ? n : x)) : conds.filter((_, j) => j !== i) })} />
          </div>
        ))}
        {when && <button type="button" onClick={() => upd({ conditions: [...conds, { field: cols.find((c) => !c.pk && c.title !== when.field)?.title ?? '', op: 'is', value: '' }] })}>+ Condition (and)</button>}
        <small>{conds.length ? 'Every rule must hold. ' : ''}The button is greyed out on other records, and the server refuses it too.</small>
      </fieldset>
      <div className="stack">
        <small>Who may press it (admins always can)</small>
        <WhoPicker value={a.roles ?? []} onChange={(roles) => upd({ roles })} />
      </div>
    </>
  )
}

/** Settings of a "copy" button: which fields the new record takes from this one, what it starts with, who may press it. */
function CopyCfg({ a, cols, upd, block }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void; block: Block }) {
  const can = cols.filter(copyable)
  const names = can.map((c) => c.title)
  const chosen = a.copyFields ?? []
  return (
    <div className="stack">
      <small>Pressing this button makes <b>one new record</b> in the same table, straight away. Tick the fields it takes from this record (for example the customer’s details); everything else starts empty.</small>
      <fieldset className="fm-fields"><legend>Fields copied over · {chosen.filter((f) => names.includes(f)).length}</legend>
        <div className="pickhead">
          <small>{chosen.filter((f) => names.includes(f)).length} of {names.length}</small>
          <span><button type="button" className="linkbtn" onClick={() => upd({ copyFields: names })}>All</button> · <button type="button" className="linkbtn" onClick={() => upd({ copyFields: [] })}>None</button></span>
        </div>
        {!cols.length && <small className="hint">Choose a table first.</small>}
        {cols.length > 0 && !can.length && <small className="hint">No fields of this table can be copied.</small>}
        {can.map((c) => (
          <label key={c.title} className="check">
            <input type="checkbox" checked={chosen.includes(c.title)} onChange={(e) => upd({ copyFields: e.target.checked ? [...chosen, c.title] : chosen.filter((f) => f !== c.title) })} />
            {c.title}
          </label>
        ))}
      </fieldset>
      <SetValues a={a} cols={cols} upd={upd} block={block} intro="The copy then starts with these values (for example Stage → New), whatever the original has." />
      <PressRules a={a} cols={cols} upd={upd} />
      <small>Pictures, links to other tables and anything the database works out itself are never copied. The connection must allow editing (in Settings), and each new record is noted in the activity log.</small>
    </div>
  )
}

/** Settings of a "duplicate" button: what it makes, which fields are the name, date and money, and (for extra days) the new table. */
function DuplicateCfg({ a, cols, upd, tableId, connectionId }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void; tableId?: string; connectionId?: string }) {
  const s = a.copy ?? {}
  const set = (p: Partial<NonNullable<ActionButton['copy']>>) => upd({ copy: { ...s, ...p } })
  const names = nameColumns(cols), dates = dateColumns(cols)
  const others = dates.filter((c) => c.title !== s.dateField && c.title !== s.nameField)
  const moving = s.moveFields ?? []
  const money = moneyFields(s, cols)
  const moneyChoices = cols.filter((c) => !c.pk && c.title !== s.nameField && c.title !== s.dateField && !moving.includes(c.title))
  const problem = cols.length ? setupProblem(a.copy, cols) : undefined
  const gone = (f: string | undefined, list: ColumnMeta[]) => (f && cols.length && !list.some((c) => c.title === f) ? <option value={f}>{f} (missing)</option> : null)
  const extra = !!s.days
  return (
    <div className="stack">
      <label>What it makes
        <select value={extra ? 'days' : 'copies'} onChange={(e) => set({ days: e.target.value === 'days' ? { connectionId, connect: {} } : undefined })}>
          <option value="copies">Copies of the record, in this table</option>
          <option value="days">Extra days, in a separate table you made</option>
        </select>
      </label>
      <small>{extra
        ? 'For one event that runs over several days. This record stays the main one and keeps the money. Each extra day is a small row in your other table that links back to it.'
        : 'For separate repeat events. The person clicks the days they want, edits the names, and one copy of the record is made for each day.'} They are warned about financial information first.</small>
      <label>Name field {extra ? '(each day starts with this name)' : '(each copy can be renamed)'}
        <select value={s.nameField ?? ''} onChange={(e) => set({ nameField: e.target.value || undefined })}>
          <option value="">{cols.length ? 'Choose a text field' : 'Choose a table first'}</option>
          {gone(s.nameField, names)}
          {names.map((c) => <option key={c.title}>{c.title}</option>)}
        </select>
      </label>
      <label>Date field {extra ? '(the record’s own first day)' : '(picked on the calendar)'}
        <select value={s.dateField ?? ''} onChange={(e) => set({ dateField: e.target.value || undefined, moveFields: moving.filter((f) => f !== e.target.value) })}>
          <option value="">{cols.length ? 'Choose a date field' : 'Choose a table first'}</option>
          {gone(s.dateField, dates)}
          {dates.map((c) => <option key={c.title}>{c.title}</option>)}
        </select>
      </label>
      {cols.length > 0 && dates.length === 0 && <small>This table has no date field, so its records cannot be copied to other days.</small>}
      {others.length > 0 && (
        <fieldset className="fm-fields"><legend>Other dates that move with it</legend>
          {others.map((c) => (
            <label className="check" key={c.title}>
              <input type="checkbox" checked={moving.includes(c.title)} onChange={(e) => set({ moveFields: e.target.checked ? [...moving, c.title] : moving.filter((f) => f !== c.title) })} />
              {c.title}
            </label>
          ))}
          <small>A ticked date moves by the same number of days as the main date. Unticked dates are copied as they are.</small>
        </fieldset>
      )}
      {moneyChoices.length > 0 && (
        <details className="sect" open={s.money === undefined}>
          <summary>Money fields · {money.length}</summary>
          <div className="stack">
            {moneyChoices.map((c) => (
              <label className="check" key={c.title}>
                <input type="checkbox" checked={money.includes(c.title)} onChange={(e) => set({ money: e.target.checked ? [...money, c.title] : money.filter((f) => f !== c.title) })} />
                {c.title}
              </label>
            ))}
            <small>{s.money === undefined ? 'Ticked by guessing from the field names: check them. ' : 'If you add a money field to the table later, tick it here. '}{extra ? 'A ticked field is never copied into the extra days.' : 'A ticked field is left empty on copies unless the person ticks it in the warning.'}</small>
          </div>
        </details>
      )}
      {extra && <DaysCfg days={s.days!} onChange={(days) => set({ days })} cols={cols} money={money} tableId={tableId} connectionId={connectionId} />}
      {problem && <small>{problem}</small>}
      <PressRules a={a} cols={cols} upd={upd} />
      <small>{extra ? '' : 'Every other field is copied from the original. The database gives each copy its own record number and created/updated times. Links that NocoDB keeps to records in other tables are not copied. '}The connection must allow editing (in Settings), and each new row is noted in the activity log.</small>
    </div>
  )
}

/** The separate table of extra days: which table, its link, name and date columns, and which other columns are filled from the record. */
function DaysCfg({ days, onChange, cols, money, tableId, connectionId }: { days: DaysSetup; onChange: (d: DaysSetup) => void; cols: ColumnMeta[]; money: string[]; tableId?: string; connectionId?: string }) {
  const [tables, setTables] = useState<TableMeta[]>([])
  const [dayCols, setDayCols] = useState<ColumnMeta[]>([])
  const [error, setError] = useState('')
  useEffect(() => { listTables(connectionId).then(setTables).catch(() => setTables([])) }, [connectionId])
  useEffect(() => {
    setDayCols([])
    if (days.tableId) getColumns(days.tableId, connectionId).then(setDayCols).catch(() => {})
  }, [days.tableId, connectionId])
  const choose = async (id: string) => {
    setError('')
    const base: DaysSetup = { connectionId, locked: days.locked, tableId: id || undefined, connect: {} }
    if (!id) return onChange(base)
    try {
      const found = await getColumns(id, connectionId)
      const next = { ...base, ...guessDays(found) }
      onChange({ ...next, connect: autoConnect(next, cols, found, money) })
    } catch (e) { setError(String((e as Error).message)) }
  }
  const column = (label: string, key: 'linkField' | 'nameField' | 'dateField', list: ColumnMeta[]) => (
    <label>{label}
      <select value={days[key] ?? ''} onChange={(e) => { const next = { ...days, [key]: e.target.value || undefined }; onChange({ ...next, connect: Object.fromEntries(Object.entries(next.connect ?? {}).filter(([to]) => to !== e.target.value)) }) }}>
        <option value="">Choose a column</option>
        {days[key] && dayCols.length > 0 && !list.some((c) => c.title === days[key]) && <option value={days[key]}>{days[key]} (missing)</option>}
        {list.map((c) => <option key={c.title}>{c.title}</option>)}
      </select>
    </label>
  )
  const targets = dayTargets(days, dayCols)
  const picked = [days.linkField, days.nameField, days.dateField]
  return (
    <fieldset className="fm-fields tall"><legend>The table for the extra days</legend>
      <label>Table
        <select value={days.tableId ?? ''} onChange={(e) => void choose(e.target.value)}>
          <option value="">Choose your new table</option>
          {tables.filter((t) => t.id !== tableId).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </label>
      <small>Make it in your database first: a number column for the link (e.g. “Main event”), a text column for the name, a date column, and anything each day needs (e.g. Attendees). Leave money columns out.</small>
      {error && <small>{error}</small>}
      {days.tableId && dayCols.length > 0 && (
        <>
          {column('Link column (gets this record’s number)', 'linkField', linkColumns(dayCols))}
          {column('Name column', 'nameField', nameColumns(dayCols))}
          {column('Date column', 'dateField', dateColumns(dayCols))}
          {new Set(picked.filter(Boolean)).size < 3 && <small>Choose three different columns before the button can be used.</small>}
          {targets.length > 0 && <small>Other columns: copy a value from the record onto each day, or leave it empty. To show a record’s value live instead of copying it, leave it empty here and tick it under the calendar’s “Details from a main record”.</small>}
          {targets.map((t) => (
            <label key={t.title}>{t.title}
              <select value={days.connect?.[t.title] ?? ''} onChange={(e) => onChange({ ...days, connect: { ...days.connect, [t.title]: e.target.value } })}>
                <option value="">Leave empty</option>
                {sourcesFor(t, cols, money).map((c) => <option key={c.title} value={c.title}>Copy {c.title}</option>)}
              </select>
            </label>
          ))}
          {targets.length > 0 && <label className="check"><input type="checkbox" checked={!days.locked} onChange={(e) => onChange({ ...days, locked: e.target.checked ? undefined : true })} />People can change these connections when they add days</label>}
          <small>To see the days on a calendar, add this table to a calendar block.</small>
        </>
      )}
    </fieldset>
  )
}

type Place = 'both' | 'table' | 'popup' | 'bulk' | 'none'
/**
 * Where a button shows, as one choice. `rows`: the element shows buttons on its table rows or cards (grids and kanbans);
 * elsewhere (calendars, galleries, timelines, record review tables) a button is in the popup, the ticked bar, or nowhere.
 */
function placeOf(a: ActionButton, rows: boolean): Place {
  if (bulkOnly(a)) return 'bulk'
  const g = rows && a.inGrid !== false, r = a.inRecord !== false
  return g && r ? 'both' : g ? 'table' : r ? 'popup' : inBulkBar(a) ? 'bulk' : 'none'
}

const labelHint = (a: ActionButton) => isUpdate(a) ? 'Button label, e.g. Mark as paid' : isDuplicate(a) ? 'Button label, e.g. Duplicate' : isCopy(a) ? 'Button label, e.g. Another piece' : 'Button label, e.g. Send invoice'
const confirmHint = (a: ActionButton) => isUpdate(a) ? 'Ask before changing (optional)' : isCopy(a) ? 'Ask before copying (optional)' : 'Ask before sending (optional)'

/** The "Buttons" section: buttons that change or copy the record, or send it to an n8n workflow. */
export function ActionsInspector({ block, sample, onChange, noBulk }: { block: Block; sample?: NcRecord; onChange: (b: Block) => void; noBulk?: boolean }) {
  const c = block.config
  const list = c.actions ?? []
  const set = (actions: ActionButton[]) => onChange({ ...block, config: { ...c, actions } as BlockConfig })
  const upd = (i: number, p: Partial<ActionButton>) => set(list.map((a, j) => (j === i ? { ...a, ...p } : a)))
  // Grids, kanbans and galleries can tick several records; a button for them turns ticking on.
  // (A record review's table sources look like grids here but cannot tick records: they pass noBulk.)
  const canBulk = !noBulk && (block.type === 'grid' || block.type === 'kanban' || block.type === 'gallery')
  const rows = !noBulk && (block.type === 'grid' || block.type === 'kanban')   // shows buttons on its rows / cards
  /** Where a button shows here; "several ticked" only where people can tick records. */
  const place = (a: ActionButton): Place => { const p = placeOf(a, rows); return p === 'bulk' && (!canBulk || isDuplicate(a)) ? 'none' : p }
  const change = (actions: ActionButton[], p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p, actions } as BlockConfig })
  const setBulk = (i: number, on: boolean) => {
    const next = list.map((a, j) => (j === i ? { ...a, inBulk: on } : a))
    on ? change(next, { bulk: true }) : set(next)
  }
  /** One choice for where a button shows; "several ticked" stays a tick of its own for the other places. */
  const setPlace = (i: number, p: Place) => {
    const a = list[i]
    if (p === 'bulk') return change(list.map((x, j) => (j === i ? { ...x, inGrid: false, inRecord: false, inBulk: true } : x)), { bulk: true })
    const where = { both: { inGrid: true, inRecord: true }, table: { inGrid: true, inRecord: false }, popup: { inGrid: false, inRecord: true }, none: { inGrid: false, inRecord: false } }[p]
    // The bar for ticked records: off for "nowhere" and when leaving "only when ticked"; a button that followed its table
    // place (older buttons) goes with the table choice; one ticked "Also when several…" keeps it.
    const bulk = !canBulk || isDuplicate(a) ? {} : p === 'none' || place(a) === 'bulk' ? { inBulk: false } : a.inBulk === undefined ? { inBulk: where.inGrid } : {}
    upd(i, { ...bulk, ...where })
  }
  const [cols, setCols] = useState<ColumnMeta[]>([])
  useEffect(() => {
    setCols([])
    if (block.tableId) getColumns(block.tableId, block.connectionId).then(setCols).catch(() => {})
  }, [block.tableId, block.connectionId])
  const callsN8n = (a: ActionButton) => !writes(a) || (isUpdate(a) && !!a.webhook)
  const anyN8n = list.some(callsN8n)
  // The copy button starts with the plain fields ticked, so "another piece for this customer" works at once.
  const newCopy = (): ActionButton => ({ id: uid(), kind: 'copy', label: 'Copy record', webhook: '', copyFields: cols.filter(copyable).map((x) => x.title), set: [], inGrid: true, inRecord: true })

  return (
    <details className="sect" open={list.length > 0}>
      <summary>Buttons{list.length ? ` · ${list.length}` : ''}</summary>
      <div className="stack">
        <small>
          A button can <b>change the record</b> (for example set Status to Paid, then run a workflow), <b>copy it</b> into a new record, <b>duplicate it</b> onto other days, or <b>send it to an n8n workflow</b>.
          {block.type === 'calendar' ? ' These appear in the popup when someone clicks an entry of this table.' : ''}
        </small>
        {block.type === 'grid' && (
          <label>Actions column position
            <select value={c.actionsPos ?? 'last'} onChange={(e) => onChange({ ...block, config: { ...c, actionsPos: e.target.value as 'first' | 'last' } as BlockConfig })}>
              <option value="last">Last column</option><option value="first">First column</option>
            </select>
          </label>
        )}
        {anyN8n && (
          <div className="row">
            <button onClick={() => checkN8n(list.find(callsN8n)?.connectionId).then((m) => notify(m)).catch((e) => notify(String(e.message), 'error'))}>Check n8n connection</button>
          </div>
        )}
        {list.map((a, i) => (
          <div className="actioncfg" key={a.id}>
            <input placeholder={labelHint(a)} value={a.label} onChange={(e) => upd(i, { label: e.target.value })} />
            {buttonProblems(a, cols).map((p) => <div key={p} className="probe bad">{p}</div>)}
            {isUpdate(a) ? (
              <UpdateCfg a={a} cols={cols} upd={(p) => upd(i, p)} block={block} />
            ) : isDuplicate(a) ? (
              <DuplicateCfg a={a} cols={cols} upd={(p) => upd(i, p)} tableId={block.tableId} connectionId={block.connectionId} />
            ) : isCopy(a) ? (
              <CopyCfg a={a} cols={cols} upd={(p) => upd(i, p)} block={block} />
            ) : (
              <>
                <small>In n8n add a <b>Webhook</b> node (method POST), copy its URL and paste it here. Clicking the button sends the row’s data to that workflow.</small>
                <input placeholder="Paste n8n webhook URL" value={a.webhook} onChange={(e) => upd(i, { webhook: e.target.value })} />
                {a.webhook && <small>Will call: {webhookPath(a.webhook)} on your n8n</small>}
                <N8nPicker value={a.connectionId} onChange={(v) => upd(i, { connectionId: v })} />
              </>
            )}
            <div className="btn-where">
              <label>Shows
                <select value={place(a)} onChange={(e) => setPlace(i, e.target.value as Place)}>
                  {rows && <option value="both">Table and pop-out</option>}
                  {rows && <option value="table">Table only</option>}
                  <option value="popup">{rows ? 'Pop-out only' : 'In the pop-out'}</option>
                  {canBulk && !isDuplicate(a) && <option value="bulk">Only when several are ticked</option>}
                  <option value="none">Nowhere (hidden)</option>
                </select>
              </label>
              {canBulk && !isDuplicate(a) && place(a) !== 'bulk' && place(a) !== 'none' && (
                <label className="check"><input type="checkbox" checked={inBulkBar(a)} onChange={(e) => setBulk(i, e.target.checked)} />Also when several records are ticked</label>
              )}
              {canBulk && !isDuplicate(a) && inBulkBar(a) && (
                <small className="hint">{bulkOnly(a) ? 'Only in the bar that appears once people tick several records. ' : ''}Before it runs for the ticked records, a warning shows what will change and how many records, and people must confirm.</small>
              )}
              {place(a) === 'none' && <small className="hint">Not shown anywhere: choose where it shows.</small>}
            </div>
            <div className="row">
              <input type="color" value={a.color || '#2563eb'} onChange={(e) => upd(i, { color: e.target.value })} />
              {a.look !== 'dropdown' && <ShapePick value={a.shape} onChange={(shape) => upd(i, { shape })} />}
              {!isDuplicate(a) && <input placeholder={confirmHint(a)} value={a.confirm ?? ''} onChange={(e) => upd(i, { confirm: e.target.value || undefined })} />}
            </div>
            <div className="row">
              {callsN8n(a) && <button disabled={!a.webhook} onClick={() => runAction(a, block, sample ?? { example: true }, true).then((m) => notify('Test sent. ' + m)).catch((e) => notify(String(e.message), 'error'))}>Send test</button>}
              <button onClick={() => set(list.filter((_, j) => j !== i))}>Remove</button>
            </div>
          </div>
        ))}
        <div className="addbtns">
          <button onClick={() => set([...list, { id: uid(), kind: 'update', label: 'Update record', webhook: '', set: [], inGrid: true, inRecord: true }])}>+ Changes the record</button>
          <button onClick={() => set([...list, newCopy()])}>+ Copies the record</button>
          <button onClick={() => set([...list, { id: uid(), kind: 'duplicate', label: 'Duplicate', webhook: '', copy: defaultSetup(cols), inGrid: true, inRecord: true }])}>+ Duplicates the record</button>
          <button onClick={() => set([...list, { id: uid(), label: 'Run automation', webhook: '', inGrid: true, inRecord: true }])}>+ Sends to n8n</button>
          {canBulk && (
            <button className="bulkadd" title="A button that only appears once people tick several records, and warns before changing them"
              onClick={() => change([...list, { id: uid(), kind: 'update', label: 'Change selected', webhook: '', set: [], inGrid: false, inRecord: false, inBulk: true }], { bulk: true })}>
              + Changes several ticked records at once
            </button>
          )}
        </div>
        {canBulk && !c.bulk && list.some((a) => a.inBulk === true) && (
          <small className="hint">People cannot tick records yet, so buttons for ticked records do not show. <button type="button" className="linkbtn" onClick={() => change(list, { bulk: true })}>Let people tick several records</button></small>
        )}
      </div>
    </details>
  )
}

/** Page-level button (a block of its own): move it by dragging, size it with Width, align it inside. */
export function PageButton({ block, getRows, pageName }: { block: Block; getRows: (id: string) => NcRecord[] | null; pageName: string }) {
  const b = block.config.button
  const p = usePress('Sending')
  const justify = block.config.align === 'center' ? 'center' : block.config.align === 'right' ? 'flex-end' : 'flex-start'
  if (!b) return <div className="empty">Set a label and webhook →</div>
  const from = block.config.sendFrom
  return (
    <div className="pb-wrap" style={{ display: 'flex', justifyContent: justify }}>
      <button
        className={'action-btn page-btn' + shapeCls(b) + p.cls}
        disabled={p.busy}
        style={btnStyle(b)}
        onClick={(e) => void p.press(e, async (setBusy) => {
          if (b.confirm && !(await askConfirm(b.confirm, { ok: b.label || 'Send' }))) return
          setBusy(true)
          const rows = from ? getRows(from) : undefined
          if (rows === null) throw new Error('Nothing was sent: the list this button sends has not loaded the chosen dates yet. Try again when it has.')
          if (!(await nextStep(b, block, {}, false, { page: pageName, ...(rows ? { rows } : {}) }))) return
          buzz()
          return true
        })}
      >{p.face(b.label || 'Button')}</button>
    </div>
  )
}

export function ButtonInspector({ block, siblings, onChange }: { block: Block; siblings: Block[]; onChange: (b: Block) => void }) {
  const c = block.config
  const b = c.button ?? blankButton()
  const setB = (p: Partial<ActionButton>) => onChange({ ...block, config: { ...c, button: { ...b, ...p } } as BlockConfig })
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } as BlockConfig })
  const sources = siblings.filter((x) => x.id !== block.id && x.tableId)
  return (
    <div className="stack">
      <small>Drag the block by its header to move the button anywhere on the page. Use Width and Align to size it.</small>
      <label>Button label<input value={b.label} onChange={(e) => setB({ label: e.target.value })} /></label>
      <label>n8n webhook URL<input placeholder="Paste n8n webhook URL" value={b.webhook} onChange={(e) => setB({ webhook: e.target.value })} /></label>
      {b.webhook && <small>Will call: {webhookPath(b.webhook)} on your n8n</small>}
      <N8nPicker value={b.connectionId} onChange={(v) => setB({ connectionId: v })} />
      <label>Align
        <select value={c.align ?? 'left'} onChange={(e) => setC({ align: e.target.value as BlockConfig['align'] })}>
          <option>left</option><option>center</option><option>right</option>
        </select>
      </label>
      <label>Send rows from
        <select value={c.sendFrom ?? ''} onChange={(e) => setC({ sendFrom: e.target.value || undefined })}>
          <option value="">Nothing (just trigger)</option>
          {sources.map((x) => <option key={x.id} value={x.id}>{x.title} (rows currently shown)</option>)}
        </select>
      </label>
      <div className="row">
        <input type="color" value={b.color || '#2563eb'} onChange={(e) => setB({ color: e.target.value })} />
        <ShapePick value={b.shape} onChange={(shape) => setB({ shape })} />
        <input placeholder="Ask before sending (optional)" value={b.confirm ?? ''} onChange={(e) => setB({ confirm: e.target.value || undefined })} />
      </div>
      <button disabled={!b.webhook} onClick={() => runAction(b, block, {}, true, { page: 'test' }).then((m) => notify('Test sent. ' + m)).catch((e) => notify(String(e.message), 'error'))}>Send test</button>
    </div>
  )
}
