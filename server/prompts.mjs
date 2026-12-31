// The rules of a button that asks several questions, checked by the server before anything is written. The same rules as
// builder/src/prompts-core.ts (server/test/prompts.test.mjs runs the same cases through both).
import { sameValue } from './undo.mjs'

export const promptsOf = (btn) => (Array.isArray(btn?.prompts) ? btn.prompts.filter((p) => p && typeof p.field === 'string' && p.field) : [])
/** Every field a button asks about, whichever way it was set up. */
export const askedFields = (btn) => { const l = promptsOf(btn); return l.length ? l.map((p) => p.field) : typeof btn?.prompt?.field === 'string' && btn.prompt.field ? [btn.prompt.field] : [] }

const text = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim()
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase()
const all = (p) => (Array.isArray(p.options) ? p.options.map((o) => (typeof o === 'string' ? { value: o } : o)).filter((o) => o && typeof o.value === 'string' && o.value) : [])
const ruleHolds = (r, get) => {
  if (!r || !r.field) return false
  const v = get(r.field)
  if (r.op === 'empty') return text(v) === ''
  if (r.op === 'nempty') return text(v) !== ''
  return r.op === 'neq' ? !same(v, r.value) : same(v, r.value)
}
const nameOf = (p) => (typeof p.label === 'string' && p.label.trim()) || p.field

export function promptProblems(prompts, answers, now) {
  const out = {}, get = (f) => (Object.hasOwn(answers, f) ? answers[f] : now?.[f])
  for (const p of prompts) {
    const v = get(p.field), given = Object.hasOwn(answers, p.field), list = all(p), hit = list.find((o) => same(o.value, v))
    const need = !!p.required || ruleHolds(p.requiredWhen, get)
    const empty = text(v) === '' || v === false || (need && text(v).toLowerCase() === 'false')
    if (empty) { if (need) out[p.field] = `${nameOf(p)} is needed${!p.required && p.requiredWhen?.op !== 'empty' && p.requiredWhen?.op !== 'nempty' ? ` when ${p.requiredWhen.field} is ${p.requiredWhen.op === 'neq' ? 'not ' : ''}“${p.requiredWhen.value ?? ''}”` : ''}.`; continue }
    if (!list.length || (!given && !need)) continue
    const from = Array.isArray(hit?.from) ? hit.from : []
    if (!hit) out[p.field] = given ? `“${text(v)}” is not one of the choices for ${nameOf(p)}.` : `${nameOf(p)} is needed.`
    else if (given && !same(v, now?.[p.field]) && from.length && !from.some((f) => same(f, now?.[p.field]))) out[p.field] = `A record that is “${text(now?.[p.field]) || 'empty'}” can’t be set to “${hit.value}”.`
  }
  return out
}

/** The same value, though the screen may have it from Postgres and `now` comes from NocoDB: a moment or a number written another way. */
function sameOnScreen(a, b) {
  if (sameValue(a, b)) return true
  const moment = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(v)
  if (moment(a) && moment(b)) {
    const x = Date.parse(a), y = Date.parse(b)
    return x === y || ((x % 1000 === 0) !== (y % 1000 === 0) && Math.floor(x / 1000) === Math.floor(y / 1000)) // (NocoDB gives whole seconds)
  }
  if ((a === false && b == null) || (b === false && a == null)) return true // a box never ticked
  return [typeof a, typeof b].sort().join() === 'number,string' && String(a).trim() !== '' && String(b).trim() !== '' && Number(a) === Number(b)
}
/** The first field that is no longer what the person had on their screen, or undefined. Only the fields the button asks about are looked at. */
export const movedOn = (prompts, seen, now) => (seen && typeof seen === 'object' && !Array.isArray(seen) ? prompts.map((p) => p.field).find((f) => Object.hasOwn(seen, f) && !sameOnScreen(seen[f], now?.[f])) : undefined)

/** Runs the jobs for one record one after the other, so two presses at once can't both read it before either has written. */
export function createQueue() {
  const last = new Map()
  return (key, job) => {
    const run = (last.get(key) ?? Promise.resolve()).then(job, job), quiet = run.catch(() => {})
    last.set(key, quiet)
    void quiet.then(() => { if (last.get(key) === quiet) last.delete(key) })
    return run
  }
}
