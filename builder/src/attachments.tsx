import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ImgHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { imageLinksIn, linksIn } from './link-core'
import type { LinkDisplay, LinkItem } from './link-core'
import { fileOf, isSigned, pictureLinks, refsOf } from './picture-core'
import type { FileRef } from './picture-core'
import { useOver, useTouch } from './touch'
import './css/forms.css'

/** Which NocoDB connection the pictures being shown belong to (set by the block that renders them). */
export const ConnContext = createContext<string | undefined>(undefined)

/** One file from a NocoDB Attachment field. `key` and `ref` say which one it is (names repeat: phones call every photo image.jpg);
 * `from` is how to ask for new links to it, `plain` when it came without any. Web links have none of these. */
export interface Att { url: string; thumb: string; title: string; image: boolean; key?: string; ref?: FileRef; from?: { conn?: string; file: string; plain: boolean } }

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

/** The smallest good picture of a file: its small version, else the file itself. */
const small = (o: Obj, conn?: string) => { const th = isObj(o.thumbnails) ? o.thumbnails : {}; return addr(th.card_cover, conn) || addr(th.small, conn) || addr(o, conn) }

export function attachments(v: unknown, conn?: string): Att[] {
  const a = parse(v)
  if (!Array.isArray(a)) return []
  const out: Att[] = [], refs = refsOf(a)
  for (const [i, o] of a.entries()) {
    if (!isObj(o)) continue
    const url = addr(o, conn)
    if (!url) continue
    out.push({ url, title: String(o.title ?? ''), image: looksImage(o, url), thumb: small(o, conn) || url, ...refs[i],
      ...(fileOf(o) && !/^(data|blob):/.test(url) ? { from: { conn, file: fileOf(o), plain: !isSigned(o) } } : {}) })
  }
  return out
}

/** A web link in a field (URL, text, formula, lookup) as a file: a picture when it is one, else a link chip. */
export const linkAtt = (l: LinkItem): Att => ({ url: l.url, thumb: l.url, title: l.label, image: l.image })

/**
 * What a field value shows as pictures and files: an attachment field's files, or the web links in any other field (pictures
 * when they look like pictures, see link-core). [] when the value is neither: then it is shown as text.
 */
export function pictureItems(v: unknown, conn?: string, links: LinkDisplay = 'auto'): Att[] {
  if (isAttachmentValue(v)) return attachments(v, conn)
  return linksIn(v, links).map(linkAtt)
}

/** First picture of a cell (gallery, kanban and review covers): an attachment, or else the first https link in the field
 * (the field was chosen as the picture on purpose, so any https link counts, even without .jpg). */
export const firstImage = (v: unknown, conn?: string): Att | undefined =>
  attachments(v, conn).find((x) => x.image) ?? imageLinksIn(v).map(linkAtt)[0]

/** Every picture of a cell for a cover or side photo (attachments, or the field's https links). */
export const allImages = (v: unknown, conn?: string): Att[] => {
  const a = attachments(v, conn).filter((x) => x.image)
  return a.length ? a : imageLinksIn(v).map(linkAtt)
}

const PATIENCE_MS = 6000   // a picture without links waits this long for them, then its plain address is tried
/**
 * The address to draw a picture from. A picture that came without signed links (the list was quicker than NocoDB) asks for them
 * first; one that does not load (its links ran out: the page has been open for hours, or it is a saved copy) asks once for new
 * ones and is tried again. Only what still does not load then is `broken`.
 */
function usePictureSrc(a: Att, full: boolean, onBroken?: () => void): { src?: string; onError: () => void } {
  type Now = { of: string; asked: boolean; left: string[] }
  const of = `${full}|${a.thumb}|${a.url}`, from = a.from
  const bySize = (o: Obj | undefined) => (o ? [...new Set([full ? undefined : small(o, from?.conn), addr(o, from?.conn)].filter((x): x is string => !!x))] : [])
  const first = (): Now => {
    const plain = !!from?.plain && pictureLinks.signs(from.conn), known = plain ? bySize(pictureLinks.known(from!.conn, from!.file)) : []
    return known.length ? { of, asked: false, left: known } : plain ? { of, asked: false, left: [] } : { of, asked: !from, left: [...new Set([full ? a.url : a.thumb, a.url])] }
  }
  const [state, setNow] = useState(first)
  const now = state.of === of ? state : first()
  if (now !== state) setNow(now)
  const latest = useRef(of), broken = useRef(onBroken)
  useEffect(() => { latest.current = of; broken.current = onBroken })
  const waiting = !now.left.length && !now.asked
  useEffect(() => {
    if (!waiting || !from) return
    let on = true, timer: ReturnType<typeof setTimeout> | undefined
    void Promise.race([pictureLinks.want(from.conn, from.file), new Promise<undefined>((r) => { timer = setTimeout(r, PATIENCE_MS, undefined) })]).then((o) => {
      clearTimeout(timer)
      if (on) setNow({ of, asked: false, left: [...new Set([...bySize(o), ...(o ? [] : [a.url])])] })
    })
    return () => { on = false; clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, of])
  const onError = () => {
    const failed = now.left[0]
    if (!failed) return
    const next = now.left.slice(1), give = (left: string[], asked: boolean) => { if (left.length) setNow({ of, asked, left }); else broken.current?.() }
    if (now.asked || !from) return give(next, true)
    void pictureLinks.want(from.conn, from.file, failed).then((o) => { if (latest.current === of) give([...new Set([...bySize(o), ...next])].filter((x) => x !== failed), true) })
  }
  return { src: now.left[0], onError }
}
/** A picture of a record. Every place that draws one uses this, so a link that has run out is renewed everywhere. `full`: the picture itself, not its small version. */
export function Pic({ a, full = false, onBroken, ...img }: { a: Att; full?: boolean; onBroken?: () => void } & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'>) {
  const p = usePictureSrc(a, full, onBroken)
  return <img alt={a.title} referrerPolicy="no-referrer" {...img} src={p.src} onError={p.onError} />
}

// A link or picture inside a clickable row, card or editable value: open it, and nothing else (not the row, not the editor).
const own = (e: ReactMouseEvent) => e.stopPropagation()

/** A picture that opens the viewer is a real button for a finger (it reacts to the press, and screen readers name it). */
const asButton = (touch: boolean, a: Att) => (touch ? {
  role: 'button', tabIndex: 0, alt: a.title || 'Picture',
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); e.currentTarget.click() } },
} : {})

/** A file or web link that is not a picture (or a picture that would not load): a small chip that opens it in a new tab. */
export function FileChip({ a }: { a: Att }) {
  // a file has no way to say its link has run out: new links are asked for when it is opened with a plain or an old one
  const open = (e: ReactMouseEvent) => {
    own(e)
    const f = a.from, ends = Number(/dltemp\/[^/]+\/(\d{13})\//.exec(a.url)?.[1] ?? 0)
    if (!f || !pictureLinks.signs(f.conn) || (!f.plain && ends > Date.now())) return
    e.preventDefault()
    const tab = window.open('', '_blank')   // (opened at once: a browser blocks a page opened later)
    if (tab) tab.opener = null
    void pictureLinks.want(f.conn, f.file).then((o) => { const to = addr(o, f.conn) ?? a.url; if (tab) tab.location.replace(new URL(to, location.href).href); else window.open(to, '_blank', 'noopener') })
  }
  return <a className="filechip" href={a.url} target="_blank" rel="noopener noreferrer" title={a.url} draggable={false} onClick={open} onDoubleClick={own}>{a.title || 'file'}</a>
}

/** Pictures that fail to load (a link that wasn't a picture after all, or one that is gone) are shown as link chips instead. */
function useBroken(items: Att[]) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const mark = (url: string) => setBroken((b) => (b.has(url) ? b : new Set(b).add(url)))
  const imgs = items.filter((a) => a.image && !broken.has(a.url))
  const files = items.filter((a) => !a.image || broken.has(a.url))
  return { imgs, files, mark }
}

export function Lightbox({ items, start, onClose }: { items: Att[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start)
  const n = items.length
  const touch = useTouch()
  useOver()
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
  // Drawn straight on the page (a portal), so a card's or cell's own picture rules never stretch it. Its clicks still stop here.
  return createPortal(
    // a double-click in the viewer must not reach an editable cell or value behind it (and start editing)
    <div className={'lightbox' + (touch ? ' big' : '')} onClick={(e) => { e.stopPropagation(); onClose() }} onDoubleClick={(e) => e.stopPropagation()}>
      <Pic a={cur} full onClick={(e) => e.stopPropagation()} />
      {n > 1 && <button className="lb-prev" onClick={(e) => { e.stopPropagation(); setI((i - 1 + n) % n) }} aria-label="Previous">‹</button>}
      {n > 1 && <button className="lb-next" onClick={(e) => { e.stopPropagation(); setI((i + 1) % n) }} aria-label="Next">›</button>}
      <div className="lb-cap" onClick={(e) => e.stopPropagation()}>{cur.title}{n > 1 ? `  ·  ${i + 1} / ${n}` : ''}</div>
      <button className="lb-close" onClick={(e) => { e.stopPropagation(); onClose() }} aria-label="Close">✕</button>
    </div>
  , document.body)
}

const SIZES = { small: 28, medium: 56, large: 96 }
const TOUCH_SIZES = { small: 48, medium: 64, large: 104 }

/** Small pictures inside a grid cell, card or list. Click opens the full-size viewer. Pass `items` (from pictureItems) to show
 * web links; otherwise `value` is read as an attachment field. */
export function Thumbs({ value, items, size = 'small' }: { value?: unknown; items?: Att[]; size?: 'small' | 'medium' | 'large' }) {
  const conn = useContext(ConnContext)
  const { imgs, files, mark } = useBroken(items ?? attachments(value, conn))
  const [open, setOpen] = useState<number>()
  const touch = useTouch()
  const h = (touch ? TOUCH_SIZES : SIZES)[size]
  const show = imgs.slice(0, size === 'large' ? 3 : 4)
  return (
    <span className="thumbs" onClick={own} onDoubleClick={items ? own : undefined}>
      {show.map((a, i) => <Pic key={a.key ?? a.url + i} a={a} title={a.title} loading="lazy" draggable={false} style={{ height: h, width: h }} {...asButton(touch, a)} onClick={() => setOpen(i)} onBroken={() => mark(a.url)} />)}
      {imgs.length > show.length && <span className="more">+{imgs.length - show.length}</span>}
      {files.map((a, i) => <FileChip key={'f' + i} a={a} />)}
      {open !== undefined && imgs.length > 0 && <Lightbox items={imgs} start={Math.min(open, imgs.length - 1)} onClose={() => setOpen(undefined)} />}
    </span>
  )
}

/** Full picture display for a record popup: thumbnails, carousel or hero (Airtable's three modes). */
export function AttachmentView({ value, items, mode = 'thumbs' }: { value?: unknown; items?: Att[]; mode?: 'thumbs' | 'carousel' | 'hero' }) {
  const conn = useContext(ConnContext)
  const all = items ?? attachments(value, conn)
  const { imgs, files, mark } = useBroken(all)
  const [i, setI] = useState(0)
  const [open, setOpen] = useState<number>()
  const touch = useTouch()
  // nothing to show: one quiet line, whatever the mode, instead of a tall empty picture area
  if (!all.length) return <div className="attv none"><span className="hint">No pictures</span></div>
  const idx = Math.min(i, Math.max(0, imgs.length - 1))
  const box = (
    <>
      {open !== undefined && <Lightbox items={imgs} start={open} onClose={() => setOpen(undefined)} />}
      {files.length > 0 && <div className="files">{files.map((a, k) => <FileChip key={k} a={a} />)}</div>}
    </>
  )
  if (!imgs.length) return <div className="attv files-only">{box}</div>

  if (mode === 'thumbs') {
    return (
      <div className="attv thumbgrid">
        {imgs.map((a, k) => <Pic key={k} a={a} {...asButton(touch, a)} title={a.title} loading="lazy" draggable={false} onBroken={() => mark(a.url)} onDoubleClick={items ? own : undefined} onClick={(e) => { e.stopPropagation(); setOpen(k) }} />)}
        {box}
      </div>
    )
  }
  if (mode === 'hero') {
    return (
      <div className="attv hero">
        <Pic className="hero-img" a={imgs[0]} full {...asButton(touch, imgs[0])} draggable={false} onBroken={() => mark(imgs[0].url)} onDoubleClick={items ? own : undefined} onClick={(e) => { e.stopPropagation(); setOpen(0) }} />
        {imgs.length > 1 && (
          <div className="strip">{imgs.slice(1).map((a, k) => <Pic key={k} a={a} {...asButton(touch, a)} draggable={false} onBroken={() => mark(a.url)} onClick={(e) => { e.stopPropagation(); setOpen(k + 1) }} />)}</div>
        )}
        {box}
      </div>
    )
  }
  return (
    <div className="attv carousel">
      <Pic className="hero-img" a={imgs[idx]} full {...asButton(touch, imgs[idx])} draggable={false} onBroken={() => mark(imgs[idx].url)} onDoubleClick={items ? own : undefined} onClick={(e) => { e.stopPropagation(); setOpen(idx) }} />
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
