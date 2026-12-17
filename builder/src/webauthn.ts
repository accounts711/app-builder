// Passkeys in the browser. The server sends its options as JSON (binary parts as base64url text); these turn them into what the
// browser wants, ask the browser (which shows its own face / fingerprint / screen-lock prompt), and turn the answer back into JSON.
// No CBOR here or on the server: at registration the browser hands over the public key itself (getPublicKey()).
import { fromB64url, toB64url } from './people-core'

/** Can this browser use passkeys here? They need a secure address (https, or localhost while developing). */
export const passkeysSupported = () =>
  typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext && !!navigator.credentials

/** What POST /api/me/passkeys/options returns as `publicKey`. */
export interface CreateOptionsJSON {
  challenge: string
  rp: { id: string; name: string }
  user: { id: string; name: string; displayName: string }
  pubKeyCredParams: { type: 'public-key'; alg: number }[]
  authenticatorSelection?: AuthenticatorSelectionCriteria
  excludeCredentials?: { type: 'public-key'; id: string; transports?: string[] }[]
  timeout?: number
  attestation?: AttestationConveyancePreference
}
/** What POST /api/passkey/options returns as `publicKey`. */
export interface GetOptionsJSON {
  challenge: string
  rpId?: string
  timeout?: number
  userVerification?: UserVerificationRequirement
  allowCredentials?: { type: 'public-key'; id: string; transports?: string[] }[]
}
/** A new passkey, as POST /api/me/passkeys takes it. */
export interface NewPasskeyJSON { id: string; clientDataJSON: string; authenticatorData: string; publicKey: string; publicKeyAlgorithm: number; transports: string[] }
/** A passkey sign-in, as POST /api/passkey/login and /api/unlock take it. */
export interface PasskeyAssertionJSON { id: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null }

const descriptors = (list?: { id: string; transports?: string[] }[]): PublicKeyCredentialDescriptor[] | undefined =>
  list?.map((c) => ({ type: 'public-key', id: fromB64url(c.id), ...(c.transports?.length ? { transports: c.transports as AuthenticatorTransport[] } : {}) }))

/** Makes a passkey on this device (the browser asks the person to confirm it is them). */
export async function createPasskey(o: CreateOptionsJSON): Promise<NewPasskeyJSON> {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: fromB64url(o.challenge),
      rp: o.rp,
      user: { id: fromB64url(o.user.id), name: o.user.name, displayName: o.user.displayName || o.user.name },
      pubKeyCredParams: o.pubKeyCredParams,
      ...(o.authenticatorSelection ? { authenticatorSelection: o.authenticatorSelection } : {}),
      excludeCredentials: descriptors(o.excludeCredentials) ?? [],
      timeout: o.timeout ?? 60000,
      attestation: o.attestation ?? 'none',
    },
  }) as PublicKeyCredential | null
  if (!cred) throw new Error('No passkey was made.')
  const r = cred.response as AuthenticatorAttestationResponse
  if (typeof r.getPublicKey !== 'function' || typeof r.getAuthenticatorData !== 'function' || typeof r.getPublicKeyAlgorithm !== 'function')
    throw new Error('This browser is too old to add a passkey here. Update it, or add the passkey from another browser or device.')
  const key = r.getPublicKey()
  if (!key) throw new Error('This passkey uses a kind of key the app does not support. Try another device or password manager.')
  return {
    id: cred.id,
    clientDataJSON: toB64url(r.clientDataJSON),
    authenticatorData: toB64url(r.getAuthenticatorData()),
    publicKey: toB64url(key),
    publicKeyAlgorithm: r.getPublicKeyAlgorithm(),
    transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
  }
}

/** Signs in with a passkey (the browser lists the passkeys it has for this site and asks the person to pick one). */
export async function getPasskey(o: GetOptionsJSON): Promise<PasskeyAssertionJSON> {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: fromB64url(o.challenge),
      ...(o.rpId ? { rpId: o.rpId } : {}),
      timeout: o.timeout ?? 60000,
      userVerification: o.userVerification ?? 'preferred',
      ...(o.allowCredentials ? { allowCredentials: descriptors(o.allowCredentials) } : {}),
    },
  }) as PublicKeyCredential | null
  if (!cred) throw new Error('No passkey was chosen.')
  const r = cred.response as AuthenticatorAssertionResponse
  return {
    id: cred.id,
    clientDataJSON: toB64url(r.clientDataJSON),
    authenticatorData: toB64url(r.authenticatorData),
    signature: toB64url(r.signature),
    userHandle: r.userHandle ? toB64url(r.userHandle) : null,
  }
}

/** A plain-words message for what went wrong with a passkey ('' when the person simply cancelled). */
export function passkeyErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return '' // cancelled, or the prompt timed out: nothing to explain
  if (name === 'InvalidStateError') return 'This device already has a passkey for your account.'
  if (name === 'SecurityError') return 'Passkeys only work when the app is opened at its proper secure (https) address.'
  if (name === 'NotSupportedError') return 'This device cannot make a passkey the app understands.'
  return (e as Error)?.message || 'The passkey did not work.'
}
