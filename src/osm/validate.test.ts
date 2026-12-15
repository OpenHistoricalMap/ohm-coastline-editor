import { describe, expect, it } from 'vitest'
import { Builder, M } from './fixture'
import { datesCross, parseDate, validate, wayStatus } from './validate'

function square(b: Builder, lon: number, size: number, clockwise: boolean) {
  const pts: [number, number][] = [
    [lon, 0],
    [lon + size, 0],
    [lon + size, size],
    [lon, size],
  ]
  if (clockwise) pts.reverse()
  const ids = pts.map(([x, y]) => b.node(x, y))
  return [...ids, ids[0]]
}

const ofType = (issues: ReturnType<typeof validate>, t: string) => issues.filter((i) => i.type === t)

describe('validate', () => {
  const b = new Builder()
  // gap of 5 m between way 2 end and way 3 start
  const a = b.line(0, 0, 5)
  b.way(1, a.slice(0, 3))
  b.way(2, a.slice(2))
  b.way(3, [b.node(0.004 + 5 * M, 0), b.node(0.005, 0)])
  // reversed
  const shared = b.node(1.001, 0)
  b.way(10, [b.node(1, 0), shared])
  b.way(11, [b.node(1.002, 0), shared])
  // eras leaving the same node
  const era = b.node(1.5, 0)
  b.way(12, [era, b.node(1.501, 0)], { start_date: '1900', end_date: '1950' })
  b.way(13, [era, b.node(1.501, 0.001)], { start_date: '1950' })
  // rings
  b.way(20, square(b, 2.0, 0.001, false))
  b.way(21, square(b, 2.1, 0.001, true))
  const c = square(b, 2.4, 0.001, true)
  b.way(70, c.slice(0, 3))
  b.way(71, c.slice(2))
  // duplicates
  const d = b.line(3, 0, 4)
  b.way(30, d)
  b.way(31, d)
  const e = b.line(4, 0, 3)
  b.way(40, e, { start_date: '1923', end_date: '1959' })
  b.way(41, e, { start_date: '1959', end_date: '2007' })
  // shapes
  b.way(50, [b.node(5, 0), b.node(5.002, 0.002), b.node(5.002, 0), b.node(5, 0.002)])
  b.way(60, [b.node(6, 0), b.node(6 + 0.2 * M, 0)])
  // far open way
  b.way(80, [b.node(7, 0), b.node(7, 0.05), b.node(7.1, 0)])
  const issues = validate(b.graph(), { mainChainKm: 0 })

  it('finds the 5 m gap with python issue id', () => {
    const g = ofType(issues, 'gap').find((i) => i.wayIds.join() === '2,3')!
    expect(g.priority).toBe(1)
    expect(g.distanceM).toBeGreaterThan(4)
    expect(g.distanceM).toBeLessThan(6)
    expect(g.issueId).toMatch(/^gap:2,3:\d+,\d+$/)
  })

  it('finds reversed neighbours but not eras or duplicates', () => {
    const rev = ofType(issues, 'reversed_neighbour').map((i) => i.wayIds.join())
    expect(rev).toContain('10,11')
    expect(rev).not.toContain('12,13')
    expect(rev).not.toContain('30,31')
  })

  it('finds clockwise rings', () => {
    const rings = Object.fromEntries(ofType(issues, 'clockwise_ring').map((i) => [i.wayIds.join(), i]))
    expect(rings['20']).toBeUndefined()
    expect(rings['21'].priority).toBe(2)
    expect(rings['70,71'].issueId).toBe('clockwise_ring:70')
  })

  it('classifies duplicates by dates', () => {
    expect(ofType(issues, 'duplicate').find((i) => i.wayIds.join() === '30,31')!.priority).toBe(1)
    expect(ofType(issues, 'overlap_dated').map((i) => i.wayIds.join())).toEqual(['40,41'])
  })

  it('finds shapes and dangling ends', () => {
    expect(ofType(issues, 'self_intersection').map((i) => i.wayIds.join())).toEqual(['50'])
    expect(ofType(issues, 'tiny_way').map((i) => i.wayIds.join())).toEqual(['60'])
    expect(ofType(issues, 'dangling_end').map((i) => i.wayIds.join())).toContain('80')
  })

  it('skips dangling ends outside the loaded area', () => {
    const only = validate(b.graph(), { mainChainKm: 0, isLoaded: ([lon]) => lon < 7 })
    expect(ofType(only, 'dangling_end').map((i) => i.wayIds.join())).not.toContain('80')
  })

  it('gives a way status', () => {
    expect(wayStatus(issues, 20)).toBe('ok')
    expect(wayStatus(issues, 10)).toBe('error')
    expect(wayStatus(issues, 22)).toBe('ok')
  })
})

describe('variants (old and new coastline between the same two nodes)', () => {
  const b = new Builder()
  // old and new coast leave node f and come back at node t, like w202021565 / w202021568
  const fork = (lon: number, id: number, oldTags: Record<string, string>, newTags: Record<string, string>) => {
    const f = b.node(lon, 0)
    const t = b.node(lon + 0.003, 0)
    b.way(id, [b.node(lon - 0.001, 0), f])
    b.way(id + 1, [f, b.node(lon + 0.0015, 0.001), t], oldTags)
    b.way(id + 2, [f, b.node(lon + 0.0015, 0.002), t], newTags)
    b.way(id + 3, [t, b.node(lon + 0.004, 0)])
  }
  fork(10, 100, { start_date: '1937', end_date: '2018' }, { start_date: '2018' })
  fork(11, 110, { start_date: '1937' }, { start_date: '2018' }) // old has no end_date
  fork(12, 120, { start_date: '1956' }, { start_date: '2008', end_date: '2017' }) // nested
  fork(13, 130, {}, {}) // no dates at all
  fork(14, 140, { start_date: '1900', end_date: '1960' }, { start_date: '1950' }) // ranges cross
  // new coast leaves the same node but ends somewhere else
  const s = b.node(15, 0)
  b.way(150, [b.node(14.999, 0), s])
  b.way(151, [s, b.node(15.001, 0)], { start_date: '1937', end_date: '2018' })
  b.way(152, [s, b.node(15.001, 0.001)], { start_date: '2018' })
  // clockwise island whose south side has two variants: the chain must go through the fork
  const [p0, p1, p2, p3] = [b.node(16, 0), b.node(16, 0.002), b.node(16.002, 0.002), b.node(16.002, 0)]
  b.way(160, [p0, p1])
  b.way(161, [p1, p2], { start_date: '1900', end_date: '2000' })
  b.way(162, [p1, b.node(16.001, 0.003), p2], { start_date: '2000' })
  b.way(163, [p2, p3, p0])
  const issues = validate(b.graph(), { mainChainKm: 0 })
  const about = (id: number) => issues.filter((i) => i.wayIds.includes(id)).map((i) => i.type)

  it('accepts variants with dates that do not cross', () => {
    for (const id of [101, 102, 111, 112, 121, 122]) {
      expect(about(id)).toEqual([])
      expect(wayStatus(issues, id)).toBe('ok')
    }
  })

  it('warns when the variants have no dates or the dates cross', () => {
    const ov = ofType(issues, 'variant_overlap').map((i) => i.wayIds.join())
    expect(ov).toEqual(['131,132', '141,142'])
    expect(wayStatus(issues, 131)).toBe('warning')
    expect(about(131)).not.toContain('reversed_neighbour')
  })

  it('flags a dated way that does not come back to the same node', () => {
    // each era is fine at the fork, but the two other ends stay open
    expect(about(152)).toContain('gap')
    expect(wayStatus(issues, 152)).toBe('error')
    expect(about(152)).not.toContain('reversed_neighbour')
  })

  it('follows the newest variant to close a ring', () => {
    const ring = ofType(issues, 'clockwise_ring').find((i) => i.wayIds.includes(160))
    expect(ring?.wayIds).toEqual([160, 162, 163])
  })
})

describe('fill in stages: the new coast replaces a chain of old ways', () => {
  // 2004 coast D -> C -> A; 2022 fills C -> B -> A; 2025 fills D -> B
  const build = (oldEnd?: string) => {
    const b = new Builder()
    const [x, d, c, bb, a, y] = [b.node(0, 0), b.node(0.002, 0), b.node(0.002, 0.002), b.node(0.004, 0.003), b.node(0.002, 0.004), b.node(0, 0.004)]
    b.way(1, [x, d])
    b.way(2, [d, c], { start_date: '2004' })
    b.way(3, [c, b.node(0.0015, 0.003), a], { start_date: '2004', ...(oldEnd ? { end_date: oldEnd } : {}) })
    b.way(4, [c, bb], { start_date: '2022' })
    b.way(5, [bb, a], { start_date: '2022' })
    b.way(6, [d, b.node(0.004, 0.001), bb], { start_date: '2025' })
    b.way(7, [a, y])
    return validate(b.graph())
  }
  it('is fine when each node has one coast per year', () => {
    const issues = build()
    expect(ofType(issues, 'variant_open')).toEqual([])
    expect(ofType(issues, 'reversed_neighbour')).toEqual([])
  })
  it('flags years with two coasts leaving the same node', () => {
    const open = ofType(build('2030'), 'variant_open')
    expect(open.map((i) => i.wayIds.join())).toEqual(['3,5'])
    expect(open[0].message).toMatch(/in 2022/)
  })
})

describe('dates', () => {
  it('parses OHM dates', () => {
    expect(parseDate('1923')).toBe(19230101)
    expect(parseDate('-0500-03')).toBe(-500 * 10000 + 301)
    expect(parseDate('about 1900')).toBeNull()
  })
  it('end_date is exclusive', () => {
    const w = (s: string, e: string) => ({ type: 'way', id: 1, version: 1, nodes: [], tags: { start_date: s, end_date: e } }) as const
    expect(datesCross(w('1923', '1959') as never, w('1959', '2007') as never)).toBe(false)
    expect(datesCross(w('1923', '1960') as never, w('1959', '2007') as never)).toBe(true)
  })
})

describe('bad dates', () => {
  it('ignores a wrong date and reports it', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 3), { start_date: '1950s' })
    b.way(2, b.line(1, 0, 3), { start_date: '2020', end_date: '1990' })
    b.way(3, b.line(2, 0, 3), { start_date: '1900', end_date: '1950' })
    const issues = validate(b.graph())
    const bad = issues.filter((i) => i.type === 'bad_date')
    expect(bad.map((i) => i.wayIds.join())).toEqual(['1', '2'])
    expect(bad[0].message).toMatch(/1950s is not a date/)
    expect(bad[1].message).toMatch(/not before end_date/)
    expect(parseDate('1950-13')).toBeNull()
  })
  it('reports a spike inside a way and where two ways meet', () => {
    const b = new Builder()
    const [a, m, tip, back] = [b.node(0, 0), b.node(100 * M, 0), b.node(200 * M, 0), b.node(110 * M, 5 * M)]
    b.way(1, [a, m, tip])
    b.way(2, [tip, back])
    const sp = validate(b.graph()).filter((i) => i.type === 'spike')
    expect(sp).toHaveLength(1)
    expect(sp[0].wayIds).toEqual([1, 2])
    expect(sp[0].distanceM).toBeGreaterThan(80)
    expect(sp[0].message).toMatch(/spike of \d+\.\d m/)
  })
})

describe('loose pieces (same rule as the processor)', () => {
  it('a gap on a short loose piece gets priority 4', () => {
    const b = new Builder()
    b.way(1, [b.node(0, 0), b.node(0.0002, 0.0001)])
    const gaps = ofType(validate(b.graph()), 'gap')
    expect(gaps.map((i) => i.priority)).toEqual([4])
    expect(gaps[0].message).toContain('loose piece of')
  })

  it('a piece that goes on outside the loaded area keeps its priority', () => {
    const b = new Builder()
    b.way(1, [b.node(0, 0), b.node(0.0002, 0.0001)])
    b.way(2, [b.node(5, 0), b.node(9, 0)])
    const out = validate(b.graph(), { isLoaded: ([lon]) => lon < 7 })
    expect(ofType(out, 'dangling_end').map((i) => [i.wayIds.join(), i.priority])).toEqual([['2', 3]])
  })
})
