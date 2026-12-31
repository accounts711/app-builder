import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, KeyboardEvent } from 'react'
import { createRecord, uploadAttachments } from './api'
import { allows } from './access-core'
import { askConfirm } from './dialogs'
import { Dropdown } from './Dropdown'
import { EditCtx } from './editing'
import { canScan, initialValues, isFormColumn, labelOf, pendingUploads, skippedFields, stepOf, validate, valuesToSend, widgetOf } from './form-core'
import type { FormValue } from './form-core'
import { LinkPicker } from './LinkPicker'
import { Skeleton } from './Loading'
import { notify } from './n8n'
import { getColumns } from './nocodb'
import { formPairs } from './pair-core'
import { whyOf } from './saving-core'
import { ScanButton } from './Scan'
import { buzz, useTouch, useKeyboardRoom } from './touch'
import { dayWords } from './touch-forms-core'
import { PickBox, QuickDates, Stepper, Tiles } from './TouchInputs'
import type { Block, ColumnMeta, FormField } from './types'
import { Upload } from './Upload'
import './css/forms.css'

type Values = Record<string, FormValue>
const NO_COLS: ColumnMeta[] = []
/** The keyboard an iPad or phone opens for a box. */
const KEYS = { email: { inputMode: 'email', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }, url: { inputMode: 'url', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }, tel: { inputMode: 'tel' } } as const

export function Field({ f, col, value, error, block, appId, sourceId, busy, onChange }: {
  f: FormField; col: ColumnMeta; value: FormValue | undefined; error?: string; block: Block; appId?: number; sourceId?: string; busy?: boolean; onChange: (v: FormValue) => void
}) {
  const id = useId()
  const touch = useTouch()
  const w = widgetOf(col)
  const common = { id, 'aria-invalid': !!error, 'aria-describedby': error ? id + '-e' : f.help ? id + '-h' : undefined }
  const text = typeof value === 'string' ? value : ''
  const files = Array.isArray(value) ? (value as File[]) : []
  const wide = f.span === 2 || w === 'longtext' || w === 'files'
  const options = col.options ?? [], tiles = w === 'multi' || (touch && w === 'select' && options.length > 0 && options.length <= 6)
  let input
  if (touch && w === 'checkbox') {
    input = <label className="fm-switch"><span>{f.placeholder || (value === true ? 'Yes' : 'No')}</span><input {...common} type="checkbox" role="switch" disabled={busy} checked={value === true} onChange={(e) => onChange(e.target.checked)} /></label>
  } else if (w === 'multi') {
    const picked = text.split(',').map((x) => x.trim()).filter(Boolean)
    input = <Tiles id={id} labelledBy={id + '-l'} describedBy={common['aria-describedby']} invalid={!!error} options={options} picked={picked} colors={col.colors} disabled={busy} onTap={(o) => onChange(options.filter((x) => (x === o) !== picked.includes(x)).join(','))} />
  } else if (tiles) {
    // tapping the one that is on takes it off again, unless the field must be filled in
    input = <Tiles id={id} labelledBy={id + '-l'} describedBy={common['aria-describedby']} invalid={!!error} options={options} picked={text ? [text] : []} colors={col.colors} disabled={busy} onTap={(o) => onChange(o === text && !f.required ? '' : o)} />
  } else if (touch && w === 'select') {
    input = <PickBox id={id} title={labelOf(f)} options={options} colors={col.colors} value={text} placeholder={f.placeholder} required={f.required} disabled={busy} invalid={!!error} describedBy={common['aria-describedby']} onChange={onChange} />
  } else if (touch && w === 'number' && !f.scan) {
    input = <Stepper {...common} name={labelOf(f)} whole={stepOf(col) === '1'} value={text} placeholder={f.placeholder} disabled={busy} enterKeyHint="next" onChange={onChange} />
  } else if (touch && (w === 'date' || w === 'datetime')) {
    input = <><input {...common} type={w === 'date' ? 'date' : 'datetime-local'} value={text} disabled={busy} onChange={(e) => onChange(e.target.value)} /><QuickDates value={text} time={w === 'datetime'} disabled={busy} onChange={onChange} /></>
  } else if (w === 'checkbox') {
    input = <label className="fm-check"><input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {f.placeholder || 'Yes'}</label>
  } else if (w === 'select') {
    input = <Dropdown id={id} label={labelOf(f)} required={f.required} invalid={!!error} describedBy={common['aria-describedby']} disabled={busy} value={text} onPick={onChange}
      options={[{ value: '', label: f.placeholder || 'Choose…' }, ...options.map((o) => ({ value: o, label: o, color: col.colors?.[o] }))]} />
  } else if (w === 'longtext') {
    input = <textarea {...common} readOnly={busy} rows={4} value={text} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />
  } else if (w === 'files') {
    input = <Upload files={files} onFiles={(fs) => onChange(fs)} camera={f.camera} disabled={busy}
      note={appId === undefined ? 'Pictures are uploaded in the finished app and in Preview.' : undefined} />
  } else if (w === 'link') {
    input = <LinkPicker id={id} label={labelOf(f)} block={block} field={f.field} value={text} appId={appId} sourceId={sourceId} placeholder={f.placeholder} invalid={!!error} disabled={busy} onChange={(k) => onChange(k ?? '')} />
  } else {
    // (read only while it is being added: the form is emptied after that, with whatever was typed meanwhile. Not disabled: it keeps the cursor)
    const box = <input {...common} readOnly={busy} type={w === 'number' ? 'number' : w === 'date' ? 'date' : w === 'datetime' ? 'datetime-local' : w} step={w === 'number' ? stepOf(col) : undefined} value={text} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)}
      {...(touch ? { enterKeyHint: 'next' as const, ...(w === 'number' ? { inputMode: stepOf(col) === '1' ? 'numeric' as const : 'decimal' as const } : KEYS[w as keyof typeof KEYS]) } : {})} />
    // a scan button beside the box puts the barcode / QR code it reads into the field
    input = f.scan && canScan(w) ? <div className="scan-row">{box}<ScanButton disabled={busy} onResult={(t) => onChange(t.trim())} /></div> : box
  }
  const label = <>{labelOf(f)}{f.required && <b aria-hidden="true"> *</b>}</>
  return (
    <div className={'fm-field' + (error ? ' bad' : '')} data-field={f.field} style={wide ? { gridColumn: '1 / -1' } : undefined}>
      {w === 'checkbox' || w === 'files' || tiles ? <span id={id + '-l'} className="fm-label">{label}</span> : <label htmlFor={id} className="fm-label">{label}{touch && (w === 'date' || w === 'datetime') && <small>{dayWords(text)}</small>}</label>}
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
  const [read, setRead] = useState<{ of: string; cols: ColumnMeta[] }>()   // the table's fields, once they are in, and which table they are of
  const [loadErr, setLoadErr] = useState(''), [again, setAgain] = useState(0)
  const table = `${block.connectionId ?? ''}|${block.tableId ?? ''}`, ready = read?.of === table, cols = ready ? read.cols : NO_COLS
  const [values, setValues] = useState<Values>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'' | 'upload' | 'save'>('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()
  const touch = useTouch()
  const form = useRef<HTMLFormElement>(null)
  const sending = useRef(false)               // a second tap can land before the button is drawn as busy
  const [added, setAdded] = useState(false)   // touch: the button says "Added" for a moment
  const calm = useRef(0)
  useEffect(() => () => clearTimeout(calm.current), [])
  useKeyboardRoom(touch)

  useEffect(() => {
    setLoadErr('')
    if (!block.tableId) return
    let on = true
    getColumns(block.tableId, block.connectionId).then((c) => { if (!on) return; if (c.length) setRead({ of: table, cols: c }); else setLoadErr('The table has no fields.') }, (e) => { if (on) setLoadErr(String(e?.message ?? e)) })
    return () => { on = false }
  }, [table, again])   // eslint-disable-line react-hooks/exhaustive-deps

  // Start again (from the defaults) when the table or the list of fields changes.
  const shape = JSON.stringify((cfg?.fields ?? []).map((f) => [f.field, f.default, f.hidden]))
  useEffect(() => { setValues(initialValues(cfg, cols)); setErrors({}) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cols, shape])

  const shown = useMemo(() => (cfg?.fields ?? []).filter((f) => !f.hidden && cols.some((c) => c.title === f.field && isFormColumn(c))), [cfg?.fields, cols])
  const skipped = skippedFields(cfg, cols), stops = skipped.filter((x) => x.stops), admin = !ctx.role || ctx.role === 'editor'
  const canUse = ctx.appId != null && !!ctx.role && (ctx.role === 'editor' || ((ctx.role === 'supervisor' || ctx.role === 'floor') && allows(cfg?.roles, ctx.role, ctx.user)))

  if (!block.tableId) return <div className="empty">Pick a table in the inspector →</div>
  if (!cfg?.fields.length) return <div className="empty">Add the fields people should fill in, in the inspector →</div>
  // (nothing can be said about its fields, and nothing sent, before they are in)
  if (loadErr) return <div className="empty err" role="alert">{/not set up here yet/.test(loadErr) ? loadErr : `This form could not be loaded. ${loadErr}`} <button type="button" onClick={(e) => { e.stopPropagation(); setAgain((n) => n + 1) }}>Try again</button></div>
  if (!ready) return <Skeleton kind="list" say="Loading the form…" />

  /** The next record is being filled in: the button is an Add button again, not "Added". */
  const begun = () => { if (added) { clearTimeout(calm.current); setAdded(false) } }
  const set = (field: string, v: FormValue) => { begun(); setValues((o) => ({ ...o, [field]: v })); setMsg(undefined); setErrors((e) => { if (!e[field]) return e; const n = { ...e }; delete n[field]; return n }) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || sending.current || stops.length || (touch && added)) return
    const errs = validate(cfg, cols, values)
    // a number or date box that cannot read what is in it says it is empty: do not save the record without it
    for (const box of form.current?.querySelectorAll<HTMLInputElement>('.fm-field input') ?? []) {
      const field = box.validity.badInput ? box.closest<HTMLElement>('.fm-field')?.dataset.field : undefined
      if (field) errs[field] = `${labelOf(shown.find((f) => f.field === field)!)} must be ${box.type === 'number' ? 'a number' : 'a full date'}.`
    }
    const pairs = formPairs(cfg, cols, values)
    for (const [f, why] of Object.entries(pairs.errors)) errs[f] ??= why
    setErrors(errs)
    if (Object.keys(errs).length) {
      setMsg({ ok: false, text: 'Please fix the highlighted fields.' })
      if (touch) { closeKeyboard(); setTimeout(() => form.current?.querySelector('.fm-field.bad')?.scrollIntoView({ block: 'center', behavior: smooth() }), 60) }
      return
    }
    if (!canUse || ctx.appId == null) { setMsg({ ok: false, text: 'This form can only be used in the finished app or Preview.' }); return }
    setMsg(undefined)
    sending.current = true
    if (touch) closeKeyboard()
    for (const q of pairs.ask) if (!(await askConfirm(q.text, { title: 'Past midnight?', ok: 'Yes, the next day' }))) { sending.current = false; setErrors({ [q.field]: 'Check this time.' }); return }
    try {
      // pictures go up first; the record then names the uploads
      const uploads: Record<string, string> = {}
      const pending = pendingUploads(cfg, cols, values)
      if (pending.length) {
        setBusy('upload')
        for (const p of pending) uploads[p.field] = (await uploadAttachments(ctx.appId, block, p.field, p.files as File[])).upload
      }
      setBusy('save')
      const { notes } = await createRecord(ctx.appId, block, valuesToSend(cfg, cols, values, uploads), pairs.nextDay)
      setMsg(notes?.length ? { ok: false, text: `Added, but ${notes.join(' ')} Please don’t add it again: put that right in the record.` } : { ok: true, text: cfg.successMessage?.trim() || 'Saved.' })
      setValues(initialValues(cfg, cols))
      setErrors({})
      if (touch) {
        buzz(); setAdded(true)
        clearTimeout(calm.current); calm.current = window.setTimeout(() => setAdded(false), 1800)
        // ready for the next one: back to the first field
        if ((form.current?.getBoundingClientRect().top ?? 0) < 0) form.current?.scrollIntoView({ block: 'start', behavior: smooth() })
      }
    } catch (err) {
      const why = whyOf(err) || 'Could not save.'
      setMsg({ ok: false, text: `${/did not answer|could not be reached/i.test(why) ? 'It is not certain that this was added: look before you add it again.' : 'Not added.'} ${/[.!?]$/.test(why) ? why : why + '.'} What you filled in is still here.` })
    } finally { setBusy(''); sending.current = false }
  }

  const smooth = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
  const closeKeyboard = () => { if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea')) document.activeElement.blur() }
  /** "Next" on the on-screen keyboard goes to the next box instead of sending a half-filled form. */
  const next = (e: KeyboardEvent) => {
    const at = e.target as HTMLElement
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !at.matches('input:not([type=checkbox], [type=file])')) return
    e.preventDefault()
    const all = [...form.current!.querySelectorAll<HTMLElement>('input:not([type=checkbox], [type=file], :disabled), textarea:not(:disabled)')], to = all[all.indexOf(at) + 1]
    if (to) to.focus(); else at.blur()
  }
  /** Once the keyboard is up, the box being typed in is moved clear of it and of the pinned buttons. */
  const reveal = (e: FocusEvent) => {
    const at = e.target as HTMLElement
    if (at.matches('input:not([type=checkbox], [type=file]), textarea')) setTimeout(() => { if (document.activeElement === at) at.closest('.fm-field')?.scrollIntoView({ block: 'nearest', behavior: smooth() }) }, 350)
  }
  const start = initialValues(cfg, cols), filled = Object.keys(start).some((k) => { const v = values[k]; return Array.isArray(v) ? v.length > 0 : v !== start[k] })
  const clear = () => {
    const was = values
    // a number or date box that cannot read what is in it already counts as empty, so React would leave the text standing
    for (const box of form.current?.querySelectorAll('input') ?? []) if (box.validity.badInput) box.value = ''
    setValues(start); setErrors({}); setMsg(undefined)
    notify('The form is empty again.', 'ok', { label: 'Undo', run: () => setValues(was) })
  }
  const note = msg && <div className={'fm-msg ' + (msg.ok ? 'ok' : 'err')} role={msg.ok ? 'status' : 'alert'}>{msg.ok ? '✓ ' : ''}{msg.text}</div>

  return (
    <form ref={form} className="fm" onSubmit={submit} onKeyDown={touch ? next : undefined} onFocus={touch ? reveal : undefined} onInput={touch ? begun : undefined} noValidate onClick={(e) => e.stopPropagation()}>
      {cfg.intro?.trim() && <p className="fm-intro">{cfg.intro}</p>}
      {stops.length > 0 && <div className="ss-warn" role="alert">Nothing can be added with this form yet: {stops.map((x) => `“${x.label}” ${x.why === 'gone' ? 'is not in the table any more' : 'cannot be filled in from a form'}`).join(', ')}. {admin ? 'Take it out of the form in the builder.' : 'Tell whoever looks after the app.'}</div>}
      {admin && skipped.length > stops.length && <div className="ss-warn" role="status">Left out of the form (only admins see this): {skipped.filter((x) => !x.stops).map((x) => `“${x.label}” ${x.why === 'gone' ? 'is not in the table any more' : 'cannot be filled in from a form'}`).join(', ')}.</div>}
      {/* (with a finger two columns become one where they would be too narrow for a big box) */}
      <div className="fm-grid" style={{ gridTemplateColumns: touch && cfg.columns === 2 ? 'repeat(auto-fit, minmax(max(min(200px, 100%), calc(50% - 10px)), 1fr))' : `repeat(${cfg.columns === 2 ? 2 : 1}, minmax(0, 1fr))` }}>
        {shown.map((f) => <Field key={f.id} f={f} col={cols.find((c) => c.title === f.field)!} value={values[f.field]} error={errors[f.field]} block={block} appId={ctx.appId} busy={!!busy} onChange={(v) => set(f.field, v)} />)}
      </div>
      {!touch && note}
      <div className="fm-actions">
        {touch && note}
        {touch && filled && <button type="button" className="fm-clear" disabled={!!busy} onClick={clear}>Clear</button>}
        {touch
          ? <button type="submit" className={'primary fm-add' + (added ? ' done' : '')} disabled={!!busy || !canUse || stops.length > 0}>{busy ? <><i className="spin" aria-hidden="true" />{busy === 'upload' ? 'Sending pictures' : 'Adding'}</> : added ? '✓ Added' : cfg.submitLabel?.trim() || 'Add record'}</button>
          : <button type="submit" className="primary" disabled={!!busy || !canUse || stops.length > 0}>{busy === 'upload' ? 'Uploading pictures…' : busy ? 'Saving…' : cfg.submitLabel?.trim() || 'Add record'}</button>}
        {!canUse && <small className="hint">{ctx.appId == null ? 'Preview: forms can be submitted in the finished app and in Preview.' : 'You do not have permission to add records here.'}</small>}
      </div>
    </form>
  )
}
