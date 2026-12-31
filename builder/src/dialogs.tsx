import { useEffect, useState } from 'react'
import { oneTap } from './one-tap'
import type { PromptBox } from './prompt-core'
import './css/touch-kanban.css'

/** In-app replacements for confirm() / prompt(), which embedded browsers often block. */
export interface Choice<T extends string> { label: string; value: T; primary?: boolean; danger?: boolean; /** "never mind": under the big choices, not one of them */ cancel?: boolean }
/** Big choices for a finger (the finished app): one large tile each, the one the record has now ticked. */
export interface Tiles { now?: string }
interface Req { title?: string; message: string; choices: Choice<string>[]; tiles?: Tiles; input?: { value: string; placeholder?: string; box?: PromptBox }; resolve: (v: { value: string; text: string } | undefined) => void }

let push: ((r: Req) => void) | null = null

function ask(r: Omit<Req, 'resolve'>): Promise<{ value: string; text: string } | undefined> {
  return new Promise((resolve) => {
    if (push) push({ ...r, resolve })
    else resolve(undefined)
  })
}

export async function askChoice<T extends string>(o: { title?: string; message: string; choices: Choice<T>[]; tiles?: Tiles }): Promise<T | undefined> {
  return (await ask(o))?.value as T | undefined
}
export async function askConfirm(message: string, o: { title?: string; ok?: string; danger?: boolean } = {}): Promise<boolean> {
  const r = await ask({ title: o.title, message, choices: [{ label: 'Cancel', value: 'no' }, { label: o.ok ?? 'OK', value: 'yes', primary: !o.danger, danger: o.danger }] })
  return r?.value === 'yes'
}
/** Returns the text, or undefined if cancelled. `box`: another kind of box than plain text (a number or a date). */
export async function askText(message: string, value = '', o: { title?: string; placeholder?: string; ok?: string; box?: PromptBox } = {}): Promise<string | undefined> {
  const r = await ask({ title: o.title, message, input: { value, placeholder: o.placeholder, box: o.box }, choices: [{ label: 'Cancel', value: 'no' }, { label: o.ok ?? 'OK', value: 'yes', primary: true }] })
  return r?.value === 'yes' ? r.text.trim() : undefined
}

export function DialogHost() {
  const [queue, setQueue] = useState<Req[]>([])
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)   // a number or date box holds something it cannot read: its value then says "empty", which is not what was typed
  useEffect(() => {
    push = (r) => { oneTap(); setText(r.input?.value ?? ''); setBad(false); setQueue((q) => [...q, r]) }
    // a sensitive page was closed: its questions may show what was on it
    const over = () => setQueue((q) => { q.forEach((r) => r.resolve(undefined)); return q.length ? [] : q })
    window.addEventListener('app-visit-ended', over)
    return () => { push = null; window.removeEventListener('app-visit-ended', over) }
  }, [])
  const cur = queue[0]
  const done = (value: string) => {
    if (!cur) return
    oneTap()
    cur.resolve(value === 'esc' ? undefined : { value, text })
    setQueue((q) => q.slice(1))
  }
  useEffect(() => {
    if (!cur) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') done('esc') }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  })
  // (also on keys and on leaving: emptying the last part of a half-filled date sends no input event)
  const read = (e: { currentTarget: HTMLInputElement }) => setBad(e.currentTarget.validity.badInput)
  if (!cur) return null
  const primary = cur.choices.find((c) => c.primary) ?? cur.choices.find((c) => c.danger)
  const danger = cur.choices.some((c) => c.danger) && cur.choices.some((c) => c.value === 'no')
  const under = cur.tiles ? cur.choices.filter((c) => c.cancel) : cur.choices
  return (
    <div className="dialog-bg" onClick={() => done('esc')}>
      <form className={'dialog' + (cur.tiles ? ' pick' : '')} role="dialog" aria-modal="true" noValidate onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (primary && !bad) done(primary.value) }}>
        {cur.title && <h3>{cur.title}</h3>}
        <p>{cur.message}</p>
        {cur.input && <input autoFocus {...cur.input.box} value={text} placeholder={cur.input.placeholder} aria-label={cur.message} onInput={read} onKeyUp={read} onBlur={read} onChange={(e) => setText(e.target.value)} />}
        {bad && <p className="fm-err" role="alert">{cur.input?.box?.type === 'number' ? 'That is not a number.' : cur.input?.box?.type === 'time' ? 'That is not a full time.' : 'That is not a full date.'}</p>}
        {cur.tiles && (
          <div className="dialog-tiles">
            {cur.choices.filter((c) => !c.cancel).map((c) => (
              <button key={c.value} type="button" className={c.value === cur.tiles!.now ? 'on' : ''} onClick={() => done(c.value)}>
                <span>{c.label}</span>{c.value === cur.tiles!.now && <b role="img" aria-label="now">✓</b>}
              </button>
            ))}
          </div>
        )}
        <div className="dialog-btns">
          {under.map((c) => (
            <button key={c.value} type="button" disabled={bad && c === primary} className={c.primary ? 'primary' : c.danger ? 'danger' : ''} autoFocus={!cur.input && (danger ? c.value === 'no' : c === primary)}
              onClick={() => done(c.value)}>{c.label}</button>
          ))}
        </div>
      </form>
    </div>
  )
}
