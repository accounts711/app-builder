// "Continue with Google" (OpenID Connect, authorization code flow, done entirely by the server). It only answers one question:
// which Google account is this? Who the person is, and their role, is decided by the PIN they type next (users.mjs).
// Nothing is kept from Google but the address and Google's own id for the account; no access to Gmail, Drive or anything else.
import { createHash, randomBytes } from 'node:crypto'

const GOOGLE = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', issuers: ['https://accounts.google.com', 'accounts.google.com'] }
export const CALLBACK = '/auth/google/callback'

/** An address as it is kept and compared: no spaces around it, small letters. '' when it is not an email address. */
export function normEmail(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return s.length <= 254 && /^[^\s@<>"(),;:\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : ''
}

/**
 * The Google settings in .env.local, or null when Google sign-in is not used (then the older sign-in works as before).
 * Half-finished settings throw: the server must not start with a sign-in that is weaker than whoever set it up expects.
 * GOOGLE_LOGIN=off is the way back in if Google ever cannot be used: it needs access to the server itself.
 */
export function googleConfig(env) {
  if (!env.GOOGLE_CLIENT_ID && !env.GOOGLE_CLIENT_SECRET) return null
  if (/^(off|0|false|no)$/i.test(env.GOOGLE_LOGIN ?? '')) return null
  const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_URL', 'SUPER_ADMIN_EMAIL', 'EDITOR_PASSWORD'].filter((k) => !String(env[k] ?? '').trim())
  if (missing.length) throw new Error(`Google sign-in is only half set up. Add ${missing.join(', ')} to .env.local (or set GOOGLE_LOGIN=off).`)
  let u
  try { u = new URL(env.PUBLIC_URL.trim()) } catch { throw new Error('PUBLIC_URL must be the full address people open, like https://apps.example.com') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('PUBLIC_URL must start with https:// (Google only allows http for localhost).')
  if (u.pathname !== '/' || u.search || u.hash || u.username) throw new Error('PUBLIC_URL must be just the address, with nothing after it, like https://apps.example.com')
  const raw = env.SUPER_ADMIN_EMAIL.split(',').map((x) => x.trim()).filter(Boolean), superEmails = raw.map(normEmail)
  if (superEmails.some((x) => !x)) throw new Error('SUPER_ADMIN_EMAIL is not an email address.')
  // For the tests only: a pretend Google on this machine. Never in production.
  const fake = env.GOOGLE_TEST_URL && env.NODE_ENV !== 'production' && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.GOOGLE_TEST_URL) ? env.GOOGLE_TEST_URL : ''
  return { clientId: env.GOOGLE_CLIENT_ID.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET.trim(), origin: u.origin, secure: u.protocol === 'https:', superEmails,
    ...(fake ? { auth: fake + '/auth', token: fake + '/token', issuers: [fake] } : GOOGLE) }
}

/** Where to go after signing in: a page of this app, never another site. */
export function safeNext(v) {
  const fine = (s) => /^\/(?![/\\])[^\\\s\u0000-\u001f]*$/.test(s) && !/^\/(auth|api|nocodb|n8n|portal[\w-]*)([/?#]|$)/i.test(s)
  if (typeof v !== 'string' || v.length > 500 || !fine(v)) return '/'
  // looked at again after the dots are worked out: "/.//evil.example" becomes "//evil.example"
  try { const u = new URL(v, 'http://x'), out = u.pathname + u.search + u.hash; return u.origin === 'http://x' && fine(out) ? out : '/' } catch { return '/' }
}

const problem = (code, message) => Object.assign(new Error(message), { code })

/** What Google says about the account, checked. Throws { code } when anything is not exactly right. */
export function checkClaims(idToken, { clientId, issuers, nonce, now = Date.now() }) {
  // The token came straight from Google over https in answer to our client secret, so (as Google's own guide says) its signature
  // needs no checking. Everything it says still does.
  let c
  try { c = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')) } catch { throw problem('failed', 'Google sent something unreadable') }
  if (!c || !issuers.includes(c.iss)) throw problem('failed', 'the answer is not from Google')
  if (c.aud !== clientId) throw problem('failed', 'the answer is for another app')
  if (!(Number(c.exp) * 1000 > now - 60000)) throw problem('expired', 'the answer has run out')
  if (!nonce || c.nonce !== nonce) throw problem('failed', 'the answer is for another sign-in')
  const email = normEmail(c.email)
  if (!email || !(c.email_verified === true || c.email_verified === 'true')) throw problem('unverified', 'Google has not verified that address')
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw problem('failed', 'Google sent no account id')
  return { email, sub: c.sub }
}

export function createGoogle(cfg, { fetch: get = fetch } = {}) {
  const redirectUri = cfg.origin + CALLBACK
  return {
    redirectUri,
    isSuper: (email) => cfg.superEmails.includes(normEmail(email)),
    /** The address to send the browser to, and what to remember (in a signed cookie) until it comes back. */
    start(next) {
      const state = randomBytes(24).toString('base64url'), nonce = randomBytes(24).toString('base64url'), verifier = randomBytes(48).toString('base64url')
      const q = new URLSearchParams({
        client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email', state, nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        prompt: 'select_account', // on a shared tablet the last person's Google account must not be used without asking
      })
      return { url: `${cfg.auth}?${q}`, flow: { state, nonce, verifier, next: safeNext(next) } }
    },
    /** Swaps the code Google sent back for the account's address and id. */
    async finish(code, flow) {
      let r, j
      try {
        r = await get(cfg.token, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, code_verifier: flow.verifier }) })
        j = await r.json()
      } catch (e) { throw problem('unreachable', `could not reach Google (${e.name})`) }
      // Google's short error word (invalid_client, invalid_grant…) helps whoever set this up; nothing secret is in it
      if (!r.ok || !j?.id_token) throw problem('failed', `Google refused (${String(j?.error ?? r.status).replace(/[^\w ]/g, '').slice(0, 60)})`)
      return checkClaims(j.id_token, { clientId: cfg.clientId, issuers: cfg.issuers, nonce: flow.nonce })
    },
  }
}
