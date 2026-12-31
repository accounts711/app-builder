// Pure helpers for buttons that write to the database themselves ("update", "duplicate" and "copy" buttons, no n8n). Only other pure files at run time, so tests can load this file directly.
import { allows } from './access-core.ts'
import { askedFields } from './prompts-core.ts'
import type { ActionButton, ButtonCondition, ColumnMeta, NcRecord } from './types'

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

/** The fields the buttons that change `stage` (set it, or ask for it) also set to the moment they are pressed: a board may want the same when a card is moved. */
export const stampFields = (list: ActionButton[] | undefined, stage: string): { field: string; value: string }[] => {
  const by = (list ?? []).filter((b) => b.kind === 'update' && (b.set?.some((s) => s.field === stage) || askedFields(b).includes(stage)))
  const all = by.flatMap((b) => (b.set ?? []).filter((s) => s.field && s.field !== stage && /^(now|today)$/i.test(String(s.value).trim())).map((s) => ({ field: s.field, value: String(s.value).trim().toLowerCase() })))
  return all.filter((s, i) => all.findIndex((x) => x.field === s.field) === i)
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

/** Why a workflow did not start or finish, in plain words, from what came back for it. */
export function stepWhy(status: number, text: string): string {
  let said = text.trim()
  try { const j = JSON.parse(text) as { error?: unknown; message?: unknown }; said = String((typeof j.error === 'string' && j.error) || (typeof j.message === 'string' && j.message) || '') } catch { if (/^</.test(said)) said = '' }
  if (status === 502 && /^Upstream unreachable/.test(said)) return 'n8n could not be reached'
  if (status === 404) return 'n8n does not know this address (is the workflow switched on?)'
  if ((status === 403 || status === 503) && said) return said.replace(/\.$/, '')
  return `n8n answered with an error (${status}${said ? `: ${said.slice(0, 120).replace(/\.$/, '')}` : ''})`
}
/** The next step's name for people: the last part of its address, "send-home" as "send home". (An address that is only a code says nothing.) */
export function stepName(b: Pick<ActionButton, 'webhook' | 'label'>): string {
  const path = workflowName(b.webhook).split('?')[0].replace(/\/+$/, ''), end = path.slice(path.lastIndexOf('/') + 1)
  return end && !/^[0-9a-f-]{16,}$/i.test(end) ? end.replace(/[-_]+/g, ' ') : b.label || 'workflow'
}

/**
 * "Status → Paid, Paid on → today": what pressing the button does, in a line. Mentions the value it asks for and the workflow it
 * runs afterwards; a copy button says how many fields it carries over.
 */
export function summary(b: ActionButton): string {
  const parts = (b.set ?? []).filter((s) => s.field).map((s) => `${s.field} → ${s.value === '' ? 'empty' : s.value}`)
  for (const f of askedFields(b)) parts.push(`${f} → what you ${b.prompts?.length ? 'choose' : 'type'}`)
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

/** Is the button offered in the bar for ticked records? Older buttons follow "On table rows / cards". Duplicating never is. */
export const inBulkBar = (a: ActionButton): boolean => a.kind !== 'duplicate' && (a.inBulk ?? a.inGrid !== false)

/** Only in the bar for ticked records (not on rows, cards or the record popup). */
export const bulkOnly = (a: ActionButton): boolean => inBulkBar(a) && a.inGrid === false && a.inRecord === false

/**
 * The warning shown before a button runs for several ticked records: what it will do, to how many, and what is skipped.
 * Plain text; lines are separated by \n.
 */
export function bulkWarning(b: ActionButton, count: number, skipped = 0): { title: string; message: string; ok: string } {
  const noun = count === 1 ? 'record' : 'records'
  const sets = (b.set ?? []).filter((s) => s.field)
  const said = (v: string) => (v === '' ? 'empty' : `“${v}”`)
  let what: string
  if (b.kind === 'update') {
    const parts = sets.map((s) => `${s.field} → ${said(s.value)}`)
    for (const f of askedFields(b)) parts.push(`${f} → the value you ${b.prompts?.length ? 'choose' : 'type'} next`)
    what = parts.length ? `This will change ${count} ${noun}:\n${parts.map((p) => '• ' + p).join('\n')}` : `This will update ${count} ${noun}.`
    if (b.webhook) what += '\nEach one is then sent to n8n.'
  } else if (b.kind === 'copy') {
    what = `This will make ${count} new ${count === 1 ? 'record' : 'records'}, one copy of each selected record.`
    if (sets.length) what += `\nOn each copy:\n${sets.map((s) => `• ${s.field} → ${said(s.value)}`).join('\n')}`
  }
  else what = `This will send ${count} ${noun} to n8n, one at a time.`
  const lines = [b.confirm?.trim(), what, skipped ? `${skipped} selected ${skipped === 1 ? 'record does' : 'records do'} not meet the button's rules and will be left alone.` : '', b.kind === 'update' ? 'This cannot be undone in one step.' : '']
  const verb = b.kind === 'update' ? 'Change' : b.kind === 'copy' ? 'Copy' : 'Send'
  return { title: `${b.label || verb} — ${count} ${noun}?`, message: lines.filter(Boolean).join('\n\n'), ok: `${verb} ${count} ${noun}` }
}

/** Settings of a button the table will not take: a field that is gone, or a choice the field does not have. In plain words, for the inspector. */
export function buttonProblems(b: ActionButton, cols: ColumnMeta[]): string[] {
  if (!cols.length || !writes(b)) return []
  const out: string[] = []
  const look = (field: string, value: string | undefined, what: string) => {
    const col = cols.find((c) => c.title === field)
    if (!col) { out.push(`${what} “${field}”, which is not in the table any more.`); return }
    if (!value?.trim() || !['SingleSelect', 'MultiSelect'].includes(col.uidt) || !col.options?.length) return
    const no = (col.uidt === 'MultiSelect' ? value.split(',').map((x) => x.trim()).filter(Boolean) : [value.trim()]).filter((v) => !col.options!.includes(v))
    if (no.length) out.push(`${what} “${field}” to “${no.join(', ')}”, which is not one of its choices. Choose another value, or add that choice in the table.`)
  }
  for (const s of b.set ?? []) if (s.field) look(s.field, s.value, 'It sets')
  if (isUpdate(b)) for (const p of b.prompts ?? []) { if (!(p.options ?? []).length) look(p.field, undefined, 'It asks for'); for (const o of p.options ?? []) look(p.field, typeof o === 'string' ? o : o.value, 'An answer sets') }
  return [...new Set(out)]
}
