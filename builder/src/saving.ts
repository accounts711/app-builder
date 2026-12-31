import { useEffect, useReducer } from 'react'
import { notify } from './n8n'
import { notSavedText, onSaving, runningNow, whyOf } from './saving-core'

/** Draws again whenever something starts or stops being saved (see saving-core.ts). */
export function useSaving() {
  const [, again] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onSaving(again), [])
}

/** Says that a change was not saved, with "Try again" that sends the very same change. The message stays until it is pressed or closed. */
export function notSaved(what: string, value: unknown, e: unknown, retry?: () => void | Promise<unknown>) {
  if ((e as { replaced?: boolean })?.replaced) return   // changed again since: that later change says how it went
  notify(notSavedText(what, value, whyOf(e)), 'error', retry && { label: 'Try again', run: async () => { await retry() } }, (e as { cell?: string })?.cell)
}

// Leaving the page while something is being saved asks first. (iPads do not ask: there the request itself is finished by the browser, see `write` in api.ts.)
if (typeof window !== 'undefined') window.addEventListener('beforeunload', (e) => { if (runningNow().length) e.preventDefault() })
