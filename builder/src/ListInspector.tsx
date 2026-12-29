// Settings lists share: what their searches look through, pasting many numbers, rows that start hidden, what a group's heading
// says, and how any element prints. Also the page's own search box and Print button (beside the page name in the builder).
import { useId, useState } from 'react'
import { Popover } from './chrome'
import { FiltersEditor } from './FilterEditor'
import { headingFields } from './heading-core'
import type { Block, BlockConfig, ColumnMeta, Page } from './types'

type SetC = (p: Partial<BlockConfig>) => void
const toggle = (list: string[], f: string, on: boolean) => (on ? [...list.filter((x) => x !== f), f] : list.filter((x) => x !== f))
/** Fields that can hold a number to look up or a text to search. */
export const LOOKUP = new Set(['SingleLineText', 'LongText', 'Email', 'PhoneNumber', 'URL', 'Number', 'Decimal', 'ID', 'AutoNumber', 'Formula', 'Lookup', 'Rollup', 'Barcode', 'SingleSelect', 'MultiSelect', 'LinkToAnotherRecord'])

export function Fields({ legend, hint, picked, columns, onChange }: { legend: string; hint: string; picked: string[]; columns: ColumnMeta[]; onChange: (f: string[]) => void }) {
  const gone = columns.length ? picked.filter((f) => !columns.some((c) => c.title === f)) : []
  return (
    <fieldset className="pick-fields"><legend>{legend}</legend>
      <small className="hint">{hint}</small>
      {gone.map((f) => <label key={f} className="check"><input type="checkbox" checked onChange={() => onChange(picked.filter((x) => x !== f))} />{f} <small className="hint">(not in this table now)</small></label>)}
      {columns.map((c) => <label key={c.title} className="check"><input type="checkbox" checked={picked.includes(c.title)} onChange={(e) => onChange(toggle(picked, c.title, e.target.checked))} />{c.title}</label>)}
    </fieldset>
  )
}

/** "Search, pasted numbers and hidden rows" of a grid, board, gallery or timeline. */
export function LookupInspector({ block, columns, onChange, pageHasSearch }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void; pageHasSearch: boolean }) {
  const c = block.config
  const setC: SetC = (p) => onChange({ ...block, config: { ...c, ...p } })
  const can = columns.filter((x) => LOOKUP.has(x.uidt))
  const [pasteOn, setPasteOn] = useState(!!c.paste), [hideOn, setHideOn] = useState(!!c.startHidden)
  const on = [c.paste?.fields?.length && 'paste numbers', c.startHidden?.filters?.length && 'some start hidden'].filter(Boolean)
  return (
    <details className="sect" open={on.length > 0} data-lookup="">
      <summary>Finding things{on.length ? ` · ${on.join(', ')}` : ''}</summary>
      <div className="stack">
        <label className="check"><input type="checkbox" checked={!!c.toolsPanel} onChange={(e) => setC({ toolsPanel: e.target.checked || undefined })} />Filters, pasted numbers and hidden rows together in one panel</label>
        {pageHasSearch && <label className="check"><input type="checkbox" checked={c.pageSearch !== false} onChange={(e) => setC({ pageSearch: e.target.checked ? undefined : false })} />The page’s search box filters this list</label>}
        <Fields legend="Also search in" hint="A search looks through the fields shown. Tick others it should find people by, such as a phone number." columns={can} picked={c.searchFields ?? []} onChange={(f) => setC({ searchFields: f.length ? f : undefined })} />
        <label className="check"><input type="checkbox" checked={pasteOn} onChange={(e) => { setPasteOn(e.target.checked); setC({ paste: e.target.checked ? { fields: [] } : undefined }) }} />A box to paste many numbers in</label>
        {pasteOn && <>
          <Fields legend="The numbers are in" hint="Up to 100 numbers with commas, spaces or new lines between them. Each must match exactly (capitals don’t matter), and the ones not found are listed." columns={can} picked={c.paste?.fields ?? []} onChange={(fields) => setC({ paste: { ...c.paste, fields } })} />
          <label>Name of the box<input value={c.paste?.label ?? ''} placeholder="Paste numbers" onChange={(e) => setC({ paste: { fields: [], ...c.paste, label: e.target.value || undefined } })} /></label>
          <label>Grey text in the box<input value={c.paste?.placeholder ?? ''} placeholder="Several at once: commas, spaces or new lines between them" onChange={(e) => setC({ paste: { fields: [], ...c.paste, placeholder: e.target.value || undefined } })} /></label>
        </>}
        <label className="check"><input type="checkbox" checked={hideOn} onChange={(e) => { setHideOn(e.target.checked); setC({ startHidden: e.target.checked ? { filters: [] } : undefined }) }} />Some rows start hidden</label>
        {hideOn && <>
          <FiltersEditor filters={c.startHidden?.filters ?? []} columns={columns} onChange={(filters) => setC({ startHidden: { ...c.startHidden, filters } })} legend="Hide rows where (all must match)" hint="e.g. Stage is any of Sent Home, Cancelled. A pasted number is always shown." />
          <label>Words beside the tick box<input value={c.startHidden?.label ?? ''} placeholder="Also show the hidden ones" onChange={(e) => setC({ startHidden: { filters: [], ...c.startHidden, label: e.target.value || undefined } })} /></label>
        </>}
      </div>
    </details>
  )
}

/** What the headings of a grouped grid or gallery say, and what rows with nothing in the group-by field go by. */
export function HeadingSettings({ c, setC, columns }: { c: BlockConfig; setC: SetC; columns: ColumnMeta[] }) {
  if (!c.groupBy) return null
  const wrong = columns.length ? headingFields(c.groupHeading).filter((f) => !columns.some((x) => x.title === f)) : []
  return (
    <>
      <label>When that field is empty, group by
        <select value={c.groupFallback ?? ''} onChange={(e) => setC({ groupFallback: e.target.value || undefined })}>
          <option value="">— one “(empty)” group —</option>
          {columns.filter((x) => !x.pk && x.title !== c.groupBy).map((x) => <option key={x.title}>{x.title}</option>)}
        </select>
      </label>
      <label>Heading of each group
        <input value={c.groupHeading ?? ''} placeholder="{name} · {count} pieces" onChange={(e) => setC({ groupHeading: e.target.value || undefined })} />
      </label>
      <small className="hint">Empty = the name and a count. In your own words: <code>{'{name}'}</code> <code>{'{count}'}</code>, and with a field’s name <code>{'{earliest:Field|time}'}</code> <code>{'{latest:Field}'}</code> <code>{'{list:Field}'}</code> <code>{'{sum:Field}'}</code> <code>{'{Field}'}</code> (the first value). For example <code>{'{name} · {count} pieces · from {earliest:Collection Time|time} · {list:Box}'}</code></small>
      {wrong.length > 0 && <small className="ss-err" role="alert">Not a field of this table: {wrong.join(', ')}.</small>}
    </>
  )
}

/** How an element prints. */
export function PrintSettings({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  const c = block.config, value = c.printHide ? 'hide' : c.printBreak ? 'break' : ''
  return (
    <label>When the page is printed
      <select value={value} onChange={(e) => onChange({ ...block, config: { ...c, printHide: e.target.value === 'hide' || undefined, printBreak: e.target.value === 'break' || undefined } })}>
        <option value="">Follows what is above it</option><option value="break">Starts on a new sheet</option><option value="hide">Left out</option>
      </select>
    </label>
  )
}

/** "Search and print" beside the page name: one search box for the page, and a Print button. */
export function PageToolsMenu({ page, onChange }: { page: Page; onChange: (p: Partial<Pick<Page, 'search' | 'print' | 'oneRow'>>) => void }) {
  const [open, setOpen] = useState(false), heading = useId()
  const s = page.search, p = page.print
  const said = [s?.enabled && 'search', p?.enabled && 'print'].filter(Boolean).join(', ')
  return (
    <div className="rel">
      <button className="accessbtn" aria-expanded={open} title="A search box for the whole page, and a Print button" onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>🔎 {said ? `Tools: ${said}` : 'Tools'}</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right wide dr-menu">
          <div className="pop-title" id={heading}>Search and print</div>
          <label className="check pop-check"><input type="checkbox" checked={!!s?.enabled} onChange={(e) => onChange({ search: e.target.checked ? { ...s, enabled: true } : s?.placeholder ? { ...s, enabled: false } : undefined })} />One search box for the whole page</label>
          {s?.enabled ? <label className="pop-field">Grey text in the box<input value={s.placeholder ?? ''} placeholder="Search this page: a name, phone or number" onChange={(e) => onChange({ search: { enabled: true, ...(e.target.value ? { placeholder: e.target.value } : {}) } })} /></label>
            : <small className="hint pad-s">Filters every list on the page at once. Names are found with or without accents, phone numbers however they are spaced, and several numbers together.</small>}
          {(s?.enabled || page.dateRange?.enabled) && <label className="check pop-check"><input type="checkbox" checked={!!page.oneRow} onChange={(e) => onChange({ oneRow: e.target.checked || undefined })} />Dates and search on one row that stays in view</label>}
          <label className="check pop-check"><input type="checkbox" checked={!!p?.enabled} onChange={(e) => onChange({ print: e.target.checked ? { ...p, enabled: true } : undefined })} />A Print button</label>
          {p?.enabled ? <>
            <label className="pop-field">Words on the button<input value={p.label ?? ''} placeholder="Print" onChange={(e) => onChange({ print: { ...p, label: e.target.value || undefined } })} /></label>
            <label className="pop-field">A new sheet starts
              <select value={p.breaks ?? 'marked'} onChange={(e) => onChange({ print: { ...p, breaks: e.target.value === 'lists' ? 'lists' : undefined } })}>
                <option value="marked">only at elements set to do so</option><option value="lists">at every list</option>
              </select>
            </label>
          </> : <small className="hint pad-s">Prints the page without the menus, with every row and group open.</small>}
        </Popover>
      )}
    </div>
  )
}
