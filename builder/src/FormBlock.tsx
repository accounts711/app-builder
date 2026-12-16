import { useContext, useEffect, useId, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { createRecord, uploadAttachments } from './api'
import { allows } from './access-core'
import { EditCtx } from './editing'
import { canScan, initialValues, labelOf, missingFields, pendingUploads, stepOf, validate, valuesToSend, widgetOf } from './form-core'
import type { FormValue } from './form-core'
import { LinkPicker } from './LinkPicker'
import { getColumns } from './nocodb'
import { ScanButton } from './Scan'
import type { Block, ColumnMeta, FormField } from './types'
import { Upload } from './Upload'
import './css/forms.css'

type Values = Record<string, FormValue>

function Field({ f, col, value, error, block, appId, busy, onChange }: {
  f: FormField; col: ColumnMeta; value: FormValue | undefined; error?: string; block: Block; appId?: number; busy?: boolean; onChange: (v: FormValue) => void
}) {
  const id = useId()
  const w = widgetOf(col)
  const common = { id, 'aria-invalid': !!error, 'aria-describedby': error ? id + '-e' : f.help ? id + '-h' : undefined }
  const text = typeof value === 'string' ? value : ''
  const files = Array.isArray(value) ? (value as File[]) : []
  const wide = f.span === 2 || w === 'longtext' || w === 'files'
  let input
  if (w === 'checkbox') {
    input = <label className="fm-check"><input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {f.placeholder || 'Yes'}</label>
  } else if (w === 'select') {
    input = (
      <select {...common} value={text} onChange={(e) => onChange(e.target.value)}>
        <option value="">{f.placeholder || 'Choose…'}</option>
        {(col.options ?? []).map((o) => <option key={o}>{o}</option>)}
      </select>
    )
  } else if (w === 'longtext') {
    input = <textarea {...common} rows={4} value={text} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />
  } else if (w === 'files') {
    input = <Upload files={files} onFiles={(fs) => onChange(fs)} camera={f.camera} disabled={busy}
      note={appId === undefined ? 'Pictures are uploaded in the finished app and in Preview.' : undefined} />
  } else if (w === 'link') {
    input = <LinkPicker id={id} block={block} field={f.field} value={text} appId={appId} placeholder={f.placeholder} invalid={!!error} disabled={busy} onChange={(k) => onChange(k ?? '')} />
  } else {
    const box = <input {...common} type={w === 'number' ? 'number' : w === 'date' ? 'date' : w === 'datetime' ? 'datetime-local' : w} step={w === 'number' ? stepOf(col) : undefined} value={text} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />
    // a scan button beside the box puts the barcode / QR code it reads into the field
    input = f.scan && canScan(w) ? <div className="scan-row">{box}<ScanButton disabled={busy} onResult={(t) => onChange(t.trim())} /></div> : box
  }
  const label = <>{labelOf(f)}{f.required && <b aria-hidden="true"> *</b>}</>
  return (
    <div className={'fm-field' + (error ? ' bad' : '')} style={wide ? { gridColumn: '1 / -1' } : undefined}>
      {w === 'checkbox' || w === 'files' ? <span className="fm-label">{label}</span> : <label htmlFor={id} className="fm-label">{label}</label>}
      {input}
      {f.help && !error && <small id={id + '-h'} className="fm-help">{f.help}</small>}
      {error && <small id={id + '-e'} className="fm-err" role="alert">{error}</small>}
    </div>
  )
}

/** A form that adds records to a table. The server decides who may use it and what it may write. */
export function FormBlock({ block }: { block: Block }) {
  const cfg = block.config.form
  const ctx = useContext(EditCtx)
  const [cols, setCols] = useState<ColumnMeta[]>([])
  const [loadErr, setLoadErr] = useState('')
  const [values, setValues] = useState<Values>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'' | 'upload' | 'save'>('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()

  useEffect(() => {
    setCols([]); setLoadErr('')
    if (!block.tableId) return
    getColumns(block.tableId, block.connectionId).then(setCols).catch((e) => setLoadErr(String(e.message ?? e)))
  }, [block.tableId, block.connectionId])

  // Start again (from the defaults) when the table or the list of fields changes.
  const shape = JSON.stringify((cfg?.fields ?? []).map((f) => [f.field, f.default, f.hidden]))
  useEffect(() => { setValues(initialValues(cfg, cols)); setErrors({}) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cols, shape])

  const shown = useMemo(() => (cfg?.fields ?? []).filter((f) => !f.hidden && cols.some((c) => c.title === f.field)), [cfg?.fields, cols])
  const missing = missingFields(cfg, cols)
  const canUse = ctx.appId != null && !!ctx.role && (ctx.role === 'editor' || ((ctx.role === 'supervisor' || ctx.role === 'floor') && allows(cfg?.roles, ctx.role, ctx.user)))

  if (!block.tableId) return <div className="empty">Pick a table in the inspector →</div>
  if (loadErr) return <div className="empty err">{loadErr}</div>
  if (!cfg?.fields.length) return <div className="empty">Add the fields people should fill in, in the inspector →</div>

  const set = (field: string, v: FormValue) => { setValues((o) => ({ ...o, [field]: v })); setMsg(undefined); setErrors((e) => { if (!e[field]) return e; const n = { ...e }; delete n[field]; return n }) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const errs = validate(cfg, cols, values)
    setErrors(errs)
    if (Object.keys(errs).length) { setMsg({ ok: false, text: 'Please fix the highlighted fields.' }); return }
    if (!canUse || ctx.appId == null) { setMsg({ ok: false, text: 'This form can only be used in the finished app or Preview.' }); return }
    setMsg(undefined)
    try {
      // pictures go up first; the record then names the uploads
      const uploads: Record<string, string> = {}
      const pending = pendingUploads(cfg, cols, values)
      if (pending.length) {
        setBusy('upload')
        for (const p of pending) uploads[p.field] = (await uploadAttachments(ctx.appId, block, p.field, p.files as File[])).upload
      }
      setBusy('save')
      await createRecord(ctx.appId, block, valuesToSend(cfg, cols, values, uploads))
      setMsg({ ok: true, text: cfg.successMessage?.trim() || 'Saved.' })
      setValues(initialValues(cfg, cols))
      setErrors({})
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message || 'Could not save.' })
    } finally { setBusy('') }
  }

  return (
    <form className="fm" onSubmit={submit} noValidate onClick={(e) => e.stopPropagation()}>
      {cfg.intro?.trim() && <p className="fm-intro">{cfg.intro}</p>}
      {missing.length > 0 && <div className="ss-warn" role="status">These fields are not in the table any more: {missing.join(', ')}.</div>}
      <div className="fm-grid" style={{ gridTemplateColumns: `repeat(${cfg.columns === 2 ? 2 : 1}, minmax(0, 1fr))` }}>
        {shown.map((f) => <Field key={f.id} f={f} col={cols.find((c) => c.title === f.field)!} value={values[f.field]} error={errors[f.field]} block={block} appId={ctx.appId} busy={!!busy} onChange={(v) => set(f.field, v)} />)}
      </div>
      {msg && <div className={'fm-msg ' + (msg.ok ? 'ok' : 'err')} role={msg.ok ? 'status' : 'alert'}>{msg.ok ? '✓ ' : ''}{msg.text}</div>}
      <div className="fm-actions">
        <button type="submit" className="primary" disabled={!!busy || !canUse}>{busy === 'upload' ? 'Uploading pictures…' : busy ? 'Saving…' : cfg.submitLabel?.trim() || 'Add record'}</button>
        {!canUse && <small className="hint">{ctx.appId == null ? 'Preview: forms can be submitted in the finished app and in Preview.' : 'You do not have permission to add records here.'}</small>}
      </div>
    </form>
  )
}
