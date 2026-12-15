import { describe, expect, it } from 'vitest'
import { Builder } from './fixture'
import { nodeReport } from './nodeReport'

describe('nodeReport', () => {
  it('marks two ways that arrive at a node in the same year', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(1, 0), b.node(2, 0)]
    b.way(1, [a, m], { end_date: '1956-12-31' })
    b.way(2, [c, m], { start_date: '1956' })
    const r = nodeReport(b.graph(), [], m)
    expect(r.clashRole).toBe('arrives')
    expect(r.rows.every((x) => x.clash)).toBe(true)
  })

  it('a handover in the same year is fine (end_date is the first day it is gone)', () => {
    const b = new Builder()
    const [a, m, c] = [b.node(0, 0), b.node(1, 0), b.node(2, 0)]
    b.way(1, [a, m], { end_date: '1956' })
    b.way(2, [c, m], { start_date: '1956' })
    expect(nodeReport(b.graph(), [], m).clashRole).toBe(null)
  })
})
