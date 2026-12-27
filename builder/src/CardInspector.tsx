// Settings of a grid's cards (config.cards) and of linked people (related.people).
import { cardFields, MOST_ACROSS, peopleFields } from './card-core'
import type { Block, BlockConfig, CardLook, ColumnMeta, PeopleLook } from './types'

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) as T
const Missing = ({ fields, columns }: { fields: string[]; columns: ColumnMeta[] }) => {
  const wrong = columns.length ? fields.filter((f) => !columns.some((c) => c.title === f)) : []
  return wrong.length ? <small className="ss-err" role="alert">Not a field of this table: {wrong.join(', ')}.</small> : null
}
const Words = ({ label, value, onChange, placeholder, lines }: { label: string; value?: string; onChange: (v?: string) => void; placeholder?: string; lines?: boolean }) => (
  <label>{label}{lines ? <textarea rows={2} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value || undefined)} /> : <input value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value || undefined)} />}</label>
)
const Pick = ({ label, value, none, columns, onChange }: { label: string; value?: string; none: string; columns: ColumnMeta[]; onChange: (v?: string) => void }) => (
  <label>{label}<select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">{none}</option>{value && !columns.some((c) => c.title === value) && <option>{value}</option>}{columns.map((c) => <option key={c.title}>{c.title}</option>)}</select></label>
)
const HINT = <small className="hint">Fields in curly brackets: <code>{'{Name}'}</code> <code>{'{Date|date}'}</code> <code>{'{Time|time}'}</code> <code>{'{Time|time12}'}</code> (2:30 PM) <code>{'{Price|money}'}</code>. Each new line is a line of its own, left out when it has nothing to say.</small>

export function CardInspector({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const c = block.config, k = c.cards, setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } }), set = (p: Partial<CardLook>) => setC({ cards: clean({ ...k, ...p }) })
  return (
    <details className="sect" open={!!k} data-cards="">
      <summary>Cards{k ? ' · on' : ''}</summary>
      <div className="stack">
        <label>Rows are shown as<select value={k ? 'cards' : ''} onChange={(e) => setC({ cards: e.target.value ? { photo: columns.find((x) => x.uidt === 'Attachment')?.title } : undefined })}><option value="">a table</option><option value="cards">cards</option></select></label>
        {k && <>
          <Pick label="Photo at the left" value={k.photo} none="— no photo —" columns={columns.filter((x) => x.uidt === 'Attachment' || x.uidt === 'Lookup' || x.uidt === 'URL')} onChange={(photo) => set({ photo })} />
          {k.photo && <label>Photo size<select value={k.photoSize ?? 'small'} onChange={(e) => set({ photoSize: e.target.value === 'small' ? undefined : e.target.value as CardLook['photoSize'] })}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>}
          <Words label="Bold title" value={k.title} placeholder="#{Number}" onChange={(title) => set({ title })} />
          <Words lines label="Smaller lines under it" value={k.lines} placeholder="{Customer} · submitted {Submitted|date}" onChange={(lines) => set({ lines })} />
          {HINT}
          <Pick label="Coloured label beside the title" value={k.pill} none="— none —" columns={columns} onChange={(pill) => set({ pill })} />
          <Pick label="Dark label at the right" value={k.tag} none="— none —" columns={columns} onChange={(tag) => set({ tag })} />
          <label>Side by side, when there is room<select value={k.across ?? 1} onChange={(e) => set({ across: +e.target.value === 1 ? undefined : +e.target.value })}>{Array.from({ length: MOST_ACROSS }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          {c.groupBy ? <fieldset><legend>Top of each group’s card</legend>
            <small className="hint">Its bold words are “Heading of each group”, under Style.</small>
            <Words label="At the left, e.g. a time" value={k.groupLead} placeholder="{earliest:Collection Time|time}" onChange={(groupLead) => set({ groupLead })} />
            <Words lines label="Small lines under the heading" value={k.groupSub} placeholder="{Phone}" onChange={(groupSub) => set({ groupSub })} />
            <Words label="At the right" value={k.groupNote} placeholder="{count piece/pieces}" onChange={(groupNote) => set({ groupNote })} />
          </fieldset> : <small className="hint">To put a customer’s records in one card, choose “Group rows by” under Style.</small>}
          <Missing fields={cardFields(k)} columns={columns} />
          <small className="hint">Buttons sit at the right of each card, and colour rules for a whole row colour the card. Values are changed with buttons or in the record’s window, not on the card.</small>
        </>}
      </div>
    </details>
  )
}

export function PeopleSettings({ value: p, columns, grouped, onChange }: { value?: PeopleLook; columns: ColumnMeta[]; grouped: boolean; onChange: (p?: PeopleLook) => void }) {
  const set = (x: Partial<PeopleLook>) => onChange(clean({ ...p, ...x }))
  return (
    <fieldset><legend>How the rows look</legend>
      <label>Shown as<select value={p ? 'people' : ''} onChange={(e) => onChange(e.target.value ? {} : undefined)}><option value="">a table</option><option value="people">people: a name, small lines and the button</option></select></label>
      {p && <>
        <Words label="Bold name" value={p.title} placeholder="the first column" onChange={(title) => set({ title })} />
        <Words lines label="Small lines under it" value={p.under} placeholder="{list:Ticket Type}" onChange={(under) => set({ under })} />
        <Words lines label="Lines in the middle" value={p.side} placeholder={'Paid €{sum:Price|money}\nOrder {Order ID}'} onChange={(side) => set({ side })} />
        {grouped && <>
          <Words label="Words that open a group" value={p.openWords} placeholder="Show each one" onChange={(openWords) => set({ openWords })} />
          <Words lines label="Small lines under each one, once open" value={p.each} placeholder="{Ticket Type}" onChange={(each) => set({ each })} />
        </>}
        {HINT}
        <Missing fields={peopleFields(p)} columns={columns} />
        <fieldset><legend>Yellow notes, when there are any</legend>{columns.filter((c) => !c.pk).map((c) => <label key={c.title} className="check"><input type="checkbox" checked={!!p.notes?.includes(c.title)} onChange={(e) => set({ notes: e.target.checked ? [...(p.notes ?? []), c.title] : p.notes?.filter((x) => x !== c.title) })} />{c.title}</label>)}</fieldset>
      </>}
    </fieldset>
  )
}
