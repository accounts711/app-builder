// A tile's second line: "⚠ 3 pieces not marked ready", "5 sessions · next at 14:00", "from {earliest:…}". It is written from the
// tile's own rows (narrowed by filters of its own), or from the related list the tile takes its number from.
import { Grey } from './Loading'
import { useContext } from 'react'
import { scopeSel } from './daterange-core'
import { DateRangeCtx, useToday } from './daterange-ctx'
import { figureRead, useFigureRows } from './figure-rows'
import { headingFields, headingText } from './heading-core'
import { totalsText } from './relatedlist-core'
import type { ListSays } from './list-totals'
import { datedFigure, figureDays } from './supersum-dates-core'
import type { Block, ColumnMeta, SSFigure, TileSub as Sub } from './types'

const MOST = 5000
const Line = ({ warn, children }: { warn?: boolean; children: React.ReactNode }) => <div className={'tile-sub' + (warn ? ' warn' : '')}>{children}</div>
const LOST = <Line warn>⚠ did not load</Line>

export function TileSubOfList({ sub, says }: { sub: Sub; says: ListSays | undefined }) {
  if (!says) return <Line><Grey w={72} /></Line>
  if (says === 'bad') return LOST
  return !says.count && sub.empty ? <Line>{sub.empty}</Line> : <Line warn={sub.warn}>{totalsText(sub.text, says)}</Line>
}

export function TileSubOfTable({ block, sub, columns }: { block: Block; sub: Sub; columns: ColumnMeta[] }) {
  const c = block.config, page = useContext(DateRangeCtx), sel = scopeSel(c.dateScope, page?.sel), today = useToday(!!sel), compare = page?.compare ?? 'none'
  const fig: SSFigure = { id: 'sub', name: 'sub', tableId: block.tableId, connectionId: block.connectionId, viewId: block.viewId, agg: 'count', filters: [...(c.filters ?? []), ...(sub.filters ?? [])], limit: MOST }
  // only the fields the words use (a name the list can't carry: every field)
  const want = new Set([...headingFields(sub.text), c.dateScope?.field]), names = columns.filter((x) => x.pk || want.has(x.title)).map((x) => x.title)
  const fields = names.length && !names.some((f) => /[,()]/.test(f) || f !== f.trim()) ? names : undefined
  const read = figureRead('sub', datedFigure(fig, c.dateScope, sel, compare, today), figureDays(fig, c.dateScope, sel, compare, today), fields)
  const got = useFigureRows(columns.length ? [read] : [], c.refreshSec).sub
  if (!got || got.key !== read.key) return <Line><Grey w={72} /></Line>
  if (got.err) return LOST
  if (!got.rows.length) return sub.empty ? <Line>{sub.empty}</Line> : null
  return <Line warn={sub.warn}>{sub.warn && '⚠ '}{got.rows.length >= MOST && 'at least '}{headingText(sub.text, '', got.rows, columns)}</Line>
}
