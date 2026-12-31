import { undoChange } from './api'
import { notify } from './n8n'
import { buzz } from './touch'
import type { NcRecord } from './types'

/**
 * Says a change was saved, with an Undo to press when it can be taken back. `apply` puts the old record back on the screen.
 * Gives that same Undo back, for whoever shows it beside the record too: it works once, wherever it is pressed.
 */
export function saved(message: string, undo: string | undefined, apply: (row: NcRecord) => void): (() => Promise<void>) | undefined {
  buzz()
  let used = false
  const run = async () => {
    if (used) return
    used = true
    try { apply((await undoChange(undo!)).row); notify('Undone.') } catch (e) {
      const s = (e as { status?: number }).status
      if (s === undefined || s >= 500) { used = false; notify(`Not undone yet: ${(e as Error).message}`, 'error', { label: 'Try again', run }) } else notify((e as Error).message, 'error')
    }
  }
  notify(message, 'ok', undo ? { label: 'Undo', run } : undefined)
  return undo ? run : undefined
}

/** What the message says after one value was changed: “Status: Ready”. Long text and pictures are not read back. */
export function savedText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return `“${field}” is empty now.`
  if (typeof value === 'object') return `“${field}” saved.`
  if (typeof value === 'boolean') return `“${field}” ${value ? 'ticked' : 'not ticked'}.`
  const t = String(value)
  return t.length > 40 ? `“${field}” saved.` : `“${field}” is now ${t}.`
}
