import { useState } from 'react'
import { LINK_DISPLAY_LABELS, LINKABLE_TYPES } from './link-core'
import { CardInspector } from './CardInspector'
import { HeadingSettings } from './ListInspector'
import type { LinkDisplay } from './link-core'
import { currencyCode } from './currency-core'
import { currencyFieldOf, dateLookText } from './data'
import { ymd } from './filter-core'
import { FILTER_OPS, OP_LABELS } from './types'
import type { Block, BlockConfig, CondRule, CellFormat, ColumnMeta, CurrencyChoice, DateLook, GridColumn, GridStyle } from './types'

type Tab = 'columns' | 'style' | 'rules'
const FORMATS: CellFormat[] = ['text', 'number', 'currency', 'percent', 'date', 'badge', 'checkbox']

function Color({ label, value, onChange }: { label: string; value?: string; onChange: (v?: string) => void }) {
  return (
    <label className="row">{label}
      <span className="colorpick">
        <input type="color" value={value || '#888888'} onChange={(e) => onChange(e.target.value)} />
        {value && <button onClick={() => onChange(undefined)}>reset</button>}
      </span>
    </label>
  )
}

export function GridInspector({ block, columns, onChange }: {
  block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void
}) {
  const [tab, setTab] = useState<Tab>('columns')
  const c = block.config
  const s = c.style ?? {}
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  const setS = (p: Partial<GridStyle>) => setC({ style: { ...s, ...p } })

  // Columns are materialised on first edit so order/labels/etc. become explicit.
  const all: GridColumn[] = c.columns ?? columns.filter((x) => !x.pk).map((x) => ({ field: x.title, hidden: c.fields?.length ? !c.fields.includes(x.title) : !!x.system }))
  const setCol = (i: number, p: Partial<GridColumn>) => setC({ columns: all.map((k, j) => (j === i ? { ...k, ...p } : k)) })
  const moveCol = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= all.length) return
    const n = [...all]; [n[i], n[j]] = [n[j], n[i]]; setC({ columns: n })
  }
  const rules = c.rules ?? []
  const setRule = (i: number, p: Partial<CondRule>) => setC({ rules: rules.map((r, j) => (j === i ? { ...r, ...p } : r)) })
  const names = columns.map((x) => x.title)

  return (
    <div className="grid-insp">
      <CardInspector block={block} columns={columns} onChange={onChange} />
      <div className="tabs">
        {(['columns', 'style', 'rules'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === 'columns' && (
        <div className="stack">
          {all.map((k, i) => {
            const uidt = columns.find((x) => x.title === k.field)?.uidt ?? ''
            // A field that can hold web links: choose how they show. Pictures get a size too, unless shown as plain text.
            const linkable = LINKABLE_TYPES.has(uidt)
            return (
              <details key={k.field} className="colcfg">
                <summary>
                  <input type="checkbox" checked={!k.hidden} onClick={(e) => e.stopPropagation()} onChange={(e) => setCol(i, { hidden: !e.target.checked })} />
                  <span className="colname">{k.label || k.field}</span>
                  <button onClick={(e) => { e.preventDefault(); moveCol(i, -1) }}>↑</button>
                  <button onClick={(e) => { e.preventDefault(); moveCol(i, 1) }}>↓</button>
                </summary>
                <label>Header label<input value={k.label ?? ''} placeholder={k.field} onChange={(e) => setCol(i, { label: e.target.value || undefined })} /></label>
                <label>Format
                  <select value={k.format ?? 'text'} onChange={(e) => setCol(i, { format: e.target.value as CellFormat })}>
                    {FORMATS.map((f) => <option key={f}>{f}</option>)}
                  </select>
                </label>
                <label>Align
                  <select value={k.align ?? 'left'} onChange={(e) => setCol(i, { align: e.target.value as GridColumn['align'] })}>
                    <option>left</option><option>center</option><option>right</option>
                  </select>
                </label>
                <label>Width (px, blank = auto)<input type="number" value={k.width ?? ''} onChange={(e) => setCol(i, { width: e.target.value ? +e.target.value : undefined })} /></label>
                {['number', 'currency', 'percent'].includes(k.format ?? '') && (
                  <label>Decimals<input type="number" min={0} max={6} value={k.decimals ?? ''} onChange={(e) => setCol(i, { decimals: e.target.value ? +e.target.value : undefined })} /></label>
                )}
                {k.format === 'currency' && (
                  <label>Currency
                    {/* a sign typed as the prefix gives way to the chosen currency (it would show twice, or be wrong on other rows) */}
                    <select value={k.currency ?? ''} onChange={(e) => setCol(i, { currency: (e.target.value || undefined) as CurrencyChoice | undefined, ...(e.target.value && currencyCode(k.prefix) ? { prefix: undefined } : {}) })}>
                      <option value="">No sign (or type one as the prefix)</option>
                      <option value="EUR">Euro (€)</option><option value="GBP">Pounds (£)</option><option value="USD">US dollars ($)</option>
                      <option value="auto">Each row’s own currency</option>
                    </select>
                  </label>
                )}
                {k.format === 'currency' && k.currency === 'auto' && (
                  <>
                    <label>Field that holds the currency
                      <select value={currencyFieldOf(k)} onChange={(e) => setCol(i, { currencyField: e.target.value === 'Currency' ? undefined : e.target.value })}>
                        {!names.includes(currencyFieldOf(k)) && <option value={currencyFieldOf(k)}>{currencyFieldOf(k)} (not in this table)</option>}
                        {names.map((n) => <option key={n}>{n}</option>)}
                      </select>
                    </label>
                    <p className="hint">It should say EUR, GBP or USD (or €, £, $). A row that says anything else shows the amount with no sign.</p>
                  </>
                )}
                {k.format === 'date' && (
                  <label>Date style
                    <select value={k.dateLook ?? ''} onChange={(e) => setCol(i, { dateLook: (e.target.value || undefined) as DateLook | undefined })}>
                      <option value="">Numbers ({new Date().toLocaleDateString()})</option>
                      <option value="day">Day and month ({dateLookText(ymd(new Date()), 'day')})</option>
                      <option value="week">Week, by its Monday ({dateLookText(ymd(new Date()), 'week')})</option>
                    </select>
                  </label>
                )}
                {linkable && (
                  <label title="Web addresses show as pictures or short links (only in the text format; prefix and suffix don’t apply to them)">Links
                    <select value={k.links ?? 'auto'} onChange={(e) => setCol(i, { links: e.target.value === 'auto' ? undefined : e.target.value as LinkDisplay })}>
                      {(Object.keys(LINK_DISPLAY_LABELS) as LinkDisplay[]).map((d) => <option key={d} value={d}>{LINK_DISPLAY_LABELS[d]}</option>)}
                    </select>
                  </label>
                )}
                {(uidt === 'Attachment' || (linkable && k.links !== 'text')) && (
                  <label>Picture size
                    <select value={k.imgSize ?? 'small'} onChange={(e) => setCol(i, { imgSize: e.target.value as GridColumn['imgSize'] })}>
                      <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
                    </select>
                  </label>
                )}
                <label>Prefix<input value={k.prefix ?? ''} onChange={(e) => setCol(i, { prefix: e.target.value || undefined })} /></label>
                <label>Suffix<input value={k.suffix ?? ''} onChange={(e) => setCol(i, { suffix: e.target.value || undefined })} /></label>
                <label className="check"><input type="checkbox" checked={!!k.bold} onChange={(e) => setCol(i, { bold: e.target.checked })} />Bold</label>
              </details>
            )
          })}
        </div>
      )}

      {tab === 'style' && (
        <div className="stack">
          <label>Row density
            <select value={s.density ?? 'normal'} onChange={(e) => setS({ density: e.target.value as GridStyle['density'] })}>
              <option>compact</option><option>normal</option><option>comfortable</option>
            </select>
          </label>
          <label>Borders
            <select value={s.borders ?? 'rows'} onChange={(e) => setS({ borders: e.target.value as GridStyle['borders'] })}>
              <option value="none">none</option><option value="rows">row lines</option><option value="all">full grid</option>
            </select>
          </label>
          <label>Font size<input type="number" min={10} max={24} value={s.fontSize ?? ''} onChange={(e) => setS({ fontSize: e.target.value ? +e.target.value : undefined })} /></label>
          <label>Corner radius<input type="number" min={0} max={32} value={s.radius ?? ''} onChange={(e) => setS({ radius: e.target.value ? +e.target.value : undefined })} /></label>
          <label>Rows per page (0 = all)<input type="number" min={0} value={s.pageSize ?? 0} onChange={(e) => setS({ pageSize: +e.target.value })} /></label>
          {([['striped', 'Striped rows'], ['showRowNumbers', 'Row numbers'], ['search', 'Search box'], ['freezeFirst', 'Freeze first column (stays put when scrolling sideways)']] as const).map(([k, l]) => (
            <label key={k} className="check"><input type="checkbox" checked={!!s[k]} onChange={(e) => setS({ [k]: e.target.checked })} />{l}</label>
          ))}
          <label className="check"><input type="checkbox" checked={s.showHeader !== false} onChange={(e) => setS({ showHeader: e.target.checked })} />Show header</label>
          <label className="check"><input type="checkbox" checked={s.stickyHeader !== false} onChange={(e) => setS({ stickyHeader: e.target.checked })} />Sticky header</label>
          <label className="check"><input type="checkbox" checked={s.rowClick !== 'none'} onChange={(e) => setS({ rowClick: e.target.checked ? 'detail' : 'none' })} />Click row opens record</label>
          <Color label="Header background" value={s.headerBg} onChange={(v) => setS({ headerBg: v })} />
          <Color label="Header text" value={s.headerFg} onChange={(v) => setS({ headerFg: v })} />
          <Color label="Row background" value={s.rowBg} onChange={(v) => setS({ rowBg: v })} />
          <Color label="Stripe colour" value={s.stripeBg} onChange={(v) => setS({ stripeBg: v })} />
          <Color label="Text colour" value={s.textColor} onChange={(v) => setS({ textColor: v })} />
          <label>Group rows by
            <select value={c.groupBy ?? ''} onChange={(e) => setC({ groupBy: e.target.value || undefined })}>
              <option value="">— no groups —</option>
              {names.map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          <HeadingSettings c={c} setC={setC} columns={columns} />
          {c.groupBy && <p className="hint">Rows sit in sections, one per value, each with a count. Click a heading to fold it away. A dropdown field colours the headings.</p>}
          <label className="check">
            <input type="checkbox" checked={!!c.bulk} onChange={(e) => setC({ bulk: e.target.checked || undefined })} />
            Let people tick several rows and press a button for all of them
          </label>
          <p className="hint">Badge format: a dropdown field’s choices take their colours from NocoDB.</p>
        </div>
      )}

      {tab === 'rules' && (
        <div className="stack">
          <p className="hint">Highlight cells or whole rows when a condition matches.</p>
          {rules.map((r, i) => (
            <fieldset key={i} className="rule">
              <select value={r.field} onChange={(e) => setRule(i, { field: e.target.value })}>
                <option value="">field…</option>{names.map((n) => <option key={n}>{n}</option>)}
              </select>
              <select value={r.op} onChange={(e) => setRule(i, { op: e.target.value as CondRule['op'] })}>
                {FILTER_OPS.map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
              </select>
              {!['blank', 'notblank'].includes(r.op) && <input placeholder="value" value={r.value ?? ''} onChange={(e) => setRule(i, { value: e.target.value })} />}
              <Color label="Background" value={r.bg} onChange={(v) => setRule(i, { bg: v })} />
              <Color label="Text" value={r.fg} onChange={(v) => setRule(i, { fg: v })} />
              <label className="check"><input type="checkbox" checked={!!r.wholeRow} onChange={(e) => setRule(i, { wholeRow: e.target.checked })} />Whole row</label>
              <button onClick={() => setC({ rules: rules.filter((_, j) => j !== i) })}>Remove</button>
            </fieldset>
          ))}
          <button onClick={() => setC({ rules: [...rules, { field: names[0] ?? '', op: 'eq', value: '', bg: '#fde68a' }] })}>+ Add rule</button>
        </div>
      )}
    </div>
  )
}
