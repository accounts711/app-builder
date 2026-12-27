// The small tools above a list: the box to paste many numbers in, and the tick box for rows that start hidden. Also the search
// box of a whole page.
import { useId } from 'react'
import { MOST_NUMBERS, splitNumbers } from './lookup-core'
import type { BlockConfig } from './types'
import './css/lists.css'

export function PasteBox({ cfg, text, onText }: { cfg: NonNullable<BlockConfig['paste']>; text: string; onText: (t: string) => void }) {
  const id = useId()
  const { numbers, over } = splitNumbers(text)
  return (
    <div className="paste" onClick={(e) => e.stopPropagation()}>
      <label htmlFor={id}>{cfg.label || 'Paste numbers'}</label>
      <textarea id={id} rows={Math.min(5, Math.max(1, text.split('\n').length))} value={text} spellCheck={false} autoComplete="off" autoCapitalize="off"
        placeholder={cfg.placeholder || 'Several at once: commas, spaces or new lines between them'} onChange={(e) => onText(e.target.value)} />
      {text && <button type="button" onClick={() => onText('')}>Clear</button>}
      {numbers.length > 0 && <small>{numbers.length} number{numbers.length === 1 ? '' : 's'}</small>}
      {over > 0 && <small className="warn" role="alert">Only the first {MOST_NUMBERS} are looked up: {over} more {over === 1 ? 'was' : 'were'} left out.</small>}
    </div>
  )
}

/** Which pasted numbers were not found, and which are there but kept out by a filter. */
export function PasteResult({ asked, missing, filtered, sure }: { asked: number; missing: string[]; filtered: string[]; sure: boolean }) {
  return (
    <div className={'paste-res' + (missing.length ? ' warn' : '')} role="status">
      <b>{asked - missing.length} of {asked} found.</b>
      {missing.length > 0 && <> {sure ? 'Not found' : 'Not found in the rows that could be looked through'}: <span className="nums">{missing.map((n) => <code key={n}>{n}</code>)}</span></>}
      {filtered.length > 0 && <> Found, but left out by the search or filters: <span className="nums">{filtered.map((n) => <code key={n}>{n}</code>)}</span></>}
    </div>
  )
}

export function HiddenToggle({ label, on, onChange, hidden }: { label?: string; on: boolean; onChange: (v: boolean) => void; hidden?: number }) {
  return (
    <label className="check start-hidden" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />{label || 'Also show the hidden ones'}{!on && hidden ? ` (${hidden})` : ''}
    </label>
  )
}

/** The search box at the top of a page: filters every list on it. */
export function PageSearchBox({ text, placeholder, onText }: { text: string; placeholder?: string; onText: (t: string) => void }) {
  return (
    <div className="page-search" role="search">
      <input type="search" value={text} aria-label="Search this page" placeholder={placeholder || 'Search this page: a name, phone or number'} autoComplete="off"
        onChange={(e) => onText(e.target.value)}
        // (a one-line box would run pasted lines together)
        onPaste={(e) => { const t = e.clipboardData.getData('text'); if (!/[\r\n]/.test(t)) return; e.preventDefault(); const el = e.currentTarget; onText(el.value.slice(0, el.selectionStart ?? 0) + t.trim().replace(/[\r\n]+/g, ', ') + el.value.slice(el.selectionEnd ?? 0)) }}
        onKeyDown={(e) => { if (e.key === 'Escape') onText('') }} />
      {text && <button type="button" onClick={() => onText('')}>Clear</button>}
    </div>
  )
}
