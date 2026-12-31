// Settings of a related list on a page, below the table, filters and sort every list has.
import { PeopleSettings } from './CardInspector'
import { useEffect, useState } from 'react'
import { getColumns } from './nocodb'
import { WhoPicker } from './Who'
import { RelatedSetupPanel } from './RelatedRecords'
import { headingFields } from './heading-core'
import { cleanPaths } from './related-core'
import { endFieldOf, LASTS_MIN, PAGE_LIST } from './relatedlist-core'
import type { Block, BlockConfig, ColumnMeta, PopupView, RecordItem, RelatedSetup } from './types'

const NUMBERS = new Set(['Number', 'Decimal', 'Rollup', 'Formula', 'Lookup', 'Links'])
const toggle = (list: string[], f: string, on: boolean) => { const n = on ? [...list.filter((x) => x !== f), f] : list.filter((x) => x !== f); return n.length ? n : undefined }

export function RelatedListInspector({ block, columns, popupViews, onChange, pageHasSearch }: { block: Block; columns: ColumnMeta[]; popupViews: PopupView[]; onChange: (b: Block) => void; pageHasSearch: boolean }) {
  const c = block.config, r: RelatedSetup = c.related ?? { paths: [], fields: [] }
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  const setR = (p: Partial<RelatedSetup>) => setC({ related: { ...r, ...p } })
  const path = cleanPaths(r)[0] ?? [], [steps, setSteps] = useState<ColumnMeta[][]>([])
  const key = path.map((h) => h.tableId ?? '').join('|')
  useEffect(() => { let on = true; Promise.all(key.split('|').map((t) => (t ? getColumns(t, block.connectionId).catch(() => []) : []))).then((x) => on && setSteps(x)); return () => { on = false } }, [key, block.connectionId])
  const ownEnd = c.endField ? undefined : endFieldOf({ ...c, lasts: undefined }, columns)   // the end the list goes by itself, unless it is told how long things last
  const names = columns.filter((x) => !x.pk && (!x.system || [c.startField, c.endField, c.placesField].includes(x.title))).map((x) => x.title), last = steps[steps.length - 1] ?? []
  const wrong = columns.length ? [...new Set([c.titleTemplate, c.headLead, c.headSub].flatMap((t) => headingFields(t)))].filter((f) => !columns.some((x) => x.title === f)) : []
  const pick = (label: string, value: string | undefined, none: string, on: (v?: string) => void) => (
    <label>{label}<select value={value ?? ''} onChange={(e) => on(e.target.value || undefined)}><option value="">{none}</option>{names.map((n) => <option key={n}>{n}</option>)}</select></label>
  )
  return (
    <>
      <details className="sect" open><summary>Each row’s heading</summary>
        <div className="stack">
          <label>Heading<input value={c.titleTemplate ?? ''} placeholder="{Starts At|time} · {Title}" onChange={(e) => setC({ titleTemplate: e.target.value || undefined })} /></label>
          <small className="hint">Fields in curly brackets. <code>|time</code> or <code>|date</code> shows only that part of a date.</small>
          <label>Large words at the left<input value={c.headLead ?? ''} placeholder="{Starts At|time}" onChange={(e) => setC({ headLead: e.target.value || undefined })} /></label>
          <small className="hint">With these, the heading is in three parts: when, what, and how many. The heading above is then the part in the middle, so leave the time out of it.</small>
          {c.headLead && <label>Small words under those<input value={c.headSub ?? ''} placeholder="to {Ends At|time}" onChange={(e) => setC({ headSub: e.target.value || undefined })} /></label>}
          {wrong.length > 0 && <small className="ss-err" role="alert">Not a field of this table: {wrong.join(', ')}.</small>}
          <fieldset><legend>Under the heading</legend>{names.map((n) => <label key={n} className="check"><input type="checkbox" checked={!!c.lineFields?.includes(n)} onChange={(e) => setC({ lineFields: toggle(c.lineFields ?? [], n, e.target.checked) })} />{n}</label>)}</fieldset>
          <label className="check"><input type="checkbox" checked={!!c.sameHeading} onChange={(e) => setC({ sameHeading: e.target.checked || undefined })} />Rows with the same heading are shown as one</label>
          <label>Word after the count<input value={c.countLabel ?? ''} placeholder="e.g. people" onChange={(e) => setC({ countLabel: e.target.value || undefined })} /></label>
          <label>The count is
            <select value={r.countBy ? `${r.countBy.step}|${r.countBy.field}` : ''} onChange={(e) => { const [step, ...f] = e.target.value.split('|'); setR({ countBy: e.target.value ? { step: +step, field: f.join('|') } : undefined }) }}>
              <option value="">how many rows are listed</option>
              {r.countBy && !steps[r.countBy.step]?.some((x) => x.title === r.countBy!.field) && <option value={`${r.countBy.step}|${r.countBy.field}`}>{r.countBy.field}</option>}
              {steps.flatMap((cols, i) => cols.filter((x) => NUMBERS.has(x.uidt)).map((x) => <option key={`${i}|${x.title}`} value={`${i}|${x.title}`}>{path[i]?.linkField}: “{x.title}” added up</option>))}
            </select>
            <small>Added up over the linked records, and never less than the rows listed.</small>
          </label>
          {r.countBy && r.countBy.step < path.length - 1 && <label>Its count before refunds
            <select value={r.countBy.issued ?? ''} onChange={(e) => setR({ countBy: { ...r.countBy!, issued: e.target.value || undefined } })}>
              <option value="">— the count is always right —</option>
              {r.countBy.issued && !steps[r.countBy.step]?.some((x) => x.title === r.countBy!.issued) && <option>{r.countBy.issued}</option>}
              {(steps[r.countBy.step] ?? []).filter((x) => NUMBERS.has(x.uidt) && x.title !== r.countBy!.field).map((x) => <option key={x.title}>{x.title}</option>)}
            </select>
            <small>For a count that can lag behind a refund: rows your filters leave out (refunded) that it has not taken off yet are taken off.</small>
          </label>}
          <label>Room for how many<select value={c.placesField ?? ''} onChange={(e) => setC({ placesField: e.target.value || undefined })}><option value="">— not shown —</option>{c.placesField && !columns.some((x) => x.title === c.placesField) && <option>{c.placesField}</option>}{columns.filter((x) => NUMBERS.has(x.uidt)).map((x) => <option key={x.title}>{x.title}</option>)}</select><small>Shows “9 of 12” and a bar.</small></label>
          {r.countBy && <label>Warning when some have no row here<input value={c.gapNote ?? ''} placeholder="{missing ticket/tickets} sold without a name here" onChange={(e) => setC({ gapNote: e.target.value || undefined })} /></label>}
          <label>Clicking the open button shows
            <select value={c.recordViewId ?? ''} onChange={(e) => setC({ recordViewId: e.target.value || undefined })}><option value="">All its fields</option>{popupViews.map((v) => <option key={v.id} value={v.id}>Saved: {v.name}</option>)}</select>
          </label>
        </div>
      </details>
      <details className="sect" open><summary>Open and finished</summary>
        <div className="stack">
          <label>Open to begin with<select value={c.open ?? 'none'} onChange={(e) => setC({ open: e.target.value === 'none' ? undefined : e.target.value as BlockConfig['open'] })}><option value="none">None</option><option value="first">The first</option><option value="first-upcoming">The first that isn’t over</option><option value="all">All</option></select></label>
          <label className="check"><input type="checkbox" checked={!!c.finishedLast} onChange={(e) => setC({ finishedLast: e.target.checked || undefined })} />What is over moves to the end</label>
          {pick('Starts at', c.startField, c.dateScope?.field ? `the date field above (${c.dateScope.field})` : '— choose —', (startField) => setC({ startField }))}
          {pick('Ends at', c.endField, ownEnd ? `the end that goes with it (${ownEnd})` : '— work it out from the start —', (endField) => setC({ endField }))}
          <label>Counts as on now, minutes before it starts<input type="number" min={0} max={600} value={c.soonMin ?? ''} placeholder="0" onChange={(e) => setC({ soonMin: e.target.value ? Math.max(0, +e.target.value) : undefined })} /></label>
          {!c.endField && <label>Lasts (minutes){ownEnd && <small>Leave this empty to go by “{ownEnd}”.</small>}<input type="number" min={1} max={1440} value={c.lasts ?? ''} placeholder={String(LASTS_MIN)} onChange={(e) => setC({ lasts: e.target.value ? Math.max(1, +e.target.value) : undefined })} /></label>}
          <label>Words when there is nothing<input value={c.emptyState ?? ''} placeholder="Nothing here." onChange={(e) => setC({ emptyState: e.target.value || undefined })} /></label>
        </div>
      </details>
      <details className="sect" open><summary>Rows under each one</summary>
        <RelatedSetupPanel it={{ id: PAGE_LIST, kind: 'related', related: r } as RecordItem} rootTable={block.tableId} conn={block.connectionId} popupViews={popupViews} onChange={(related) => setC({ related })} onPage />
        {path.length > 0 && <div className="stack"><PeopleSettings value={r.people} columns={last} grouped={!!r.groupBy} onChange={(people) => setR({ people })} /></div>}
        {pageHasSearch && <div className="stack">
          <label className="check"><input type="checkbox" checked={c.pageSearch !== false} onChange={(e) => setC({ pageSearch: e.target.checked ? undefined : false })} />The page’s search box filters this list</label>
          {c.pageSearch !== false && last.length > 0 && <fieldset><legend>Also search in</legend>{last.filter((x) => !x.pk && !(r.fields ?? []).includes(x.title)).map((x) => <label key={x.title} className="check"><input type="checkbox" checked={!!r.searchFields?.includes(x.title)} onChange={(e) => setR({ searchFields: toggle(r.searchFields ?? [], x.title, e.target.checked) })} />{x.title}</label>)}</fieldset>}
        </div>}
      </details>
      <details className="sect" open={!!c.editable}><summary>Editing{c.editable ? ' · on' : ''}</summary>
        <div className="stack">
          <label className="check"><input type="checkbox" checked={!!c.editable} onChange={(e) => setC({ editable: e.target.checked || undefined, ...(e.target.checked && !c.editRoles ? { editRoles: ['supervisor'] } : {}) })} />Let people change the fields ticked above, right in the list</label>
          {c.editable && <><fieldset><legend>Who can edit (admins always can)</legend><WhoPicker value={c.editRoles ?? []} onChange={(editRoles) => setC({ editRoles })} /></fieldset>
            <label className="check"><input type="checkbox" checked={c.editClick === 'single'} onChange={(e) => setC({ editClick: e.target.checked ? 'single' : undefined })} />One click starts editing (dropdowns and tick boxes always do)</label></>}
        </div>
      </details>
    </>
  )
}
