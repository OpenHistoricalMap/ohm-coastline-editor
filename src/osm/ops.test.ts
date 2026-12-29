import { describe, expect, it } from 'vitest'
import { Builder, M } from './fixture'
import { closeGap, deleteDuplicate, join, moveMember, OpError, openRingAt, reverse, smoothWay, split, TagConflictError } from './ops'

const members = (g: ReturnType<Builder['graph']>, id: number) => g.relation(id)!.members.map((m) => `${m.ref}:${m.role}`)

describe('reverse', () => {
  it('reverses nodes and keeps relations', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    b.rel(900, [[1, 'outer']])
    const r = reverse(b.graph(), 1)
    expect(r.graph.way(1)!.nodes).toEqual([...n].reverse())
    expect(members(r.graph, 900)).toEqual(['1:outer'])
    expect(r.warnings).toEqual([])
  })

  it('warns on direction roles', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.rel(900, [[1, 'forward']])
    expect(reverse(b.graph(), 1).warnings[0]).toMatch(/direction role/)
  })
})

describe('split', () => {
  it('both parts stay in every relation, in order', () => {
    const b = new Builder()
    const n = b.line(0, 0, 5)
    b.way(1, n)
    const n2 = [n[4], ...b.line(0.005, 0, 2)]
    b.way(2, n2)
    b.rel(900, [
      [2, 'outer'],
      [1, 'outer'],
    ])
    b.rel(901, [[1, 'inner']])
    const r = split(b.graph(), 1, n[2])
    const g = r.graph
    expect(g.way(1)!.nodes).toEqual(n.slice(0, 3))
    expect(g.way(-1)!.nodes).toEqual(n.slice(2))
    expect(g.way(-1)!.tags.natural).toBe('coastline')
    // way 2 touches the end of way -1, so -1 comes first after way 2
    expect(members(g, 900)).toEqual(['2:outer', '-1:outer', '1:outer'])
    expect(members(g, 901)).toEqual(['1:inner', '-1:inner'])
  })

  it('refuses end nodes', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    expect(() => split(b.graph(), 1, n[0])).toThrow(OpError)
  })

  it('cuts a ring at one node: it starts and ends there', () => {
    const b = new Builder()
    const c = b.line(1, 0, 3)
    const d = b.node(1, 0.001)
    b.way(2, [...c, d, c[0]])
    const g = split(b.graph(), 2, c[1]).graph
    expect(g.way(2)!.nodes).toEqual([c[1], c[2], d, c[0], c[1]])
    expect(g.way(-1)).toBeUndefined()
    expect(() => openRingAt(g, 2, c[1])).toThrow(/already/)
  })
})

describe('join', () => {
  it('joins end to start, keeps the older way and moves relations', () => {
    const b = new Builder()
    const a = b.line(0, 0, 3)
    const c = [a[2], ...b.line(0.003, 0, 2)]
    b.way(5, a)
    b.way(3, c)
    b.rel(900, [
      [5, 'outer'],
      [3, 'outer'],
    ])
    b.rel(901, [[5, 'outer']])
    b.rel(902, [[3, 'outer']])
    const r = join(b.graph(), 5, 3)
    const g = r.graph
    expect(g.way(5)).toBeUndefined()
    expect(g.way(3)!.nodes).toEqual([...a, ...c.slice(1)])
    expect(members(g, 900)).toEqual(['3:outer'])
    expect(members(g, 901)).toEqual(['3:outer'])
    expect(members(g, 902)).toEqual(['3:outer'])
  })

  it('reverses the other way when the directions do not match', () => {
    const b = new Builder()
    const a = b.line(0, 0, 3)
    const c = [b.node(0.004, 0), b.node(0.003, 0), a[2]]
    b.way(1, a)
    b.way(2, c)
    const r = join(b.graph(), 1, 2)
    expect(r.graph.way(1)!.nodes).toEqual([...a, c[1], c[0]])
    expect(r.warnings[0]).toMatch(/reversed/)
  })

  it('stops on tag conflicts and accepts resolved tags', () => {
    const b = new Builder()
    const a = b.line(0, 0, 2)
    b.way(1, a, { source: 'survey' })
    b.way(2, [a[1], b.node(0.002, 0)], { source: 'imagery' })
    expect(() => join(b.graph(), 1, 2)).toThrow(TagConflictError)
    const r = join(b.graph(), 1, 2, { source: 'survey;imagery' })
    expect(r.graph.way(1)!.tags.source).toBe('survey;imagery')
  })

  it('needs a shared end', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.way(2, b.line(1, 0, 2))
    expect(() => join(b.graph(), 1, 2)).toThrow(/share/)
  })
})

describe('deleteDuplicate', () => {
  it('moves memberships and deletes orphan nodes', () => {
    const b = new Builder()
    const shared = b.line(0, 0, 3)
    const own = b.node(0.0015, 0.0001)
    b.way(1, shared)
    b.way(2, [shared[0], own, shared[2]])
    b.rel(900, [[2, 'outer']])
    b.rel(901, [
      [1, 'outer'],
      [2, 'outer'],
    ])
    const g = deleteDuplicate(b.graph(), 1, 2).graph
    expect(g.way(2)).toBeUndefined()
    expect(g.node(own)).toBeUndefined()
    expect(g.node(shared[0])).toBeDefined()
    expect(members(g, 900)).toEqual(['1:outer'])
    expect(members(g, 901)).toEqual(['1:outer'])
  })
})

describe('closeGap', () => {
  it('merges nodes under 1 m', () => {
    const b = new Builder()
    const a = b.line(0, 0, 2)
    const c = [b.node(0.001 + 0.5 * M, 0), b.node(0.002, 0)]
    b.way(1, a)
    b.way(2, c)
    const g = closeGap(b.graph(), a[1], c[0]).graph
    expect(g.node(c[0])).toBeUndefined()
    expect(g.way(2)!.nodes[0]).toBe(a[1])
  })

  it('adds a segment when farther', () => {
    const b = new Builder()
    const a = b.line(0, 0, 2)
    const c = [b.node(0.001 + 5 * M, 0), b.node(0.002, 0)]
    b.way(1, a)
    b.way(2, c)
    const r = closeGap(b.graph(), a[1], c[0])
    expect(r.graph.way(1)!.nodes).toEqual([...a, c[0]])
    // now they share a node and can be joined
    expect(join(r.graph, 1, 2).graph.way(1)!.nodes).toEqual([...a, ...c])
  })
})

describe('moveMember', () => {
  it('puts the new way at the same index and role', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.way(2, b.line(1, 0, 2))
    b.way(3, b.line(2, 0, 2))
    b.rel(900, [
      [1, 'outer'],
      [2, 'inner'],
      [3, 'outer'],
    ])
    b.way(4, b.line(3, 0, 2))
    const g = moveMember(b.graph(), 900, 2, 4).graph
    expect(members(g, 900)).toEqual(['1:outer', '4:inner', '3:outer'])
  })

  it('only removes when the new way is already a member', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.way(2, b.line(1, 0, 2))
    b.rel(900, [
      [1, 'outer'],
      [2, 'outer'],
    ])
    expect(members(moveMember(b.graph(), 900, 2, 1).graph, 900)).toEqual(['1:outer'])
  })
})

describe('geometry and tag edits', () => {
  it('moves, adds and deletes nodes', async () => {
    const { moveNode, addNode, deleteNode } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    let g = moveNode(b.graph(), n[1], 0.001, 0.0005).graph
    expect(g.node(n[1])!.lat).toBe(0.0005)
    g = addNode(g, 1, 0, 0.0005, 0).graph
    expect(g.way(1)!.nodes).toEqual([n[0], -1, n[1], n[2]])
    g = deleteNode(g, n[1]).graph
    expect(g.way(1)!.nodes).toEqual([n[0], -1, n[2]])
    expect(g.node(n[1])).toBeUndefined()
  })

  it('keeps a ring closed when its first node is deleted', async () => {
    const { deleteNode } = await import('./ops')
    const b = new Builder()
    const r = [b.node(0, 0), b.node(0.001, 0), b.node(0.001, 0.001), b.node(0, 0.001)]
    b.way(1, [...r, r[0]])
    const g = deleteNode(b.graph(), r[0]).graph
    expect(g.way(1)!.nodes).toEqual([r[1], r[2], r[3], r[1]])
  })

  it('deletes a node shared with a boundary way from both ways', async () => {
    const { deleteNode } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    const m = [b.node(0.001, 0.001), n[1], b.node(0.001, -0.001)]
    b.way(2, m, { natural: '', boundary: 'administrative' })
    const g = deleteNode(b.graph(), n[1]).graph
    expect(g.way(1)!.nodes).toEqual([n[0], n[2]])
    expect(g.way(2)!.nodes).toEqual([m[0], m[2]])
  })

  it('deletes a way and its relation memberships', async () => {
    const { deleteWay } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.way(2, b.line(1, 0, 2))
    b.rel(900, [
      [1, 'outer'],
      [2, 'outer'],
    ])
    const r = deleteWay(b.graph(), 1)
    expect(r.graph.way(1)).toBeUndefined()
    expect(members(r.graph, 900)).toEqual(['2:outer'])
  })

  it('edits tags without empty keys or values', async () => {
    const { setTags } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    const g = setTags(b.graph(), 1, { natural: 'coastline', source: ' survey ', '': 'x', note: '' }).graph
    expect(g.way(1)!.tags).toEqual({ natural: 'coastline', source: 'survey' })
  })

  it('copies relations to a way, next to its neighbour', async () => {
    const { memberships, pasteMemberships } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 2)
    b.way(1, a)
    b.way(3, b.line(2, 0, 2))
    b.way(2, [a[1], b.node(0.002, 0)])
    b.rel(900, [
      [1, 'outer'],
      [3, 'outer'],
    ])
    const ms = memberships(b.graph(), 1)
    expect(ms).toEqual([{ relId: 900, role: 'outer' }])
    const g = pasteMemberships(b.graph(), 2, ms).graph
    expect(members(g, 900)).toEqual(['1:outer', '2:outer', '3:outer'])
    expect(() => pasteMemberships(g, 2, ms)).toThrow(/already/)
  })
})

describe('continueWay', () => {
  it('adds new nodes at the end or the start, or connects to a node', async () => {
    const { continueWay } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 2)
    b.way(1, n)
    const other = b.node(0.005, 0)
    let r = continueWay(b.graph(), 1, true, { lon: 0.002, lat: 0 })
    expect(r.graph.way(1)!.nodes).toEqual([...n, -1])
    r = continueWay(r.graph, 1, true, { nodeId: other })
    expect(r.graph.way(1)!.nodes).toEqual([...n, -1, other])
    r = continueWay(r.graph, 1, false, { lon: -0.001, lat: 0 })
    expect(r.graph.way(1)!.nodes[0]).toBe(-2)
    expect(() => continueWay(r.graph, 1, true, { nodeId: other })).toThrow(/already the end/)
  })
})

describe('join with boundary tags', () => {
  it('asks before a boundary tag spreads to a plain coastline', async () => {
    const { join, TagConflictError, NO_VALUE } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 2)
    b.way(1, a, { boundary: 'administrative', admin_level: '4' })
    b.way(2, [a[1], b.node(0.002, 0)])
    let err: unknown
    try {
      join(b.graph(), 1, 2)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(TagConflictError)
    expect((err as InstanceType<typeof TagConflictError>).conflicts).toEqual({
      boundary: ['administrative', NO_VALUE],
      admin_level: ['4', NO_VALUE],
    })
    const g = join(b.graph(), 1, 2, { boundary: NO_VALUE, admin_level: NO_VALUE }).graph
    expect(g.way(1)!.tags).toEqual({ natural: 'coastline' })
  })
})

describe('mergeNodes', () => {
  it('moves the end of a way onto another node', async () => {
    const { mergeNodes } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 3)
    b.way(1, a)
    const c = [b.node(0.0021, 0.0001), b.node(0.003, 0)]
    b.way(2, c)
    const g = mergeNodes(b.graph(), a[2], c[0]).graph
    expect(g.way(2)!.nodes).toEqual([a[2], c[1]])
    expect(g.node(c[0])).toBeUndefined()
  })
  it('does not leave a node twice in a row', async () => {
    const { mergeNodes } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 3)
    b.way(1, a)
    const g = mergeNodes(b.graph(), a[1], a[2]).graph
    expect(g.way(1)!.nodes).toEqual([a[0], a[1]])
  })
})

describe('moveTags', () => {
  it('moves the picked tags and keeps the rest', async () => {
    const { moveTags } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2), { boundary: 'administrative', admin_level: '4', source: 'a' })
    b.way(2, b.line(1, 0, 2), { natural: '', source: 'b' })
    const g = moveTags(b.graph(), 1, 2, ['boundary', 'admin_level', 'source']).graph
    expect(g.way(1)!.tags).toEqual({ natural: 'coastline' })
    expect(g.way(2)!.tags).toEqual({ natural: '', boundary: 'administrative', admin_level: '4', source: 'a' })
  })
})

describe('mergeNodes with tags', () => {
  it('keeps the tagged node, at the target place', async () => {
    const { mergeNodes } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 3)
    b.way(1, a)
    const tagged = b.node(0.0021, 0.0001, { place: 'locality' })
    b.way(2, [tagged, b.node(0.003, 0)])
    const g = mergeNodes(b.graph(), a[2], tagged).graph
    expect(g.node(a[2])).toBeUndefined()
    expect(g.node(tagged)!.lon).toBe(0.002)
    expect(g.way(1)!.nodes[2]).toBe(tagged)
    expect(g.way(2)!.nodes[0]).toBe(tagged)
  })
  it('joins the tags of two tagged nodes, stops on a conflict', async () => {
    const { mergeNodes, OpError } = await import('./ops')
    const b = new Builder()
    const x = b.node(0, 0, { name: 'A' })
    const y = b.node(0.001, 0, { source: 'S' })
    const z = b.node(0.002, 0, { name: 'B' })
    b.way(1, [x, b.node(0, 1)])
    b.way(2, [y, z])
    expect(mergeNodes(b.graph(), x, y).graph.node(x)!.tags).toEqual({ name: 'A', source: 'S' })
    expect(() => mergeNodes(b.graph(), x, z)).toThrow(OpError)
  })
})

describe('redrawSection / nodesBetween', () => {
  it('replaces the middle of a way by a path that follows another way', async () => {
    const { redrawSection, nodesBetween } = await import('./ops')
    const b = new Builder()
    const coast = b.line(0, 0, 5) // the line to follow
    b.way(1, coast)
    const own = [coast[0], b.node(0.001, 0.0005), b.node(0.002, 0.0005), b.node(0.003, 0.0005), coast[4]]
    b.way(2, own, { natural: '', boundary: 'administrative' })
    const g0 = b.graph()
    const between = nodesBetween(g0, 1, coast[0], coast[4])
    expect(between).toEqual(coast.slice(1, 4))
    const path = [{ id: coast[0] }, ...between.map((id) => ({ id })), { id: coast[4] }]
    const g = redrawSection(g0, 2, coast[0], coast[4], path).graph
    expect(g.way(2)!.nodes).toEqual(coast) // shares every node with the coastline now
    expect(g.node(own[1])).toBeUndefined() // old nodes are gone
  })

  it('works when the end comes before the start, and adds new nodes', async () => {
    const { redrawSection } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 4)
    b.way(1, n)
    const g = redrawSection(b.graph(), 1, n[3], n[0], [{ lon: 0.002, lat: 0.001 }, { lon: 0.001, lat: 0.001 }]).graph
    const w = g.way(1)!
    expect(w.nodes[0]).toBe(n[0])
    expect(w.nodes[w.nodes.length - 1]).toBe(n[3])
    expect(w.nodes).toHaveLength(4)
    expect(g.node(w.nodes[1])!.lon).toBe(0.001) // in way order
  })

  it('takes the shorter side on a closed way', async () => {
    const { nodesBetween } = await import('./ops')
    const b = new Builder()
    const r = [b.node(0, 0), b.node(1, 0), b.node(2, 0), b.node(2, 1), b.node(1, 1), b.node(0, 1)]
    b.way(1, [...r, r[0]])
    expect(nodesBetween(b.graph(), 1, r[0], r[2])).toEqual([r[1]])
    expect(nodesBetween(b.graph(), 1, r[0], r[4])).toEqual([r[5]])
  })
})

describe('mergeManyNodes', () => {
  it('joins the ends of three ways in one node at their average place', async () => {
    const { mergeManyNodes } = await import('./ops')
    const b = new Builder()
    const a = [b.node(0, 0), b.node(1, 1)]
    const c = [b.node(0.0001, 0), b.node(2, 2)]
    const d = [b.node(0, 0.0001), b.node(3, 3)]
    b.way(1, a)
    b.way(2, c)
    b.way(3, d)
    const r = mergeManyNodes(b.graph(), [a[0], c[0], d[0]])
    const g = r.graph
    expect(g.way(1)!.nodes[0]).toBe(r.survivor)
    expect(g.way(2)!.nodes[0]).toBe(r.survivor)
    expect(g.way(3)!.nodes[0]).toBe(r.survivor)
    expect(g.node(r.survivor)!.lon).toBeCloseTo(0.0001 / 3, 9)
  })
  it('keeps the tagged node in place', async () => {
    const { mergeManyNodes } = await import('./ops')
    const b = new Builder()
    const t = b.node(5, 5, { place: 'cape' })
    const u = b.node(5.0001, 5)
    b.way(1, [t, b.node(6, 6)])
    b.way(2, [u, b.node(7, 7)])
    const r = mergeManyNodes(b.graph(), [u, t])
    expect(r.survivor).toBe(t)
    expect(r.graph.node(t)!.lon).toBe(5)
  })
})

describe('joinMany', () => {
  it('joins three ways in any order and direction, following the reference way', async () => {
    const { joinMany } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 7)
    b.way(30, [n[2], n[1], n[0]]) // reversed
    b.way(10, n.slice(2, 5)) // reference, correct direction
    b.way(20, [n[6], n[5], n[4]]) // reversed
    b.rel(900, [[30, 'outer']])
    const r = joinMany(b.graph(), [30, 10, 20], 10)
    expect(r.select).toBe(10)
    expect(r.graph.way(10)!.nodes).toEqual(n)
    expect(r.graph.way(20)).toBeUndefined()
    expect(r.graph.relation(900)!.members.map((m) => m.ref)).toEqual([10])
  })
  it('refuses ways that do not touch', async () => {
    const { joinMany } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.way(2, b.line(1, 0, 2))
    expect(() => joinMany(b.graph(), [1, 2])).toThrow(/one line/)
  })
})

describe('disconnectNode', () => {
  it('gives the chosen way its own node and leaves the others', async () => {
    const { disconnectNode } = await import('./ops')
    const b = new Builder()
    const shared = b.node(0, 0, { place: 'x' })
    b.way(1, [b.node(-1, 0), shared, b.node(1, 0)])
    b.way(2, [shared, b.node(0, 1)])
    b.way(3, [b.node(0, -1), shared])
    const r = disconnectNode(b.graph(), shared, 2)
    expect(r.graph.way(2)!.nodes[0]).toBe(r.newNode)
    expect(r.graph.way(1)!.nodes[1]).toBe(shared)
    expect(r.graph.way(3)!.nodes[1]).toBe(shared)
    expect(r.graph.node(r.newNode!)!.tags).toEqual({})
    expect(r.graph.node(shared)!.tags).toEqual({ place: 'x' })
  })
  it('without a way, every way but the first gets its own node', async () => {
    const { disconnectNode } = await import('./ops')
    const b = new Builder()
    const shared = b.node(0, 0)
    b.way(1, [b.node(-1, 0), shared])
    b.way(2, [shared, b.node(0, 1)])
    b.way(3, [b.node(0, -1), shared])
    const g = disconnectNode(b.graph(), shared).graph
    const ends = [g.way(1)!.nodes[1], g.way(2)!.nodes[0], g.way(3)!.nodes[1]]
    expect(new Set(ends).size).toBe(3)
    expect(ends[0]).toBe(shared)
  })
})

describe('rebuildRing', () => {
  it('keeps the way, its relations and the kept nodes; drops the replaced ones', async () => {
    const { rebuildRing } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 4)
    b.way(1, [...n, n[0]])
    b.rel(900, [[1, 'outer']])
    // keep n0 and n1, replace n2 and n3 with one new point
    const r = rebuildRing(b.graph(), 1, [{ id: n[0] }, { id: n[1] }, { lon: 0.5, lat: 0.5 }, { id: n[0] }])
    const w = r.graph.way(1)!
    expect(w.nodes[0]).toBe(n[0])
    expect(w.nodes[1]).toBe(n[1])
    expect(w.nodes[w.nodes.length - 1]).toBe(n[0])
    expect(w.nodes).toHaveLength(4)
    expect(r.graph.node(n[2])).toBeUndefined()
    expect(members(r.graph, 900)).toEqual(['1:outer'])
  })
})

describe('splitRing', () => {
  it('splits a closed way at two nodes; both parts keep tags and relations', async () => {
    const { splitRing } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 6)
    b.way(1, [...n, n[0]], { natural: 'coastline' })
    b.rel(900, [[1, 'outer']])
    const r = splitRing(b.graph(), 1, n[1], n[4])
    expect(r.graph.way(1)!.nodes).toEqual([n[1], n[2], n[3], n[4]])
    expect(r.graph.way(r.newId)!.nodes).toEqual([n[4], n[5], n[0], n[1]])
    expect(r.graph.way(r.newId)!.tags.natural).toBe('coastline')
    expect(members(r.graph, 900)).toEqual(['1:outer', `${r.newId}:outer`])
  })
})

describe('removeWayLoops', () => {
  it('cuts a self crossing loop and keeps the way', async () => {
    const { removeWayLoops } = await import('./ops')
    const b = new Builder()
    const ids = [b.node(0, 0), b.node(0.004, 0), b.node(0.004, 0.002), b.node(0.002, 0.002), b.node(0.002, -0.002), b.node(0.006, -0.002)]
    b.way(1, ids, { natural: 'coastline' })
    const r = removeWayLoops(b.graph(), 1)
    const w = r.graph.way(1)!
    expect(w.nodes[0]).toBe(ids[0])
    expect(w.nodes[w.nodes.length - 1]).toBe(ids[5])
    expect(w.nodes).toHaveLength(4)
    // counterclockwise loop on a coastline: it holds land, so it is kept as an island
    const islands = r.graph.ways().filter((x) => x.id !== 1)
    expect(islands).toHaveLength(1)
    const ring = islands[0].nodes
    expect(ring[0]).toBe(ring[ring.length - 1])
    expect(ring).toContain(ids[2])
    expect(islands[0].tags.natural).toBe('coastline')
  })

  it('drops a clockwise loop (a twist, not land)', async () => {
    const { removeWayLoops } = await import('./ops')
    const b = new Builder()
    const ids = [b.node(0, 0), b.node(0.004, 0), b.node(0.004, -0.002), b.node(0.002, -0.002), b.node(0.002, 0.002), b.node(0.006, 0.002)]
    b.way(1, ids, { natural: 'coastline' })
    const r = removeWayLoops(b.graph(), 1)
    expect(r.graph.way(1)!.nodes).toHaveLength(4)
    expect(r.graph.ways()).toHaveLength(1)
    expect(r.graph.node(ids[2])).toBeUndefined()
  })
})

describe('splitAtTwo / straightenPart', () => {
  it('cuts an open way in three, the middle part between the two nodes', async () => {
    const { splitAtTwo } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 7)
    b.way(1, n, { natural: 'coastline' })
    b.rel(900, [[1, 'outer']])
    const r = splitAtTwo(b.graph(), 1, n[2], n[5])
    const mid = r.graph.way(r.select!)!
    expect(mid.nodes).toEqual([n[2], n[3], n[4], n[5]])
    expect(r.graph.parentWays(n[0])[0].nodes).toEqual([n[0], n[1], n[2]])
    expect(r.graph.relation(900)!.members).toHaveLength(3)
  })
  it('straightens the part between two nodes', async () => {
    const { straightenPart } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 6)
    b.way(1, n)
    const r = straightenPart(b.graph(), 1, n[1], n[4])
    expect(r.graph.way(1)!.nodes).toEqual([n[0], n[1], n[4], n[5]])
    expect(r.graph.node(n[2])).toBeUndefined()
  })
})

describe('simplifyWay', () => {
  it('drops zigzag nodes, keeps ends and shared nodes', async () => {
    const { simplifyWay } = await import('./ops')
    const b = new Builder()
    // ~111 m steps east, zigzag of ~2 m north/south
    const ids = [0, 1, 2, 3, 4, 5, 6].map((i) => b.node(i * 0.001, i % 2 ? 0.00002 : 0))
    b.way(1, ids, { natural: 'coastline' })
    b.way(2, [ids[3], b.node(0.003, 0.01)])
    const r = simplifyWay(b.graph(), 1, 5)
    expect(r.graph.way(1)!.nodes).toEqual([ids[0], ids[3], ids[6]])
    expect(r.graph.node(ids[1])).toBeUndefined()
    expect(r.warnings[0]).toBe('4 node(s) removed')
  })

  it('refuses when nothing changes', async () => {
    const { simplifyWay } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    expect(() => simplifyWay(b.graph(), 1, 5)).toThrow(OpError)
  })
})

describe('connectToWay', () => {
  it('puts the node on the segment, both ways share it', async () => {
    const { connectToWay } = await import('./ops')
    const b = new Builder()
    const a = b.line(0, 0, 3)
    b.way(1, a)
    const end = b.node(0.0015, 0.001)
    b.way(2, [b.node(0.0015, 0.003), end])
    const r = connectToWay(b.graph(), end, 1, 1, 0.0015, 0)
    expect(r.graph.way(1)!.nodes).toEqual([a[0], a[1], end, a[2]])
    expect(r.graph.node(end)!.lat).toBe(0)
    expect(() => connectToWay(r.graph, end, 1, 0, 0, 0)).toThrow(OpError)
  })
})

describe('deleteCoastline', () => {
  it('keeps a boundary way, only drops natural=coastline', async () => {
    const { deleteCoastline } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n, { natural: 'coastline', start_date: '1900' })
    b.rel(900, [[1, 'outer']])
    const r = deleteCoastline(b.graph(), 1)
    expect(r.graph.way(1)!.tags).toEqual({ start_date: '1900' })
    expect(members(r.graph, 900)).toEqual(['1:outer'])
    expect(r.graph.node(n[1])).toBeDefined()
  })
  it('refuses a boundary-only way, deletes a free one', async () => {
    const { deleteCoastline } = await import('./ops')
    const b = new Builder()
    b.way(1, b.line(0, 0, 2), { natural: '', boundary: 'administrative' })
    b.rel(900, [[1, 'outer']])
    b.way(2, b.line(1, 0, 2), { natural: 'coastline' })
    expect(() => deleteCoastline(b.graph(), 1)).toThrow(OpError)
    expect(deleteCoastline(b.graph(), 2).graph.way(2)).toBeUndefined()
  })
})

describe('detachCoastline', () => {
  it('keeps the boundary way, makes a coastline with all its own nodes', async () => {
    const { detachCoastline } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 4)
    b.way(1, n, { boundary: 'administrative', start_date: '1900' })
    b.rel(900, [[1, 'outer']])
    const r = detachCoastline(b.graph(), 1)
    const old = r.graph.way(1)!
    const coast = r.graph.way(r.newId)!
    expect(old.nodes).toEqual(n)
    expect(old.tags.natural).toBeUndefined()
    expect(members(r.graph, 900)).toEqual(['1:outer'])
    expect(coast.tags).toEqual({ natural: 'coastline', start_date: '1900' })
    expect(coast.nodes.some((id) => n.includes(id))).toBe(false)
    expect(r.graph.node(coast.nodes[1])!.lon).toBe(r.graph.node(n[1])!.lon)
  })
})

describe('detachCoastline keepCoastEnds', () => {
  it('keeps the end shared with another coastline, copies the other one', async () => {
    const { detachCoastline } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 4)
    const m = b.line(0, 1, 2)
    b.way(1, n, { boundary: 'administrative' })
    b.way(2, [m[0], n[0]])
    const r = detachCoastline(b.graph(), 1, true)
    const coast = r.graph.way(r.newId)!
    expect(coast.nodes[0]).toBe(n[0])
    expect(coast.nodes[3]).not.toBe(n[3])
    expect(coast.nodes[1]).not.toBe(n[1])
  })
})

describe('detachCoastline keepNodes', () => {
  it('keeps the given end shared, copies the other end', async () => {
    const { detachCoastline } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 4)
    b.way(1, n, { boundary: 'administrative' })
    const r = detachCoastline(b.graph(), 1, false, [n[3]])
    const coast = r.graph.way(r.newId)!
    expect(coast.nodes[3]).toBe(n[3])
    expect(coast.nodes[0]).not.toBe(n[0])
  })
})

describe('moveNodes', () => {
  it('moves each node once by the offset', async () => {
    const { moveNodes } = await import('./ops')
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, [...n, n[0]])
    const r = moveNodes(b.graph(), [...n, n[0]], 0.001, 0.002)
    expect(r.graph.node(n[0])!.lon).toBeCloseTo(0.001)
    expect(r.graph.node(n[2])!.lat).toBeCloseTo(0.002)
  })
})

describe('smoothWay', () => {
  it('rounds a corner and keeps the ends', () => {
    const b = new Builder()
    const n = [b.node(0, 0), b.node(0.001, 0), b.node(0.001, 0.001)]
    b.way(1, n)
    const r = smoothWay(b.graph(), 1, 0.01)
    const w = r.graph.mustWay(1)
    expect(w.nodes[0]).toBe(n[0])
    expect(w.nodes[w.nodes.length - 1]).toBe(n[2])
    // the corner node is gone, new nodes cut it
    expect(w.nodes.includes(n[1])).toBe(false)
    expect(w.nodes.length).toBeGreaterThan(3)
  })

  it('keeps a node shared with another way', () => {
    const b = new Builder()
    const n = [b.node(0, 0), b.node(0.001, 0), b.node(0.001, 0.001)]
    b.way(1, n)
    b.way(2, [n[1], b.node(0.002, -0.001)])
    expect(() => smoothWay(b.graph(), 1, 0.01)).toThrow('nothing to smooth')
  })
})

describe('changeTags', () => {
  it('sets and removes tags on several ways, other tags stay', async () => {
    const { changeTags } = await import('./ops')
    const b = new Builder()
    const n = [b.node(0, 0), b.node(1, 0), b.node(2, 0)]
    b.way(1, [n[0], n[1]], { source: 'a', note: 'x' })
    b.way(2, [n[1], n[2]], { source: 'b' })
    const g = changeTags(b.graph(), [1, 2], { start_date: '1900' }, ['source']).graph
    expect(g.way(1)!.tags).toEqual({ natural: 'coastline', note: 'x', start_date: '1900' })
    expect(g.way(2)!.tags).toEqual({ natural: 'coastline', start_date: '1900' })
  })
})

describe('renameTagKey', () => {
  it('renames a key on several ways, each keeps its value and its place', async () => {
    const { renameTagKey } = await import('./ops')
    const b = new Builder()
    const n = [b.node(0, 0), b.node(1, 0), b.node(2, 0), b.node(3, 0)]
    b.way(1, [n[0], n[1]], { end_date: '1892', source: 'PGS' })
    b.way(2, [n[1], n[2]], { end_date: '1890' })
    b.way(3, [n[2], n[3]], { note: 'x' })
    const g = renameTagKey(b.graph(), [1, 2, 3], 'end_date', 'start_date').graph
    expect(g.way(1)!.tags).toEqual({ natural: 'coastline', start_date: '1892', source: 'PGS' })
    expect(Object.keys(g.way(1)!.tags)).toEqual(['natural', 'start_date', 'source'])
    expect(g.way(2)!.tags).toEqual({ natural: 'coastline', start_date: '1890' })
    expect(g.way(3)!.tags).toEqual({ natural: 'coastline', note: 'x' })
  })
})
