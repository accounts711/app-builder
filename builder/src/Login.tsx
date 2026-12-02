import { useEffect, useRef, useState } from 'react'
import { login } from './api'

export function Login({ onDone }: { onDone: () => void }) {
  const [admin, setAdmin] = useState(false)
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const pwRef = useRef<HTMLInputElement>(null)
  const userRef = useRef<HTMLInputElement>(null)
  // Put the cursor in the right box whenever the mode changes.
  useEffect(() => { (admin ? pwRef : userRef).current?.focus() }, [admin])
  return (
    <div className="center-page">
      <form className="login" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('')
        try { await login(admin ? '' : user, pw); onDone() } catch (x) { setErr((x as Error).message) }
        setBusy(false)
      }}>
        <h1>{admin ? 'Admin sign in' : 'Sign in'}</h1>
        {!admin && <input ref={userRef} placeholder="Username" value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="none" autoComplete="username" spellCheck={false} />}
        <input ref={pwRef} type="password" placeholder={admin ? 'Admin password' : 'Password'} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        <button className="primary" disabled={busy || !pw || (!admin && !user.trim())}>{busy ? 'Checking…' : 'Sign in'}</button>
        {err && <div className="err">{err}</div>}
        <button type="button" className="linkbtn" onClick={() => { setAdmin(!admin); setErr('') }}>
          {admin ? '← Sign in with a username' : 'Admin? Use the admin password'}
        </button>
      </form>
    </div>
  )
}
