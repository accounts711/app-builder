import { createContext } from 'react'
import type { Filter } from './types'

/**
 * Moving between pages of the running app from inside a block (a number tile that opens a page). `go` is set by the app
 * frame; `incoming` is a filter the previous page asked for, applied by blocks whose table has that field.
 */
export const NavCtx = createContext<{ go?: (pageId: string, filter?: Filter) => void; incoming?: Filter }>({})
