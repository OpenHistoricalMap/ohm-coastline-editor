import { describe, expect, it } from 'vitest'
import { Builder } from '../osm/fixture'
import { waterPreview } from './waterPreview'

const kinds = (fc: GeoJSON.FeatureCollection) =>
  fc.features.map((f) => `${f.properties?.chord ? 'chord' : `${f.properties?.kind}:${f.properties?.closed}`}`).sort()

describe('waterPreview', () => {
  it('a counterclockwise ring of two ways is closed land', () => {
    const b = new Builder()
    const [n1, n2, n3, n4] = [b.node(0, 0), b.node(1, 0), b.node(1, 1), b.node(0, 1)]
    b.way(1, [n1, n2, n3])
    b.way(2, [n3, n4, n1])
    expect(kinds(waterPreview(b.graph()))).toEqual(['land:true'])
  })

  it('an open chain is closed with a chord; clockwise is water', () => {
    const b = new Builder()
    const [n1, n2, n3] = [b.node(0, 0), b.node(0, 1), b.node(1, 1)]
    b.way(1, [n1, n2, n3])
    expect(kinds(waterPreview(b.graph()))).toEqual(['chord', 'water:false'])
  })

  it('a way that ended in the past is left out', () => {
    const b = new Builder()
    const [n1, n2, n3, n4] = [b.node(0, 0), b.node(1, 0), b.node(1, 1), b.node(0, 1)]
    b.way(1, [n1, n2, n3, n4, n1], { end_date: '1900' })
    expect(kinds(waterPreview(b.graph()))).toEqual([])
  })
})
