import { GENERATOR, type Server } from '../config'
import { parseElements } from '../osm/parse'
import { changesetXml, osmChangeXml, parseDiffResult, type Changes, type DiffResultItem } from '../osm/osmchange'
import type { Entity, Tags } from '../osm/types'
import { token } from './auth'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** The request did not get an answer in time (server, network or a proxy that hangs). */
export class TimeoutError extends Error {}

/** A request with no answer after this fails, so the page never waits forever. */
const TIMEOUT_MS = 60_000

async function call(s: Server, path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const t = token(s)
  const headers = new Headers(init.headers)
  if (t) headers.set('Authorization', `Bearer ${t}`)
  let res: Response
  try {
    res = await fetch(`${s.api}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError'))
      throw new TimeoutError(`${init.method ?? 'GET'} ${path}: no answer from the OHM API after ${Math.round(timeoutMs / 1000)} s`)
    throw e
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(res.status, `${init.method ?? 'GET'} ${path}: ${res.status} ${text || res.statusText}`)
  }
  return res
}

async function elements(s: Server, path: string): Promise<Entity[]> {
  const body = (await (await call(s, path)).json()) as { elements: never[] }
  return parseElements(body.elements)
}

export async function userName(s: Server): Promise<string> {
  const body = (await (await call(s, '/user/details.json')).json()) as { user: { display_name: string } }
  return body.user.display_name
}

/** Way, its nodes and every relation that has it as member, all fresh from the API. */
export async function fetchWayWithRelations(s: Server, wayId: number): Promise<Entity[]> {
  const [full, rels] = await Promise.all([
    elements(s, `/way/${wayId}/full.json`),
    elements(s, `/way/${wayId}/relations.json`),
  ])
  return [...full, ...rels]
}

/** Relations that have this way as member, fresh from the API. */
export function fetchWayRelations(s: Server, wayId: number): Promise<Entity[]> {
  return elements(s, `/way/${wayId}/relations.json`)
}

export async function fetchNodeWays(s: Server, nodeId: number): Promise<Entity[]> {
  const ways = await elements(s, `/node/${nodeId}/ways.json`)
  const all = await Promise.all(ways.map((w) => fetchWayWithRelations(s, w.id)))
  return all.flat()
}

/** Current server version of many entities of one type (for the check after a reload). */
export async function fetchMany(s: Server, type: 'node' | 'way' | 'relation', ids: number[]): Promise<Entity[]> {
  const out: Entity[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    try {
      out.push(...(await elements(s, `/${type}s.json?${type}s=${chunk.join(',')}`)))
    } catch (e) {
      // one deleted id makes the whole request fail (404/410): ask one by one
      if (!(e instanceof ApiError)) throw e
      for (const id of chunk) {
        try {
          out.push(...(await elements(s, `/${type}/${id}.json`)))
        } catch (e2) {
          if (e2 instanceof ApiError && e2.status === 410)
            out.push({ type, id, version: Number.MAX_SAFE_INTEGER, tags: { _deleted: 'yes' } } as never)
          else if (!(e2 instanceof ApiError)) throw e2
        }
      }
    }
  }
  return out
}

export async function createChangeset(s: Server, tags: Tags): Promise<number> {
  const res = await call(s, '/changeset/create', {
    method: 'PUT',
    headers: { 'Content-Type': 'text/xml' },
    body: changesetXml({ ...tags, created_by: GENERATOR }),
  })
  return Number(await res.text())
}

export async function uploadChanges(s: Server, changeset: number, changes: Changes): Promise<DiffResultItem[]> {
  // a big upload can take a while on the server
  const res = await call(
    s,
    `/changeset/${changeset}/upload`,
    { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: osmChangeXml(changes, changeset, GENERATOR) },
    300_000,
  )
  return parseDiffResult(await res.text())
}

export async function closeChangeset(s: Server, changeset: number) {
  await call(s, `/changeset/${changeset}/close`, { method: 'PUT' })
}

export const changesetUrl = (s: Server, id: number) => `${s.web}/changeset/${id}`
