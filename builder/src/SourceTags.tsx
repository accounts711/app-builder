import { sourceLabels } from './drill-core'
import type { Block, SourceTag } from './types'
import './css/results.css'

/** Where the numbers come from: small labels under the title. One that isn't connected yet is greyed, and says so. */
export function SourceTags({ sources }: { sources: unknown }) {
  const list = sourceLabels(sources)
  if (!list.length) return null
  return (
    <ul className="src-tags" aria-label="Where these numbers come from">
      {list.map((s, i) => <li key={i} className={s.pending ? 'pending' : undefined}>{s.name}{s.pending && <small> not connected yet</small>}</li>)}
    </ul>
  )
}

/** The settings for them: a name each, and whether it is connected yet. */
export function SourceTagsControl({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  const raw = Array.isArray(block.config.sources) ? block.config.sources : []
  const set = (list: SourceTag[]) => { const { sources: _was, ...rest } = block.config; onChange({ ...block, config: list.length ? { ...rest, sources: list } : rest }) }
  const nameOf = (s: SourceTag) => (typeof s === 'string' ? s : s?.name ?? ''), waits = (s: SourceTag) => typeof s === 'object' && s?.status === 'pending'
  const make = (name: string, pending: boolean): SourceTag => (pending ? { name, status: 'pending' } : name)
  const upd = (i: number, s: SourceTag) => set(raw.map((x, j) => (j === i ? s : x)))
  return (
    <details className="sect" open={raw.length > 0} data-source-tags="">
      <summary>Where the numbers come from{raw.length ? ` (${raw.length})` : ''}</summary>
      <div className="stack">
        {raw.map((s, i) => (
          <div className="frow" key={i}>
            <input value={nameOf(s)} aria-label={`Source ${i + 1}`} placeholder="e.g. Ticket shop" onChange={(e) => upd(i, make(e.target.value, waits(s)))} />
            <label className="check"><input type="checkbox" checked={waits(s)} onChange={(e) => upd(i, make(nameOf(s), e.target.checked))} />Not connected yet</label>
            <button type="button" aria-label={`Remove source ${i + 1}`} onClick={() => set(raw.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button type="button" onClick={() => set([...raw, ''])}>+ Source</button>
        <small className="hint">Small labels under the title. They are only words: they change nothing about which rows are read.</small>
      </div>
    </details>
  )
}
