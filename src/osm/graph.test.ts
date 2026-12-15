import { Graph } from './graph'
import { describe, expect, it } from 'vitest'
import { Builder } from './fixture'
import { reverse } from './ops'

describe('Graph.withEdits', () => {
  it('undo keeps data loaded after the edit', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    const before = b.graph()
    const edited = reverse(before, 1).graph
    // more data comes in after the edit
    const loaded = edited.merge([
      { type: 'node', id: 9001, version: 1, lon: 5, lat: 5, tags: {} },
      { type: 'node', id: 9002, version: 1, lon: 5.001, lat: 5, tags: {} },
      { type: 'way', id: 2, version: 1, nodes: [9001, 9002], tags: { natural: 'coastline' } },
    ])
    const undone = loaded.withEdits(before)
    expect(undone.way(2)).toBeDefined()
    expect(undone.way(1)!.nodes).toEqual(n)
    expect(undone.hasChanges()).toBe(false)
  })
})

describe('Graph.merge', () => {
  it('reloaded server data never replaces a local edit', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    const edited = reverse(b.graph(), 1).graph
    const reloaded = edited.merge([{ type: 'way', id: 1, version: 3, nodes: n, tags: { natural: 'coastline' } }])
    expect(reloaded.way(1)!.nodes).toEqual([...n].reverse())
    expect(reloaded.baseEntity('way', 1)!.version).toBe(3)
  })
})

describe('Graph.snapshot', () => {
  it('rebuilds the edits and what they need after a reload', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    b.way(2, b.line(1, 0, 2))
    let g = reverse(b.graph(), 1).graph
    const [id, g2] = g.newId()
    g = g2.put({ type: 'node', id, version: 0, lon: 5, lat: 5, tags: {} })
    const back = (Graph as unknown as { fromSnapshot: (s: unknown) => typeof g }).fromSnapshot(JSON.parse(JSON.stringify(g.snapshot())))
    expect(back.way(1)!.nodes).toEqual([...n].reverse())
    expect(back.node(n[0])).toBeDefined() // nodes of the edited way come along
    expect(back.way(2)).toBeUndefined() // not edited: not saved
    expect(back.baseEntity('way', 1)!.version).toBe(2)
    expect(back.newId()[0]).toBe(id - 1) // new ids go on from where they were
  })
})
