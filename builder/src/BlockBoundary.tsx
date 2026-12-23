import { Component, useContext } from 'react'
import type { ReactNode } from 'react'
import { EditCtx } from './editing'
import { gridColumnOf } from './page-layout-core'
import type { Block } from './types'

/** What the boundary needs of the editor's controls, so a broken element can still be picked, moved and deleted. */
interface EditControls { selected: boolean; onSelect: () => void; onMove: (d: -1 | 1) => void; onDelete: () => void }

/** Catches an error while drawing its children. A changed `block` (its settings were edited) tries again. */
class Catch extends Component<{ block: Block; children: ReactNode; fallback: (error: Error) => ReactNode }, { error?: Error; block?: Block }> {
  state: { error?: Error; block?: Block } = {}
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e : new Error(String(e)) } }
  static getDerivedStateFromProps(p: { block: Block }, s: { error?: Error; block?: Block }) {
    return p.block === s.block ? null : { block: p.block, error: undefined }
  }
  componentDidCatch(e: unknown) { console.error(`Element “${this.props.block.title || this.props.block.id}” (${this.props.block.type}) could not be drawn:`, e) }
  render() { return this.state.error ? this.props.fallback(this.state.error) : this.props.children }
}

function Problem({ block, edit, error }: { block: Block; edit?: EditControls; error: Error }) {
  const { role } = useContext(EditCtx)
  const span = Number.isFinite(block.span) ? block.span : 12
  return (
    <section data-block={block.id} className={'block' + (block.newRow ? ' row-start' : '') + (edit ? ' editable' : '') + (edit?.selected ? ' sel' : '')}
      style={{ gridColumn: gridColumnOf({ span, newRow: block.newRow }), ['--span' as string]: span }}
      onClick={edit ? (e) => { e.stopPropagation(); edit.onSelect() } : undefined}>
      <header>
        <span>{String(block.title || 'Element')}</span>
        {edit?.selected && (
          <span className="tools">
            <button onClick={(e) => { e.stopPropagation(); edit.onMove(-1) }} title="Move earlier">↑</button>
            <button onClick={(e) => { e.stopPropagation(); edit.onMove(1) }} title="Move later">↓</button>
            <button onClick={(e) => { e.stopPropagation(); edit.onDelete() }} title="Delete element">✕</button>
          </span>
        )}
      </header>
      <div className="empty err" role="alert">
        This block has a setting problem, so it can’t be shown.
        {edit || role === 'editor' ? <><br /><small>{error.message}</small></> : ' The rest of the page still works.'}
      </div>
    </section>
  )
}

/** Around every element on a page: one that can't be drawn shows a box in its place instead of blanking the app. */
export function BlockBoundary({ block, edit, children }: { block: Block; edit?: EditControls; children: ReactNode }) {
  return <Catch block={block} fallback={(error) => <Problem block={block} edit={edit} error={error} />}>{children}</Catch>
}

/** Around an element's settings panel. */
export function SettingsBoundary({ block, children }: { block: Block; children: ReactNode }) {
  return (
    <Catch block={block} fallback={(error) => (
      <div className="inspector">
        <h3>{String(block.title || 'Element')}</h3>
        <p className="hint" role="alert">These settings can’t be shown because one of them is damaged ({error.message}). The element is kept as it is. You can move or delete it with the arrows above it.</p>
      </div>
    )}>{children}</Catch>
  )
}
