import { DEMO } from './demo'
import { stepName, stepWhy } from './action-core'
import type { ActionButton, Block, NcRecord } from './types'

/** Accepts a pasted n8n webhook URL (or just a path) and keeps only the path + query. */
export function webhookPath(input: string): string {
  const s = input.trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    return u.pathname + u.search
  } catch {
    return s.startsWith('/') ? s : '/' + s
  }
}

export const n8nPrefix = (conn?: string) => '/n8n' + (conn ? `/@${conn}` : '')

/** Something to press in a message, such as Undo. */
export interface ToastAction { label: string; run: () => void | Promise<void> }
/** `about`: a later message about the same thing takes the place of this one. */
export function notify(message: string, kind: 'ok' | 'error' = 'ok', action?: ToastAction, about?: string) {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { message, kind, action, about } }))
}

export function payload(button: ActionButton, block: Block, record: NcRecord, test = false, extra: Record<string, unknown> = {}) {
  return {
    ...extra,
    source: 'nocodb-app-builder',
    test,
    button: { id: button.id, label: button.label },
    block: { id: block.id, title: block.title, type: block.type },
    tableId: block.tableId,
    viewId: block.viewId,
    record,
    triggeredAt: new Date().toISOString(),
  }
}

/** POSTs the record to the button's n8n webhook (via the app server, which adds any n8n auth header). Returns a short message. */
export async function runAction(button: ActionButton, block: Block, record: NcRecord, test = false, extra: Record<string, unknown> = {}): Promise<string> {
  if (!button.webhook) throw new Error('This button has no webhook yet.')
  const body = payload(button, block, record, test, extra)
  const path = webhookPath(button.webhook)
  if (DEMO) return `Demo mode: would POST ${path} with ${Object.keys(record).length} fields${extra.rows ? ` and ${(extra.rows as unknown[]).length} rows` : ''}`
  const r = await fetch(n8nPrefix(button.connectionId) + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = (await r.text()).slice(0, 160)
  if (!r.ok) throw new Error(stepWhy(r.status, text))
  return text && !text.startsWith('{') ? text : 'Sent to n8n'
}

/** The longest a person waits for a workflow's answer. The workflow itself is not stopped: when it answers later, that is said then. */
export const ANSWER_WAIT = 10000
const why = (e: unknown) => (e instanceof TypeError ? 'the app could not be reached' : String((e as Error).message ?? e).replace(/\.$/, ''))
const late = Symbol('late')
const inTime = <T>(work: Promise<T>) => { let t = 0; return Promise.race([work, new Promise<typeof late>((r) => { t = window.setTimeout(() => r(late), ANSWER_WAIT) })]).finally(() => clearTimeout(t)) }
let steps = 0
/**
 * Runs a button's workflow and says how it went. `saved`: the record was changed first and stays changed whatever happens here, so
 * "Try again" only calls the workflow. True when it answered well in time.
 */
export async function nextStep(button: ActionButton, block: Block, record: NcRecord, saved: boolean, extra?: Record<string, unknown>, about = `step${++steps}`): Promise<boolean> {
  const name = stepName(button), again: ToastAction = { label: 'Try again', run: async () => { await nextStep(button, block, record, saved, extra, about) } }
  const failed = (e: unknown) => notify(saved ? `Saved, but the next step (${name}) could not be started: ${why(e)}.` : `“${button.label || name}” did not work: ${why(e)}.`, 'error', again, about)
  const work = runAction(button, block, record, false, extra)
  try {
    const got = await inTime(work)
    if (got !== late) { notify(got, 'ok', undefined, about); return true }
    notify(`${saved ? `Saved, but the next step (${name})` : `“${button.label || name}” was sent, but it`} has not answered after ${ANSWER_WAIT / 1000} seconds. It may still be running: check before you try again.`, 'error', again, about)
    work.then((m) => notify(`${name}: ${m}`, 'ok', undefined, about), failed)
  } catch (e) { failed(e) }
  return false
}
/** The same for several records, one after another. It stops at the first that fails: the others would fail, and wait, the same way. */
export async function sendEach(button: ActionButton, block: Block, rows: NcRecord[]): Promise<{ sent: number; left: NcRecord[]; why: string }> {
  for (let i = 0; i < rows.length; i++) {
    const work = runAction(button, block, rows[i])
    try {
      if (await inTime(work) === late) { work.catch(() => {}); return { sent: i + 1, left: rows.slice(i + 1), why: `n8n has not answered after ${ANSWER_WAIT / 1000} seconds; the last one sent may still be running` } }
    } catch (e) { return { sent: i, left: rows.slice(i), why: why(e) } }
  }
  return { sent: rows.length, left: [], why: '' }
}

export async function checkN8n(conn?: string): Promise<string> {
  if (DEMO) return 'Demo mode: n8n not contacted'
  const r = await fetch(n8nPrefix(conn) + '/healthz')
  if (!r.ok) throw new Error(`n8n answered ${r.status}. Check the n8n connection in Settings.`)
  return 'Connected to n8n'
}
