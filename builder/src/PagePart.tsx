import { useEffect, useMemo, useState } from 'react'
import { Popover } from './chrome'
import { notify as toast } from './n8n'
import { getColumns } from './nocodb'
import { duplicateFor, pageValues, partText, readPart, takePart } from './part-core'
import type { Part } from './part-core'
import { addViews, buildCatalog, download, nameRefs } from './PortableDialogs'
import { applyMapping, collectRefs, exportFileName, planMapping } from './portable'
import type { AppLayout, Page } from './types'

/** Puts text on the clipboard, the old way where a browser refuses the new one. */
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* below */ }
  const t = document.createElement('textarea')
  t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'
  document.body.appendChild(t); t.select()
  try { return document.execCommand('copy') } catch { return false } finally { t.remove() }
}
/** Takes a page, or one element of it, out of the app: as text on the clipboard, or as a file. */
export async function sharePart(layout: AppLayout, pageId: string, how: 'copy' | 'file', blockId?: string): Promise<void> {
  const part = takePart(layout, pageId, blockId)
  if (!part) return
  const text = partText({ ...part, refs: await nameRefs(part.layout) }), what = part.kind === 'page' ? 'page' : 'element'
  if (how === 'file') { download(exportFileName(part.name).replace('.app-builder.json', `.${what}.json`), text); toast(`The ${what} “${part.name}” was saved as a file.`, 'ok'); return }
  if (await copyText(text)) toast(`The ${what} “${part.name}” was copied. Paste it with “Page” → “Add from a file or text”.`, 'ok')
  else toast('The browser did not allow copying. Use “Save as a file” instead.', 'error')
}

/** The "Page" button at the top of a page in Edit: copy it, save it, copy it for another department, or add one from elsewhere. */
export function PageMenu({ layout, page, onDuplicate, onAdd }: { layout: AppLayout; page: Page; onDuplicate: () => void; onAdd: () => void }) {
  const [open, setOpen] = useState(false)
  const item = (label: string, help: string, go: () => void) => <button type="button" className="pop-item" onClick={() => { setOpen(false); go() }}><span><b>{label}</b><small>{help}</small></span></button>
  return (
    <div className="rel">
      <button className="accessbtn" aria-expanded={open} title="Copy this page, or add one from a file" onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>📄 Page</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right page-menu">
          {!page.portal && <>
            {item('Duplicate this page…', 'The same page for another department or shop', onDuplicate)}
            {item('Copy page as text', 'To paste into another app', () => void sharePart(layout, page.id, 'copy'))}
            {item('Save page as a file', 'No passwords and no rows are in it', () => void sharePart(layout, page.id, 'file'))}
          </>}
          {item('Add from a file or text…', 'A page or an element made with this builder', onAdd)}
        </Popover>
      )}
    </div>
  )
}

const useEscape = (onClose: () => void) => useEffect(() => {
  const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
  document.addEventListener('keydown', k)
  return () => document.removeEventListener('keydown', k)
}, [onClose])

/** "Duplicate this page": its new name, and one value its filters use swapped for another. */
export function DuplicateDialog({ page, taken, onClose, onDone }: { page: Page; taken: string[]; onClose: () => void; onDone: (p: Page) => void }) {
  const values = useMemo(() => pageValues(page), [page])
  const [name, setName] = useState(`${page.name} (copy)`), [named, setNamed] = useState(false), [pick, setPick] = useState(values.length ? '0' : ''), [to, setTo] = useState(''), [words, setWords] = useState(true), [known, setKnown] = useState<Record<string, string[]>>({})
  const from = pick === '' ? undefined : values[+pick]
  useEscape(onClose)
  // the choices of the fields the page filters on, to pick from
  useEffect(() => {
    let on = true
    const refs = collectRefs({ version: 1, name: '', pages: [page] } as unknown as AppLayout)
    Promise.all(refs.tables.map((t) => getColumns(t.id, t.connectionId).catch(() => []))).then((all) => {
      if (!on) return
      const m: Record<string, string[]> = {}
      for (const c of all.flat()) if (c.options?.length) m[c.title] = [...new Set([...(m[c.title] ?? []), ...c.options.map(String)])]
      setKnown(m)
    })
    return () => { on = false }
  }, [page])
  const change = (v: string) => { setTo(v); if (!named) { const re = from && new RegExp(from.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); setName(!v.trim() ? `${page.name} (copy)` : re && re.test(page.name) ? page.name.replace(re, () => v.trim()) : `${page.name}: ${v.trim()}`) } }
  const goal = to.trim(), test = from && goal ? duplicateFor(page, { name, from, to: goal }) : undefined, clash = taken.some((t) => t.trim().toLowerCase() === name.trim().toLowerCase())
  return (
    <div className="dialog-bg" onClick={onClose}>
      <form className="dialog wide" role="dialog" aria-modal="true" aria-label="Duplicate this page" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) onDone(duplicateFor(page, { name: name.trim(), from: goal ? from : undefined, to: goal || undefined, words }).page) }}>
        <h3>Duplicate “{page.name}”</h3>
        {values.length > 0 ? (
          <>
            <p>To make the page for another department, pick what its filters ask for now and what they should ask for instead.</p>
            <div className="dup-swap">
              <label>Change this<select value={pick} onChange={(e) => { setPick(e.target.value); setTo('') }}><option value="">Nothing: an exact copy</option>{values.map((v, i) => <option key={i} value={i}>{v.field} is {v.value} ({v.count}×)</option>)}</select></label>
              {from && <label>To<input autoFocus list="dup-values" value={to} placeholder="The other department" onChange={(e) => change(e.target.value)} /><datalist id="dup-values">{(known[from.field] ?? []).filter((v) => v !== from.value).map((v) => <option key={v} value={v} />)}</datalist></label>}
            </div>
            {from && <label className="check"><input type="checkbox" checked={words} onChange={(e) => setWords(e.target.checked)} />Also change “{from.value}” in titles and texts</label>}
            {test && <small className="hint">{test.swapped} filter{test.swapped === 1 ? '' : 's'} will change.{test.untouched.length ? ` These don’t filter on it and stay the same: ${test.untouched.map((t) => `“${t}”`).join(', ')}. Check them in the copy.` : ''}</small>}
            {test && <small className="hint">Currencies are not changed: if the other department uses another one, check “Currency” on its numbers.</small>}
          </>
        ) : <p>Nothing on this page has a filter, so this makes an exact copy.</p>}
        <label className="dup-name">Name of the new page<input value={name} onChange={(e) => { setNamed(true); setName(e.target.value) }} /></label>
        {clash && <small className="hint">There is already a page with this name.</small>}
        <div className="dialog-btns"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={!name.trim() || (!!from && !goal)}>Duplicate</button></div>
      </form>
    </div>
  )
}

/** "Add from a file or text": reads it, matches its tables to this server by name, and says what it found before adding it. */
export function AddPartDialog({ pageName, portal, onClose, onAdd }: { pageName: string; portal: boolean; onClose: () => void; onAdd: (p: Pick<Part, 'kind' | 'layout'>) => void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const read = useMemo(() => (text.trim() ? readPart(text) : undefined), [text]), wrong = read?.ok && read.kind === 'element' && portal
  useEscape(onClose)
  const file = async (f?: File) => { setErr(''); if (!f) return; if (f.size > 5e6) { setErr('That file is too big to be a page.'); return } setText(await f.text()) }
  const run = async () => {
    if (!read?.ok) return
    setBusy(true); setErr('')
    try {
      const cat = await buildCatalog()
      await addViews(cat, read.refs, planMapping(read.refs, cat))
      const m = applyMapping(read.layout, planMapping(read.refs, cat)), gone = m.unmatched.tables + m.unmatched.connections
      onAdd({ kind: read.kind, layout: m.layout })
      if (gone || m.droppedViews) toast(`Added. ${gone ? `${gone} table${gone === 1 ? '' : 's'} or connection${gone === 1 ? '' : 's'} could not be found here: pick them in the settings.` : `${m.droppedViews} saved view${m.droppedViews === 1 ? '' : 's'} could not be found here, so every row is shown.`}`, 'error')
      else toast('Added.', 'ok')
    } catch (e) { setErr(String((e as Error).message ?? e)); setBusy(false) }
  }
  return (
    <div className="dialog-bg" onClick={onClose}>
      <div className="dialog wide" role="dialog" aria-modal="true" aria-label="Add a page or an element" onClick={(e) => e.stopPropagation()}>
        <h3>Add a page or an element</h3>
        <p>Paste what was copied with “Copy as text”, or choose the saved file. A page is added at the end of the list; an element at the bottom of “{pageName}”. Nothing already here is changed.</p>
        <input type="file" accept=".json,application/json" aria-label="File with a page or an element" onChange={(e) => void file(e.target.files?.[0])} />
        <textarea rows={8} spellCheck={false} aria-label="The copied text" value={text} placeholder="{ … }" onChange={(e) => setText(e.target.value)} />
        {read && !read.ok && <small className="ss-err" role="alert">{read.error}</small>}
        {err && <small className="ss-err" role="alert">{err}</small>}
        {read?.ok && <small className="hint" role="status">Found {read.kind === 'page' ? `the page “${read.name}” with ${read.layout.pages[0].blocks.length} element${read.layout.pages[0].blocks.length === 1 ? '' : 's'}` : `the element “${read.name}”`}.{read.notes.length ? ' ' + read.notes.join(' ') : ''}</small>}
        {wrong && <small className="ss-err">This page is a portal page and holds no elements. Open another page first.</small>}
        <div className="dialog-btns"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={!read?.ok || busy || wrong} onClick={() => void run()}>{busy ? 'Adding…' : 'Add'}</button></div>
      </div>
    </div>
  )
}
