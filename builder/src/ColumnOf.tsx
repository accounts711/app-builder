import type { ReactNode } from 'react'
import { gridColumnOf } from './page-layout-core'
import type { Block } from './types'

/** Elements that sit under one another in one column of the page (Block.under). One by itself is drawn as it is. */
export function ColumnOf({ blocks, children }: { blocks: Block[]; children: ReactNode }) {
  if (blocks.length < 2) return <>{children}</>
  const [b] = blocks, span = b.span || 12
  return <div className={'col-stack' + (b.newRow ? ' row-start' : '')} style={{ gridColumn: gridColumnOf({ span, newRow: b.newRow }), ['--span' as string]: span }}>{children}</div>
}
