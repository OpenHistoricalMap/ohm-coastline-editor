import { describe, expect, it } from 'vitest'
import { changeSummary } from './changeSummary'
import type { OsmWay } from './types'

const way = (nodes: number[], tags: Record<string, string>): OsmWay => ({ type: 'way', id: 1, version: 1, nodes, tags })

describe('changeSummary', () => {
  it('lists tag changes', () => {
    const a = way([1, 2], { natural: 'coastline', end_date: '1973', note: 'x' })
    const b = way([1, 2], { natural: 'coastline', end_date: '1974', start_date: '1690' })
    expect(changeSummary(a, b)).toEqual(['end_date: 1973 → 1974', '− note=x', '+ start_date=1690'])
  })
  it('tells reversed and node changes', () => {
    expect(changeSummary(way([1, 2, 3], {}), way([3, 2, 1], {}))).toEqual(['reversed'])
    expect(changeSummary(way([1, 2, 3], {}), way([1, 3], {}))).toEqual(['nodes 3 → 2'])
  })
  it('is empty without the server version', () => {
    expect(changeSummary(undefined, way([1], {}))).toEqual([])
  })
})
