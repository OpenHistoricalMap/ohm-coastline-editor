import { describe, expect, it } from 'vitest'
import { assembleRings, relationPolygons } from './rings'

describe('rings', () => {
  it('joins parts in any direction into a closed ring', () => {
    const { rings, open } = assembleRings([
      [
        [0, 0],
        [1, 0],
      ],
      [
        [1, 1],
        [1, 0],
      ], // reversed
      [
        [1, 1],
        [0, 1],
        [0, 0],
      ],
    ])
    expect(open).toEqual([])
    expect(rings).toHaveLength(1)
    expect(rings[0][0]).toEqual(rings[0][rings[0].length - 1])
  })

  it('keeps parts that do not close', () => {
    const { rings, open } = assembleRings([
      [
        [0, 0],
        [1, 0],
      ],
      [
        [5, 5],
        [6, 5],
      ],
    ])
    expect(rings).toEqual([])
    expect(open).toHaveLength(2)
  })

  it('puts inner rings as holes of the outer ring that holds them', () => {
    const sq = (x: number, s: number): [number, number][] => [
      [x, x],
      [x + s, x],
      [x + s, x + s],
      [x, x + s],
      [x, x],
    ]
    const { polygons } = relationPolygons([
      { role: 'outer', coords: sq(0, 10) },
      { role: 'inner', coords: sq(2, 2) },
      { role: 'outer', coords: sq(20, 1) },
    ])
    expect(polygons).toHaveLength(2)
    expect(polygons[0]).toHaveLength(2)
    expect(polygons[1]).toHaveLength(1)
  })
})

describe('checkPaste', async () => {
  const { checkPaste } = await import('./rings')
  // square split in 3 ways: 1 = bottom, 2 = right + top, 3 = left
  const m = (ref: number, coords: [number, number][]) => ({ ref, role: 'outer', coords })
  const w1 = m(1, [[0, 0], [1, 0]])
  const w2 = m(2, [[1, 0], [1, 1], [0, 1]])
  const w3 = m(3, [[0, 1], [0, 0]])

  it('a closed relation stays closed when a way is replaced by the same line', () => {
    const w9 = m(9, [[0, 1], [0, 0]])
    expect(checkPaste([w1, w2, w3], new Set([3]), [w9])).toEqual({ before: 0, after: 0 })
  })

  it('pasting the missing way closes the ring', () => {
    expect(checkPaste([w1, w2], new Set(), [w3])).toEqual({ before: 2, after: 0 })
  })

  it('pasting a way in the wrong place leaves the ring open', () => {
    const far = m(8, [[5, 5], [6, 6]])
    expect(checkPaste([w1, w2], new Set(), [far]).after).toBeGreaterThan(0)
  })

  it('cutting without a replacement opens the ring', () => {
    expect(checkPaste([w1, w2, w3], new Set([3]), []).after).toBe(2)
  })

  it('two new ways together close the ring', () => {
    const a = m(10, [[0, 1], [0, 0.5]])
    const b = m(11, [[0, 0.5], [0, 0]])
    expect(checkPaste([w1, w2, w3], new Set([3]), [a, b])).toEqual({ before: 0, after: 0 })
  })
})

describe('ringProblems', async () => {
  const { ringProblems } = await import('./rings')
  const m = (ref: number, coords: [number, number][]) => ({ ref, role: 'outer', coords })
  it('finds the gap of an open ring and the ways at its ends', () => {
    const p = ringProblems([m(1, [[0, 0], [1, 0]]), m(2, [[1, 0], [1, 1], [0, 1]])])
    expect(p.ends).toHaveLength(2)
    expect(p.gaps).toHaveLength(1)
    expect(p.gaps[0].ways.sort()).toEqual([1, 2])
    expect(p.gaps[0].distanceM).toBeGreaterThan(100_000)
    expect(p.branches).toEqual([])
  })
  it('a closed ring has no problems', () => {
    const p = ringProblems([m(1, [[0, 0], [1, 0]]), m(2, [[1, 0], [1, 1], [0, 1]]), m(3, [[0, 1], [0, 0]])])
    expect(p).toEqual({ ends: [], gaps: [], branches: [] })
  })
  it('finds a branch where 3 ends meet', () => {
    const p = ringProblems([m(1, [[0, 0], [1, 0]]), m(2, [[1, 0], [2, 0]]), m(3, [[1, 0], [1, 1]])])
    expect(p.branches).toHaveLength(1)
    expect(p.branches[0].ways.sort()).toEqual([1, 2, 3])
  })
})
