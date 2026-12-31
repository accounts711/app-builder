// How an activity-log entry is shown in plain words. Free of React and of relative imports so it can be tested on its own.

export interface AuditEntry {
  at: string; kind: string; who?: string; role?: string; action?: string; app?: string; block?: string; page?: string
  connection?: string; table?: string; key?: unknown; target?: string; ip?: string; reason?: string; error?: string
  method?: string; path?: string; status?: number; note?: string; truncated?: boolean; via?: string; button?: string
  changes?: Record<string, { from?: unknown; to?: unknown }>; created?: Record<string, unknown>; detail?: Record<string, unknown>
}

export const GROUPS = [
  { id: '', label: 'Everything' },
  { id: 'records', label: 'Record changes' },
  { id: 'signins', label: 'Sign-ins' },
  { id: 'admin', label: 'Admin changes' },
  { id: 'automation', label: 'Automation' },
  { id: 'problems', label: 'Problems and refusals' },
] as const

const ROLE_WORDS: Record<string, string> = { editor: 'Admin', admin: 'Admin', supervisor: 'Supervisor', floor: 'Floor staff', viewer: 'Viewer' }
export const roleWord = (r?: string) => (r ? ROLE_WORDS[r] ?? r : '')

/** A value as short text: empty becomes "(empty)", long text is cut. */
export function fmtValue(v: unknown, max = 60): string {
  if (v === null || v === undefined || v === '') return '(empty)'
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > max ? s.slice(0, max) + '…' : s
}

const list = (o: Record<string, unknown> | undefined, f: (k: string, v: unknown) => string, max = 6) => {
  const items = Object.entries(o ?? {})
  const shown = items.slice(0, max).map(([k, v]) => f(k, v))
  return shown.join(' · ') + (items.length > max ? ` · and ${items.length - max} more` : '')
}

const detailText = (d?: Record<string, unknown>) => (d ? Object.entries(d).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') || 'none' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}`).join(' · ') : '')

/** One line saying what happened, and a second line with the details. */
export function describe(e: AuditEntry): { what: string; detail: string; tone: 'normal' | 'warn' } {
  const where = [e.block ?? e.page, e.app].filter(Boolean).join(' · ')
  switch (e.kind) {
    case 'record': {
      if (e.action === 'create') return { what: e.via === 'duplicate' ? `Copied a record${e.button ? ` with the “${String(e.button)}” button` : ''}` : 'Added a record', detail: [list(e.created, (k, v) => `${k}: ${fmtValue(v)}`), where].filter(Boolean).join('  ·  '), tone: 'normal' }
      const rec = e.key !== undefined && e.key !== null ? ` (${fmtValue(e.key, 30)})` : ''
      return { what: `Changed a record${rec}${e.via === 'button' && e.button ? ` with the “${String(e.button)}” button` : e.via === 'undo' ? ' back (Undo)' : ''}`, detail: [list(e.changes, (k, v) => `${k}: ${fmtValue((v as { from?: unknown }).from)} → ${fmtValue((v as { to?: unknown }).to)}`), where].filter(Boolean).join('  ·  '), tone: 'normal' }
    }
    case 'login': return { what: e.method === 'passkey' ? 'Signed in with a passkey' : 'Signed in', detail: [roleWord(e.role), e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'normal' }
    case 'logout': return { what: 'Signed out', detail: roleWord(e.role), tone: 'normal' }
    case 'login-failed': return { what: `Failed sign-in${e.who ? ` as ${e.who}` : ''}`, detail: [e.reason, e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'warn' }
    case 'login-blocked': return /network/i.test(`${e.reason ?? ''} ${e.action ?? ''} ${e.detail?.reason ?? ''}`)
      ? { what: `Refused${e.who ? ` ${e.who}` : ''}: not on the studio network`, detail: [roleWord(e.role), e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'warn' }
      : { what: 'Sign-ins paused', detail: [e.reason, e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'warn' }
    case 'unlock': return { what: `Unlocked the screen${unlockHow(e)}`, detail: [e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'normal' }
    case 'unlock-failed': return { what: `Wrong ${e.method === 'pin' || e.detail?.method === 'pin' ? 'PIN' : e.method === 'passkey' || e.detail?.method === 'passkey' ? 'passkey' : 'PIN or password'} on the lock screen`, detail: [attemptsLeft(e), e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'warn' }
    case 'sensitive': case 'sensitive-failed': {
      const how = e.method === 'password' ? 'password' : e.method === 'passkey' ? 'passkey' : 'PIN'
      return { what: e.action === 'open' ? `Opened the sensitive page “${String(e.page ?? '')}” with their ${how}` : e.action === 'ended' ? `Signed out after too many wrong tries on the sensitive page “${String(e.page ?? '')}”` : `Wrong ${how} on the sensitive page “${String(e.page ?? '')}”`, detail: [e.app, e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: e.action === 'open' ? 'normal' : 'warn' }
    }
    case 'unlock-ended': return { what: 'Signed out after too many wrong tries on the lock screen', detail: [e.ip && `from ${e.ip}`].filter(Boolean).join(' · '), tone: 'warn' }
    case 'lock': return { what: 'Locked the screen', detail: '', tone: 'normal' }
    case 'passkey': {
      const name = e.detail?.name ? ` “${String(e.detail.name)}”` : ''
      const verb = /remov|delet/i.test(e.action ?? '') ? 'Removed' : /renam/i.test(e.action ?? '') ? 'Renamed' : 'Added'
      return { what: `${verb} a passkey${name}${e.target && e.target !== e.who ? ` for ${e.target}` : ''}`, detail: detailText({ ...e.detail, name: undefined }), tone: 'normal' }
    }
    case 'pin': {
      const verb = /clear|remov/i.test(e.action ?? '') ? 'Removed' : /chang|reset/i.test(e.action ?? '') ? 'Changed' : 'Set'
      return { what: `${verb} ${e.target && e.target !== e.who ? `the PIN for ${e.target}` : 'their PIN'}`, detail: '', tone: 'normal' }
    }
    case 'security': return { what: 'Changed the security settings', detail: detailText(e.detail), tone: 'normal' }
    case 'denied': return { what: `Refused: tried to ${e.action === 'create' ? 'add' : e.action === 'button' ? 'press a button on' : 'change'} a record`, detail: [e.error, where].filter(Boolean).join('  ·  '), tone: 'warn' }
    case 'user': return { what: `${cap(e.action ?? 'Changed a person')}${e.target ? `: ${e.target}` : ''}`, detail: detailText(e.detail), tone: 'normal' }
    case 'connection': return { what: `${cap(e.action ?? 'Changed a connection')}${e.detail?.name ? `: ${String(e.detail.name)}` : ''}`, detail: detailText({ ...e.detail, name: undefined }), tone: 'normal' }
    case 'app': return { what: `${cap(e.action ?? 'Changed an app')}${e.app ? `: ${e.app}` : ''}`, detail: '', tone: 'normal' }
    case 'storage': return { what: cap(e.action ?? 'Changed storage'), detail: detailText(e.detail), tone: 'normal' }
    case 'n8n': return { what: `${e.status === 0 ? 'Called a workflow that did not answer' : (e.status ?? 0) >= 400 ? 'Could not run a workflow' : 'Ran a workflow'} (${e.method ?? 'POST'} ${e.path ?? ''})`.replace(/ \)$/, ')'), detail: [e.connection, e.button && `button “${e.button}”`, e.note, e.status !== undefined && `result ${e.status || 'none'}`].filter(Boolean).join(' · '), tone: e.status === 0 || (e.status ?? 0) >= 400 ? 'warn' : 'normal' }
    case 'portal': return { what: `Portal page called a workflow (${e.method ?? ''} ${e.path ?? ''})`.replace(/ \)$/, ')'), detail: [where, e.status !== undefined && `result ${e.status}`].filter(Boolean).join(' · '), tone: e.status && e.status >= 400 ? 'warn' : 'normal' }
    case 'audit-export': return { what: 'Downloaded the activity log', detail: detailText(e.detail), tone: 'normal' }
    default: return { what: cap(e.kind), detail: detailText(e.detail), tone: 'normal' }
  }
}
function cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1) }
const HOW: Record<string, string> = { pin: ' with their PIN', password: ' with their password', passkey: ' with a passkey' }
const unlockHow = (e: AuditEntry) => HOW[String(e.method ?? e.detail?.method ?? '')] ?? ''
function attemptsLeft(e: AuditEntry) {
  const n = Number(e.detail?.attemptsLeft ?? (e as { attemptsLeft?: unknown }).attemptsLeft)
  return Number.isFinite(n) && (e.detail?.attemptsLeft !== undefined || (e as { attemptsLeft?: unknown }).attemptsLeft !== undefined) ? `${n} ${n === 1 ? 'try' : 'tries'} left` : ''
}

/** The query string for the activity log endpoint. */
export function auditQuery(f: { group?: string; who?: string; q?: string; before?: string; limit?: number; format?: 'csv' }): string {
  const p = new URLSearchParams()
  if (f.group) p.set('group', f.group)
  if (f.who?.trim()) p.set('who', f.who.trim())
  if (f.q?.trim()) p.set('q', f.q.trim())
  if (f.before) p.set('before', f.before)
  if (f.limit) p.set('limit', String(f.limit))
  if (f.format) p.set('format', f.format)
  const s = p.toString()
  return s ? '?' + s : ''
}
