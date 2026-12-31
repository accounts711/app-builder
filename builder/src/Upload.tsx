import { useEffect, useMemo, useRef, useState } from 'react'
import { Pic } from './attachments'
import type { Att } from './attachments'
import { useTouch } from './touch'
import './css/forms.css'
import './css/touch-forms.css'

/** Does this device seem to have a camera? Phones and tablets (coarse pointer) are assumed to; elsewhere we ask the browser. */
export function useHasCamera(): boolean {
  const [has, setHas] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
  useEffect(() => {
    if (has) return
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!md?.enumerateDevices) return
    let on = true
    md.enumerateDevices().then((list) => { if (on && list.some((d) => d.kind === 'videoinput')) setHas(true) }).catch(() => {})
    return () => { on = false }
  }, [has])
  return has
}
/** Phones and tablets: where "open the camera straight away" makes sense. */
export const isPhone = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

const MAX_FILES = 10
const isImage = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(f.name)

/** A picture chosen on this device, shown from memory until it is uploaded. */
function Chosen({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled?: boolean }) {
  const url = useMemo(() => (isImage(file) ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  return (
    <span className="upl-item" title={file.name}>
      {url ? <img src={url} alt={file.name} /> : <span className="upl-file">{file.name}</span>}
      {!disabled && <button type="button" className="upl-x" aria-label={`Remove ${file.name}`} onClick={(e) => { e.stopPropagation(); onRemove() }}>✕</button>}
    </span>
  )
}

/**
 * Pictures and files for one field: what is already on the record (each with a cross to take it off), what has been chosen on this
 * device but not sent yet (also with a cross), an "Add pictures" button, and a camera button where there is a camera. With
 * `camera` on a phone the main button opens the camera straight away. The caller does the uploading.
 */
export function Upload({ files, onFiles, existing = [], removed = [], onRemoved, camera, disabled, note, label = 'Add pictures' }: {
  files: File[]; onFiles: (files: File[]) => void
  existing?: Att[]                       // files already on the record
  removed?: string[]; onRemoved?: (keys: string[]) => void   // the keys (Att.key) ticked off for removal (click the cross again to keep them)
  camera?: boolean                       // the field asks for the camera first on phones
  disabled?: boolean
  note?: string                          // small text under the buttons (e.g. why uploading is not possible here)
  label?: string
}) {
  const pick = useRef<HTMLInputElement>(null)
  const shoot = useRef<HTMLInputElement>(null)
  const hasCamera = useHasCamera()
  const phone = isPhone()
  const touch = useTouch()
  const add = (list: FileList | null) => {
    if (!list?.length) return
    const next = [...files, ...Array.from(list)].slice(0, MAX_FILES)
    onFiles(next)
  }
  const total = existing.filter((a) => !removed.includes(a.key ?? '')).length + files.length
  const full = files.length >= MAX_FILES
  return (
    <div className="upl" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {(existing.length > 0 || files.length > 0) && (
        <div className="upl-list">
          {existing.map((a, i) => {
            const key = a.key ?? '', gone = removed.includes(key)
            return (
              <span key={key || 'e' + i} className={'upl-item' + (gone ? ' gone' : '')} title={gone ? `${a.title} (will be removed)` : a.title}>
                {a.image ? <Pic a={a} /> : <span className="upl-file">{a.title || 'file'}</span>}
                {!disabled && onRemoved && (
                  <button type="button" className="upl-x" aria-label={gone ? `Keep ${a.title}` : `Remove ${a.title}`}
                    onClick={(e) => { e.stopPropagation(); onRemoved(gone ? removed.filter((k) => k !== key) : [...removed, key]) }}>{gone ? '↺' : '✕'}</button>
                )}
              </span>
            )
          })}
          {files.map((f, i) => <Chosen key={'f' + i + f.name} file={f} disabled={disabled} onRemove={() => onFiles(files.filter((_, k) => k !== i))} />)}
        </div>
      )}
      <div className="upl-btns">
        {touch ? <>
          <button type="button" className="upl-big" disabled={disabled || full} onClick={() => shoot.current?.click()}><span aria-hidden="true">📷</span> Take a photo</button>
          <button type="button" className="upl-big" disabled={disabled || full} onClick={() => pick.current?.click()}><span aria-hidden="true">🖼</span> Choose files</button>
        </> : <>
        {/* on a phone with "camera first", the main button opens the camera; a second button still lets people pick from their photos */}
        <button type="button" disabled={disabled || full} onClick={() => (camera && phone ? shoot : pick).current?.click()}>{camera && phone ? '📷 Take a picture' : label}</button>
        {camera && phone && <button type="button" disabled={disabled || full} onClick={() => pick.current?.click()}>Choose from photos</button>}
        {!(camera && phone) && hasCamera && <button type="button" disabled={disabled || full} aria-label="Take a picture with the camera" onClick={() => shoot.current?.click()}>📷 Camera</button>}
        </>}
        <input ref={pick} type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" tabIndex={-1} onChange={(e) => { add(e.target.files); e.target.value = '' }} />
        <input ref={shoot} type="file" accept="image/*" capture="environment" tabIndex={-1} onChange={(e) => { add(e.target.files); e.target.value = '' }} />
        {total > 0 && <span className="upl-count">{total} {total === 1 ? 'file' : 'files'}{full ? ` · at most ${MAX_FILES} at a time` : ''}</span>}
      </div>
      {note && <small className="upl-note">{note}</small>}
    </div>
  )
}
