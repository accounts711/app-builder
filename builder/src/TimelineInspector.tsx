import { ColorInput } from './CalendarInspector'
import { isDateColumn } from './timeline-core'
import type { Block, BlockConfig, ColumnMeta, TimelineConfig } from './types'

/** Settings for a timeline element: which dates make the bars, what they say, how they are grouped and coloured, how many days show. */
export function TimelineInspector({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const c = block.config
  const tl: TimelineConfig = c.timeline ?? {}
  const set = (p: Partial<TimelineConfig>) => onChange({ ...block, config: { ...c, timeline: { ...tl, ...p } } as BlockConfig })
  const names = columns.filter((x) => !x.pk).map((x) => x.title)
  const dates = columns.filter(isDateColumn).map((x) => x.title)
  const selects = columns.filter((x) => x.uidt === 'SingleSelect').map((x) => x.title)
  const groupable = columns.filter((x) => !x.pk && !['Attachment', 'LongText'].includes(x.uidt)).map((x) => x.title)
  const Pick = ({ label, value, opts, onPick, none = '— none —' }: { label: string; value?: string; opts: string[]; onPick: (v?: string) => void; none?: string }) => (
    <label>{label}
      <select value={value ?? ''} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">{none}</option>
        {opts.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  )

  if (!block.tableId) return <small className="hint">Choose a table above, then pick the start date field.</small>
  return (
    <>
      <small className="hint">Each record becomes a bar from its start date to its end date, laid over a week or more at a time.</small>
      <fieldset className="tl-insp"><legend>Dates</legend>
        <Pick label="Start date" value={tl.startField} opts={dates.length ? dates : names} onPick={(v) => set({ startField: v })} none="— choose a date field —" />
        {tl.startField && !dates.includes(tl.startField) && <small className="hint">That is not a date field, so bars may not appear.</small>}
        {dates.length === 0 && columns.length > 0 && <small className="hint">This table has no date fields. Showing all fields.</small>}
        <Pick label="End date (optional: bars run to this day)" value={tl.endField} opts={dates.filter((d) => d !== tl.startField)} onPick={(v) => set({ endField: v })} />
      </fieldset>
      <fieldset className="tl-insp"><legend>What the bars say</legend>
        <Pick label="Title" value={tl.titleField} opts={names} onPick={(v) => set({ titleField: v })} none="— first text field —" />
        <label>Or build the title<input placeholder="{Name} · {Role}" value={tl.titleTemplate ?? ''} onChange={(e) => set({ titleTemplate: e.target.value || undefined })} />
          <small>Use {'{Field name}'} to insert values. This overrides the title field.</small></label>
      </fieldset>
      <fieldset className="tl-insp"><legend>Rows and colours</legend>
        <Pick label="One row per" value={tl.groupField} opts={groupable} onPick={(v) => set({ groupField: v })} none="— each record on its own —" />
        <Pick label="Colour bars by" value={tl.colorField} opts={selects} onPick={(v) => set({ colorField: v })} none="— one colour for all —" />
        {tl.colorField
          ? <small className="hint">Bars take the colours of that field’s choices, as set in NocoDB. Records with no choice use the colour below.</small>
          : selects.length === 0 && columns.length > 0 && <small className="hint">Only single-select fields can colour the bars; this table has none.</small>}
        <label>Bar colour<ColorInput value={tl.color} onChange={(v) => set({ color: v || undefined })} title="Leave empty to use the app’s interface colour" />
          <small>Leave empty to use the app’s interface colour.</small></label>
      </fieldset>
      <fieldset className="tl-insp"><legend>Days shown</legend>
        <label>Days at a time
          <select value={tl.days ?? 7} onChange={(e) => set({ days: +e.target.value as TimelineConfig['days'] })}>
            <option value={7}>A week (7 days)</option><option value={14}>Two weeks (14 days)</option><option value={30}>A month (30 days)</option>
          </select>
        </label>
        <label>Week starts on
          <select value={tl.weekStart ?? 1} onChange={(e) => set({ weekStart: +e.target.value as 0 | 1 })}><option value={1}>Monday</option><option value={0}>Sunday</option></select>
        </label>
      </fieldset>
    </>
  )
}
