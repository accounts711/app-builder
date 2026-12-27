import { createContext } from 'react'
import type { RangeSel } from './daterange-core'
import type { Filter } from './types'

/**
 * Moving between pages of the running app from inside a block (a number tile that opens a page). `go` is set by the app
 * frame, `has` says whether this person has that page; `incoming` is a filter the previous page asked for, applied by blocks whose table has that field.
 */
export const NavCtx = createContext<{ go?: (pageId: string, filter?: Filter, dates?: RangeSel, only?: string) => void; has?: (pageId: string) => boolean; pageId?: string; incoming?: Filter; only?: string /* the one element `incoming` is for */ }>({})
