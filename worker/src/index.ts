// Shared done / ignored marks for the OHM Coastline Editor.
//   GET    /marks                 all marks (public, the data is public in OHM anyway)
//   GET    /marks?status=ignored  only one status
//   PUT    /marks                 {issue_id, status, type?, lon?, lat?, note?}  (OHM login)
//   DELETE /marks/<issue_id>      remove a mark (OHM login)
// The OHM token is only used to ask OHM who the user is. It is never stored.

export interface Env {
  DB: D1Database
  OHM_API: string
  ALLOWED_ORIGINS: string
}

interface MarkIn {
  issue_id?: unknown
  status?: unknown
  type?: unknown
  lon?: unknown
  lat?: unknown
  note?: unknown
}

const USER_TTL_MS = 10 * 60 * 1000
const users = new Map<string, { name: string; until: number }>()

function cors(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const ok = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim())
  return {
    'Access-Control-Allow-Origin': ok.includes(origin) ? origin : ok[0] ?? '',
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

const json = (body: unknown, status: number, h: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json' } })

/** The OHM user name of the token, or null. Cached for a few minutes per token hash. */
async function ohmUser(env: Env, req: Request): Promise<string | null> {
  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return null
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth))))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  const hit = users.get(hash)
  if (hit && hit.until > Date.now()) return hit.name
  const res = await fetch(`${env.OHM_API}/user/details.json`, {
    headers: { Authorization: auth, Accept: 'application/json', 'User-Agent': 'ohm-coastline-marks' },
  })
  if (!res.ok) return null
  const body = (await res.json()) as { user?: { display_name?: string } }
  const name = body.user?.display_name
  if (!name) return null
  users.set(hash, { name, until: Date.now() + USER_TTL_MS })
  return name
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const h = cors(env, req)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h })
    const url = new URL(req.url)
    const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/')
    if (parts[0] !== 'marks') return json({ error: 'not found' }, 404, h)

    try {
      if (req.method === 'GET' && parts.length === 1) {
        const status = url.searchParams.get('status')
        const q = status
          ? env.DB.prepare('SELECT * FROM marks WHERE status = ? ORDER BY at DESC').bind(status)
          : env.DB.prepare('SELECT * FROM marks ORDER BY at DESC')
        const { results } = await q.all()
        return json(results, 200, h)
      }

      const user = await ohmUser(env, req)
      if (!user) return json({ error: 'log in to OHM first' }, 401, h)

      if (req.method === 'PUT' && parts.length === 1) {
        const m = (await req.json()) as MarkIn
        const id = str(m.issue_id, 500)
        const status = m.status === 'done' || m.status === 'ignored' ? m.status : null
        if (!id || !status) return json({ error: 'issue_id and status (done or ignored) are needed' }, 400, h)
        const at = new Date().toISOString()
        await env.DB.prepare(
          `INSERT INTO marks (issue_id, status, type, lon, lat, note, ohm_user, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (issue_id) DO UPDATE SET status = excluded.status, type = excluded.type, lon = excluded.lon,
             lat = excluded.lat, note = excluded.note, ohm_user = excluded.ohm_user, at = excluded.at`,
        )
          .bind(id, status, str(m.type, 60), num(m.lon), num(m.lat), str(m.note, 500), user, at)
          .run()
        return json({ issue_id: id, status, ohm_user: user, at }, 200, h)
      }

      if (req.method === 'DELETE' && parts.length === 2) {
        const id = decodeURIComponent(parts[1])
        await env.DB.prepare('DELETE FROM marks WHERE issue_id = ?').bind(id).run()
        return json({ issue_id: id, deleted: true }, 200, h)
      }
      return json({ error: 'not found' }, 404, h)
    } catch (e) {
      return json({ error: String(e) }, 500, h)
    }
  },
}
