import { describe, expect, it } from 'vitest'
import { autoComment, withHashtag } from './changesetComment'
import { Builder } from './fixture'

describe('changeset comment', () => {
  it('adds the hashtag once', () => {
    expect(withHashtag('Fix gaps')).toBe('Fix gaps #osmcoastlines')
    expect(withHashtag('Fix gaps #osmcoastlines')).toBe('Fix gaps #osmcoastlines')
  })

  it('says which issues the edit fixes', () => {
    const g = new Builder().graph()
    const c = autoComment(g, { create: [], modify: [], delete: [] }, ['gap:1,2', 'gap:3,4', 'reversed_neighbour:5'])
    expect(c).toBe('Close 2 gaps, reverse 1 coastline way')
  })

  it('falls back to Fix coastlines', () => {
    const g = new Builder().graph()
    expect(autoComment(g, { create: [], modify: [], delete: [] }, [])).toBe('Fix coastlines')
  })
})
