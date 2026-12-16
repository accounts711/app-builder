import { createContext, useContext, useEffect, useState } from 'react'
import './css/forms.css'

/** Which NocoDB connection the pictures being shown belong to (set by the block that renders them). */
export const ConnContext = createContext<string | undefined>(undefined)

/** One file from a NocoDB Attachment field. */
export interface Att { url: string; thumb: string; title: string; image: boolean }

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x)

/** Browser-loadable address (NocoDB paths go through the app server, which adds the API token). */
function addr(o: unknown, conn?: string): string | undefined {
  if (!isObj(o)) return undefined
  const p = (o.signedPath || o.path) as string | undefined
  if (p) return /^(https?:|data:)/.test(p) ? p : '/nocodb' + (conn ? `/@${conn}` : '') + '/' + p.replace(/^\/+/, '')
  return (o.signedUrl || o.url) as string | undefined
}

const looksImage = (o: Obj, url: string) =>
  String(o.mimetype ?? '').startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|heic)(\?|$)/i.test(String(o.title ?? url)) || url.startsWith('data:image/')

function parse(v: unknown): unknown {
  if (typeof v === 'string' && v.trim().startsWith('[')) { try { return JSON.parse(v) } catch { return v } }
  return v
}

/** True when a cell value is a list of files (Attachment field). */
export function isAttachmentValue(v: unknown): boolean {
  const a = parse(v)
  return Array.isArray(a) && a.length > 0 && a.every((o) => isObj(o) && !!(o.path || o.signedPath || o.url || o.signedUrl))
}

export function attachments(v: unknown, conn?: string): Att[] {
  const a = parse(v)
  if (!Array.isArray(a)) return []
  const out: Att[] = []
  for (const o of a) {
    if (!isObj(o)) continue
    const url = addr(o, conn)
    if (!url) continue
    const th = isObj(o.thumbnails) ? o.thumbnails : {}
    out.push({ url, title: String(o.title ?? ''), image: looksImage(o, url), thumb: addr(th.card_cover, conn) || addr(th.small, conn) || url })
  }
  return out
}

/** First picture of a cell (used by gallery / kanban covers). */
export const firstImage = (v: unknown, conn?: string): Att | undefined => attachments(v, conn).find((x) => x.image)

export function Lightbox({ items, start, onClose }: { items: Att[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start)
  const n = items.length
  useEffect(() => {
    // Captured first and kept here: Esc and the arrows belong to the picture viewer, not to the record popup behind it
    // (which would otherwise close, or step to another record, at the same time).
    const k = (e: KeyboardEvent) => {
      if ((e.key !== 'Escape' && e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') || n === 0) return
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setI((x) => (x + 1) % n)
      if (e.key === 'ArrowLeft') setI((x) => (x - 1 + n) % n)
    }
    document.addEventListener('keydown', k, true)
    return () => document.removeEventListener('keydown', k, true)
  }, [n, onClose])
  const cur = items[i]
  // The pictures changed under the viewer (a live reload removed some): close it rather than stay open invisibly, holding the keys.
  useEffect(() => { if (!cur) onClose() }, [cur, onClose])
  if (!cur) return null
  return (
    <div className="lightbox" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <img src={cur.url} alt={cur.title} onClick={(e) => e.stopPropagation()} />
      {n > 1 && <button className="lb-prev" onClick={(e) => { e.stopPropagation(); setI((i - 1 + n) % n) }} aria-label="Previous">‹</button>}
      {n > 1 && <button className="lb-next" onClick={(e) => { e.stopPropagation(); setI((i + 1) % n) }} aria-label="Next">›</button>}
      <div className="lb-cap" onClick={(e) => e.stopPropagation()}>{cur.title}{n > 1 ? `  ·  ${i + 1} / ${n}` : ''}</div>
      <button className="lb-close" onClick={(e) => { e.stopPropagation(); onClose() }} aria-label="Close">✕</button>
    </div>
  )
}

const SIZES = { small: 28, medium: 56, large: 96 }

/** Small pictures inside a grid cell. Click opens the full-size viewer. */
export function Thumbs({ value, size = 'small' }: { value: unknown; size?: 'small' | 'medium' | 'large' }) {
  const all = attachments(value, useContext(ConnContext))
  const imgs = all.filter((a) => a.image)
  const [open, setOpen] = useState<number>()
  const h = SIZES[size]
  const show = imgs.slice(0, size === 'large' ? 3 : 4)
  return (
    <span className="thumbs" onClick={(e) => e.stopPropagation()}>
      {show.map((a, i) => <img key={i} src={a.thumb} alt={a.title} loading="lazy" style={{ height: h, width: h }} onClick={() => setOpen(i)} />)}
      {imgs.length > show.length && <span className="more">+{imgs.length - show.length}</span>}
      {all.filter((a) => !a.image).map((a, i) => <a key={'f' + i} className="filechip" href={a.url} target="_blank" rel="noreferrer">{a.title || 'file'}</a>)}
      {open !== undefined && <Lightbox items={imgs} start={open} onClose={() => setOpen(undefined)} />}
    </span>
  )
}

/** Full picture display for a record popup: thumbnails, carousel or hero (Airtable's three modes). */
export function AttachmentView({ value, mode = 'thumbs' }: { value: unknown; mode?: 'thumbs' | 'carousel' | 'hero' }) {
  const all = attachments(value, useContext(ConnContext))
  const imgs = all.filter((a) => a.image)
  const [i, setI] = useState(0)
  const [open, setOpen] = useState<number>()
  const files = all.filter((a) => !a.image)
  // nothing to show: one quiet line, whatever the mode, instead of a tall empty picture area
  if (!all.length) return <div className="attv none"><span className="hint">No pictures</span></div>
  const idx = Math.min(i, Math.max(0, imgs.length - 1))
  const box = (
    <>
      {open !== undefined && <Lightbox items={imgs} start={open} onClose={() => setOpen(undefined)} />}
      {files.length > 0 && <div className="files">{files.map((a, k) => <a key={k} className="filechip" href={a.url} target="_blank" rel="noreferrer">{a.title || 'file'}</a>)}</div>}
    </>
  )
  if (!imgs.length) return <div className="attv files-only">{box}</div>

  if (mode === 'thumbs') {
    return (
      <div className="attv thumbgrid">
        {imgs.map((a, k) => <img key={k} src={a.thumb} alt={a.title} loading="lazy" onClick={(e) => { e.stopPropagation(); setOpen(k) }} />)}
        {box}
      </div>
    )
  }
  if (mode === 'hero') {
    return (
      <div className="attv hero">
        <img className="hero-img" src={imgs[0].url} alt={imgs[0].title} onClick={(e) => { e.stopPropagation(); setOpen(0) }} />
        {imgs.length > 1 && (
          <div className="strip">{imgs.slice(1).map((a, k) => <img key={k} src={a.thumb} alt={a.title} onClick={(e) => { e.stopPropagation(); setOpen(k + 1) }} />)}</div>
        )}
        {box}
      </div>
    )
  }
  return (
    <div className="attv carousel">
      <img className="hero-img" src={imgs[idx].url} alt={imgs[idx].title} onClick={(e) => { e.stopPropagation(); setOpen(idx) }} />
      {imgs.length > 1 && (
        <>
          <button className="car-prev" onClick={(e) => { e.stopPropagation(); setI((idx - 1 + imgs.length) % imgs.length) }} aria-label="Previous picture">‹</button>
          <button className="car-next" onClick={(e) => { e.stopPropagation(); setI((idx + 1) % imgs.length) }} aria-label="Next picture">›</button>
          <div className="dots">{imgs.map((_, k) => <span key={k} className={k === idx ? 'on' : ''} />)}</div>
        </>
      )}
      {box}
    </div>
  )
}
