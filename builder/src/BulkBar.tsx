import { useContext, useRef, useState } from 'react'
import { askForValue } from './Actions'
import { bulkWarning, canPress, holds, inBulkBar } from './action-core'
import { copyRecord, runRecordAction } from './api'
import { askConfirm, askText } from './dialogs'
import { ActionCtx, EditCtx } from './editing'
import { toggled } from './kanban-core'
import { notify, sendEach } from './n8n'
import { stepName } from './action-core'
import { getColumns } from './nocodb'
import { usePromptForm } from './PromptForm'
import { promptsOf, seenOf } from './prompts-core'
import { useTouch } from './touch'
import type { ActionButton, Block, NcRecord } from './types'
import './css/boards.css'
import './css/touch-grid.css'

/** The records a person has ticked, by key. Kept on screen only; it is never saved. */
export function useSelection() {
  const [set, setSet] = useState<Set<unknown>>(() => new Set())
  return {
    set,
    has: (k: unknown) => set.has(k),
    toggle: (k: unknown) => setSet((s) => toggled(s, k)),
    setAll: (keys: unknown[]) => setSet(new Set(keys)),
    clear: () => setSet(new Set()),
  }
}

/** Does this record meet every rule of the button ("only when" and the extra conditions)? The server checks again. */
export const qualifies = (b: ActionButton, row: NcRecord): boolean => holds(b.onlyWhen, row) && (b.conditions ?? []).every((c) => holds(c, row))

/** The tick box in a card's corner. Stops the click so the record does not open. */
export function CardTick({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <label className="card-tick" title="Tick to select this record" draggable={false}
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onDragStart={(e) => { e.preventDefault(); e.stopPropagation() }}>
      <input type="checkbox" checked={on} onChange={onToggle} />
    </label>
  )
}

/** The "select all shown / none" line above a board or table. */
export function BulkHead({ total, picked, onAll, onNone }: { total: number; picked: number; onAll: () => void; onNone: () => void }) {
  const all = total > 0 && picked >= total
  return (
    <div className="bulk-head" onClick={(e) => e.stopPropagation()}>
      <label className="check">
        <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = picked > 0 && !all }} onChange={(e) => (e.target.checked ? onAll() : onNone())} />
        {all ? `All ${total} shown selected` : picked ? `${picked} of ${total} selected` : 'Select all shown'}
      </label>
      {picked > 0 && <button type="button" className="linkbtn" onClick={onNone}>none</button>}
    </div>
  )
}

/**
 * The bar that appears once records are ticked: how many, the block's buttons, and Clear. Pressing a button runs it for every
 * ticked record one after another (records that do not meet the button's rules are skipped and counted). Buttons that duplicate
 * a record are not offered here: each copy needs its own dates and names.
 */
export function BulkBar({ block, rows, selected, keyField, onClear }: {
  block: Block; rows: NcRecord[]; selected: Set<unknown>; keyField: string; onClear: () => void
}) {
  const ctx = useContext(EditCtx)
  const scope = useContext(ActionCtx)
  const [busy, setBusy] = useState<string>()   // id of the button that is running
  const running = useRef(false)                // at once, so a second quick tap does not start it again
  const touch = useTouch()
  const form = usePromptForm({ appId: ctx.appId, block: { ...block, id: scope.blockId ?? block.id }, sourceId: scope.sourceId })
  const picked = rows.filter((r) => selected.has(r[keyField]))
  if (!picked.length) return null
  const buttons = (block.config.actions ?? []).filter((a) => inBulkBar(a) && canPress(a, ctx.role, ctx.user))
  const source = scope.sourceId ? { id: scope.sourceId } : undefined

  const run = async (b: ActionButton) => {
    const changes = b.kind === 'update' || b.kind === 'copy'
    if (changes && (ctx.appId == null || !scope.blockId)) { notify('This button changes records. Use it in the finished app or in Preview.', 'error'); return }
    const fit = picked.filter((r) => qualifies(b, r))
    const skipped = picked.length - fit.length
    if (!fit.length) { notify(`None of the ${picked.length} selected records can take “${b.label}” right now.`, 'error'); return }
    const noun = fit.length === 1 ? 'record' : 'records'
    // Always a warning first: several records change at once (the designer's question, if any, comes first in it)
    const w = bulkWarning(b, fit.length, skipped)
    if (!(await askConfirm(w.message, { title: w.title, ok: w.ok, danger: b.kind === 'update' }))) return
    let input: string | Record<string, string> | undefined
    if (b.kind === 'update' && promptsOf(b).length) {
      input = await form.ask(b, await getColumns(block.tableId ?? '', block.connectionId).catch(() => []), undefined, fit.length)
      if (!input) return
    } else if (b.kind === 'update' && b.prompt?.field) {
      // asked once, and the same answer is written to every record
      const ask = `${b.prompt.label || b.prompt.field} (for ${fit.length} ${noun})`, field = b.prompt.field
      const col = touch ? (await getColumns(block.tableId ?? '', block.connectionId).catch(() => [])).find((c) => c.title === field) : undefined
      input = col ? await askForValue(col, ask, b.label, undefined, true) : await askText(ask, '', { title: b.label })
      if (input === undefined) return
    }
    setBusy(b.id)
    let done = 0, failed = 0, firstError = ''
    const send: NcRecord[] = []   // what the workflow gets, once every record is saved: a workflow that fails holds no save up
    for (const r of fit) {
      const key = r[keyField]
      try {
        if (b.kind === 'update') {
          const res = await runRecordAction(ctx.appId!, scope.blockId!, b, key, block.tableId, source, input, seenOf(b, r)).catch((e: Error & { row?: NcRecord }) => { if (e.row) scope.applyRow?.(key, e.row); throw e })
          scope.applyRow?.(key, res.row)
          if (b.webhook) send.push(res.row)
        } else if (b.kind === 'copy') {
          const res = await copyRecord(ctx.appId!, scope.blockId!, b, key, block.tableId, source)
          scope.addRow?.(res.row)
        } else { send.push(r); continue }
        done++
      } catch (e) { failed++; firstError ||= String((e as Error).message) }
    }
    const changed = b.kind === 'update', step = async (rows: NcRecord[]): Promise<number> => {
      const r = await sendEach(b, block, rows), n = r.left.length, name = stepName(b)
      if (r.why) notify(`${changed ? `Saved, but the next step (${name}) could not be started` : `“${b.label}” did not work`} for ${n || 'the last'} of ${rows.length}: ${r.why}.`, 'error', n ? { label: 'Try again', run: async () => { if (await step(r.left) === n) notify(`${name}: done for ${n}.`) } } : undefined)
      return r.sent
    }
    if (send.length) { const n = await step(send); if (!changed) { done += n; if (n < send.length) { failed += send.length - n; firstError ||= 'see the other message' } } }
    setBusy(undefined)
    const notes = [skipped ? `${skipped} skipped` : '', failed ? `${failed} failed${firstError ? ': ' + firstError : ''}` : ''].filter(Boolean)
    notify(`${b.label}: done for ${done} of ${picked.length}${notes.length ? ` (${notes.join(', ')})` : ''}`, failed ? 'error' : 'ok')
    if (!failed) onClear()
  }

  return (
    <div className="bulkbar" onClick={(e) => e.stopPropagation()}>
      {form.window}
      <b>{picked.length} selected</b>
      {buttons.length
        ? buttons.map((b) => (
          <button key={b.id} className="action-btn" disabled={!!busy} title={b.kind === 'update' || b.kind === 'copy' ? 'Runs for every selected record' : 'Sends every selected record to n8n, one at a time'}
            style={b.color ? { background: b.color, borderColor: b.color, color: '#fff' } : undefined} onClick={() => { if (running.current) return; running.current = true; void run(b).finally(() => { running.current = false }) }}>
            {busy === b.id ? (touch ? <><i className="tg-spin" role="status" aria-label="Working" /> {b.label}</> : '…') : b.label}
          </button>
        ))
        : <small>No buttons to run. Add one under Buttons and tick “When several are ticked”.</small>}
      <button type="button" className="linkbtn" disabled={!!busy} onClick={onClear}>Clear</button>
    </div>
  )
}
