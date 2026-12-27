// How a button is drawn: filled or an outline, square or rounded, in its own colour.
import { contrastOn } from './calendar'
import type { ActionButton } from './types'

type Look = Pick<ActionButton, 'color' | 'shape'>
const outline = (b: Look) => b.shape === 'outline' || b.shape === 'outline-pill'
export const shapeCls = (b: Look): string => (outline(b) ? ' b-outline' : '') + (b.shape === 'pill' || b.shape === 'outline-pill' ? ' b-pill' : '')
export const btnStyle = (b: Look) => (outline(b) ? (b.color ? { borderColor: b.color, color: b.color } : undefined) : b.color ? { background: b.color, borderColor: b.color, color: b.shape ? contrastOn(b.color) : '#fff' } : undefined)
