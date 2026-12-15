import type { LonLat } from './geo'

const same = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9

/**
 * Join line parts end to end into rings. Parts may point either way.
 * Returns closed rings and the parts that could not be closed.
 */
export function assembleRings(parts: LonLat[][]): { rings: LonLat[][]; open: LonLat[][] } {
  const left = parts.filter((p) => p.length >= 2).map((p) => [...p])
  const rings: LonLat[][] = []
  const open: LonLat[][] = []
  while (left.length) {
    let cur = left.shift()!
    let grew = true
    while (!same(cur[0], cur[cur.length - 1]) && grew) {
      grew = false
      for (let i = 0; i < left.length; i++) {
        const p = left[i]
        const end = cur[cur.length - 1]
        const start = cur[0]
        if (same(end, p[0])) cur = [...cur, ...p.slice(1)]
        else if (same(end, p[p.length - 1])) cur = [...cur, ...[...p].reverse().slice(1)]
        else if (same(start, p[p.length - 1])) cur = [...p.slice(0, -1), ...cur]
        else if (same(start, p[0])) cur = [...[...p].reverse().slice(0, -1), ...cur]
        else continue
        left.splice(i, 1)
        grew = true
        break
      }
    }
    if (cur.length >= 4 && same(cur[0], cur[cur.length - 1])) rings.push(cur)
    else open.push(cur)
  }
  return { rings, open }
}

function pointInRing([x, y]: LonLat, ring: LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export interface RelationPart {
  role: string
  coords: LonLat[]
}

/**
 * Polygons of a boundary relation: outer rings with their inner rings as holes.
 * `open` has the parts that do not close a ring.
 */
export function relationPolygons(parts: RelationPart[]): { polygons: LonLat[][][]; open: LonLat[][] } {
  const outer = assembleRings(parts.filter((p) => p.role !== 'inner').map((p) => p.coords))
  const inner = assembleRings(parts.filter((p) => p.role === 'inner').map((p) => p.coords))
  const polygons: LonLat[][][] = outer.rings.map((r) => [r])
  for (const hole of inner.rings) {
    const host = polygons.find((poly) => pointInRing(hole[0], poly[0]))
    if (host) host.push(hole)
  }
  return { polygons, open: [...outer.open, ...inner.open] }
}

export interface MemberGeometry {
  ref: number
  role: string
  coords: LonLat[]
}

/** Open ends of a relation's rings: 0 means every ring closes. */
export function openEnds(members: MemberGeometry[]): number {
  const { open } = relationPolygons(members.map((m) => ({ role: m.role, coords: m.coords })))
  return open.length * 2
}

/**
 * Check a relation after a paste: `remove` ways leave it, `add` ways join it.
 * The ring must be closed after the change.
 */
export function checkPaste(
  members: MemberGeometry[],
  remove: Set<number>,
  add: MemberGeometry[],
): { before: number; after: number } {
  const before = openEnds(members)
  const kept = members.filter((m) => !remove.has(m.ref))
  const have = new Set(kept.map((m) => `${m.ref}|${m.role}`))
  const after = openEnds([...kept, ...add.filter((m) => !have.has(`${m.ref}|${m.role}`))])
  return { before, after }
}

const key = (p: LonLat) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`

export interface RingProblems {
  /** Points where a ring is open (an odd number of member ends meet). */
  ends: { at: LonLat; ways: number[] }[]
  /** Open ends paired with the nearest other open end: the gaps to close. */
  gaps: { from: LonLat; to: LonLat; ways: number[]; distanceM: number }[]
  /** Points where 3 or more member ends meet: duplicate or extra members. */
  branches: { at: LonLat; ways: number[] }[]
}

function distM(a: LonLat, b: LonLat) {
  const r = Math.PI / 180
  const x = (b[0] - a[0]) * r * Math.cos(((a[1] + b[1]) / 2) * r)
  const y = (b[1] - a[1]) * r
  return Math.sqrt(x * x + y * y) * 6_371_008.8
}

/** Where the rings of a relation break, from the ends of its members. */
export function ringProblems(members: MemberGeometry[]): RingProblems {
  const at = new Map<string, { at: LonLat; ways: number[]; count: number }>()
  for (const m of members) {
    if (m.coords.length < 2) continue
    const a = m.coords[0]
    const b = m.coords[m.coords.length - 1]
    if (key(a) === key(b)) continue // closed member, fine on its own
    for (const p of [a, b]) {
      const k = key(p)
      const e = at.get(k) ?? { at: p, ways: [], count: 0 }
      e.count++
      e.ways.push(m.ref)
      at.set(k, e)
    }
  }
  const ends = [...at.values()].filter((e) => e.count % 2 === 1).map(({ at, ways }) => ({ at, ways }))
  const branches = [...at.values()].filter((e) => e.count >= 3).map(({ at, ways }) => ({ at, ways }))
  // pair each open end with the nearest free one
  const pairs: [number, number, number][] = []
  for (let i = 0; i < ends.length; i++)
    for (let j = i + 1; j < ends.length; j++) pairs.push([distM(ends[i].at, ends[j].at), i, j])
  pairs.sort((x, y) => x[0] - y[0])
  const used = new Set<number>()
  const gaps: RingProblems['gaps'] = []
  for (const [d, i, j] of pairs) {
    if (used.has(i) || used.has(j)) continue
    used.add(i)
    used.add(j)
    gaps.push({ from: ends[i].at, to: ends[j].at, ways: [...new Set([...ends[i].ways, ...ends[j].ways])], distanceM: d })
  }
  return { ends, gaps, branches }
}

/** Ends of a line, as keys, to match against open ends. */
export const endKeys = (coords: LonLat[]) => [key(coords[0]), key(coords[coords.length - 1])]
export const pointKey = key
