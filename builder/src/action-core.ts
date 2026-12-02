// Pure helpers for "update" buttons (buttons that change the record itself, no n8n). Only other pure files at run time, so tests can load this file directly.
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

export const isUpdate = (b: ActionButton) => b.kind === 'update'

/** Who sees an update button: admins, and the roles and named people ticked on it. Before anyone has signed in (the builder canvas) it shows. */
export function canPress(b: ActionButton, role?: string, user?: string): boolean {
  if (!isUpdate(b) || !role || role === 'editor') return true
  return allows(b.roles, role, user)
}

/** "Status → Paid, Paid on → today": what pressing the button does, in a line. */
export function summary(b: ActionButton): string {
  const parts = (b.set ?? []).filter((s) => s.field).map((s) => `${s.field} → ${s.value === '' ? 'empty' : s.value}`)
  return parts.length ? parts.join(', ') : 'Nothing set yet'
}

/** The rule in words, for the tooltip of a button that cannot be used on this record. */
export function conditionText(c?: ButtonCondition): string {
  if (!c || !c.field) return ''
  const o = OPS.find((x) => x.op === c.op) ?? OPS[0]
  return `${c.field} ${o.label}${o.needsValue ? ` “${c.value ?? ''}”` : ''}`
}
