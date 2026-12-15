import type { Entity, Member, Tags } from './types'

/** Elements from the OSM API JSON or Overpass JSON (out meta / out meta geom). */
interface RawElement {
  type: 'node' | 'way' | 'relation'
  id: number
  version?: number
  lat?: number
  lon?: number
  nodes?: number[]
  members?: { type: Member['type']; ref: number; role: string }[]
  geometry?: ({ lat: number; lon: number } | null)[]
  tags?: Tags
  user?: string
  timestamp?: string
  changeset?: number
}

/** version -1 means "not known yet" (node from Overpass geometry). */
export function parseElements(elements: RawElement[]): Entity[] {
  const out: Entity[] = []
  for (const e of elements) {
    const meta = e.user || e.timestamp ? { user: e.user, timestamp: e.timestamp, changeset: e.changeset } : undefined
    const tags: Tags = {}
    for (const [k, v] of Object.entries(e.tags ?? {})) tags[k] = String(v)
    if (e.type === 'node') {
      out.push({ type: 'node', id: e.id, version: e.version ?? -1, lon: e.lon!, lat: e.lat!, tags, meta })
    } else if (e.type === 'way') {
      const nodes = e.nodes ?? []
      out.push({ type: 'way', id: e.id, version: e.version ?? -1, nodes, tags, meta })
      e.geometry?.forEach((p, i) => {
        if (p && nodes[i] !== undefined)
          out.push({ type: 'node', id: nodes[i], version: -1, lon: p.lon, lat: p.lat, tags: {} })
      })
    } else if (e.type === 'relation') {
      out.push({
        type: 'relation',
        id: e.id,
        version: e.version ?? -1,
        members: (e.members ?? []).map((m) => ({ type: m.type, ref: m.ref, role: m.role ?? '' })),
        tags,
        meta,
      })
    }
  }
  return out
}

/** A .osm file (this editor's download or JOSM): server data plus the changes it carries. */
export interface OsmFile {
  /** entities without action: server data */
  base: Entity[]
  /** action="modify", or new entities (negative id) */
  edited: Entity[]
  /** action="delete" */
  deleted: Entity[]
}

const unesc = (s: string) =>
  s
    .replace(/&#10;/g, '\n')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of s.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) out[m[1]] = unesc(m[3])
  return out
}

/** Read OSM XML. Works without a DOM (tests run in node). */
export function parseOsmXml(xml: string): OsmFile {
  const out: OsmFile = { base: [], edited: [], deleted: [] }
  const re = /<(node|way|relation)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1\s*>)/g
  for (const m of xml.matchAll(re)) {
    const type = m[1] as Entity['type']
    const a = attrs(m[2])
    const body = m[4] ?? ''
    const id = Number(a.id)
    if (!Number.isFinite(id) || id === 0) continue
    const tags: Tags = {}
    for (const t of body.matchAll(/<tag\b([^>]*?)\/?>/g)) {
      const ta = attrs(t[1])
      if (ta.k !== undefined) tags[ta.k] = ta.v ?? ''
    }
    const version = a.version !== undefined ? Number(a.version) : id < 0 ? 0 : -1
    const meta = a.user || a.timestamp ? { user: a.user, timestamp: a.timestamp } : undefined
    let e: Entity
    if (type === 'node') e = { type, id, version, lat: Number(a.lat), lon: Number(a.lon), tags, meta }
    else if (type === 'way')
      e = { type, id, version, nodes: [...body.matchAll(/<nd\b([^>]*?)\/?>/g)].map((n) => Number(attrs(n[1]).ref)), tags, meta }
    else
      e = {
        type,
        id,
        version,
        members: [...body.matchAll(/<member\b([^>]*?)\/?>/g)].map((n) => {
          const ma = attrs(n[1])
          return { type: ma.type as Member['type'], ref: Number(ma.ref), role: ma.role ?? '' }
        }),
        tags,
        meta,
      }
    if (a.action === 'delete') out.deleted.push(e)
    else if (a.action === 'modify' || id < 0) out.edited.push(e)
    else out.base.push(e)
  }
  return out
}
