import { useContext, useEffect, useState } from 'react'
import { getConnections, runRecordAction } from './api'
import type { ConnInfo } from './api'
import { canPress, conditionText, holds, isUpdate, OPS, summary } from './action-core'
import { uid } from './data'
import { askConfirm } from './dialogs'
import { ActionCtx, EditCtx, isEditableType } from './editing'
import { checkN8n, notify, runAction, webhookPath } from './n8n'
import { getColumns } from './nocodb'
import type { ActionButton, Block, BlockConfig, ColumnMeta, NcRecord, PageRole } from './types'

const blankButton = (): ActionButton => ({ id: uid(), label: 'Run automation', webhook: '' })

/** Runtime button: an "update" button changes the record itself; any other POSTs the row to n8n. */
export function ActionBtn(props: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  return isUpdate(props.button) ? <UpdateBtn {...props} /> : <N8nBtn {...props} />
}

/** Changes the record in this app: asks to confirm if needed, the server applies the button's saved changes, the row updates on screen. */
function UpdateBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const ctx = useContext(EditCtx)
  const scope = useContext(ActionCtx)
  const [busy, setBusy] = useState(false)
  if (!canPress(button, ctx.role)) return null // the server refuses anyone else; there is no point showing it
  const fits = holds(button.onlyWhen, row)
  const title = !fits ? `Only works when ${conditionText(button.onlyWhen)}` : ctx.appId == null ? 'Works in the finished app and in Preview' : summary(button)
  return (
    <button
      className="action-btn"
      disabled={busy || disabled || !fits}
      title={title}
      style={button.color ? { background: button.color, borderColor: button.color, color: '#fff' } : undefined}
      onClick={async (e) => {
        e.stopPropagation()
        if (ctx.appId == null || !scope.blockId) { notify('This button changes the record. Use it in the finished app or in Preview.', 'error'); return }
        if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Update' }))) return
        setBusy(true)
        try {
          const cols = await getColumns(block.tableId ?? '', block.connectionId)
          const pk = cols.find((c) => c.pk)?.title
          if (!pk) throw new Error('This table has no primary key, so its records cannot be changed.')
          const key = row[pk]
          const res = await runRecordAction(ctx.appId, scope.blockId, button, key, block.tableId, scope.sourceId ? { id: scope.sourceId } : undefined)
          scope.applyRow?.(key, res.row)
          notify(res.changed ? `${button.label || 'Updated'}: saved.` : 'Nothing to change: the record already has these values.')
        } catch (err) { notify(String((err as Error).message), 'error') }
        setBusy(false)
      }}
    >{busy ? '…' : button.label}</button>
  )
}

/** Runtime n8n button: asks to confirm if needed, POSTs the row to n8n, shows a toast. */
function N8nBtn({ button, block, row, disabled }: { button: ActionButton; block: Block; row: NcRecord; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="action-btn"
      disabled={busy || disabled}
      style={button.color ? { background: button.color, borderColor: button.color, color: '#fff' } : undefined}
      onClick={async (e) => {
        e.stopPropagation()
        if (button.confirm && !(await askConfirm(button.confirm, { ok: button.label || 'Send' }))) return
        setBusy(true)
        try { notify(await runAction(button, block, row)) } catch (err) { notify(String((err as Error).message), 'error') }
        setBusy(false)
      }}
    >{busy ? '…' : button.label}</button>
  )
}

export function Toasts() {
  const [t, setT] = useState<{ message: string; kind: string; id: number }[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { message: string; kind: string }
      const id = Date.now() + Math.random()
      setT((x) => [...x, { ...d, id }])
      setTimeout(() => setT((x) => x.filter((y) => y.id !== id)), 4500)
    }
    window.addEventListener('app-toast', on)
    return () => window.removeEventListener('app-toast', on)
  }, [])
  return <div className="toasts">{t.map((x) => <div key={x.id} className={'toast ' + x.kind}>{x.message}</div>)}</div>
}

/** Pick which n8n instance a button calls (only shown when there is more than one). */
function N8nPicker({ value, onChange }: { value?: string; onChange: (v?: string) => void }) {
  const [list, setList] = useState<ConnInfo[]>([])
  useEffect(() => { getConnections().then((c) => setList(c.filter((x) => x.type === 'n8n'))).catch(() => {}) }, [])
  if (list.length < 2) return null
  const def = list.find((x) => x.isDefault)
  return (
    <label>n8n instance
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Default{def ? ` (${def.name})` : ''}</option>
        {list.filter((x) => !x.isDefault).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </label>
  )
}

/** The value box for one field of an update button, shaped like the field (ticked / choices / today / number / text). */
function ValueBox({ col, value, onChange }: { col?: ColumnMeta; value: string; onChange: (v: string) => void }) {
  const t = col?.uidt
  if (t === 'Checkbox') return <select value={value === 'true' ? 'true' : 'false'} onChange={(e) => onChange(e.target.value)} aria-label="New value"><option value="true">Ticked</option><option value="false">Not ticked</option></select>
  if (t === 'SingleSelect') return <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="New value"><option value="">— empty —</option>{(col?.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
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
  const num = ['Number', 'Decimal', 'Currency', 'Percent', 'Rating', 'Year'].includes(t ?? '')
  return <input type={num ? 'number' : 'text'} value={value} placeholder="New value (empty clears it)" onChange={(e) => onChange(e.target.value)} aria-label="New value" />
}

/** What an "update" button does: the fields it sets, who may press it, when it works. Nothing here needs n8n. */
function UpdateCfg({ a, cols, upd }: { a: ActionButton; cols: ColumnMeta[]; upd: (p: Partial<ActionButton>) => void }) {
  const set = a.set ?? []
  const usable = cols.filter(isEditableType)
  const used = new Set(set.map((x) => x.field))
  const left = usable.filter((c) => !used.has(c.title))
  const roles = a.roles ?? []
  const toggle = (r: PageRole, on: boolean) => upd({ roles: on ? [...roles, r] : roles.filter((x) => x !== r) })
  const when = a.onlyWhen
  const need = !when?.op || (OPS.find((o) => o.op === when.op)?.needsValue ?? true)
  const initial = (c: ColumnMeta) => (c.uidt === 'Checkbox' ? 'true' : c.uidt === 'Date' ? 'today' : '')
  return (
    <div className="stack">
      <small>Pressing this button sets these fields on that record. Nothing else is needed.</small>
      {set.map((x, i) => {
        const col = cols.find((c) => c.title === x.field)
        return (
          <div className="frow" key={x.field}>
            <b className="upd-field">{x.field}{!col && ' (missing)'}</b>
            <ValueBox col={col} value={x.value} onChange={(v) => upd({ set: set.map((y, j) => (j === i ? { ...y, value: v } : y)) })} />
            <button type="button" aria-label={`Stop changing ${x.field}`} onClick={() => upd({ set: set.filter((_, j) => j !== i) })}>✕</button>
          </div>
        )
      })}
      <select value="" aria-label="Add a field to change" onChange={(e) => { const c = usable.find((x) => x.title === e.target.value); if (c) upd({ set: [...set, { field: c.title, value: initial(c) }] }) }}>
        <option value="">{!cols.length ? 'Choose a table first' : left.length ? '+ Field to change…' : 'No more fields'}</option>
        {left.map((c) => <option key={c.title}>{c.title}</option>)}
      </select>
      <fieldset className="fm-fields"><legend>Only when (optional)</legend>
        <div className="frow">
          <select value={when?.field ?? ''} aria-label="Field to check" onChange={(e) => upd({ onlyWhen: e.target.value ? { field: e.target.value, op: when?.op ?? 'is', value: when?.value } : undefined })}>
            <option value="">Always</option>
            {cols.filter((c) => !c.pk).map((c) => <option key={c.title}>{c.title}</option>)}
          </select>
          {when && (
            <select value={when.op} aria-label="Condition" onChange={(e) => upd({ onlyWhen: { ...when, op: e.target.value as NonNullable<ActionButton['onlyWhen']>['op'] } })}>
              {OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
            </select>
          )}
        </div>
        {when && need && <input value={when.value ?? ''} placeholder="Value, e.g. Pending" aria-label="Value to check" onChange={(e) => upd({ onlyWhen: { ...when, value: e.target.value } })} />}
        <small>The button is greyed out on other records, and the server refuses it too.</small>
      </fieldset>
      <div className="stack">
        <small>Who may press it (admins always can)</small>
        <label className="check"><input type="checkbox" checked={roles.includes('supervisor')} onChange={(e) => toggle('supervisor', e.target.checked)} />Supervisors</label>
        <label className="check"><input type="checkbox" checked={roles.includes('floor')} onChange={(e) => toggle('floor', e.target.checked)} />Floor staff</label>
      </div>
      <small>It writes straight to the database (the connection must allow editing, in Settings) and is noted in the activity log and the record’s history. It works even if the field itself is not editable in the table.</small>
    </div>
  )
}

/** The "Buttons" section: buttons that change the record, or send it to an n8n workflow. */
export function ActionsInspector({ block, sample, onChange }: { block: Block; sample?: NcRecord; onChange: (b: Block) => void }) {
  const c = block.config
  const list = c.actions ?? []
  const set = (actions: ActionButton[]) => onChange({ ...block, config: { ...c, actions } as BlockConfig })
  const upd = (i: number, p: Partial<ActionButton>) => set(list.map((a, j) => (j === i ? { ...a, ...p } : a)))
  const [cols, setCols] = useState<ColumnMeta[]>([])
  useEffect(() => {
    setCols([])
    if (block.tableId) getColumns(block.tableId, block.connectionId).then(setCols).catch(() => {})
  }, [block.tableId, block.connectionId])
  const anyN8n = list.some((a) => !isUpdate(a))

  return (
    <details className="sect" open={list.length > 0}>
      <summary>Buttons{list.length ? ` · ${list.length}` : ''}</summary>
      <div className="stack">
        <small>
          A button can <b>change the record</b> (for example set Status to Paid) or <b>send it to an n8n workflow</b>.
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
            <button onClick={() => checkN8n(list.find((a) => !isUpdate(a))?.connectionId).then((m) => notify(m)).catch((e) => notify(String(e.message), 'error'))}>Check n8n connection</button>
          </div>
        )}
        {list.map((a, i) => (
          <div className="actioncfg" key={a.id}>
            <input placeholder={isUpdate(a) ? 'Button label, e.g. Mark as paid' : 'Button label, e.g. Send invoice'} value={a.label} onChange={(e) => upd(i, { label: e.target.value })} />
            {isUpdate(a) ? (
              <UpdateCfg a={a} cols={cols} upd={(p) => upd(i, p)} />
            ) : (
              <>
                <small>In n8n add a <b>Webhook</b> node (method POST), copy its URL and paste it here. Clicking the button sends the row’s data to that workflow.</small>
                <input placeholder="Paste n8n webhook URL" value={a.webhook} onChange={(e) => upd(i, { webhook: e.target.value })} />
                {a.webhook && <small>Will call: {webhookPath(a.webhook)} on your n8n</small>}
                <N8nPicker value={a.connectionId} onChange={(v) => upd(i, { connectionId: v })} />
              </>
            )}
            <div className="row">
              <label className="check"><input type="checkbox" checked={a.inGrid !== false} onChange={(e) => upd(i, { inGrid: e.target.checked })} />On table rows / cards</label>
              <label className="check"><input type="checkbox" checked={a.inRecord !== false} onChange={(e) => upd(i, { inRecord: e.target.checked })} />In record popup</label>
            </div>
            <div className="row">
              <input type="color" value={a.color || '#2563eb'} onChange={(e) => upd(i, { color: e.target.value })} />
              <input placeholder={isUpdate(a) ? 'Ask before changing (optional)' : 'Ask before sending (optional)'} value={a.confirm ?? ''} onChange={(e) => upd(i, { confirm: e.target.value || undefined })} />
            </div>
            <div className="row">
              {!isUpdate(a) && <button disabled={!a.webhook} onClick={() => runAction(a, block, sample ?? { example: true }, true).then((m) => notify('Test sent. ' + m)).catch((e) => notify(String(e.message), 'error'))}>Send test</button>}
              <button onClick={() => set(list.filter((_, j) => j !== i))}>Remove</button>
            </div>
          </div>
        ))}
        <div className="row">
          <button onClick={() => set([...list, { id: uid(), kind: 'update', label: 'Update record', webhook: '', set: [], inGrid: true, inRecord: true }])}>+ Button that changes the record</button>
          <button onClick={() => set([...list, { id: uid(), label: 'Run automation', webhook: '', inGrid: true, inRecord: true }])}>+ n8n button</button>
        </div>
      </div>
    </details>
  )
}

/** Page-level button (a block of its own): move it by dragging, size it with Width, align it inside. */
export function PageButton({ block, getRows, pageName }: { block: Block; getRows: (id: string) => NcRecord[]; pageName: string }) {
  const b = block.config.button
  const [busy, setBusy] = useState(false)
  const justify = block.config.align === 'center' ? 'center' : block.config.align === 'right' ? 'flex-end' : 'flex-start'
  if (!b) return <div className="empty">Set a label and webhook →</div>
  const from = block.config.sendFrom
  return (
    <div style={{ display: 'flex', justifyContent: justify }}>
      <button
        className="action-btn page-btn"
        disabled={busy}
        style={b.color ? { background: b.color, borderColor: b.color, color: '#fff' } : undefined}
        onClick={async (e) => {
          e.stopPropagation()
          if (b.confirm && !(await askConfirm(b.confirm, { ok: b.label || 'Send' }))) return
          setBusy(true)
          try {
            const rows = from ? getRows(from) : undefined
            notify(await runAction(b, block, {}, false, { page: pageName, ...(rows ? { rows } : {}) }))
          } catch (err) { notify(String((err as Error).message), 'error') }
          setBusy(false)
        }}
      >{busy ? '…' : b.label || 'Button'}</button>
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
        <input placeholder="Ask before sending (optional)" value={b.confirm ?? ''} onChange={(e) => setB({ confirm: e.target.value || undefined })} />
      </div>
      <button disabled={!b.webhook} onClick={() => runAction(b, block, {}, true, { page: 'test' }).then((m) => notify('Test sent. ' + m)).catch((e) => notify(String(e.message), 'error'))}>Send test</button>
    </div>
  )
}
