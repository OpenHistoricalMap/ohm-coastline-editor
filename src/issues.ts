import type maplibregl from 'maplibre-gl'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { PMTiles } from 'pmtiles'
import type { Graph } from './osm/graph'
import type { Issue, IssueType } from './osm/types'

export const ISSUE_TYPES: { type: IssueType; label: string; fix: string }[] = [
  { type: 'gap', label: 'Gap', fix: 'Close gap (merge nodes under 1 m, else add a segment), then Join' },
  { type: 'reversed_neighbour', label: 'Reversed neighbour', fix: 'Reverse the way that does not follow the chain' },
  { type: 'duplicate', label: 'Duplicate', fix: 'Delete duplicate, its relations move to the kept way' },
  { type: 'overlap', label: 'Overlap', fix: 'Manual: delete one, split, or add dates in the OHM editor' },
  { type: 'pipeline_fix', label: 'Closed by osmcoastline', fix: 'Go to the gap and close it in the data' },
  { type: 'self_intersection', label: 'Self intersection', fix: 'Manual, in the OHM editor' },
  { type: 'clockwise_ring', label: 'Clockwise ring', fix: '"It is a lake" (ignore) or Reverse if it is an island' },
  { type: 'dangling_end', label: 'Dangling end', fix: 'Follow chain, then fix by hand' },
  { type: 'tiny_way', label: 'Tiny way', fix: 'Delete or join' },
  { type: 'spike', label: 'Spike', fix: 'The line goes out and comes back: delete the tip node (D), or Simplify / Smooth the way' },
  { type: 'overlap_dated', label: 'Overlap of other eras', fix: 'Not an error, versions of different dates' },
  { type: 'variant_open', label: 'Variant not joined', fix: 'In each year only one coast may leave or reach a node: add end_date to the old one' },
  { type: 'bad_date', label: 'Bad date', fix: 'Write the date as YYYY, YYYY-MM or YYYY-MM-DD, with start_date before end_date. Until then it is ignored' },
  { type: 'bubble_open', label: 'New coast not joined', fix: 'Join the end of the new coast to the old coast' },
  { type: 'bubble_crossing', label: 'Old and new coast cross', fix: 'Add a node where they cross and split both ways' },
  { type: 'variant_overlap', label: 'Variants overlap in time', fix: 'Add start_date / end_date so only one is active at a time' },
]

export const typeInfo = (t: string) => ISSUE_TYPES.find((x) => x.type === t)

/** The types shown when nothing was picked yet: all but the versions of other eras (not errors). */
export const DEFAULT_ISSUE_TYPES: IssueType[] = ISSUE_TYPES.map((t) => t.type).filter((t) => t !== 'overlap_dated')

/** The issue filter of the Issues tab, also used by the map markers and the node popup. */
export function issueShown(i: { type: IssueType; priority: number }, types: readonly IssueType[], maxPriority: number) {
  return types.includes(i.type) && i.priority <= maxPriority
}

const nums = (s: unknown) =>
  String(s ?? '')
    .split(',')
    .filter(Boolean)
    .map(Number)

/** Issue from a PMTiles `issues` feature. */
export function pipelineIssue(p: Record<string, unknown>, at?: [number, number]): Issue {
  return {
    issueId: String(p.issue_id),
    type: String(p.type) as IssueType,
    priority: Number(p.priority ?? 4),
    wayIds: nums(p.way_ids),
    nodeIds: nums(p.node_ids),
    lon: at?.[0] ?? 0,
    lat: at?.[1] ?? 0,
    distanceM: Number(p.distance_m ?? 0),
    areaKm2: Number(p.area_km2 ?? 0),
    hasDates: Boolean(p.has_dates),
    message: String(p.message ?? ''),
    source: 'pipeline',
  }
}

function pointOf(g: GeoJSON.Geometry): [number, number] {
  if (g.type === 'Point') return g.coordinates as [number, number]
  if (g.type === 'LineString') return g.coordinates[Math.floor(g.coordinates.length / 2)] as [number, number]
  if (g.type === 'MultiLineString') return g.coordinates[0][0] as [number, number]
  if (g.type === 'Polygon') return g.coordinates[0][0] as [number, number]
  return [0, 0]
}

const worldCache = new Map<string, Promise<Issue[]>>()

/** All pipeline issues of the world, from the zoom 0 tile.
 * The point is rough (about 10 km), the issue in the loaded tiles has the exact one. */
export function worldIssues(url: string): Promise<Issue[]> {
  let p = worldCache.get(url)
  if (!p) {
    p = (async () => {
      const t = await new PMTiles(url).getZxy(0, 0, 0)
      if (!t?.data) return []
      // issue_index has a point for every issue; older files only have issues (short lines are lost at zoom 0)
      const layers = new VectorTile(new Pbf(new Uint8Array(t.data))).layers
      const layer = layers.issue_index ?? layers.issues
      if (!layer) return []
      const seen = new Map<string, Issue>()
      for (let k = 0; k < layer.length; k++) {
        const f = layer.feature(k).toGeoJSON(0, 0, 0)
        const props = f.properties ?? {}
        const id = String(props.issue_id)
        if (!seen.has(id)) seen.set(id, pipelineIssue(props, pointOf(f.geometry)))
      }
      return [...seen.values()]
    })().catch(() => {
      worldCache.delete(url)
      return []
    })
    worldCache.set(url, p)
  }
  return p
}

/** Pipeline issues in the tiles the map has loaded (the whole world at low zoom). */
export function pipelineIssuesInView(map: maplibregl.Map): Issue[] {
  if (!map.getSource('pmt')) return []
  const seen = new Map<string, Issue>()
  for (const f of map.querySourceFeatures('pmt', { sourceLayer: 'issues' })) {
    const id = String(f.properties.issue_id)
    if (!seen.has(id)) seen.set(id, pipelineIssue(f.properties, pointOf(f.geometry)))
  }
  return [...seen.values()]
}

export type IssueStatus = 'open' | 'fixed-pending' | 'fixed' | 'ignored' | 'outdated'

export function issueStatus(
  i: Issue,
  g: Graph,
  liveIds: ReadonlySet<string>,
  ignored: ReadonlySet<string>,
  fixed: ReadonlySet<string>,
  /** pipeline run date (ISO) and the loaded-area check, to drop issues the OHM data no longer has */
  ctx: { since?: string; isLoaded?: (p: [number, number]) => boolean } = {},
): IssueStatus {
  if (ignored.has(i.issueId)) return 'ignored'
  if (fixed.has(i.issueId)) return 'fixed'
  if (i.source === 'live') return 'open'
  const osmcoastlineOnly = i.type === 'overlap' || i.type === 'pipeline_fix' || i.issueId.includes(':overlap:') || i.issueId.includes(':intersection:')
  // a pipeline issue is fixed when we edited its ways and live validation no longer finds it
  const touched = i.wayIds.some((id) => g.isModified('way', id))
  if (!touched) {
    // the pmtiles can be older than OHM: its ways were deleted, or edited after the run
    if (!i.wayIds.length || !ctx.isLoaded?.([i.lon, i.lat])) return 'open'
    const ways = i.wayIds.map((id) => g.way(id))
    if (ways.every((w) => !w)) return 'outdated'
    const since = ctx.since ? Date.parse(ctx.since) : NaN
    const newer = ways.some((w) => w?.meta?.timestamp && Date.parse(w.meta.timestamp) > since)
    if (newer && (osmcoastlineOnly || !liveIds.has(i.issueId))) return 'outdated'
    return 'open'
  }
  if (osmcoastlineOnly || !liveIds.has(i.issueId)) return 'fixed-pending'
  return 'open'
}

/**
 * Live issues first, then pipeline issues not found live. osmcoastline gives one
 * error per overlap point, so pipeline issues with the same type and ways are shown once.
 */
export function mergeIssues(live: Issue[], pipeline: Issue[]): Issue[] {
  const ids = new Set(live.map((i) => i.issueId))
  const groups = new Set(live.filter((i) => i.wayIds.length).map((i) => `${i.type}:${i.wayIds.join(',')}`))
  const out = [...live]
  for (const i of pipeline) {
    if (ids.has(i.issueId)) continue
    const g = `${i.type}:${i.wayIds.join(',')}`
    if (i.wayIds.length && groups.has(g)) continue
    if (i.wayIds.length) groups.add(g)
    out.push(i)
  }
  return out
}
