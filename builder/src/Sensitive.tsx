import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { passkeyCount, passkeyOptions } from './api'
import type { Session, UnlockBody } from './api'
import { Popover } from './chrome'
import { initialOf } from './people-core'
import { PinPad } from './PinPad'
import { gridColumnOf } from './page-layout-core'
import { collectRefs } from './portable'
import { alsoOpenOn, pageSensitive, sectionSensitive } from './sensitive-core'
import { Link } from './router'
import { Sheet } from './Sheet'
import type { AppLayout, Block, Page, TableMeta } from './types'
import type { OpenResult } from './visit'
import { getPasskey, passkeyErrorText, passkeysSupported } from './webauthn'
import './css/security.css'
import './css/sensitive.css'

// ---------- in the finished app ----------
/** Asks the signed-in person for their own PIN (or password, for those who have no PIN) before a sensitive page opens. */
export function SensitiveCard({ session, name, onOpen, onDone }: { session: Session; name: string; onOpen: (secret: UnlockBody) => Promise<OpenResult>; onDone?: () => void }) {
  const google = !!session.google?.on, person = session.account?.kind === 'user'
  const hasPin = google || (person && session.lock?.method === 'pin')
  const canPasskey = !google && person && passkeyCount(session) > 0 && session.passkeysEnabled !== false && passkeysSupported()
  const [mode, setMode] = useState<'pin' | 'password'>(hasPin && !session.pc?.password ? 'pin' : 'password')
  const strict = !!session.pc?.password   // others use this PC too: a PIN is not enough here
  const [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const who = session.displayName || session.user || (session.role === 'viewer' ? 'Viewer' : 'Admin')
  useEffect(() => { if (mode === 'password') box.current?.focus() }, [mode])

  /** '' when it was right, else what to say. */
  const send = async (secret: UnlockBody): Promise<string> => {
    const r = await onOpen(secret)
    // (their password on a PC only they use: from now on their PIN will do there)
    if (r.ok) { if (strict && 'password' in secret) window.dispatchEvent(new Event('app-session-changed')); onDone?.(); return '' }
    if (r.code === 'password') { setMode('password'); setErr(r.error); return '' }
    // (the super admin removed their password while this page was open: the PIN opens it again)
    if (r.code === 'pin' && google) { setMode('pin'); window.dispatchEvent(new Event('app-session-changed')); return r.error }
    if (r.signedOut) { window.dispatchEvent(new Event('app-signed-out')); return r.error }
    return r.error + (r.attemptsLeft ? ` ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before you are signed out.` : '')
  }
  const run = async (secret: () => Promise<UnlockBody>) => {
    if (busy) return
    setBusy(true); setErr('')
    try { const e = await send(await secret()); setErr(e); if (e) setPw('') } catch (e) { setErr(passkeyErrorText(e)) }
    setBusy(false)
  }
  return (
    <div className="sens-card">
      <div className="sens-lock" aria-hidden="true">{initialOf(who)}<i>🔒</i></div>
      <h2>{mode === 'pin' ? 'Enter your PIN' : person ? 'Enter your password' : 'Enter the password'}</h2>
      <p>“{name}” is sensitive, so it asks each time you open it.{strict && ' Other people may use this PC too, so it needs your password, not your PIN.'}<br /><small>Signed in as {who}</small></p>
      {mode === 'pin' ? <PinPad key={name} label={`PIN for ${name}`} onPin={(pin) => send({ pin })} /> : (
        <form className="lk-pwform" onSubmit={(e) => { e.preventDefault(); if (pw) void run(async () => ({ password: pw })) }}>
          <input ref={box} type="password" value={pw} aria-label={person ? 'Your password' : 'Password'} placeholder={person ? 'Your password' : 'Password'} autoComplete="current-password" onChange={(e) => { setPw(e.target.value); setErr('') }} />
          <button className="primary lk-wide" disabled={busy || !pw}>{busy ? 'Checking…' : 'Open'}</button>
        </form>
      )}
      {(mode === 'password' || err) && <div className="lk-msg" role="alert">{err}</div>}
      <div className="lk-links">
        {canPasskey && <button type="button" className="lk-link" disabled={busy} onClick={() => void run(async () => { const o = await passkeyOptions(); return { challengeId: o.challengeId, credential: await getPasskey(o.publicKey) } })}>Use a passkey</button>}
        {google && mode === 'pin' && (session.pc?.people.length ?? 0) > 1 && <Link to="/account" className="lk-link">Other people use this PC. Choose a password for locked pages</Link>}
        {hasPin && !google && !strict && <button type="button" className="lk-link" onClick={() => { setErr(''); setMode(mode === 'pin' ? 'password' : 'pin') }}>{mode === 'pin' ? 'Use password instead' : 'Use PIN instead'}</button>}
      </div>
    </div>
  )
}

/** What the finished app needs to know about sensitive parts of the page that is open. Missing (Preview, the demo, no sign-in): nothing is closed. */
export interface Gate { opened: boolean; /** asks for their password, not their PIN */ password?: boolean; card: (done?: () => void) => ReactNode }

/** Stands in for a sensitive element until the PIN has been entered. */
export function LockedBlock({ block, gate }: { block: Block; gate: Gate }) {
  const [ask, setAsk] = useState(false)
  return (
    <section data-block={block.id} className={'block sens-block' + (block.newRow ? ' row-start' : '')} style={{ gridColumn: gridColumnOf({ span: block.span || 12, newRow: block.newRow }), ['--span' as string]: block.span || 12 }}>
      <button type="button" className="sens-open" onClick={() => setAsk(true)}>
        <span aria-hidden="true">🔒</span><b>{block.title || 'Sensitive'}</b><small>Enter your {gate.password ? 'password' : 'PIN'} to see this</small>
      </button>
      {ask && <Sheet kind="choose" width={440} className="sens-sheet" onClose={() => setAsk(false)}>{gate.card(() => setAsk(false))}</Sheet>}
    </section>
  )
}

// ---------- in the builder ----------
const tablesIn = (blocks: Block[], layout: AppLayout) => collectRefs({ ...layout, fieldMap: undefined, pages: [{ id: 'x', name: 'x', blocks }], popupViews: [] }).tables.map((t) => `${t.connectionId ?? ''}|${t.id}`)

/** "Also shown on …": the same table on a page without a PIN is still open to everyone who can see that page. */
function OpenElsewhere({ layout, page, block, tables }: { layout: AppLayout; page: Page; block?: Block; tables: TableMeta[] }) {
  const list = useMemo(() => [...alsoOpenOn(layout, page, block, (b) => tablesIn(b, layout))], [layout, page, block])
  if (!list.length) return null
  return (
    <div className="sens-warn">
      {list.slice(0, 4).map(([key, pages]) => <p key={key}>⚠ <b>{tables.find((t) => t.id === key.split('|')[1])?.title ?? 'A table used here'}</b> is also shown on {[...new Set(pages)].slice(0, 3).map((n) => `“${n}”`).join(', ')} without a PIN, so it can still be read there.</p>)}
    </div>
  )
}

/** "Ask for PIN" next to the page's title in the builder. */
export function SensitiveMenu({ layout, page, tables, onPage, onSection }: { layout: AppLayout; page: Page; tables: TableMeta[]; onPage: (yes: boolean) => void; onSection: (yes: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const section = sectionSensitive(layout, page.group), all = pageSensitive(layout, page)
  return (
    <div className="rel">
      <button className={'accessbtn' + (all ? ' sens-on' : '')} aria-expanded={open} title="Ask for the person's PIN each time they open this page" onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>{all ? '🔐 Asks for PIN' : '🔓 No PIN'}</button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="down right wide">
          <div className="pop-title">Sensitive</div>
          <label className="check pop-check"><input type="checkbox" checked={all} disabled={section} onChange={(e) => onPage(e.target.checked)} />Ask for their PIN every time they open this page</label>
          {page.group && <label className="check pop-check"><input type="checkbox" checked={section} onChange={(e) => onSection(e.target.checked)} />Ask on every page in the section “{page.group}”</label>}
          <small className="hint pad-s">Each person types their own PIN. Leaving the page closes it again. Without Google sign-in, people who have no PIN type their password.</small>
          {all && <OpenElsewhere layout={layout} page={page} tables={tables} />}
          <small className="hint pad-s">To protect one element only, select it and tick “Ask for PIN”. Admins are asked in the finished app, not here in the builder. Takes effect when you publish.</small>
        </Popover>
      )}
    </div>
  )
}

/** The same for one element, in its settings. */
export function SensitiveField({ layout, page, block, tables, onChange }: { layout: AppLayout; page: Page; block: Block; tables: TableMeta[]; onChange: (b: Block) => void }) {
  const whole = pageSensitive(layout, page)
  return (
    <div className="sens-field">
      <label className="check"><input type="checkbox" checked={whole || !!block.sensitive} disabled={whole} onChange={(e) => { const { sensitive: _was, ...rest } = block; onChange(e.target.checked ? { ...rest, sensitive: true } : rest) }} />🔐 Ask for PIN before showing this</label>
      <small className="hint">{whole ? 'The whole page already asks for a PIN.' : 'People see its title and a lock until they enter their own PIN, on every visit.'}</small>
      {!whole && block.sensitive && <OpenElsewhere layout={layout} page={page} block={block} tables={tables} />}
    </div>
  )
}
