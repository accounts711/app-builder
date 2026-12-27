// Settings for dates: which dates one element shows (DateScopeControl, in the settings panel), and a page's own date range
// (DateRangeMenu, beside the page title in the builder).
import { useId, useState } from 'react'
import { Popover } from './chrome'
import { cleanSel, presetsOf, defaultSel, PAGE_PRESETS, rangeKey } from './daterange-core'
import { useToday } from './daterange-ctx'
import { CustomDates } from './DateRangeBar'
import { sayDates, USUAL_RULES } from './date-basis-core'
import { asCustom, canFollow, figuresOf, followPage, followTables, guessDateField, needsDateField, switchRange } from './datescope-core'
import { getColumns } from './nocodb'
import { isRealDateField, RANGE_LABELS, RANGE_OPTIONS } from './timechart-core'
import type { TcRange } from './timechart-core'
import type { Block, ColumnMeta, DateScope, Page, PageDateRange } from './types'
import './css/daterange.css'

/** A range picked from the list, with two date boxes for custom dates. */
function RangePicker({ label, range: saved, from, to, onChange }: { label: string; range?: TcRange; from?: string; to?: string; onChange: (r: { range: TcRange; from?: string; to?: string }) => void }) {
  const today = useToday(), range = rangeKey(saved)   // "ytd" in a hand-written design is this year so far
  // custom dates start from the days shown so far, so there are always two dates to change
  const pick = (r: TcRange) => onChange(r === 'custom' ? asCustom(cleanSel(range, from, to) ?? { range: 'last28' }, today) : { range: r })
  return (
    <>
      <label className="pop-field">{label}
        <select value={range ?? ''} onChange={(e) => pick(e.target.value as TcRange)}>
          {!range && <option value="">choose…</option>}
          {RANGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {range === 'custom' && <CustomDates from={from} to={to} onChange={(f, t) => onChange({ range: 'custom', from: f, to: t })} />}
    </>
  )
}

/**
 * Which dates an element shows: the page's date range, its own, or every date. `columns` = the fields a date condition can be put on
 * (only real date fields are offered: the database can't compare dates kept as text).
 */
export function DateScopeControl({ block, columns, onChange, pageHasRange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void; pageHasRange: boolean }) {
  const s = block.config.dateScope, mode = s?.mode ?? 'none'
  const chart = block.type === 'timechart', calendar = block.type === 'calendar'
  // nothing to choose for a chart on a page without dates: it has its own time range
  if (!canFollow(block.type) || (chart && !pageHasRange && mode !== 'page')) return null
  const set = (n: DateScope | undefined) => { const { dateScope: _was, ...rest } = block.config; onChange({ ...block, config: n ? { ...rest, dateScope: n } : rest }) }
  const dates = columns.filter(isRealDateField)
  const needsField = !chart && !calendar
  const pick = (m: DateScope['mode']) => {
    const field = s?.field ?? (needsField ? guessDateField(columns) : undefined)
    const keep = field ? { field } : {}
    if (m === 'none') set(s?.field ? { mode: 'none', ...keep } : undefined)   // "every date" is what an element without the setting does
    else if (m === 'page') set({ mode: 'page', ...keep })
    else set(chart ? undefined : { mode: 'fixed', ...keep, ...(cleanSel(s?.range, s?.from, s?.to) ?? { range: 'last28' }) })
  }
  // a super sum's figures can each have a date field of their own: then the element needs none
  const figs = figuresOf(block).filter((f) => f.tableId && f.dateScope !== 'none')
  const ownFields = figs.length > 0 && figs.every((f) => f.dateField)
  const none = chart ? 'Its own time range' : calendar ? 'Opens on today' : 'Every date'
  const missing = !!s?.field && columns.length > 0 && !dates.some((c) => c.title === s.field)
  return (
    <fieldset className="dr-scope" data-date-scope={block.type}><legend>Dates</legend>
      <label>Shows
        <select value={chart && mode !== 'page' ? 'none' : mode} onChange={(e) => pick(e.target.value as DateScope['mode'])}>
          {(pageHasRange || mode === 'page') && <option value="page">Follow the page’s date range</option>}
          {!chart && <option value="fixed">{calendar ? 'Opens on its own range' : 'Its own range'}</option>}
          <option value="none">{none}</option>
        </select>
      </label>
      {mode === 'page' && !pageHasRange && <small className="hint">This page has no date range at the moment, so {chart ? 'the chart uses its own time range' : calendar ? 'the calendar opens on today' : 'every date is shown'}. Switch one on with “Dates” beside the page name.</small>}
      {mode === 'fixed' && !chart && <RangePicker label="Range" range={s?.range} from={s?.from} to={s?.to} onChange={(r) => set({ mode: 'fixed', ...(s?.field ? { field: s.field } : {}), ...r })} />}
      {calendar && mode !== 'none' && <small className="hint">The calendar opens on the month the range ends in. No entries are hidden, and people can still move to other months.</small>}
      {needsField && mode !== 'none' && (
        <label>Date field
          <select value={s?.field ?? ''} onChange={(e) => { const { field: _was, ...rest } = s!; set(e.target.value ? { ...rest, field: e.target.value } : rest) }}>
            <option value="">{ownFields ? 'Each figure’s own' : '— choose —'}</option>
            {missing && <option value={s!.field}>{s!.field} (not a date field here)</option>}
            {dates.map((c) => <option key={c.title}>{c.title}</option>)}
          </select>
          {!dates.length && columns.length > 0
            ? <small>This table has no date field. Dates kept as text can’t be used here.</small>
            : ownFields ? <small>Each figure uses a date field of its own.</small>
            : !s?.field ? <small className="ss-err">Until a date field is picked, every date is shown.</small> : null}
        </label>
      )}
    </fieldset>
  )
}

/** "Dates" beside the page name in the builder: the page's date range, what people can pick, and which elements follow it. */
export function DateRangeMenu({ page, onChange, onBlocks }: { page: Page; onChange: (d: PageDateRange | undefined) => void; onBlocks: (fn: (b: Block[]) => Block[]) => void }) {
  const [open, setOpen] = useState(false)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const heading = useId()
  const d = page.dateRange, on = !!d?.enabled
  const opening = defaultSel(d), offered = presetsOf(d)
  const patch = (p: Partial<PageDateRange>) => {
    const n: PageDateRange = { enabled: true, ...d, ...p }
    for (const k of ['from', 'to', 'presets', 'compare', 'note', 'step', 'stepBy', 'look'] as const) if (n[k] === undefined) delete n[k]
    onChange(n)
  }
  const tick = (r: TcRange) => {
    const list = RANGE_OPTIONS.map((o) => o.value).filter((v) => (v === r ? !offered.includes(r) : offered.includes(v)))
    patch({ presets: list.join() === PAGE_PRESETS.join() ? undefined : list })
  }
  const can = page.blocks.filter((b) => canFollow(b.type)), follow = can.filter((b) => b.config?.dateScope?.mode === 'page')
  const todo = can.filter(needsDateField)
  const followAll = async () => {
    setBusy(true)
    // look the tables' fields up first, so an element whose table has just one date field is ready straight away
    const key = (conn: string | undefined, table: string) => `${conn ?? ''}|${table}`, known = new Map<string, string | undefined>()
    await Promise.all(followTables(page.blocks).map(async ([conn, table]) => { known.set(key(conn, table), guessDateField(await getColumns(table, conn).catch(() => []))) }))
    onBlocks((bs) => followPage(bs, (conn, table) => known.get(key(conn, table))))
    setBusy(false); setSaid('Done. Filters already set on an element still count as well.')
  }
  const names = (l: Block[]) => l.map((b) => `“${b.title || 'Element'}”`).join(', ')
  return (
    <div className="rel">
      <button className="accessbtn" aria-expanded={open} title="A date range at the top of this page that its elements can follow" onClick={(e) => { e.stopPropagation(); setSaid(''); setOpen(!open) }}>📅 {on ? `Dates: ${RANGE_LABELS[opening.range]}` : 'Dates: off'}</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right wide dr-menu">
          <div className="pop-title" id={heading}>Dates for the whole page</div>
          <label className="check pop-check"><input type="checkbox" checked={on} onChange={(e) => onChange(switchRange(d, e.target.checked))} />Show a date range at the top of this page</label>
          {!on ? <small className="hint pad-s">People pick the dates once, and every element that follows shows the same days.</small> : (
            <>
              <label className="pop-field">People choose
                <select value={d?.look ?? ''} data-date-look="" onChange={(e) => patch({ look: e.target.value === 'day' ? 'day' : undefined })}><option value="">a range of dates</option><option value="day">one day at a time</option></select>
              </label>
              {d?.look === 'day' ? <small className="hint pad-s">The page opens on today, with the day in large words, arrows, a date box and a Today button. Days still to come can be picked too.</small> : <>
              <RangePicker label="The page opens on" range={opening.range} from={opening.from} to={opening.to} onChange={(r) => patch({ default: r.range, from: r.from, to: r.to })} />
              <div className="pop-title">People can pick</div>
              <div className="dr-choices">
                {RANGE_OPTIONS.map((o) => <label key={o.value}><input type="checkbox" checked={offered.includes(o.value)} disabled={offered.length === 1 && offered[0] === o.value} onChange={() => tick(o.value)} />{o.label}</label>)}
              </div>
              <label className="check pop-check"><input type="checkbox" checked={d?.step !== false} data-step="" onChange={(e) => patch({ step: e.target.checked ? undefined : false })} />Arrows to go back and forward</label>
              {d?.step !== false && <label className="pop-field">Each press moves by
                <select value={d?.stepBy ?? 'auto'} data-step-by="" onChange={(e) => patch({ stepBy: e.target.value === 'auto' ? undefined : e.target.value as 'week' })}>
                  <option value="auto">the length of the range picked</option>
                  <option value="week">one week, Monday to Sunday</option>
                  <option value="month">one month</option>
                </select>
              </label>}
              </>}
              <label className="pop-field">Figures that read “the period before” use
                <select value={d?.compare === 'lastYear' ? 'lastYear' : 'prev'} onChange={(e) => patch({ compare: e.target.value === 'lastYear' ? 'lastYear' : undefined })}>
                  <option value="prev">the same length of time just before</option>
                  <option value="lastYear">the same time last year</option>
                </select>
              </label>
              <label className="pop-field">How this page counts (a line under the dates)
                <textarea rows={3} value={d?.note ?? ''} placeholder="e.g. Sales count on the day the order was made" onChange={(e) => patch({ note: e.target.value || undefined })} />
              </label>
              {!d?.note && <div className="dr-follow"><button type="button" onClick={() => patch({ note: USUAL_RULES })}>Write the usual rules</button></div>}
              <div className="pop-title">Elements</div>
              <div className="dr-follow">
                <span>{!can.length ? 'No element on this page can follow the dates yet.' : `${follow.length} of ${can.length} element${can.length === 1 ? '' : 's'} that can follow these dates ${follow.length === 1 ? 'does' : 'do'}.`}</span>
                {follow.length < can.length && <button type="button" disabled={busy} onClick={() => void followAll()}>{busy ? 'Looking up date fields…' : 'Make every element on this page follow it'}</button>}
                <button type="button" onClick={() => { onBlocks(sayDates); setSaid('Done. Each element that goes by a date now says which one, under its title.') }}>Say on every element which date counts</button>
                <span role="status">{said}</span>
                {todo.length > 0 && <small className="ss-err">Still showing every date until you pick a date field in the settings: {names(todo)}.</small>}
              </div>
              <small className="hint pad-s">New elements follow the dates by themselves. Each one can be changed under Dates in its settings.</small>
            </>
          )}
        </Popover>
      )}
    </div>
  )
}
