import { describe, expect, it } from 'vitest'
import { despike, removeLoops, simplify, untangle } from './lineGeom'

describe('simplify', () => {
  it('simplify keeps the ends and drops collinear points', () => {
    expect(simplify([[0, 0], [1, 0], [2, 0], [3, 0]], 0.5)).toEqual([[0, 0], [3, 0]])
  })
})

describe('removeLoops', () => {
  it('cuts a loop at the crossing and keeps the ends', () => {
    // goes right, loops up and back down across itself, then continues right
    const line: [number, number][] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, -2], [6, -2]]
    const out = removeLoops(line, (p) => p, (p) => p)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([6, -2])
    expect(out).toEqual([[0, 0], [2, 0], [2, -2], [6, -2]])
  })
  it('leaves a clean line alone', () => {
    const line: [number, number][] = [[0, 0], [1, 1], [2, 0]]
    expect(removeLoops(line, (p) => p, (p) => p)).toEqual(line)
  })
})

describe('untangle', () => {
  const id = (p: [number, number]) => p
  // about 110 m per 0.001 degree near the equator
  it('cuts a small knot and keeps the big shape around it', () => {
    // goes up a pier and back down, with a small twist near the base
    const line: [number, number][] = [
      [0, 0], [0.001, 0], [0.0012, 0.0002], [0.0008, 0.0002], [0.001, 0.0001], [0.001, 0.003], [0.002, 0.003], [0.002, 0], [0.003, 0],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.dropped).toBe(1)
    expect(r.islands).toHaveLength(0)
    // the pier top is still there
    expect(r.line.some((p) => p[1] === 0.003)).toBe(true)
  })
  it('keeps a counterclockwise loop as an island', () => {
    // walks east, makes a big counterclockwise loop that crosses itself, goes on east
    const line: [number, number][] = [
      [0, 0], [0.002, 0], [0.003, 0.001], [0.002, 0.002], [0.001, 0.001], [0.0015, -0.0005], [0.004, -0.0005],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.islands).toHaveLength(1)
    const ring = r.islands[0]
    expect(ring[0]).toEqual(ring[ring.length - 1])
    expect(r.line[0]).toEqual([0, 0])
    expect(r.line[r.line.length - 1]).toEqual([0.004, -0.0005])
  })
  it('drops a clockwise loop (twisted line)', () => {
    const line: [number, number][] = [
      [0, 0], [0.002, 0], [0.003, -0.001], [0.002, -0.002], [0.001, -0.001], [0.0015, 0.0005], [0.004, 0.0005],
    ]
    const r = untangle(line, id, id, { islands: true })
    expect(r.islands).toHaveLength(0)
    expect(r.dropped).toBe(1)
  })
})

describe('untangle at nodes', () => {
  type P = { id: number; p: [number, number] }
  const at = (x: P) => x.p
  const mk = (p: [number, number]): P => ({ id: -1, p })
  it('cuts a loop that comes back through the same node', () => {
    // 1 → 2 (X) → loop 3 4 5 → back to X → 6
    const X: P = { id: 2, p: [0.001, 0] }
    const line: P[] = [
      { id: 1, p: [0, 0] }, X, { id: 3, p: [0.001, -0.0005] }, { id: 4, p: [0.0008, -0.0007] }, { id: 5, p: [0.0006, -0.0003] }, X, { id: 6, p: [0.002, 0] },
    ]
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 2, 6])
  })
  it('cuts a loop that touches the line at a vertex', () => {
    const line: P[] = [
      { id: 1, p: [0, 0] }, { id: 2, p: [0.002, 0] }, { id: 3, p: [0.002, -0.001] }, { id: 4, p: [0.001, -0.001] },
      { id: 5, p: [0.001, 0] }, { id: 6, p: [0.001, 0.001] },
    ]
    // node 5 lies on segment 1-2: a touch, not a crossing
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 5, 6])
  })
  it('keeps a land loop through a shared node as an island', () => {
    const X: P = { id: 2, p: [0.001, 0] }
    const line: P[] = [
      { id: 1, p: [0, 0] }, X, { id: 3, p: [0.003, 0] }, { id: 4, p: [0.003, 0.002] }, { id: 5, p: [0.001, 0.002] }, X, { id: 6, p: [0.001, -0.002] },
    ]
    const r = untangle(line, at, mk, { islands: true })
    expect(r.line.map((x) => x.id)).toEqual([1, 2, 6])
    expect(r.islands).toHaveLength(1)
    expect(r.islands[0].map((x) => x.id)).toEqual([2, 3, 4, 5, 2])
  })
  it('despike removes a point that goes out and back', () => {
    const line: [number, number][] = [[0, 0], [10, 0], [20, 0], [-30, 1], [21, 2], [30, 2], [40, 0]]
    const out = despike(line)
    expect(out.some(([x]) => x < 0)).toBe(false)
    expect(out[0]).toEqual([0, 0])
    expect(out[out.length - 1]).toEqual([40, 0])
    expect(out.length).toBeGreaterThanOrEqual(4)
  })

  it('despike keeps normal turns and the ends', () => {
    const line: [number, number][] = [[0, 0], [10, 0], [10, 10], [20, 10]]
    expect(despike(line)).toEqual(line)
  })
})
