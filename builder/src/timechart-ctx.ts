// The app's shared "Matching fields" map (layout.fieldMap), handed to every "Chart over time" on the screen. The builder
// provides it at its canvas and AppFrame provides it in Preview and the real app, so LiveBlock's props stay the same.
import { createContext } from 'react'
import type { FieldMap } from './timechart-core'
import type { Block } from './types'

export const FieldMapCtx = createContext<FieldMap | undefined>(undefined)

/** What the charts of a page share: the app's own department colours, the page's elements (for the short names a tile gives) and the page itself. */
export const ChartsCtx = createContext<{ colours?: Record<string, string>; blocks?: Block[]; pageId?: string }>({})
