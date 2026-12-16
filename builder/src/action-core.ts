// Pure helpers for buttons that write to the database themselves ("update", "duplicate" and "copy" buttons, no n8n). Only other pure files at run time, so tests can load this file directly.
import { allows } from './access-core.ts'
import type { ActionButton, ButtonCondition, NcRecord } from './types'

export const OPS: { op: ButtonCondition['op']; label: string; needsValue: boolean }[] = [
  { op: 'is', label: 'is', needsValue: true },
  { op: 'isnt', label: 'is not', needsValue: true },
  { op: 'empty', label: 'is empty', needsValue: false },
  { op: 'nempty', label: 'is not empty', needsValue: false },
]

const textOf = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

/** Does the record meet the button's "only when" rule? (No rule: always.) The server checks again with the same meaning. */
export function holds(cond: ButtonCondition | undefined, row: NcRecord): boolean {
  if (!cond || !cond.field) return true
  const text = textOf(row[cond.field])
  const want = String(cond.value ?? '')
  if (cond.op === 'empty') return text === ''
  if (cond.op === 'nempty') return text !== ''
  if (cond.op === 'isnt') return text.toLowerCase() !== want.toLowerCase()
  return text.toLowerCase() === want.toLowerCase()
}

/** Every rule on a button, in order: the first "only when" and then the extra conditions. Rules with no field are skipped. */
export const rulesOf = (b: Pick<ActionButton, 'onlyWhen' | 'conditions'>): ButtonCondition[] =>
  [b.onlyWhen, ...(b.conditions ?? [])].filter((c): c is ButtonCondition => !!c && !!c.field)

/** Does the record meet ALL of the button's rules? (No rules: always.) */
export function holdsAll(b: Pick<ActionButton, 'onlyWhen' | 'conditions'>, row: NcRecord): boolean {
  return rulesOf(b).every((c) => holds(c, row))
}

export const isUpdate = (b: ActionButton) => b.kind === 'update'
export const isCopy = (b: ActionButton) => b.kind === 'copy'
/** Buttons this app carries out itself, so who may press them matters. Every other button sends the row to n8n. */
export const writes = (b: ActionButton) => b.kind === 'update' || b.kind === 'duplicate' || b.kind === 'copy'

/** Who sees an update, duplicate or copy button: admins, and the roles and named people ticked on it. Before anyone has signed in (the builder canvas) it shows. */
export function canPress(b: ActionButton, role?: string, user?: string): boolean {
  if (!writes(b) || !role || role === 'editor') return true
  return allows(b.roles, role, user)
}

/** The path part of a pasted n8n webhook address (or the path itself), for showing which workflow a button calls. */
export function workflowName(webhook: string): string {
  const s = (webhook ?? '').trim()
  if (!s) return ''
  try { return new URL(s).pathname } catch { return s.startsWith('/') ? s : '/' + s }
}

/**
 * "Status → Paid, Paid on → today": what pressing the button does, in a line. Mentions the value it asks for and the workflow it
 * runs afterwards; a copy button says how many fields it carries over.
 */
export function summary(b: ActionButton): string {
  const parts = (b.set ?? []).filter((s) => s.field).map((s) => `${s.field} → ${s.value === '' ? 'empty' : s.value}`)
  if (b.prompt?.field) parts.push(`${b.prompt.field} → what you type`)
  if (isCopy(b)) {
    const n = (b.copyFields ?? []).length
    parts.unshift(n ? `Copies ${n} ${n === 1 ? 'field' : 'fields'} into a new record` : 'Makes an empty new record')
  }
  let text = parts.length ? parts.join(', ') : 'Nothing set yet'
  if (isUpdate(b) && b.webhook) text += `, then runs ${workflowName(b.webhook)}`
  return text
}

/** The rule (or rules, joined with "and") in words, for the tooltip of a button that cannot be used on this record. */
export function conditionText(c?: ButtonCondition | (ButtonCondition | undefined)[]): string {
  const list = (Array.isArray(c) ? c : [c]).filter((x): x is ButtonCondition => !!x && !!x.field)
  return list.map((x) => {
    const o = OPS.find((y) => y.op === x.op) ?? OPS[0]
    return `${x.field} ${o.label}${o.needsValue ? ` “${x.value ?? ''}”` : ''}`
  }).join(' and ')
}
