import type { Graph } from './osm/graph'
import type { OsmWay } from './osm/types'

export type WayKind = 'coastline' | 'boundary' | 'plain'

/**
 * What a loaded way is, for colors and texts:
 * - coastline: natural=coastline
 * - boundary: boundary=* tag, a loaded boundary relation uses it, or it came from the
 *   boundary download and was not edited here (its relations are not loaded yet)
 * - plain: none of that (for example a piece left with no tags and no relations)
 */
export function wayKind(g: Graph, w: OsmWay, fromBoundaryDownload: ReadonlySet<number>, relWays?: ReadonlySet<number>): WayKind {
  if (w.tags.natural === 'coastline') return 'coastline'
  if (w.tags.boundary) return 'boundary'
  const inRel = relWays ? relWays.has(w.id) : g.parentRelations(w.id).some((r) => r.tags.boundary)
  if (inRel) return 'boundary'
  if (w.id > 0 && !g.isModified('way', w.id) && fromBoundaryDownload.has(w.id)) return 'boundary'
  return 'plain'
}

/** Ids of ways used by a loaded boundary relation (one pass, for drawing many ways). */
export function boundaryRelationWays(g: Graph): Set<number> {
  const out = new Set<number>()
  for (const r of g.relations()) if (r.tags.boundary) for (const m of r.members) if (m.type === 'way') out.add(m.ref)
  return out
}
