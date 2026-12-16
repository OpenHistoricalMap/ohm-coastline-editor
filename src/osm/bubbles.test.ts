import { describe, expect, it } from 'vitest'
import { Builder } from './fixture'
import { bubblesGeoJSON, findBubbles } from './bubbles'

// old coast a -> m -> c going east along y=0: land on the left (north)
function harbour(newTags: Record<string, string>, oldTags: Record<string, string> = {}) {
  const b = new Builder()
  const a = b.node(0, 0)
  const m = b.node(1, 0)
  const c = b.node(2, 0)
  const p = b.node(0.5, -1)
  const q = b.node(1.5, -1)
  b.way(1, [a, m, c], oldTags)
  // the new coast leaves a, goes south and comes back to c
  b.way(2, [a, p, q, c], newTags)
  return b.graph()
}

describe('bubbles', () => {
  it('a new coast that replaces the old one makes a bubble from its start date', () => {
    const g = harbour({ start_date: '1997' }, { end_date: '1997' })
    const { bubbles, problems } = findBubbles(g)
    expect(problems).toEqual([])
    expect(bubbles).toHaveLength(1)
    expect(bubbles[0].newIds).toEqual([2])
    expect(bubbles[0].oldIds).toEqual([1])
    // going east with land on the left (north), the new coast goes south: land gained
    const f = bubblesGeoJSON(g).features.find((x) => x.geometry.type === 'Polygon')!
    expect(f.properties).toMatchObject({ kind: 'gained', label: 'water until 1996\nland from 1997' })
  })

  it('a new coast with an end_date makes a bubble from its start to its end', () => {
    const g = harbour({ start_date: '2012', end_date: '2014' }, { end_date: '2012' })
    const f = bubblesGeoJSON(g).features.find((x) => x.geometry.type === 'Polygon')!
    expect(f.properties).toMatchObject({ kind: 'gained', label: 'water until 2011\nland from 2012 until 2013' })
    expect(bubblesGeoJSON(g, 2015).features.filter((x) => x.geometry.type === 'Polygon')).toHaveLength(0)
  })

  it('the year filter shows only the changes in effect', () => {
    const g = harbour({ start_date: '1997' }, { end_date: '1997' })
    const polys = (y: number | null) => bubblesGeoJSON(g, y).features.filter((x) => x.geometry.type === 'Polygon')
    expect(polys(1990)).toHaveLength(0)
    expect(polys(2000)).toHaveLength(1)
    expect(polys(null)).toHaveLength(1)
  })

  it('a new coast that does not come back is a problem', () => {
    const b = new Builder()
    const a = b.node(0, 0)
    const c = b.node(2, 0)
    const p = b.node(0.5, -1)
    b.way(1, [a, c], { end_date: '1997' })
    b.way(2, [a, p], { start_date: '1997' })
    const { bubbles, problems } = findBubbles(b.graph())
    expect(bubbles).toHaveLength(0)
    expect(problems).toHaveLength(1)
    expect(problems[0].wayId).toBe(2)
  })
  it('a dated coast that touches nothing at its start is a problem', () => {
    const b = new Builder()
    b.way(1, [b.node(0, 0), b.node(1, 0)])
    b.way(2, [b.node(0, 1), b.node(1, 1)], { start_date: '1928' })
    const { problems } = findBubbles(b.graph())
    expect(problems.map((p) => p.wayId)).toEqual([2])
  })

  it('says which way to split when the new coast stops in its middle', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(1, 0), b.node(2, 0)]
    b.way(1, [a, m, c], { end_date: '1928' })
    b.way(2, [a, b.node(0.5, -1), m], { start_date: '1928' })
    const f = bubblesGeoJSON(b.graph()).features.find((x) => x.properties?.problem)!
    expect(f.properties?.split).toBe('split w1 here')
  })

  // about 11 m per step
  const s = 0.0001

  it('draws a rejoin problem: new coast, old coast and where to join', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(4 * s, 0), b.node(8 * s, 0)]
    b.way(1, [a, m, c], { end_date: '1928' })
    b.way(2, [a, b.node(2 * s, -4 * s), b.node(4 * s, -s)], { start_date: '1928' })
    const diag = bubblesGeoJSON(b.graph()).features.filter((x) => x.properties?.diag)
    const sides = diag.map((x) => x.properties?.side).sort()
    expect(sides).toEqual(['from', 'gap', 'new', 'old', 'split', 'target'])
    expect(diag.find((x) => x.properties?.side === 'target')!.properties?.label).toBe('join here, then cut the until 1928 way here')
    expect(diag.find((x) => x.properties?.side === 'target')!.geometry).toMatchObject({ coordinates: [4 * s, 0] })
  })

  it('gives the problem points their new and old ways, for the popup', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(4 * s, 0), b.node(8 * s, 0)]
    b.way(1, [a, m, c], { end_date: '1928' })
    const stop = b.node(4 * s, -s)
    b.way(2, [a, b.node(2 * s, -4 * s), stop], { start_date: '1928' })
    const fs = bubblesGeoJSON(b.graph()).features
    const problem = fs.find((x) => x.properties?.problem)!.properties!
    expect(problem).toMatchObject({ node: stop, newIds: '2', oldIds: '1' })
    const target = fs.find((x) => x.properties?.side === 'target')!.properties!
    expect(target).toMatchObject({ node: m, newIds: '2', oldIds: '1' })
  })

  it('prefers the end of an old way to a middle node that is almost as near', () => {
    const b = new Builder()
    const [a, m, e] = [b.node(0, 0), b.node(4 * s, 0), b.node(5 * s, 0)]
    b.way(1, [a, m, e], { end_date: '1928' })
    b.way(3, [e, b.node(9 * s, 0)], { end_date: '1928' })
    // the stop is 1 step from m and 1.4 steps from e: e, no cut
    b.way(2, [a, b.node(2 * s, -4 * s), b.node(4 * s, -s)], { start_date: '1928' })
    const diag = bubblesGeoJSON(b.graph()).features.filter((x) => x.properties?.diag)
    expect(diag.find((x) => x.properties?.side === 'target')!.properties?.label).toBe('join here')
    expect(diag.find((x) => x.properties?.side === 'target')!.geometry).toMatchObject({ coordinates: [5 * s, 0] })
    expect(diag.some((x) => x.properties?.side === 'split')).toBe(false)
  })

  it('draws no join line when the old coast is far from the end of the new one', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(4 * s, 0), b.node(8 * s, 0)]
    b.way(1, [a, m, c], { end_date: '1928' })
    // ends about 110 m from the old coast
    const stop = b.node(4 * s, -10 * s)
    b.way(2, [a, b.node(2 * s, -12 * s), stop], { start_date: '1928' })
    const diag = bubblesGeoJSON(b.graph()).features.filter((x) => x.properties?.diag)
    expect(diag.some((x) => x.properties?.side === 'gap')).toBe(false)
    const target = diag.find((x) => x.properties?.side === 'target')!
    expect(target.properties?.label).toContain('no old coast within 50 m')
    expect(target.geometry).toMatchObject({ coordinates: [4 * s, -10 * s] })
  })

  it('marks where the old coast is cut when the next way is not alive before the new date', () => {
    const b = new Builder()
    const [a, m, c, d] = [b.node(0, 0), b.node(1, 0), b.node(2, 0), b.node(3, 0)]
    b.way(1, [a, m], { end_date: '1920' })
    // ended long before: the old coast of 1919 has a hole at m
    b.way(3, [m, c], { end_date: '1902' })
    b.way(4, [c, d], { end_date: '1920' })
    b.way(2, [a, b.node(1.5, -1), d], { start_date: '1920' })
    const { problems } = findBubbles(b.graph())
    expect(problems[0].oldEnd).toBe(m)
    const target = bubblesGeoJSON(b.graph()).features.find((x) => x.properties?.side === 'target')!
    expect(target.geometry).toMatchObject({ coordinates: [1, 0] })
    expect(target.properties?.label).toContain('the old coast stops here')
  })
})
