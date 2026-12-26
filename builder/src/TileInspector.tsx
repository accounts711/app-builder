import { clashText } from './filters'
import { useId } from 'react'
import { HexInput } from './chrome'
import type { Block, ColumnMeta, SSColorRule, TileConfig } from './types'
import './css/theme.css'

const TILE_EMOJI = ['🎟️', '🖌️', '✨', '🔥', '📦', '📞', '✅', '🏠', '🔁', '⚠️', '🧾', '👥']

/** How numbers are written: format, decimals and, for money, whose currency. */
function MoneyFields({ t, set, columns }: { t: TileConfig; set: (p: Partial<TileConfig>) => void; columns: ColumnMeta[] }) {
  const list = useId()
  return (
    <>
      <div className="frow">
        <label>Format
          <select value={t.format ?? ''} onChange={(e) => set({ format: (e.target.value || undefined) as TileConfig['format'] })}>
            <option value="">Plain</option><option value="number">Number (1,234)</option><option value="currency">Money (€)</option><option value="percent">Percent</option><option value="compact">Short (1.2k)</option>
          </select>
        </label>
        <label>Decimals<input type="number" min={0} max={6} value={t.decimals ?? ''} placeholder="auto" onChange={(e) => set({ decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(6, Math.round(+e.target.value))) })} /></label>
      </div>
      {t.format === 'currency' && (
        <label>Currency
          <select value={t.currency ?? ''} data-tile-currency="" onChange={(e) => set({ currency: (e.target.value || undefined) as TileConfig['currency'] })}>
            <option value="">{t.prefix ? 'As typed under “Before”' : 'Always €'}</option>
            <option value="EUR">Euro (€)</option><option value="GBP">Pound (£)</option><option value="USD">US dollar ($)</option>
            <option value="auto">The currency of the rows</option>
          </select>
        </label>
      )}
      {t.format === 'currency' && t.currency === 'auto' && (
        <label>Field with each row’s currency
          <input list={list} value={t.currencyField ?? ''} placeholder="Currency" onChange={(e) => set({ currencyField: e.target.value || undefined })} />
          <datalist id={list}>{columns.filter((x) => !x.pk).map((x) => <option key={x.title} value={x.title} />)}</datalist>
          <small>Two currencies are never added together: a warning shows instead of the number.</small>
        </label>
      )}
    </>
  )
}
/** A bar chart's numbers: the same choices as a tile's. */
export function TileMoney({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const t = block.config.tile ?? {}
  const set = (p: Partial<TileConfig>) => {
    const next = Object.fromEntries(Object.entries({ ...t, ...p }).filter(([, v]) => v !== undefined && v !== '')) as TileConfig
    onChange({ ...block, config: { ...block.config, tile: Object.keys(next).length ? next : undefined } })
  }
  return <MoneyFields t={t} set={set} columns={columns} />
}

/**
 * A number tile's look and what a click does. Sits under the Summarise / Field controls in the inspector. `pages` are the
 * app's pages, for "when clicked, open…".
 */
export function TileInspector({ block, columns, pages, onChange }: { block: Block; columns: ColumnMeta[]; pages: { id: string; name: string; blocks?: Block[] }[]; onChange: (b: Block) => void }) {
  const t: TileConfig = block.config.tile ?? {}
  const set = (p: Partial<TileConfig>) => {
    const next: TileConfig = { ...t, ...p }
    for (const k of Object.keys(next) as (keyof TileConfig)[]) if (next[k] === undefined || next[k] === '') delete next[k]
    onChange({ ...block, config: { ...block.config, tile: Object.keys(next).length ? next : undefined } })
  }
  // A list on the page this tile opens that is fixed to other values of the same field would open empty: said here, while it is being set up.
  const target = t.goto?.filter?.value ? pages.find((p) => p.id === t.goto!.pageId) : undefined
  const clashes = (target?.blocks ?? []).flatMap((b) => {
    if (b.tableId !== block.tableId || (b.connectionId ?? '') !== (block.connectionId ?? '')) return []
    const why = clashText(t.goto!.filter, b.config?.filters)
    return why ? [`“${b.title || 'An element'}” on that page: ${why.replace(/^This list /, 'it ')}`] : []
  })
  const rules = t.colors ?? []
  const updRule = (i: number, p: Partial<SSColorRule>) => set({ colors: rules.map((r, j) => (j === i ? { ...r, ...p } : r)) })
  const goto = t.goto
  const setGoto = (p: { pageId?: string; field?: string; value?: string }) => {
    const pageId = p.pageId ?? goto?.pageId
    if (!pageId) { set({ goto: undefined }); return }
    const field = 'field' in p ? p.field : goto?.filter?.field
    const value = 'value' in p ? p.value : goto?.filter?.value
    set({ goto: { pageId, filter: field ? { field, op: 'eq', value: value ?? '' } : undefined } })
  }
  const names = columns.map((c) => c.title)

  return (
    <details className="sect tile-insp" open={!!block.config.tile}>
      <summary>Tile look and click{block.config.tile ? ' · on' : ''}</summary>
      <div className="stack">
        <label>Caption under the number<input value={t.caption ?? ''} placeholder={`e.g. Pieces in storage (default: “${(block.config.agg ?? 'count')}${block.config.field && block.config.agg !== 'count' ? ' of ' + block.config.field : ''}”)`} onChange={(e) => set({ caption: e.target.value || undefined })} /></label>
        <label>Number colour<HexInput value={t.color} onChange={(v) => set({ color: v })} /></label>
        <label>Icon beside the number
          <div className="emojis">
            <button type="button" className={!t.icon ? 'on' : ''} title="No icon" onClick={() => set({ icon: undefined })}>∅</button>
            {TILE_EMOJI.map((e) => <button type="button" key={e} className={t.icon === e ? 'on' : ''} onClick={() => set({ icon: e })}>{e}</button>)}
          </div>
          <input value={t.icon ?? ''} placeholder="or type any emoji" maxLength={8} onChange={(e) => set({ icon: e.target.value || undefined })} />
        </label>
        <MoneyFields t={t} set={set} columns={columns} />
        <div className="frow">
          <label>Before<input value={t.prefix ?? ''} disabled={t.format === 'currency' && !!t.currency} placeholder="e.g. €" onChange={(e) => set({ prefix: e.target.value || undefined })} /></label>
          <label>After<input value={t.suffix ?? ''} placeholder="e.g. pieces" onChange={(e) => set({ suffix: e.target.value || undefined })} /></label>
        </div>
        <fieldset><legend>Colour by value</legend>
          {rules.map((r, i) => (
            <div key={i} className="rule-row">
            <div className="frow">
              <select value={r.op} aria-label="When" onChange={(e) => updRule(i, { op: e.target.value as SSColorRule['op'] })}>
                <option value="lt">below</option><option value="lte">at most</option><option value="gt">above</option><option value="gte">at least</option><option value="eq">exactly</option><option value="neq">not</option>
              </select>
              <input type="number" step="any" aria-label="Value" value={r.value} onChange={(e) => updRule(i, { value: Number(e.target.value) || 0 })} />
              <HexInput value={r.color} onChange={(v) => updRule(i, { color: v ?? '' })} />
               <button type="button" aria-label="Remove rule" onClick={() => set({ colors: rules.filter((_, j) => j !== i).length ? rules.filter((_, j) => j !== i) : undefined })}>✕</button>
            </div>
            {t.statusDot && <input value={r.label ?? ''} aria-label="What it means" placeholder="What it means, e.g. On target" onChange={(e) => updRule(i, { label: e.target.value || undefined })} />}
            </div>
          ))}
          <button type="button" onClick={() => set({ colors: [...rules, { op: 'gt', value: 0, color: '#16a34a' }] })}>+ Colour rule</button>
          {rules.length > 0 && <label className="check"><input type="checkbox" checked={t.statusDot ?? false} data-status-dot="" onChange={(e) => set({ statusDot: e.target.checked || undefined })} />Show a small dot with what it means in words</label>}
          <small className="hint">The first rule that matches wins. Example: above 20 → red, otherwise the colour above.</small>
        </fieldset>
        <fieldset><legend>When clicked</legend>
          <label>Open page
            <select value={goto?.pageId ?? ''} onChange={(e) => setGoto({ pageId: e.target.value || undefined })}>
              <option value="">Nothing happens</option>
              {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {goto?.pageId && (
            <>
              <label>…showing only records where
                <select value={goto.filter?.field ?? ''} onChange={(e) => setGoto({ field: e.target.value || undefined })}>
                  <option value="">(no filter)</option>
                  {names.map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
              {goto.filter?.field && <label>is<input value={goto.filter.value ?? ''} placeholder="this value" onChange={(e) => setGoto({ value: e.target.value })} /></label>}
              <small className="hint">The filter is applied to the elements on that page whose table has that field.</small>
              {clashes.map((c) => <small key={c} className="hint warn" role="alert">⚠ {c}</small>)}
            </>
          )}
        </fieldset>
      </div>
    </details>
  )
}
