import type { Graph } from './graph'
import { crossesAntimeridian, distanceM, lengthM, ringAreaKm2, selfIntersection, signedArea, type LonLat } from './geo'
import type { Issue, IssueType, OsmNode, OsmWay } from './types'

// Same rules and issue_id format as ohm-deploy/images/coastline/scripts/coastline_features.py

export const GAP_MAX_M = 10_000
/** Same as the processor: gaps and open ends on a piece shorter than this get priority 4 */
export const MAIN_CHAIN_KM = 50
const DUPLICATE_RATIO = 0.8
const TINY_WAY_M = 1

export interface ValidateOptions {
  /** False for ends we cannot judge because the area around them is not loaded. */
  isLoaded?: (p: LonLat) => boolean
  /** pieces shorter than this get priority 4 (default MAIN_CHAIN_KM, 0 turns it off) */
  mainChainKm?: number
}

const DATE_RE = /^(-?\d{1,4})(?:-(\d{2}))?(?:-(\d{2}))?$/

export function parseDate(v: string | undefined): number | null {
  const m = DATE_RE.exec((v ?? '').trim())
  if (!m) return null
  const month = Number(m[2] ?? 1)
  const day = Number(m[3] ?? 1)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return Number(m[1]) * 10000 + month * 100 + day
}

/**
 * The dates of a way, with the wrong ones dropped (as if the tag was not there) and why.
 * start >= end drops both. Same rule as ohm-deploy coastline_features.py clean_dates.
 */
type Dates = { start: number | null; end: number | null; problem: string }
// tags of a way object never change (an edit makes a new object)
const datesCache = new WeakMap<OsmWay, Dates>()

export function cleanDates(w: OsmWay): Dates {
  let d = datesCache.get(w)
  if (!d) {
    d = readDates(w)
    datesCache.set(w, d)
  }
  return d
}

function readDates(w: OsmWay): Dates {
  const sRaw = (w.tags.start_date ?? '').trim()
  const eRaw = (w.tags.end_date ?? '').trim()
  let start = parseDate(sRaw)
  let end = parseDate(eRaw)
  const problems: string[] = []
  if (sRaw && start === null) problems.push(`start_date=${sRaw} is not a date (YYYY, YYYY-MM or YYYY-MM-DD)`)
  if (eRaw && end === null) problems.push(`end_date=${eRaw} is not a date (YYYY, YYYY-MM or YYYY-MM-DD)`)
  if (start !== null && end !== null && start >= end) {
    problems.push(`start_date=${sRaw} is not before end_date=${eRaw}`)
    start = end = null
  }
  return { start, end, problem: problems.join('; ') }
}

export const dated = (w: OsmWay) => {
  const d = cleanDates(w)
  return d.start !== null || d.end !== null
}

export function datesCross(a: OsmWay, b: OsmWay): boolean {
  const r = (w: OsmWay) => {
    const d = cleanDates(w)
    return [d.start ?? -1e12, d.end ?? 1e12]
  }
  const [s1, e1] = r(a)
  const [s2, e2] = r(b)
  return s1 < e2 && s2 < e1
}

/**
 * Variants: ways that start and end at the same two nodes (old and new coast of one place).
 * Missing end_date: the way ends when a later variant without end_date starts.
 * A range inside another one wins for its years, so nested ranges are fine.
 */
type Range = [number, number]
export function variantRanges(ws: OsmWay[]): Map<number, Range> {
  const raw = ws.map((w) => {
    const d = cleanDates(w)
    return { id: w.id, s: d.start, e: d.end }
  })
  const out = new Map<number, Range>()
  for (const r of raw) {
    let e = r.e
    if (e === null && r.s !== null) {
      const later = raw.filter((o) => o !== r && o.e === null && o.s !== null && o.s > r.s!).map((o) => o.s!)
      if (later.length) e = Math.min(...later)
    }
    out.set(r.id, [r.s ?? -1e12, e ?? 1e12])
  }
  return out
}

/** True when the two ranges are fine as variants: they do not cross, or one is strictly inside the other. */
export function rangesFit([s1, e1]: Range, [s2, e2]: Range): boolean {
  if (s1 >= e2 || s2 >= e1) return true
  if (s1 === s2 && e1 === e2) return false
  return (s1 <= s2 && e2 <= e1) || (s2 <= s1 && e1 <= e2)
}

/** True when range `a` is strictly inside range `b`. */
const inside = (a: Range, b: Range) => b[0] <= a[0] && a[1] <= b[1] && (a[0] !== b[0] || a[1] !== b[1])

/**
 * Years each way is active. A way with no end_date ends when a later way with no end_date
 * leaves its first node or reaches its last node: the new coast took its place.
 */
function effectiveRanges(ways: OsmWay[], starts: Map<number, number[]>, ends: Map<number, number[]>): Map<number, Range> {
  const byId = new Map(ways.map((w) => [w.id, w]))
  const out = new Map<number, Range>()
  for (const w of ways) {
    const d = cleanDates(w)
    const s0 = d.start ?? -1e12
    let e0 = d.end
    if (e0 === null) {
      const rivals = [...(starts.get(w.nodes[0]) ?? []), ...(ends.get(w.nodes[w.nodes.length - 1]) ?? [])]
      const later = rivals
        .map((id) => byId.get(id)!)
        .filter((o) => o.id !== w.id && cleanDates(o).end === null)
        .map((o) => cleanDates(o).start)
        .filter((d): d is number => d !== null && d > s0)
      if (later.length) e0 = Math.min(...later)
    }
    out.set(w.id, [s0, e0 ?? 1e12])
  }
  return out
}

const isClosed = (w: OsmWay) => w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1]

function issue(
  type: IssueType,
  priority: number,
  at: LonLat,
  ways: OsmWay[],
  opts: { nodes?: number[]; distanceM?: number; areaKm2?: number; message?: string; idKey?: string } = {},
): Issue {
  const wayIds = ways.map((w) => w.id).sort((a, b) => a - b)
  let k = opts.idKey ?? wayIds.join(',')
  if (opts.nodes?.length) k += ':' + opts.nodes.join(',')
  return {
    issueId: `${type}:${k}`,
    type,
    priority,
    wayIds,
    nodeIds: opts.nodes ?? [],
    lon: at[0],
    lat: at[1],
    distanceM: opts.distanceM ?? 0,
    areaKm2: opts.areaKm2 ?? 0,
    hasDates: ways.some(dated),
    message: opts.message ?? '',
    source: 'live',
  }
}

interface WayGeom {
  nodes: OsmNode[]
  coords: LonLat[]
  len: number
  /** first self crossing, computed when needed */
  self?: LonLat | null
}

// Geometry of each way, kept while the way and its nodes are the same objects
// (an edit makes new objects), so a big area is not measured again after each edit.
const geomCache = new WeakMap<OsmWay, WayGeom>()

function wayGeom(g: Graph, w: OsmWay): WayGeom | null {
  const nodes: OsmNode[] = []
  for (const id of w.nodes) {
    const n = g.node(id)
    if (!n) return null
    nodes.push(n)
  }
  const c = geomCache.get(w)
  if (c && c.nodes.length === nodes.length && c.nodes.every((n, i) => n === nodes[i])) return c
  const coords = nodes.map((n) => [n.lon, n.lat] as LonLat)
  const geom: WayGeom = { nodes, coords, len: coords.length >= 2 ? lengthM(coords) : 0 }
  geomCache.set(w, geom)
  return geom
}

/** A turn sharper than this is a spike (the line goes out and comes back). */
const SPIKE_DEG = 20

export function validate(g: Graph, options: ValidateOptions = {}): Issue[] {
  const isLoaded = options.isLoaded ?? (() => true)
  const mainChainKm = options.mainChainKm ?? MAIN_CHAIN_KM
  const geoms = new Map<number, WayGeom>()
  for (const w of g.coastlines()) {
    const geom = wayGeom(g, w)
    if (geom) geoms.set(w.id, geom)
  }
  const ways = g.coastlines().filter((w) => geoms.has(w.id))
  const byId = new Map(ways.map((w) => [w.id, w]))
  const coords = new Map([...geoms].map(([id, geom]) => [id, geom.coords]))
  const out: Issue[] = []

  const starts = new Map<number, number[]>()
  const ends = new Map<number, number[]>()
  const push = <K,>(m: Map<K, number[]>, k: K, v: number) => {
    const l = m.get(k)
    if (l) l.push(v)
    else m.set(k, [v])
  }
  for (const w of ways) {
    push(starts, w.nodes[0], w.id)
    push(ends, w.nodes[w.nodes.length - 1], w.id)
  }

  // duplicates first, reversed skips them
  const dupPairs = new Set<string>()
  const nodeWays = new Map<number, number[]>()
  for (const w of ways) for (const n of new Set(w.nodes)) push(nodeWays, n, w.id)
  const shared = new Map<string, number>()
  for (const ids of nodeWays.values()) {
    if (ids.length < 2) continue
    const s = [...ids].sort((a, b) => a - b)
    for (let i = 0; i < s.length; i++)
      for (let j = i + 1; j < s.length; j++) {
        const k = `${s[i]},${s[j]}`
        shared.set(k, (shared.get(k) ?? 0) + 1)
      }
  }
  for (const [k, n] of shared) {
    const [ai, bi] = k.split(',').map(Number)
    const a = byId.get(ai)!
    const b = byId.get(bi)!
    const small = Math.min(new Set(a.nodes).size, new Set(b.nodes).size)
    if (small < 2 || n / small < DUPLICATE_RATIO) continue
    let type: IssueType = 'duplicate'
    let prio = 2
    if (!dated(a) && !dated(b)) prio = 1
    else if (dated(a) && dated(b) && !datesCross(a, b)) {
      type = 'overlap_dated'
      prio = 4
    }
    const shorter = a.nodes.length <= b.nodes.length ? a : b
    const cs = coords.get(shorter.id)!
    out.push(issue(type, prio, cs[Math.floor(cs.length / 2)], [a, b], { message: `ways share ${n} of ${small} nodes` }))
    dupPairs.add(k)
  }

  // variants: group the open ways by their (first, last) node pair
  const groupOf = new Map<number, string>()
  const groups = new Map<string, OsmWay[]>()
  for (const w of ways) {
    if (isClosed(w)) continue
    const k = `${w.nodes[0]},${w.nodes[w.nodes.length - 1]}`
    groupOf.set(w.id, k)
    const l = groups.get(k)
    if (l) l.push(w)
    else groups.set(k, [w])
  }
  const variantRange = new Map<number, Range>()
  for (const ws of groups.values()) {
    if (ws.length < 2) continue
    const ranges = variantRanges(ws)
    ranges.forEach((r, id) => variantRange.set(id, r))
    for (let i = 0; i < ws.length; i++)
      for (let j = i + 1; j < ws.length; j++) {
        const [a, b] = [ws[i], ws[j]]
        if (dupPairs.has(`${Math.min(a.id, b.id)},${Math.max(a.id, b.id)}`)) continue
        if (rangesFit(ranges.get(a.id)!, ranges.get(b.id)!)) continue
        const n = g.mustNode(a.nodes[0])
        out.push(
          issue('variant_overlap', 3, [n.lon, n.lat], [a, b], {
            nodes: [a.nodes[0]],
            message: 'old and new coast are active at the same time: add start_date / end_date',
          }),
        )
      }
  }
  const sameGroup = (a: number, b: number) => groupOf.has(a) && groupOf.get(a) === groupOf.get(b)

  const datedNodes = new Map<string, { node: number; label: 'start' | 'end'; ids: number[] }>()

  // reversed neighbours
  for (const [index, label] of [
    [starts, 'start'],
    [ends, 'end'],
  ] as const) {
    for (const [node, raw] of index) {
      const ids = [...new Set(raw)].sort((a, b) => a - b)
      if (ids.length < 2) continue
      const pairs: [number, number][] = []
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]])
      if (pairs.every(([a, b]) => dupPairs.has(`${a},${b}`) || sameGroup(a, b))) continue
      const ws = ids.map((i) => byId.get(i)!)
      // ways of different dates: checked year by year below
      if (ws.some(dated)) {
        datedNodes.set(`${label}:${node}`, { node, label, ids })
        continue
      }
      if (pairs.every(([a, b]) => dated(byId.get(a)!) && dated(byId.get(b)!) && !datesCross(byId.get(a)!, byId.get(b)!)))
        continue
      const n = g.mustNode(node)
      out.push(
        issue('reversed_neighbour', ws.some(dated) ? 2 : 1, [n.lon, n.lat], ws, {
          nodes: [node],
          message: `${ids.length} ways ${label} at the same node, one must be reversed`,
        }),
      )
    }
  }

  // A fork of dated ways is fine when, in every year, only one of them leaves (or reaches) the node.
  // So the new coast can replace a chain of old ways: each bubble closes on its own.
  if (datedNodes.size) {
    const life = effectiveRanges(ways, starts, ends)
    for (const { node, label, ids } of datedNodes.values()) {
      const times = new Set<number>([-1e12])
      for (const id of ids) life.get(id)!.forEach((t) => Math.abs(t) < 1e12 && times.add(t))
      const bad = new Map<string, { t: number; ids: number[] }>()
      for (const t of [...times].sort((x, y) => x - y)) {
        let act = ids.filter((id) => {
          const [s0, e0] = life.get(id)!
          return s0 <= t && t < e0
        })
        // a range inside another one wins for its years
        act = act.filter((id) => !act.some((o) => o !== id && inside(life.get(o)!, life.get(id)!)))
        if (act.length < 2) continue
        const pairsOk = act.every((x, i) => act.slice(i + 1).every((y) => dupPairs.has(`${Math.min(x, y)},${Math.max(x, y)}`) || sameGroup(x, y)))
        if (pairsOk) continue
        const k = [...act].sort((x, y) => x - y).join(',')
        if (!bad.has(k)) bad.set(k, { t, ids: act })
      }
      const n = g.mustNode(node)
      for (const { t, ids: act } of bad.values()) {
        const year = t <= -1e12 ? 'with no dates' : `in ${Math.floor(t / 10000)}`
        out.push(
          issue('variant_open', 2, [n.lon, n.lat], act.map((i) => byId.get(i)!), {
            nodes: [node],
            message: `${act.length} ways ${label} at this node ${year}: add end_date to the old one, or reverse one`,
          }),
        )
      }
    }
  }

  // open ends -> gaps and dangling ends
  type End = { way: OsmWay; node: number; p: LonLat; side: 'start' | 'end' }
  const open: End[] = []
  const touched = (node: number) => new Set([...(starts.get(node) ?? []), ...(ends.get(node) ?? [])])
  for (const w of ways) {
    if (isClosed(w)) continue
    const cs = coords.get(w.id)!
    const f = w.nodes[0]
    const l = w.nodes[w.nodes.length - 1]
    const tf = touched(f)
    const tl = touched(l)
    if (tf.size === 1 && !(ends.get(f) ?? []).includes(w.id)) open.push({ way: w, node: f, p: cs[0], side: 'start' })
    if (tl.size === 1 && !(starts.get(l) ?? []).includes(w.id)) open.push({ way: w, node: l, p: cs[cs.length - 1], side: 'end' })
  }
  const pairs: [number, number, number][] = []
  // grid in degrees, cells of about GAP_MAX_M
  const cell = GAP_MAX_M / 111_320
  const grid = new Map<string, number[]>()
  open.forEach((e, i) => push(grid, `${Math.floor(e.p[0] / cell)},${Math.floor(e.p[1] / cell)}`, i))
  open.forEach((e, i) => {
    const cx = Math.floor(e.p[0] / cell)
    const cy = Math.floor(e.p[1] / cell)
    const span = Math.ceil(1 / Math.max(Math.cos((e.p[1] * Math.PI) / 180), 0.01))
    for (let dx = -span; dx <= span; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j <= i) continue
          const d = distanceM(e.p, open[j].p)
          if (d <= GAP_MAX_M) pairs.push([d, i, j])
        }
  })
  pairs.sort((a, b) => a[0] - b[0])
  const used = new Set<number>()
  const chosen: [number, number, number][] = []
  for (const [d, i, j] of pairs) {
    if (used.has(i) || used.has(j)) continue
    used.add(i)
    used.add(j)
    chosen.push([d, i, j])
  }
  // like the processor (coastline_features.py piece_lengths_km): gaps and open ends on a piece shorter
  // than MAIN_CHAIN_KM (ways joined at their end nodes and by the gaps) get priority 4: a river or a loose
  // piece, not the coast of a continent. Here only when the whole piece is loaded, else it may go on outside
  const piece = pieces(ways, starts, ends, chosen.map(([, i, j]) => [open[i].way.id, open[j].way.id]), coords)
  const pieceOpenOut = new Set<number>()
  for (const e of open) if (!isLoaded(e.p)) pieceOpenOut.add(piece.root(e.way.id))
  const loose = (w: OsmWay) => piece.km(w.id) < mainChainKm && !pieceOpenOut.has(piece.root(w.id))
  const note = (w: OsmWay) => (loose(w) ? ` (loose piece of ${piece.km(w.id).toFixed(1)} km)` : '')
  for (const [d, i, j] of chosen) {
    const a = open[i]
    const b = open[j]
    const [label, prio] = d < 10 ? ['<10m', 1] : d < 1000 ? ['10m-1km', 2] : ['1-10km', 3]
    const reverse = a.side === b.side
    out.push(
      issue('gap', loose(a.way) ? 4 : prio, a.p, a.way === b.way ? [a.way] : [a.way, b.way], {
        nodes: [a.node, b.node].sort((x, y) => x - y),
        distanceM: d,
        message: `gap ${label}` + (reverse ? ', one way must be reversed to join' : '') + note(a.way),
      }),
    )
  }
  open.forEach((e, i) => {
    if (used.has(i) || !isLoaded(e.p)) return
    out.push(
      issue('dangling_end', loose(e.way) ? 4 : 3, e.p, [e.way], {
        nodes: [e.node],
        message: `open ${e.side}, no other open end within ${GAP_MAX_M / 1000} km` + note(e.way),
      }),
    )
  })

  // clockwise rings, from chains end -> start
  const next = new Map<number, number>()
  for (const w of ways) {
    const c = (starts.get(w.nodes[w.nodes.length - 1]) ?? []).filter((i) => i !== w.id)
    if (c.length === 1) next.set(w.id, c[0])
    // at a fork of variants, follow the newest one
    else if (c.length > 1 && c.every((i) => sameGroup(i, c[0])))
      next.set(w.id, c.reduce((best, i) => (variantRange.get(i)![0] > variantRange.get(best)![0] ? i : best)))
  }
  const seen = new Set<number>()
  for (const w of ways) {
    if (seen.has(w.id)) continue
    let ring: number[] | null = null
    if (isClosed(w)) ring = [w.id]
    else {
      const chain = [w.id]
      const visited = new Set(chain)
      let cur = w.id
      while (next.has(cur) && !visited.has(next.get(cur)!)) {
        cur = next.get(cur)!
        chain.push(cur)
        visited.add(cur)
      }
      if (next.get(cur) === w.id && !chain.some((i) => seen.has(i))) ring = chain
    }
    if (!ring) continue
    ring.forEach((i) => seen.add(i))
    const cs: LonLat[] = []
    ring.forEach((id, k) => cs.push(...coords.get(id)!.slice(k ? 1 : 0)))
    if (cs.length < 4 || crossesAntimeridian(cs) || signedArea(cs) >= 0) continue
    const area = ringAreaKm2(cs)
    const rws = ring.map((i) => byId.get(i)!)
    out.push(
      issue('clockwise_ring', area < 1 ? 2 : 3, cs[0], rws, {
        areaKm2: area,
        idKey: String(Math.min(...ring)),
        message: 'clockwise ring: ok for a lake or inland sea, reverse it if it is an island',
      }),
    )
  }

  // dates that are not dates: ignored above, reported here so they get fixed
  for (const w of ways) {
    const { problem } = cleanDates(w)
    if (problem) out.push(issue('bad_date', 2, coords.get(w.id)![0], [w], { message: `${problem}: the date is ignored until it is fixed` }))
  }

  // spikes: the line turns back at a very sharp angle, inside a way or where two ways meet
  const kx0 = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180)
  const spike = (a: LonLat, b: LonLat, c: LonLat) => {
    const k = kx0(b[1])
    const u = [(a[0] - b[0]) * k, (a[1] - b[1]) * 110540]
    const v = [(c[0] - b[0]) * k, (c[1] - b[1]) * 110540]
    const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1])
    if (!lu || !lv) return null
    const deg = (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI
    return deg < SPIKE_DEG ? { deg, len: Math.min(lu, lv) } : null
  }
  const spikeIssue = (at: LonLat, ws: OsmWay[], node: number, sp: { deg: number; len: number }) =>
    out.push(issue('spike', 3, at, ws, { nodes: [node], distanceM: sp.len, message: `spike of ${sp.len.toFixed(1)} m (${sp.deg.toFixed(0)}° turn)` }))
  for (const w of ways) {
    const cs = coords.get(w.id)!
    for (let i = 1; i + 1 < cs.length; i++) {
      const sp = spike(cs[i - 1], cs[i], cs[i + 1])
      if (sp) spikeIssue(cs[i], [w], w.nodes[i], sp)
    }
  }
  for (const [node, ins] of ends) {
    const outs = starts.get(node) ?? []
    if (ins.length !== 1 || outs.length !== 1 || ins[0] === outs[0]) continue
    const a = coords.get(ins[0])!, b = coords.get(outs[0])!
    if (a.length < 2 || b.length < 2) continue
    const sp = spike(a[a.length - 2], a[a.length - 1], b[1])
    if (sp) spikeIssue(a[a.length - 1], [byId.get(ins[0])!, byId.get(outs[0])!], node, sp)
  }

  // shapes
  for (const w of ways) {
    const geom = geoms.get(w.id)!
    const cs = geom.coords
    const len = geom.len
    if (cs.length < 2 || len < TINY_WAY_M) {
      out.push(issue('tiny_way', 4, cs[0], [w], { distanceM: len, message: `way with ${cs.length} nodes and ${len.toFixed(2)} m` }))
      continue
    }
    if (geom.self === undefined) geom.self = selfIntersection(cs)
    const p = geom.self
    if (p) out.push(issue('self_intersection', 2, p, [w], { message: 'way crosses itself' }))
  }

  return out.sort((a, b) => a.priority - b.priority || a.issueId.localeCompare(b.issueId))
}

/** Issues of one way, for the panel color. */
export function wayStatus(issues: Issue[], wayId: number): 'ok' | 'error' | 'warning' {
  const mine = issues.filter((i) => i.wayIds.includes(wayId) && i.type !== 'overlap_dated')
  if (!mine.length) return 'ok'
  return mine.some((i) => i.priority <= 2 && i.type !== 'clockwise_ring') ? 'error' : 'warning'
}

/** Pieces of coast: ways joined at their end nodes and by gap links, with the length of each piece. */
function pieces(ways: OsmWay[], starts: Map<number, number[]>, ends: Map<number, number[]>, links: [number, number][], coords: Map<number, LonLat[]>) {
  const parent = new Map(ways.map((w) => [w.id, w.id]))
  const root = (i: number): number => {
    let r = i
    while (parent.get(r)! !== r) r = parent.get(r)!
    while (parent.get(i)! !== r) {
      const n = parent.get(i)!
      parent.set(i, r)
      i = n
    }
    return r
  }
  const union = (a: number, b: number) => {
    const ra = root(a)
    const rb = root(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (const index of [starts, ends])
    for (const [node, ids] of index) {
      const touching = [...ids, ...(starts.get(node) ?? []), ...(ends.get(node) ?? [])]
      for (const i of touching) if (parent.has(i)) union(touching[0], i)
    }
  for (const [a, b] of links) union(a, b)
  const total = new Map<number, number>()
  for (const w of ways) total.set(root(w.id), (total.get(root(w.id)) ?? 0) + lengthM(coords.get(w.id)!))
  return { root, km: (id: number) => (total.get(root(id)) ?? 0) / 1000 }
}
