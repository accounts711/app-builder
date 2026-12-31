// The one value a button can ask for ("Prompt for a value"), when it is asked with a finger: which box and keyboard suit the
// field, what the box starts with, and what is sent. Only another pure file at run time, so tests load this file directly.
import { fromDateTimeLocal, stepOf, toDateTimeLocal, toTimeInput, widgetOf } from './form-core.ts'

export interface PromptBox { type: 'text' | 'number' | 'date' | 'datetime-local' | 'time'; inputMode?: 'text' | 'numeric' | 'decimal' | 'email' | 'url' | 'tel'; step?: string }
interface Col { title: string; uidt: string }

export function promptBox(col?: Col): PromptBox {
  switch (col && widgetOf(col)) {
    case 'number': return { type: 'number', inputMode: stepOf(col!) === '1' ? 'numeric' : 'decimal', step: 'any' }
    case 'date': return { type: 'date' }
    case 'datetime': return { type: 'datetime-local' }
    case 'time': return { type: 'time' }
    case 'email': return { type: 'text', inputMode: 'email' }   // never type=email / url: those refuse text the field itself takes
    case 'url': return { type: 'text', inputMode: 'url' }
    case 'tel': return { type: 'text', inputMode: 'tel' }
    default: return { type: 'text' }
  }
}

/** What the box starts with: the value the record has now, written the way that box wants it (or empty when it cannot show it). */
export function promptStart(col: Col | undefined, value: unknown): string {
  if (value === null || value === undefined || typeof value === 'object') return ''
  const s = String(value)
  const type = promptBox(col).type
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''
  if (type === 'datetime-local') return toDateTimeLocal(s)
  if (type === 'time') return toTimeInput(s)
  if (type === 'number') return s.trim() !== '' && Number.isFinite(Number(s)) ? s : ''
  return s
}

/** What is sent for what was typed: a date with a time goes as the exact moment (the box shows this device's own clock). */
export const promptAnswer = (col: Col | undefined, text: string): string => (promptBox(col).type === 'datetime-local' ? fromDateTimeLocal(text) ?? '' : text)
