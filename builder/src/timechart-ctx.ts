// The app's shared "Matching fields" map (layout.fieldMap), handed to every "Chart over time" on the screen. The builder
// provides it at its canvas and AppFrame provides it in Preview and the real app, so LiveBlock's props stay the same.
import { createContext } from 'react'
import type { FieldMap } from './timechart-core'

export const FieldMapCtx = createContext<FieldMap | undefined>(undefined)
