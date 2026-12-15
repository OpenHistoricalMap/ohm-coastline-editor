import { describe, expect, it } from 'vitest'
import { aligned } from './geo'

const M = 1 / 111_320

describe('aligned', () => {
  const a: [number, number][] = [
    [0, 0],
    [0.001, 0],
    [0.002, 0],
  ]
  it('two copies of the same line, even reversed, are aligned', () => {
    const b: [number, number][] = [
      [0.002, 2 * M],
      [0.0015, 3 * M],
      [0, 1 * M],
    ]
    expect(aligned(a, b).ok).toBe(true)
  })
  it('a line that goes elsewhere is not aligned', () => {
    const b: [number, number][] = [
      [0, 0],
      [0.001, 0.001],
      [0.002, 0],
    ]
    const r = aligned(a, b)
    expect(r.ok).toBe(false)
    expect(r.deviationM).toBeGreaterThan(50)
  })
  it('ends that do not meet are not aligned', () => {
    const b: [number, number][] = [
      [0, 0],
      [0.003, 0],
    ]
    expect(aligned(a, b).ok).toBe(false)
  })
})
