// Preview of the land and water that the loaded coastlines make, like osmcoastline does:
// ways are chained end -> start, land is on the left. A chain that is not closed is closed
// with a straight line (the "chord") so you can still see which side it fills.
import type { Graph } from '../osm/graph'
import type { OsmWay } from '../osm/types'
import { cleanDates } from '../osm/validate'

type Feature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.LineString>

const today = () => {
  const d = new Date()
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
}

/** Ways of the coast on a day (YYYYMMDD): started, and not ended yet. */
function current(ways: OsmWay[], now: number) {
  return ways.filter((w) => {
    const { start, end } = cleanDates(w)
    return (start === null || start <= now) && (end === null || end > now)
  })
}

/** Land and water of a year (the middle of it), or of today with null. */
export function waterPreview(g: Graph, year: number | null = null, now = year === null ? today() : year * 10000 + 701): GeoJSON.FeatureCollection {
  const ways = current(
    g.coastlines().filter((w) => w.nodes.length >= 2 && w.nodes.every((n) => g.node(n))),
    now,
  )
  const starts = new Map<number, OsmWay[]>()
  for (const w of ways) starts.set(w.nodes[0], [...(starts.get(w.nodes[0]) ?? []), w])
  // the next way only when there is one (two ways at a node: the chain stops there)
  const next = new Map<number, OsmWay>()
  const hasPrev = new Set<number>()
  for (const w of ways) {
    if (w.nodes[0] === w.nodes[w.nodes.length - 1]) continue
    const cands = (starts.get(w.nodes[w.nodes.length - 1]) ?? []).filter((x) => x.id !== w.id)
    if (cands.length === 1) {
      next.set(w.id, cands[0])
      hasPrev.add(cands[0].id)
    }
  }
  const seen = new Set<number>()
  const chains: OsmWay[][] = []
  const follow = (w: OsmWay) => {
    const chain: OsmWay[] = []
    let cur: OsmWay | undefined = w
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      chain.push(cur)
      cur = next.get(cur.id)
    }
    chains.push(chain)
  }
  // open chains from their first way, then what is left are rings
  for (const w of ways) if (!hasPrev.has(w.id)) follow(w)
  for (const w of ways) if (!seen.has(w.id)) follow(w)

  const features: Feature[] = []
  for (const chain of chains) {
    const coords: [number, number][] = []
    chain.forEach((w, k) => coords.push(...g.coords(w).slice(k ? 1 : 0)))
    const firstNode = chain[0].nodes[0]
    const lastWay = chain[chain.length - 1]
    const closed = firstNode === lastWay.nodes[lastWay.nodes.length - 1]
    const ring = closed ? coords : [...coords, coords[0]]
    if (ring.length < 4) continue
    // signed area with longitude scaled by the latitude: > 0 is counterclockwise (land)
    const kx = Math.cos((coords[0][1] * Math.PI) / 180)
    let a = 0
    for (let i = 1; i < ring.length; i++) a += (ring[i - 1][0] * kx) * ring[i][1] - (ring[i][0] * kx) * ring[i - 1][1]
    if (!a) continue
    const ids = chain.map((w) => w.id).join(',')
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { kind: a > 0 ? 'land' : 'water', closed, way_ids: ids },
    })
    if (!closed)
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [coords[coords.length - 1], coords[0]] },
        properties: { chord: true, kind: a > 0 ? 'land' : 'water', way_ids: ids },
      })
  }
  return { type: 'FeatureCollection', features }
}
