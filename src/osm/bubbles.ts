// How the land changes over time: the same rules as ohm-deploy images/coastline/scripts/dated_coastlines.py.
// A bubble is the area between a new coast and the old coast it replaced, from the node where
// the new coast leaves the old one to the node where it comes back.
import type { Graph } from './graph'
import type { OsmWay } from './types'
import { cleanDates } from './validate'

const MIN = -Infinity
const MAX = Infinity
const MAX_PATH = 2000

export type Life = [number, number]

export interface Bubble {
  newIds: number[]
  oldIds: number[]
  /** YYYYMMDD, end exclusive (Infinity when it stays) */
  start: number
  end: number
  /** where the new coast leaves the old one and where it comes back */
  from: number
  to: number
}

export interface BubbleProblem {
  wayId: number
  nodeId: number
  message: string
  /** short text for the map */
  short: string
  /** for "does not rejoin": where the new coast leaves the old one, and both sides as far as they go */
  from?: number
  newIds?: number[]
  oldIds?: number[]
  /** the node where the old coast stops, when no old way goes on from it */
  oldEnd?: number
}

const first = (w: OsmWay) => w.nodes[0]
const last = (w: OsmWay) => w.nodes[w.nodes.length - 1]

/** Start and end of each way, with the implicit end: a later undated-end way at the same node replaces it. */
export function lifetimes(ways: Map<number, OsmWay>, starts: Map<number, number[]>, ends: Map<number, number[]>) {
  const life = new Map<number, Life>()
  for (const w of ways.values()) {
    const d = cleanDates(w)
    const s = d.start ?? MIN
    let e = d.end
    if (e === null) {
      let later = MAX
      for (const oid of [...(starts.get(first(w)) ?? []), ...(ends.get(last(w)) ?? [])]) {
        const o = ways.get(oid)!
        if (oid === w.id || cleanDates(o).end !== null) continue
        const os = cleanDates(o).start
        if (os !== null && os > s) later = Math.min(later, os)
      }
      e = later
    }
    life.set(w.id, [s, e])
  }
  return life
}

const inside = (a: Life, b: Life) => b[0] <= a[0] && a[1] <= b[1] && (a[0] !== b[0] || a[1] !== b[1])

export function findBubbles(g: Graph): { bubbles: Bubble[]; problems: BubbleProblem[]; life: Map<number, Life>; ways: Map<number, OsmWay> } {
  const ways = new Map<number, OsmWay>()
  for (const w of g.coastlines()) if (w.nodes.length >= 2 && w.nodes.every((n) => g.node(n))) ways.set(w.id, w)
  const starts = new Map<number, number[]>()
  const ends = new Map<number, number[]>()
  for (const w of ways.values()) {
    starts.set(first(w), [...(starts.get(first(w)) ?? []), w.id])
    ends.set(last(w), [...(ends.get(last(w)) ?? []), w.id])
  }
  const life = lifetimes(ways, starts, ends)
  const L = (id: number) => life.get(id)!
  const oldBefore = (w: number, t: number) => L(w)[0] < t && t <= L(w)[1]
  const bubbles: Bubble[] = []
  const problems: BubbleProblem[] = []
  const seen = new Set<string>()

  for (const n of ways.values()) {
    const t = L(n.id)[0]
    if (t === MIN || first(n) === last(n)) continue
    const a = first(n)
    const replaced = (starts.get(a) ?? []).filter(
      (w) => w !== n.id && oldBefore(w, t) && (L(w)[1] === t || inside(L(n.id), L(w))),
    )
    if (!replaced.length) {
      // a coast that starts to exist, not a change. Fine when it goes on from another way;
      // alone at its first node it is a new coast that touches nothing
      if (![...(starts.get(a) ?? []), ...(ends.get(a) ?? [])].some((w) => w !== n.id))
        problems.push({ wayId: n.id, nodeId: a, short: 'new coast starts from nothing', message: 'the new coast starts from no other coast: start it on a node of the old coast' })
      continue
    }
    // old side: node -> position on the path
    const oldNodes = new Map<number, number>([[a, 0]])
    const oldWays: number[] = []
    const used = new Set<number>()
    let cur = a
    let oldEnd: number | undefined
    while (oldWays.length < MAX_PATH) {
      const nxt = (starts.get(cur) ?? [])
        .filter((w) => !used.has(w) && w !== n.id && oldBefore(w, t))
        .sort((x, y) => Number(L(x)[1] !== t) - Number(L(y)[1] !== t) || x - y)
      if (!nxt.length) {
        // other ways go on from here, but none is alive just before t: the old coast is cut here.
        // (no way at all: the edge of the loaded data, say nothing)
        if ((starts.get(cur) ?? []).some((w) => w !== n.id && !used.has(w))) oldEnd = cur
        break
      }
      const w = nxt[0]
      used.add(w)
      oldWays.push(w)
      cur = last(ways.get(w)!)
      if (oldNodes.has(cur)) break
      oldNodes.set(cur, oldWays.length)
    }
    // new side: ways that start on the same date, until a node of the old side
    const newWays: number[] = []
    let meet: number | null = null
    cur = a
    while (newWays.length < MAX_PATH) {
      const nxt = (starts.get(cur) ?? []).filter((w) => !newWays.includes(w) && L(w)[0] === t)
      if (!nxt.length) break
      const w = nxt.includes(n.id) ? n.id : Math.min(...nxt)
      newWays.push(w)
      cur = last(ways.get(w)!)
      if ((oldNodes.get(cur) ?? 0) > 0) {
        meet = cur
        break
      }
    }
    if (meet === null) {
      problems.push({
        wayId: n.id,
        nodeId: cur,
        short: 'new coast does not rejoin the old one',
        from: a,
        newIds: newWays,
        oldIds: oldWays,
        oldEnd,
        message: `w${n.id} starts on ${dateYear(t)} and replaces the old coast${oldWays.length ? ` (${oldWays.slice(0, 3).map((w) => `w${w}`).join(', ')}${oldWays.length > 3 ? '…' : ''})` : ''} from its first node n${a}, but its end n${cur} does not come back to the old coast: join its end to the old coast, or remove its start_date if it is not a change`,
      })
      continue
    }
    const oldIds = oldWays.slice(0, oldNodes.get(meet))
    const key = `${[...newWays].sort().join(',')}|${[...oldIds].sort().join(',')}`
    if (seen.has(key)) continue
    seen.add(key)
    // the change lasts while the new side lasts: a new coast with an end_date (2012-2014) ends it then
    bubbles.push({ newIds: newWays, oldIds, start: t, end: Math.min(...newWays.map((w) => L(w)[1])), from: a, to: meet })
  }
  return { bubbles, problems, life, ways }
}

export const dateYear = (d: number) => (Number.isFinite(d) ? Math.floor(d / 10000) : null)

/** "water until 1891\nland from 1892": what the bubble is before and after the change (end_date is exclusive) */
function bubbleLabel(gained: boolean, s: number | null, e: number | null): string {
  const [before, after] = gained ? ['water', 'land'] : ['land', 'water']
  if (s === null) return `${after} later`
  return `${before} until ${s - 1}\n${after} from ${s}${e !== null ? ` until ${e - 1}` : ''}`
}

/** GeoJSON of the bubbles, the connection nodes and the problems, for the map. */
export function bubblesGeoJSON(g: Graph, year: number | null = null): GeoJSON.FeatureCollection {
  const { bubbles, problems, ways } = findBubbles(g)
  const at = year === null ? null : year * 10000 + 701
  const coords = (ids: number[]) => {
    const out: [number, number][] = []
    ids.forEach((id, k) => out.push(...g.coords(ways.get(id)!).slice(k ? 1 : 0)))
    return out
  }
  const features: GeoJSON.Feature[] = []
  const nodes = new Map<number, string>()
  for (const b of bubbles) {
    // with a year: only the changes in effect then
    if (at !== null && !(b.start <= at && at < b.end)) continue
    const ring = [...coords(b.newIds), ...coords(b.oldIds).reverse().slice(1)]
    if (ring.length < 4) continue
    let area = 0
    for (let i = 1; i < ring.length; i++) area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]
    const gained = area > 0
    const s = dateYear(b.start)
    const e = dateYear(b.end)
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {
        kind: gained ? 'gained' : 'lost',
        label: bubbleLabel(gained, s, e),
        start: s,
      },
    })
    nodes.set(b.from, `${s}`)
    nodes.set(b.to, `${s}`)
  }
  for (const [id, y] of nodes) {
    const n = g.node(id)
    if (n) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.lon, n.lat] }, properties: { joint: true, year: y } })
  }
  for (const p of problems) {
    const n = g.node(p.nodeId)
    if (!n) continue
    if (p.newIds?.length) features.push(...rejoinDiagram(g, ways, p, coords))
    // often the new coast stops on a node in the middle of the old way: say which one to split
    const mid = g.parentWays(p.nodeId).find((w) => w.id !== p.wayId && w.nodes.indexOf(p.nodeId) > 0 && w.nodes.indexOf(p.nodeId) < w.nodes.length - 1)
    const message = mid ? `the new coast touches w${mid.id} in its middle: split w${mid.id} at this node` : p.message
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
      properties: { problem: true, message, wayId: p.wayId, split: mid ? `split w${mid.id} here` : '', label: p.short, node: p.nodeId, ...problemWays(p) },
    })
  }
  return { type: 'FeatureCollection', features }
}

/** Years when the loaded coast changes, for the time filter. */
export function changeYears(g: Graph): number[] {
  const years = new Set<number>()
  for (const w of g.coastlines()) {
    const d = cleanDates(w)
    for (const v of [d.start, d.end]) if (v !== null) years.add(Math.floor(v / 10000))
  }
  return [...years].sort((a, b) => a - b)
}

const OLD_DRAW = 30

/** The new and old ways of a problem as id lists ("1,2,3"): map feature properties keep no arrays */
function problemWays(p: BubbleProblem) {
  return { newIds: (p.newIds ?? [p.wayId]).join(','), oldIds: (p.oldIds ?? []).slice(0, OLD_DRAW).join(',') }
}
/** A join farther than this is not a fix: the walked old coast is the wrong one, or the dates are */
const MAX_JOIN_M = 50
/** An end node of an old way wins over a nearer middle node (no cut needed) when it is at most this much farther */
const END_SLACK = 1.5

/**
 * Draw a "does not rejoin" problem: the new coast (green) from where it leaves the old one to where it
 * stops, the old coast (orange) it should come back to, and a dashed line from the stop to the
 * nearest node of the old coast, where the join should be.
 */
function rejoinDiagram(g: Graph, ways: Map<number, OsmWay>, p: BubbleProblem, coords: (ids: number[]) => [number, number][]): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = []
  const line = (c: [number, number][], props: Record<string, unknown>) => {
    if (c.length >= 2) out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { diag: true, ...props } })
  }
  const point = (id: number | undefined, props: Record<string, unknown>) => {
    const n = id === undefined ? undefined : g.node(id)
    // the ways of the problem go with each point, for the popup that selects them
    if (n) out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.lon, n.lat] }, properties: { diag: true, node: id, wayId: p.wayId, ...problemWays(p), ...props } })
  }
  const stop = g.node(p.nodeId)!
  const since = ways.get(p.wayId)?.tags.start_date
  line(coords(p.newIds!), { side: 'new', label: since ? `new coast from ${since}` : 'new coast' })
  // the nearest node of the old coast to the stop (not the start node)
  const old = (p.oldIds ?? []).slice(0, OLD_DRAW)
  const cos = Math.cos((stop.lat * Math.PI) / 180)
  type Cand = { node: number; way: number; d: number; mid: boolean }
  let best: Cand | null = null
  let bestEnd: Cand | null = null
  for (const wid of old) {
    const w = ways.get(wid)!
    w.nodes.forEach((nid, i) => {
      if (nid === p.from) return
      const n = g.node(nid)
      if (!n) return
      // metres
      const d = Math.hypot((n.lon - stop.lon) * cos, n.lat - stop.lat) * 111_320
      const c = { node: nid, way: wid, d, mid: i > 0 && i < w.nodes.length - 1 }
      if (!best || d < best.d) best = c
      if (!c.mid && (!bestEnd || d < bestEnd.d)) bestEnd = c
    })
  }
  const nearest = best as Cand | null
  const nearestEnd = bestEnd as Cand | null
  // an end node needs no cut: take it when it is almost as near
  const found = nearest?.mid && nearestEnd && nearestEnd.d <= nearest.d * END_SLACK ? nearestEnd : nearest
  const upTo = found && p.oldEnd === undefined ? old.indexOf(found.way) + 1 : old.length
  // one line per old way, so a click selects that way even when the slider hides it
  old.slice(0, upTo).forEach((wid, i) => {
    const w = ways.get(wid)!
    line(g.coords(w), { side: 'old', way: wid, label: i === 0 ? (since ? `old coast, before ${since}` : 'old coast') : '' })
  })
  point(p.from, { side: 'from', label: 'new coast leaves the old one here' })
  if (p.oldEnd !== undefined) {
    // the old coast itself is cut: no way alive just before the new date goes on from this node.
    // That is the place to fix, not the end of the new coast
    point(p.oldEnd, { side: 'target', label: `the old coast stops here: no way goes on from this node just before ${since ?? 'the new date'}` })
  } else if (found && found.node !== p.nodeId && found.d > MAX_JOIN_M) {
    // a long join line would cross other coasts and point to the wrong place
    point(p.nodeId, { side: 'target', label: `no old coast within ${MAX_JOIN_M} m: check the dates or where this coast should join` })
  } else if (found && found.node !== p.nodeId) {
    const n = g.node(found.node)!
    const w = ways.get(found.way)!
    const name = `the ${wayDates(w)} way`
    // the way to cut, drawn red, so you see which one it is
    if (found.mid) line(g.coords(w), { side: 'split', way: w.id, label: `cut ${name} (w${w.id})` })
    line([[stop.lon, stop.lat], [n.lon, n.lat]], { side: 'gap', label: 'the new coast must reach this node' })
    point(found.node, { side: 'target', label: found.mid ? `join here, then cut ${name} here` : 'join here' })
  }
  return out
}

/** "1889-1920", "from 1920", "until 1920" or "undated", from the tags of a way */
function wayDates(w: OsmWay): string {
  const s = w.tags.start_date
  const e = w.tags.end_date
  if (s && e) return `${s}-${e}`
  if (s) return `from ${s}`
  if (e) return `until ${e}`
  return 'undated'
}
