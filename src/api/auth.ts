// OAuth 2.0 Authorization Code + PKCE against openstreetmap-website (OHM).
import type { Server } from '../config'

const SCOPES = 'read_prefs write_api'
const tokenKey = (s: Server) => `token:${s.name}`

const redirectUri = () => location.origin + location.pathname

function store(k: string, v?: string) {
  try {
    if (v === undefined) return sessionStorage.getItem(k)
    if (v === '') sessionStorage.removeItem(k)
    else sessionStorage.setItem(k, v)
  } catch {
    /* storage blocked */
  }
  return null
}

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

export function token(s: Server): string | null {
  return store(tokenKey(s))
}

export function logout(s: Server) {
  store(tokenKey(s), '')
}

export async function login(s: Server) {
  if (!s.clientId) throw new Error(`no OAuth client id for ${s.label}, set it in .env (see .env.example)`)
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)))
  store('pkce', JSON.stringify({ verifier, state, server: s.name }))
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: s.clientId,
    redirect_uri: redirectUri(),
    scope: SCOPES,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })
  location.assign(`${s.web}/oauth2/authorize?${q}`)
}

/** Finish the login when the page comes back with ?code=. Returns the server name or null. */
export async function handleRedirect(servers: Record<string, Server>): Promise<string | null> {
  const q = new URLSearchParams(location.search)
  const code = q.get('code')
  if (!code) return null
  const saved = JSON.parse(store('pkce') ?? 'null') as { verifier: string; state: string; server: string } | null
  history.replaceState(null, '', redirectUri() + location.hash)
  store('pkce', '')
  if (!saved || saved.state !== q.get('state')) throw new Error('login state does not match, try again')
  const s = servers[saved.server]
  const res = await fetch(`${s.web}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      client_id: s.clientId,
      code_verifier: saved.verifier,
    }),
  })
  if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`)
  const body = (await res.json()) as { access_token: string }
  store(tokenKey(s), body.access_token)
  return s.name
}
