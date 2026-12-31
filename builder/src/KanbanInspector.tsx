import { SetValues } from './Actions'
import { stampFields } from './action-core'
import { allLanes, moveItem, setHidden } from './kanban-core'
import { soft } from './select-colors'
import { HeadingSettings } from './ListInspector'
import type { Block, BlockConfig, ColumnMeta } from './types'
import './css/boards.css'

/** The tick box that turns on choosing several records (grid, kanban and gallery share the wording). */
function BulkTick({ c, setC, what }: { c: BlockConfig; setC: (p: Partial<BlockConfig>) => void; what: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={!!c.bulk} onChange={(e) => setC({ bulk: e.target.checked || undefined })} />
      Let people tick several {what} and press a button for all of them
    </label>
  )
}

/** Kanban settings: the order of the columns, which are hidden, bulk ticks, and a note on what drag-and-drop needs. */
export function KanbanInspector({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const c = block.config
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  const col = c.groupBy ? columns.find((x) => x.title === c.groupBy) : undefined
  const lanes = allLanes(col?.options, c.laneOrder)
  const hidden = c.hiddenLanes ?? []
  // Dragging a card writes the group-by field, so that field must be editable in this block (the server checks the same rules).
  const dragReady = !!c.editable && col?.uidt === 'SingleSelect' && (c.editFields ? c.editFields.includes(c.groupBy ?? '') : !(c.columns ?? []).some((k) => k.field === c.groupBy && k.readOnly))
  const stamps = c.groupBy ? stampFields(c.actions, c.groupBy).filter((s) => !c.moveSet?.some((m) => m.field === s.field) && columns.some((x) => x.title === s.field)) : []

  return (
    <details className="sect" open>
      <summary>Columns{hidden.length ? ` · ${hidden.length} hidden` : ''}</summary>
      <div className="stack">
        {!c.groupBy ? (
          <small className="hint">Choose a “Group by” field above first.</small>
        ) : !col?.options?.length ? (
          <small className="hint">Columns follow the values in the data, in the order they appear. Group by a dropdown field to set their order and hide some.</small>
        ) : (
          <>
            <small>Columns show in this order, even when they are empty. Untick one to hide it.</small>
            {lanes.map((l, i) => {
              const sh = soft(col.colors?.[l])
              const on = !hidden.includes(l)
              return (
                <div className={'lane-row' + (on ? '' : ' off')} key={l}>
                  <input type="checkbox" checked={on} title={on ? 'Shown' : 'Hidden'} onChange={(e) => setC({ hiddenLanes: setHidden(hidden, l, !e.target.checked) })} />
                  <span className={'lane-row-name badge' + (sh ? ' tinted' : '')} style={sh ? { background: sh.bg, color: sh.fg } : undefined}>{l}</span>
                  <button type="button" disabled={i === 0} title="Move left" onClick={() => setC({ laneOrder: moveItem(lanes, i, -1) })}>↑</button>
                  <button type="button" disabled={i === lanes.length - 1} title="Move right" onClick={() => setC({ laneOrder: moveItem(lanes, i, 1) })}>↓</button>
                </div>
              )
            })}
            {(c.laneOrder || hidden.length > 0) && (
              <div className="row">
                {c.laneOrder && <button type="button" onClick={() => setC({ laneOrder: undefined })}>Reset order</button>}
                {hidden.length > 0 && <button type="button" onClick={() => setC({ hiddenLanes: undefined })}>Show all</button>}
              </div>
            )}
            <small>Values that are not choices of the field get a column after these, in the order they appear. Each column header takes the choice’s colour from NocoDB.</small>
          </>
        )}
        <BulkTick c={c} setC={setC} what="cards" />
        {c.groupBy && (dragReady || !!c.moveSet?.length) && (
          <fieldset className="fm-fields"><legend>Also set when a card is moved</legend>
            <SetValues a={{ id: 'move', label: '', webhook: '', set: c.moveSet }} cols={columns.filter((x) => x.title !== c.groupBy || !!c.moveSet?.some((s) => s.field === x.title))} block={block} upd={(p) => setC({ moveSet: p.set?.length ? p.set : undefined })}
              intro="For example the date of the change. Only for cards moved to another column, by dragging or with “Move to…”." />
            {stamps.map((s) => <button key={s.field} type="button" onClick={() => setC({ moveSet: [...(c.moveSet ?? []), s] })}>Set “{s.field}” to {s.value === 'now' ? 'now' : 'today'}, as the buttons here do</button>)}
          </fieldset>
        )}
        <small>
          Drag and drop between columns needs Editing turned on with “{c.groupBy || 'the group-by field'}” ticked as an editable field.
          {c.groupBy ? (dragReady ? ' It is: people who may edit can drag cards.' : ' Right now cards cannot be dragged.') : ''}
        </small>
      </div>
    </details>
  )
}

/** Gallery settings: collapsible groups and bulk ticks. */
export function GalleryInspector({ block, columns, onChange }: { block: Block; columns: ColumnMeta[]; onChange: (b: Block) => void }) {
  const c = block.config
  const setC = (p: Partial<BlockConfig>) => onChange({ ...block, config: { ...c, ...p } })
  return (
    <details className="sect" open={!!c.groupBy || !!c.bulk}>
      <summary>Groups and selecting{c.groupBy ? ` · by ${c.groupBy}` : ''}</summary>
      <div className="stack">
        <label>Group cards by
          <select value={c.groupBy ?? ''} onChange={(e) => setC({ groupBy: e.target.value || undefined })}>
            <option value="">— no groups —</option>
            {columns.filter((x) => !x.pk).map((x) => <option key={x.title}>{x.title}</option>)}
          </select>
        </label>
        <HeadingSettings c={c} setC={setC} columns={columns} />
        <small>Cards sit in sections, one per value, each with a count. Click a heading to fold it away. A dropdown field colours the headings.</small>
        <BulkTick c={c} setC={setC} what="cards" />
      </div>
    </details>
  )
}
