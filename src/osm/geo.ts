export type LonLat = [number, number]

const R = 6_371_008.8
const rad = (d: number) => (d * Math.PI) / 180

export function distanceM(a: LonLat, b: LonLat): number {
  const p1 = rad(a[1])
  const p2 = rad(b[1])
  const dp = p2 - p1
  const dl = rad(b[0] - a[0])
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function lengthM(cs: LonLat[]): number {
  let s = 0
  for (let i = 0; i < cs.length - 1; i++) s += distanceM(cs[i], cs[i + 1])
  return s
}

/** Planar signed area in lon/lat. Positive = counterclockwise. */
export function signedArea(cs: LonLat[]): number {
  let s = 0
  for (let i = 0; i < cs.length - 1; i++) s += cs[i][0] * cs[i + 1][1] - cs[i + 1][0] * cs[i][1]
  return s / 2
}

/** Spherical area of a closed ring in km2, always positive. */
export function ringAreaKm2(cs: LonLat[]): number {
  let t = 0
  for (let i = 0; i < cs.length - 1; i++) {
    t += (rad(cs[i + 1][0]) - rad(cs[i][0])) * (2 + Math.sin(rad(cs[i][1])) + Math.sin(rad(cs[i + 1][1])))
  }
  return (Math.abs(t) * R * R) / 2 / 1e6
}

export function crossesAntimeridian(cs: LonLat[]): boolean {
  let min = Infinity
  let max = -Infinity
  for (const [lon] of cs) {
    if (Math.abs(lon) >= 179.999) return true
    min = Math.min(min, lon)
    max = Math.max(max, lon)
  }
  return max - min > 180
}

function segIntersect(a: LonLat, b: LonLat, c: LonLat, d: LonLat): LonLat | null {
  const r0 = b[0] - a[0]
  const r1 = b[1] - a[1]
  const s0 = d[0] - c[0]
  const s1 = d[1] - c[1]
  const den = r0 * s1 - r1 * s0
  if (den === 0) return null
  const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den
  const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null
  return [a[0] + t * r0, a[1] + t * r1]
}

/** First point where the line crosses itself, or null. O(n^2), capped. */
export function selfIntersection(cs: LonLat[], maxPoints = 4000): LonLat | null {
  if (cs.length < 4 || cs.length > maxPoints) return null
  // repeated node that is not the closing node
  const seen = new Map<string, number>()
  for (let i = 0; i < cs.length; i++) {
    const k = `${cs[i][0]},${cs[i][1]}`
    const j = seen.get(k)
    if (j !== undefined && !(j === 0 && i === cs.length - 1)) return cs[i]
    seen.set(k, i)
  }
  for (let i = 0; i < cs.length - 1; i++) {
    for (let j = i + 2; j < cs.length - 1; j++) {
      const p = segIntersect(cs[i], cs[i + 1], cs[j], cs[j + 1])
      if (p) return p
    }
  }
  return null
}

/** Closest point index on a line to a lon/lat. */
export function nearestIndex(cs: LonLat[], p: LonLat): number {
  let best = 0
  let bd = Infinity
  cs.forEach((c, i) => {
    const d = distanceM(c, p)
    if (d < bd) {
      bd = d
      best = i
    }
  })
  return best
}

/** Distance in meters from a point to a segment (local flat approximation, fine for short distances). */
function pointSegmentM(p: LonLat, a: LonLat, b: LonLat): number {
  const k = Math.cos(rad(p[1]))
  const ax = (a[0] - p[0]) * k
  const ay = a[1] - p[1]
  const bx = (b[0] - p[0]) * k
  const by = b[1] - p[1]
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0
  const x = ax + t * dx
  const y = ay + t * dy
  return rad(Math.sqrt(x * x + y * y)) * R
}

/** Largest distance from any point of line `a` to line `b`, in meters. */
export function maxDeviationM(a: LonLat[], b: LonLat[]): number {
  let max = 0
  for (const p of a) {
    let best = Infinity
    for (let i = 0; i < b.length - 1; i++) best = Math.min(best, pointSegmentM(p, b[i], b[i + 1]))
    if (b.length === 1) best = distanceM(p, b[0])
    max = Math.max(max, best)
  }
  return max
}

/**
 * Two lines that run together: their ends meet (either way round, within `endM`)
 * and no point of `a` is farther than `devM` from `b`.
 */
export function aligned(a: LonLat[], b: LonLat[], endM = 5, devM = 10): { ok: boolean; endGapM: number; deviationM: number } {
  const [a0, a1] = [a[0], a[a.length - 1]]
  const [b0, b1] = [b[0], b[b.length - 1]]
  const endGapM = Math.min(Math.max(distanceM(a0, b0), distanceM(a1, b1)), Math.max(distanceM(a0, b1), distanceM(a1, b0)))
  const deviationM = maxDeviationM(a, b)
  return { ok: endGapM <= endM && deviationM <= devM, endGapM, deviationM }
}
