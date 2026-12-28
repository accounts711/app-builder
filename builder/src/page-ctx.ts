// What a page hands to its elements besides its dates: the text in its search box, and whether it is being printed.
import { createContext } from 'react'
import { AWAKE } from './live'
import type { LiveScope } from './live'

/** The page's search text ('' = nothing typed, or the page has no search box). */
export const PageSearchCtx = createContext('')
/** The page is being laid out for paper: lists show every row and every group is open. */
export const PrintCtx = createContext(false)
/** Whether the page is on screen or kept open in the background (see AppFrame): elements pass it to startLive. */
export const LiveScopeCtx = createContext<LiveScope>(AWAKE)
