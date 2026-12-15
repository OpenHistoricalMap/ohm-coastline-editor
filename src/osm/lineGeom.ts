/** Line geometry for the way tools: simplify, untangle (remove loops) and despike. */

export type Pt = [number, number]

/** Douglas-Peucker simplification, tolerance in the same units as the points. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  // a closed ring: split it at the farthest point so both halves simplify well
  const closed = pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
  if (closed) {
    let far = 1
    let best = -1
    for (let i = 1; i < pts.length - 1; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2
      if (d > best) [best, far] = [d, i]
    }
    keep[far] = 1
    stack.splice(0, 1, [0, far], [far, pts.length - 1])
  }
  while (stack.length) {
    const [a, b] = stack.pop()!
    let idx = -1
    let max = tol
    const [ax, ay] = pts[a]
    const [bx, by] = pts[b]
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy) || 1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len
      if (d > max) [max, idx] = [d, i]
    }
    if (idx > 0) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/** Crossing point of segments ab and cd, or null (touching ends do not count). */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r0 = b[0] - a[0], r1 = b[1] - a[1]
  const s0 = d[0] - c[0], s1 = d[1] - c[1]
  const den = r0 * s1 - r1 * s0
  if (Math.abs(den) < 1e-18) return null
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den
  const e = 1e-9
  if (t <= e || t >= 1 - e || u <= e || u >= 1 - e) return null
  return [a[0] + t * r0, a[1] + t * r1]
}

/**
 * Cut the loops out of a line: when segment i crosses a later segment j, everything between
 * them is replaced by the crossing point (the biggest loop first). Works on any items with a
 * position, so kept node ids and new points can be mixed. Ends are never removed.
 */
export function removeLoops<T>(items: T[], at: (t: T) => Pt, make: (p: Pt) => T): T[] {
  let out = [...items]
  for (let guard = 0; guard < 1000; guard++) {
    let cut: { i: number; j: number; p: Pt } | null = null
    for (let i = 0; i < out.length - 1 && !cut; i++) {
      const a = at(out[i]), b = at(out[i + 1])
      for (let j = out.length - 2; j > i + 1; j--) {
        const p = crossing(a, b, at(out[j]), at(out[j + 1]))
        if (p) {
          cut = { i, j, p }
          break
        }
      }
    }
    if (!cut) return out
    out = [...out.slice(0, cut.i + 1), make(cut.p), ...out.slice(cut.j + 1)]
  }
  return out
}

export interface Untangled<T> {
  line: T[]
  /** loops that hold land (counterclockwise, land on the left): separate islands, closed */
  islands: T[][]
  /** loops cut out and dropped */
  dropped: number
}

/**
 * Cut every self crossing out of a line, smallest loop first, so a knot is fixed without
 * losing the big shape around it (a pier, a bay). A loop that goes counterclockwise and is at
 * least `minIslandM2` holds land on the left: with `islands` it becomes its own closed ring
 * instead of being dropped. Ends are never removed.
 */
export function untangle<T>(
  items: T[],
  at: (t: T) => Pt,
  make: (p: Pt) => T,
  opts: { islands?: boolean; minIslandM2?: number } = {},
): Untangled<T> {
  const minArea = opts.minIslandM2 ?? 400
  let out = dedupe([...items], at)
  const islands: T[][] = []
  let dropped = 0
  for (let guard = 0; guard < 2000; guard++) {
    const pts = out.map(at)
    const n = pts.length
    // bounding boxes of the segments, to skip most pairs fast
    const bx = pts.slice(0, -1).map((a, i) => {
      const b = pts[i + 1]
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
    })
    // smallest loop first: segment i meets a later segment j (crossing, touching at a vertex, or
    // the same node twice)
    let cut: { i: number; j: number; p: Pt } | null = null
    for (let i = 0; i < n - 1; i++) {
      const A = bx[i]
      const jMax = cut ? Math.min(n - 2, i + (cut.j - cut.i) - 1) : n - 2
      for (let j = i + 2; j <= jMax; j++) {
        const B = bx[j]
        if (B[0] > A[2] || B[2] < A[0] || B[1] > A[3] || B[3] < A[1]) continue
        const p = meet(pts[i], pts[i + 1], pts[j], pts[j + 1])
        if (!p) continue
        // touching only at the very ends of the line (a closed shape) is not a loop
        if (i === 0 && j === n - 2 && same(p, pts[0]) && same(p, pts[n - 1])) continue
        cut = { i, j, p }
        break
      }
    }
    if (!cut) break
    // reuse an existing point (a node) when the meeting point is one, else a new point
    const atIdx = [cut.i, cut.i + 1, cut.j, cut.j + 1].find((k) => same(pts[k], cut!.p))
    const X = atIdx !== undefined ? out[atIdx] : make(cut.p)
    const loop = dedupe([X, ...out.slice(cut.i + 1, cut.j + 1), X], at)
    if (opts.islands && loop.length >= 4) {
      const ring = loop.map(at)
      const lat0 = (ring[0][1] * Math.PI) / 180
      const kx = 111320 * Math.cos(lat0), ky = 110570
      let a2 = 0
      for (let k = 0; k < ring.length - 1; k++) {
        const p = ring[k], q = ring[k + 1]
        a2 += (p[0] * kx) * (q[1] * ky) - (q[0] * kx) * (p[1] * ky)
      }
      if (a2 / 2 >= minArea) islands.push(loop)
      else dropped++
    } else dropped++
    out = dedupe([...out.slice(0, cut.i + 1), X, ...out.slice(cut.j + 1)], at)
  }
  return { line: out, islands, dropped }
}

const EPS = 1e-10

function same(a: Pt, b: Pt) {
  return Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS
}

/** Drop a point equal to the one before it (keeps the first, a node when there is one). */
function dedupe<T>(items: T[], at: (t: T) => Pt): T[] {
  return items.filter((t, i) => i === 0 || !same(at(t), at(items[i - 1])))
}

/** Where two segments meet: a crossing, or touching (ends included), else null. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  for (const p of [a, b]) for (const q of [c, d]) if (same(p, q)) return p
  const r0 = b[0] - a[0], r1 = b[1] - a[1]
  const s0 = d[0] - c[0], s1 = d[1] - c[1]
  const den = r0 * s1 - r1 * s0
  if (Math.abs(den) < 1e-18) return null
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den
  const e = 1e-9
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null
  // a vertex on the other segment: return that vertex exactly
  if (t < e) return a
  if (t > 1 - e) return b
  if (u < e) return c
  if (u > 1 - e) return d
  return [a[0] + t * r0, a[1] + t * r1]
}

/** Remove spikes: inner points where the line turns back at a very sharp angle
 * (it goes out and comes back the same way). The first and last points stay. */
export function despike(pts: Pt[], minDeg = 25): Pt[] {
  const out = pts.slice()
  const cosMax = Math.cos((minDeg * Math.PI) / 180)
  // cos of the angle at point i; 2 for a repeated point
  const sharp = (i: number) => {
    const [ax, ay] = out[i - 1]
    const [bx, by] = out[i]
    const [cx, cy] = out[i + 1]
    const ux = ax - bx, uy = ay - by
    const vx = cx - bx, vy = cy - by
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
    return !lu || !lv ? 2 : (ux * vx + uy * vy) / (lu * lv)
  }
  // remove the sharpest point first (the tip), then look again
  while (out.length > 2) {
    let best = -1
    let worst = cosMax
    for (let i = 1; i < out.length - 1; i++) {
      const c = sharp(i)
      if (c > worst) [worst, best] = [c, i]
    }
    if (best < 0) break
    out.splice(best, 1)
  }
  return out
}
