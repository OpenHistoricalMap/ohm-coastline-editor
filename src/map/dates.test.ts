import { describe, expect, it } from 'vitest'
import { Builder } from '../osm/fixture'
import { activeIn, yearText } from './dates'
import { waterPreview } from './waterPreview'

describe('time filter', () => {
  it('yearText pads like OHM dates', () => {
    expect(yearText(1997)).toBe('1997')
    expect(yearText(800)).toBe('0800')
    expect(yearText(-500)).toBe('-0500')
  })

  it('a way is shown in the years it exists', () => {
    const b = new Builder()
    const n = b.line(0, 0, 2)
    b.way(1, n, { start_date: '1997', end_date: '2017' })
    const w = b.graph().way(1)!
    expect(activeIn(w, null)).toBe(true)
    expect(activeIn(w, 1996)).toBe(false)
    expect(activeIn(w, 1997)).toBe(true)
    expect(activeIn(w, 2016)).toBe(true)
    // end_date is the first day it is gone
    expect(activeIn(w, 2017)).toBe(false)
  })

  it('the land and water preview uses the coast of the year', () => {
    const b = new Builder()
    const [n1, n2, n3, n4] = [b.node(0, 0), b.node(1, 0), b.node(1, 1), b.node(0, 1)]
    b.way(1, [n1, n2, n3, n4, n1], { start_date: '1997' })
    expect(waterPreview(b.graph(), 1990).features).toHaveLength(0)
    expect(waterPreview(b.graph(), 2000).features).toHaveLength(1)
  })
})
