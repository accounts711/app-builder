import { undoChange } from './api'
import { notify } from './n8n'
import { buzz } from './touch'
import type { NcRecord } from './types'

/** Says a change was saved, with an Undo to press when it can be taken back. `apply` puts the old record back on the screen. */
export function saved(message: string, undo: string | undefined, apply: (row: NcRecord) => void) {
  buzz()
  notify(message, 'ok', undo ? {
    label: 'Undo',
    run: async () => { try { apply((await undoChange(undo)).row); notify('Undone.') } catch (e) { notify((e as Error).message, 'error') } },
  } : undefined)
}

/** What the message says after one value was changed: “Status: Ready”. Long text and pictures are not read back. */
export function savedText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return `“${field}” is empty now.`
  if (typeof value === 'object') return `“${field}” saved.`
  if (typeof value === 'boolean') return `“${field}” ${value ? 'ticked' : 'not ticked'}.`
  const t = String(value)
  return t.length > 40 ? `“${field}” saved.` : `“${field}” is now ${t}.`
}
