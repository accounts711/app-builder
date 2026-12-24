import { DEMO } from './demo'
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
export function notify(message: string, kind: 'ok' | 'error' = 'ok', action?: ToastAction) {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { message, kind, action } }))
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
  if (!r.ok) throw new Error(`n8n ${r.status}${text ? ': ' + text : ''}`)
  return text && !text.startsWith('{') ? text : 'Sent to n8n'
}

export async function checkN8n(conn?: string): Promise<string> {
  if (DEMO) return 'Demo mode: n8n not contacted'
  const r = await fetch(n8nPrefix(conn) + '/healthz')
  if (!r.ok) throw new Error(`n8n answered ${r.status}. Check the n8n connection in Settings.`)
  return 'Connected to n8n'
}
