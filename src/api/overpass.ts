import type { Server } from '../config'
import { parseElements } from '../osm/parse'
import type { Entity } from '../osm/types'

// Only the coastline ways. Boundary relations are big (in Hong Kong 13 MB of 22 MB),
// so they come from the API when a way is selected or edited.
const TAIL = '.c out meta geom;'

/** Readable message from an Overpass error page (XML or HTML). */
export function overpassError(status: number, text: string): string {
  const raw =
    /Error<\/strong>:\s*([^<]*)/.exec(text)?.[1] ?? /<remark>([\s\S]*?)<\/remark>/.exec(text)?.[1] ?? `status ${status}`
  if (/duplicate_query/.test(raw)) return 'Overpass is still running the same query, wait a minute and try again'
  if (/rate_limited/.test(raw)) return 'Overpass limit for your IP, wait a minute and try again'
  if (/timed out|timeout/i.test(raw)) return 'Overpass query timed out, zoom in and try again'
  return `Overpass: ${raw.trim()}`
}

async function fetchOverpass(s: Server, q: string, signal?: AbortSignal): Promise<{ elements: never[] }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(s.overpass, {
      method: 'POST',
      body: new URLSearchParams({ data: `[out:json][timeout:${180 - attempt}];${q}` }),
      signal,
    })
    const text = await res.text()
    const isJson = text.trimStart().startsWith('{')
    if ((!res.ok || !isJson) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 3000 * 2 ** attempt))
      continue
    }
    if (!res.ok || !isJson) throw new Error(overpassError(res.status, text))
    return JSON.parse(text) as { elements: never[] }
  }
}

async function query(s: Server, q: string, signal?: AbortSignal): Promise<Entity[]> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(s.overpass, {
      method: 'POST',
      // a different timeout makes a different query text, so a stuck identical
      // query on the server (duplicate_query) does not block the retry
      body: new URLSearchParams({ data: `[out:json][timeout:${120 - attempt}];${q}` }),
      signal,
    })
    const text = await res.text()
    // Overpass sends errors as XML or HTML, often with status 200
    const isJson = text.trimStart().startsWith('{')
    if ((!res.ok || !isJson) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 3000 * 2 ** attempt))
      continue
    }
    if (!res.ok || !isJson) throw new Error(overpassError(res.status, text))
    const body = JSON.parse(text) as { elements: never[]; remark?: string }
    if (body.remark && /error|timed out/i.test(body.remark)) throw new Error(`Overpass: ${body.remark}`)
    return parseElements(body.elements)
  }
}

/** Coastlines in a bbox [west, south, east, north] and their boundary relations. */
export function loadBbox(s: Server, [w, so, e, n]: number[], signal?: AbortSignal) {
  return query(s, `way[natural=coastline](${so},${w},${n},${e})->.c;${TAIL}`, signal)
}

/** Coastlines that use any of these nodes. */
export function loadAtNodes(s: Server, nodeIds: number[], signal?: AbortSignal) {
  return query(s, `node(id:${nodeIds.join(',')});way(bn)[natural=coastline]->.c;${TAIL}`, signal)
}

/** Coastline members of a relation. */
export function loadRelation(s: Server, relId: number, signal?: AbortSignal) {
  return query(s, `rel(${relId});way(r)[natural=coastline]->.c;${TAIL}`, signal)
}

/** Every way member of a relation (coastlines and boundary ways), with geometry. */
export function loadRelationMembers(s: Server, relId: number, signal?: AbortSignal) {
  return query(s, `rel(${relId})->.r;way(r.r)->.c;${TAIL}`, signal)
}

/** Coastline ways by id. */
export function loadWays(s: Server, wayIds: number[], signal?: AbortSignal) {
  return query(s, `way(id:${wayIds.join(',')})[natural=coastline]->.c;${TAIL}`, signal)
}

/**
 * Boundary ways in a bbox: ways of boundary=administrative relations, and ways tagged
 * as boundary. Geometry only, no relation members (they are heavy); the relations of
 * a way come from the API when it is selected.
 */
export function loadBoundaries(s: Server, [w, so, e, n]: number[], signal?: AbortSignal) {
  const b = `${so},${w},${n},${e}`
  return query(s, `rel[boundary=administrative](${b})->.r;(way(r.r)(${b});way[boundary=administrative](${b}););out meta geom;`, signal)
}

export interface RelationGeometry {
  id: number
  tags: Record<string, string>
  parts: { ref: number; role: string; coords: [number, number][] }[]
}

/** Geometry of a relation's way members (out geom), to draw its area. Not added to the edit graph. */
export async function relationGeometry(s: Server, relId: number, signal?: AbortSignal): Promise<RelationGeometry> {
  const body = await fetchOverpass(s, `rel(${relId});out geom;`, signal)
  const rel = (body.elements as { type: string; id: number; tags?: Record<string, string>; members?: { type: string; ref: number; role: string; geometry?: { lat: number; lon: number }[] }[] }[]).find(
    (e) => e.type === 'relation',
  )
  if (!rel) throw new Error(`relation ${relId} not found on Overpass`)
  return {
    id: rel.id,
    tags: rel.tags ?? {},
    parts: (rel.members ?? [])
      .filter((m) => m.type === 'way' && m.geometry?.length)
      .map((m) => ({ ref: m.ref, role: m.role ?? '', coords: m.geometry!.map((p) => [p.lon, p.lat] as [number, number]) })),
  }
}
