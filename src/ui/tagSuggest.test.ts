import { describe, expect, it } from 'vitest'
import { Builder } from '../osm/fixture'
import { tagSuggestions } from './tagSuggest'

describe('tagSuggestions', () => {
  it('mixes common tags with the ones the loaded ways use, most used first', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2), { source: 'INEI' })
    b.way(2, b.line(1, 0, 2), { source: 'INEI' })
    b.way(3, b.line(2, 0, 2), { source: 'minam', ref: 'x' })
    const s = tagSuggestions(b.graph())
    expect(s.keys).toContain('admin_level')
    expect(s.keys).toContain('ref')
    expect(s.values.get('source')).toEqual(['INEI', 'minam'])
    expect(s.values.get('natural')![0]).toBe('coastline')
  })
})
