import { describe, expect, it } from 'vitest'
import { Builder } from './osm/fixture'
import { setTags } from './osm/ops'
import { wayKind } from './wayKind'

describe('wayKind', () => {
  const b = new Builder()
  b.way(1, b.line(0, 0, 2))
  b.way(2, b.line(1, 0, 2), { natural: '', boundary: 'administrative' })
  b.way(3, b.line(2, 0, 2), { natural: '' }) // member of relation 900
  b.way(4, b.line(3, 0, 2), { natural: '' }) // came from the boundary download, no relation loaded
  b.way(5, b.line(4, 0, 2), { natural: '' }) // nothing
  b.rel(900, [[3, 'outer']])
  const g = b.graph()
  const dl = new Set([4])

  it('tells coastline, boundary and plain ways apart', () => {
    expect(wayKind(g, g.way(1)!, dl)).toBe('coastline')
    expect(wayKind(g, g.way(2)!, dl)).toBe('boundary')
    expect(wayKind(g, g.way(3)!, dl)).toBe('boundary')
    expect(wayKind(g, g.way(4)!, dl)).toBe('boundary')
    expect(wayKind(g, g.way(5)!, dl)).toBe('plain')
  })

  it('an edited way with no tags and no relation is plain, even if it came from the download', () => {
    const e = setTags(g, 4, {}).graph
    expect(wayKind(e, e.way(4)!, dl)).toBe('plain')
  })
})
