import { useEffect, useState } from 'react'

/** In-app replacements for confirm() / prompt(), which embedded browsers often block. */
export interface Choice<T extends string> { label: string; value: T; primary?: boolean; danger?: boolean }
interface Req { title?: string; message: string; choices: Choice<string>[]; input?: { value: string; placeholder?: string }; resolve: (v: { value: string; text: string } | undefined) => void }

let push: ((r: Req) => void) | null = null

function ask(r: Omit<Req, 'resolve'>): Promise<{ value: string; text: string } | undefined> {
  return new Promise((resolve) => {
    if (push) push({ ...r, resolve })
    else resolve(undefined)
  })
}

export async function askChoice<T extends string>(o: { title?: string; message: string; choices: Choice<T>[] }): Promise<T | undefined> {
  return (await ask(o))?.value as T | undefined
}
export async function askConfirm(message: string, o: { title?: string; ok?: string; danger?: boolean } = {}): Promise<boolean> {
  const r = await ask({ title: o.title, message, choices: [{ label: 'Cancel', value: 'no' }, { label: o.ok ?? 'OK', value: 'yes', primary: !o.danger, danger: o.danger }] })
  return r?.value === 'yes'
}
/** Returns the text, or undefined if cancelled. */
export async function askText(message: string, value = '', o: { title?: string; placeholder?: string; ok?: string } = {}): Promise<string | undefined> {
  const r = await ask({ title: o.title, message, input: { value, placeholder: o.placeholder }, choices: [{ label: 'Cancel', value: 'no' }, { label: o.ok ?? 'OK', value: 'yes', primary: true }] })
  return r?.value === 'yes' ? r.text.trim() : undefined
}

export function DialogHost() {
  const [queue, setQueue] = useState<Req[]>([])
  const [text, setText] = useState('')
  useEffect(() => {
    push = (r) => { setText(r.input?.value ?? ''); setQueue((q) => [...q, r]) }
    return () => { push = null }
  }, [])
  const cur = queue[0]
  const done = (value: string) => {
    if (!cur) return
    cur.resolve(value === 'esc' ? undefined : { value, text })
    setQueue((q) => q.slice(1))
  }
  useEffect(() => {
    if (!cur) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') done('esc') }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  })
  if (!cur) return null
  const primary = cur.choices.find((c) => c.primary) ?? cur.choices.find((c) => c.danger)
  const danger = cur.choices.some((c) => c.danger) && cur.choices.some((c) => c.value === 'no')
  return (
    <div className="dialog-bg" onClick={() => done('esc')}>
      <form className="dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (primary) done(primary.value) }}>
        {cur.title && <h3>{cur.title}</h3>}
        <p>{cur.message}</p>
        {cur.input && <input autoFocus value={text} placeholder={cur.input.placeholder} onChange={(e) => setText(e.target.value)} />}
        <div className="dialog-btns">
          {cur.choices.map((c) => (
            <button key={c.value} type="button" className={c.primary ? 'primary' : c.danger ? 'danger' : ''} autoFocus={!cur.input && (danger ? c.value === 'no' : c === primary)}
              onClick={() => done(c.value)}>{c.label}</button>
          ))}
        </div>
      </form>
    </div>
  )
}
