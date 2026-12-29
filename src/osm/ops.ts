import type { Graph } from './graph'
import { distanceM } from './geo'
import { despike, simplify, untangle, type Pt } from './lineGeom'
import type { Member, OsmRelation, OsmWay, Tags } from './types'

export interface OpResult {
  graph: Graph
  warnings: string[]
  /** Way to select after the op. */
  select?: number
}

export class OpError extends Error {}

export class TagConflictError extends OpError {
  constructor(readonly conflicts: Record<string, [string, string]>) {
    super(`tags do not match: ${Object.keys(conflicts).join(', ')}`)
  }
}

const first = (w: OsmWay) => w.nodes[0]
const last = (w: OsmWay) => w.nodes[w.nodes.length - 1]
const isClosed = (w: OsmWay) => w.nodes.length > 3 && first(w) === last(w)
const DIRECTION_ROLES = new Set(['forward', 'backward'])

// ---------------------------------------------------------------- relation helpers

const wayMember = (m: Member, id: number) => m.type === 'way' && m.ref === id

/**
 * Put `newIds` where `oldId` is, same role. The pieces are ordered so they connect
 * to the previous member when possible.
 */
export function replaceMember(g: Graph, rel: OsmRelation, oldId: number, newIds: number[]): OsmRelation {
  const members: Member[] = []
  rel.members.forEach((m, i) => {
    if (!wayMember(m, oldId)) {
      members.push(m)
      return
    }
    let ids = newIds
    const prev = rel.members[i - 1]
    const prevWay = prev?.type === 'way' ? g.way(prev.ref) : undefined
    if (prevWay && ids.length > 1) {
      const head = g.way(ids[0])
      const tail = g.way(ids[ids.length - 1])
      const ends = new Set([first(prevWay), last(prevWay)])
      const headTouches = head && (ends.has(first(head)) || ends.has(last(head)))
      const tailTouches = tail && (ends.has(first(tail)) || ends.has(last(tail)))
      if (!headTouches && tailTouches) ids = [...ids].reverse()
    }
    for (const id of ids) members.push({ type: 'way', ref: id, role: m.role })
  })
  return { ...rel, members }
}

/** Remove repeated way members (same way, same role), keep the first. */
export function dedupeMembers(rel: OsmRelation): OsmRelation {
  const seen = new Set<string>()
  const members = rel.members.filter((m) => {
    if (m.type !== 'way') return true
    const k = `${m.ref}|${m.role}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return members.length === rel.members.length ? rel : { ...rel, members }
}

/** Memberships of `dropId` move to `keepId`. */
function moveMemberships(g: Graph, dropId: number, keepId: number): Graph {
  for (const rel of g.parentRelations(dropId)) {
    const hasKeep = rel.members.some((m) => wayMember(m, keepId))
    let next: OsmRelation
    if (hasKeep) {
      const keepRoles = new Set(rel.members.filter((m) => wayMember(m, keepId)).map((m) => m.role))
      // drop the member if keep already has its role, otherwise keep the role on keepId
      next = {
        ...rel,
        members: rel.members.flatMap((m) =>
          wayMember(m, dropId) ? (keepRoles.has(m.role) ? [] : [{ ...m, ref: keepId }]) : [m],
        ),
      }
    } else {
      next = replaceMember(g, rel, dropId, [keepId])
    }
    g = g.put(dedupeMembers(next))
  }
  return g
}

function deleteOrphanNodes(g: Graph, nodeIds: number[], exceptWay?: number): Graph {
  for (const id of new Set(nodeIds)) {
    const n = g.node(id)
    if (!n || Object.keys(n.tags).length) continue
    if (g.parentWays(id).some((w) => w.id !== exceptWay)) continue
    if (g.relations().some((r) => r.members.some((m) => m.type === 'node' && m.ref === id))) continue
    g = g.remove('node', id)
  }
  return g
}

/** Tags that make a way a boundary. On join they must not spread to a part that was not a boundary. */
export const BOUNDARY_KEYS = ['boundary', 'admin_level', 'border_type']
/** Value shown in a tag conflict for "the other way does not have this tag". */
export const NO_VALUE = '(none)'

function mergeTags(a: Tags, b: Tags, resolved: Tags = {}): Tags {
  const out: Tags = { ...a }
  const conflicts: Record<string, [string, string]> = {}
  for (const [k, v] of Object.entries(b)) {
    if (k in resolved) continue
    if (k in out && out[k] !== v) conflicts[k] = [out[k], v]
    else out[k] = v
  }
  // boundary tags on only one of the two ways: ask, do not copy them silently
  for (const k of BOUNDARY_KEYS) {
    if (k in resolved || k in conflicts) continue
    const inA = k in a
    const inB = k in b
    if (inA !== inB) conflicts[k] = inA ? [a[k], NO_VALUE] : [NO_VALUE, b[k]]
  }
  if (Object.keys(conflicts).length) throw new TagConflictError(conflicts)
  const merged: Tags = { ...out, ...resolved }
  for (const [k, v] of Object.entries(merged)) if (v === NO_VALUE || v === '') delete merged[k]
  return merged
}

// ---------------------------------------------------------------- ops

export function reverse(g: Graph, wayId: number): OpResult {
  const w = g.mustWay(wayId)
  const warnings = g
    .parentRelations(wayId)
    .filter((r) => r.members.some((m) => wayMember(m, wayId) && DIRECTION_ROLES.has(m.role)))
    .map((r) => `relation ${r.id} uses a direction role (forward/backward) for this way, check it`)
  return { graph: g.put({ ...w, nodes: [...w.nodes].reverse() }), warnings, select: wayId }
}

export function split(g: Graph, wayId: number, nodeId: number): OpResult {
  const w = g.mustWay(wayId)
  // a ring is cut at one node: it starts and ends there (to cut it in two, use splitRing)
  if (isClosed(w)) return openRingAt(g, wayId, nodeId)
  const idx = w.nodes.indexOf(nodeId)
  if (idx <= 0 || idx >= w.nodes.length - 1) throw new OpError('pick a node in the middle of the way')
  const [newId, g2] = g.newId()
  g = g2.put(
    { ...w, nodes: w.nodes.slice(0, idx + 1) },
    { type: 'way', id: newId, version: 0, nodes: w.nodes.slice(idx), tags: { ...w.tags } },
  )
  for (const rel of g.parentRelations(wayId)) g = g.put(replaceMember(g, rel, wayId, [wayId, newId]))
  return { graph: g, warnings: [], select: wayId }
}

/** Join two ways at a shared end. Keeps the older way (lower positive id) and its direction. */
export function join(g: Graph, aId: number, bId: number, resolvedTags: Tags = {}): OpResult {
  if (aId === bId) throw new OpError('pick two different ways')
  const older = (x: number, y: number) => (x > 0 && (y < 0 || x < y) ? x : y)
  const keepId = older(aId, bId)
  const keep = g.mustWay(keepId)
  const drop = g.mustWay(keepId === aId ? bId : aId)
  if (isClosed(keep) || isClosed(drop)) throw new OpError('closed ways can not be joined')
  const warnings: string[] = []
  let other = drop.nodes
  let nodes: number[]
  if (last(keep) === other[0]) nodes = [...keep.nodes, ...other.slice(1)]
  else if (first(keep) === other[other.length - 1]) nodes = [...other.slice(0, -1), ...keep.nodes]
  else if (last(keep) === other[other.length - 1]) {
    other = [...other].reverse()
    nodes = [...keep.nodes, ...other.slice(1)]
    warnings.push(`way ${drop.id} was reversed to follow way ${keep.id}`)
  } else if (first(keep) === other[0]) {
    other = [...other].reverse()
    nodes = [...other.slice(0, -1), ...keep.nodes]
    warnings.push(`way ${drop.id} was reversed to follow way ${keep.id}`)
  } else throw new OpError('the ways do not share an end node')
  const tags = mergeTags(keep.tags, drop.tags, resolvedTags)
  g = g.put({ ...keep, nodes, tags })
  g = moveMemberships(g, drop.id, keep.id)
  g = g.remove('way', drop.id)
  return { graph: g, warnings, select: keep.id }
}

/** Delete `dropId`, its memberships move to `keepId`, its unused nodes are deleted. */
export function deleteDuplicate(g: Graph, keepId: number, dropId: number): OpResult {
  if (keepId === dropId) throw new OpError('pick two different ways')
  g.mustWay(keepId)
  const drop = g.mustWay(dropId)
  g = moveMemberships(g, dropId, keepId)
  g = g.remove('way', dropId)
  g = deleteOrphanNodes(g, drop.nodes)
  return { graph: g, warnings: [], select: keepId }
}

/**
 * Close the gap between two open ends.
 * Up to `mergeM` meters: node B is replaced by node A in every way.
 * Farther: node B is added to the way of node A, so the two ways share it.
 */
export function closeGap(g: Graph, nodeA: number, nodeB: number, mergeM = 1): OpResult {
  const a = g.mustNode(nodeA)
  const b = g.mustNode(nodeB)
  const wa = g.parentWays(nodeA).find((w) => w.tags.natural === 'coastline' && (first(w) === nodeA || last(w) === nodeA))
  if (!wa) throw new OpError(`node ${nodeA} is not the end of a way`)
  const d = distanceM([a.lon, a.lat], [b.lon, b.lat])
  if (d <= mergeM) {
    if (Object.keys(b.tags).length) throw new OpError(`node ${nodeB} has tags, merge it in the OHM editor`)
    for (const w of g.parentWays(nodeB)) g = g.put({ ...w, nodes: w.nodes.map((n) => (n === nodeB ? nodeA : n)) })
    for (const r of g.relations())
      if (r.members.some((m) => m.type === 'node' && m.ref === nodeB))
        g = g.put({ ...r, members: r.members.map((m) => (m.type === 'node' && m.ref === nodeB ? { ...m, ref: nodeA } : m)) })
    g = g.remove('node', nodeB)
    return { graph: g, warnings: [], select: wa.id }
  }
  const nodes = last(wa) === nodeA ? [...wa.nodes, nodeB] : [nodeB, ...wa.nodes]
  return {
    graph: g.put({ ...wa, nodes }),
    warnings: [`added a ${d.toFixed(1)} m segment to way ${wa.id}, join the two ways next`],
    select: wa.id,
  }
}

/** Put way `toId` where way `fromId` is in relation `relId` (same index and role). */
export function moveMember(g: Graph, relId: number, fromId: number, toId: number): OpResult {
  const rel = g.relation(relId)
  if (!rel) throw new OpError(`relation ${relId} is not loaded`)
  if (!rel.members.some((m) => wayMember(m, fromId))) throw new OpError(`way ${fromId} is not in relation ${relId}`)
  g.mustWay(toId)
  const next = rel.members.some((m) => wayMember(m, toId))
    ? { ...rel, members: rel.members.filter((m) => !wayMember(m, fromId)) }
    : replaceMember(g, rel, fromId, [toId])
  return { graph: g.put(dedupeMembers(next)), warnings: [], select: toId }
}

/** Add way `wayId` to relation `relId` at the end. */
export function addMember(g: Graph, relId: number, wayId: number, role = 'outer'): OpResult {
  const rel = g.relation(relId)
  if (!rel) throw new OpError(`relation ${relId} is not loaded`)
  if (rel.members.some((m) => wayMember(m, wayId) && m.role === role)) throw new OpError('already a member')
  return { graph: g.put({ ...rel, members: [...rel.members, { type: 'way', ref: wayId, role }] }), warnings: [], select: wayId }
}

/** Remove way `wayId` from relation `relId`. */
export function removeMember(g: Graph, relId: number, wayId: number): OpResult {
  const rel = g.relation(relId)
  if (!rel) throw new OpError(`relation ${relId} is not loaded`)
  const members = rel.members.filter((m) => !wayMember(m, wayId))
  if (!members.length) throw new OpError('the relation would have no members')
  return { graph: g.put({ ...rel, members }), warnings: [], select: wayId }
}

// ---------------------------------------------------------------- geometry and tag edits

/** Move several nodes by the same offset (move a whole way, like iD's Move). */
export function moveNodes(g: Graph, nodeIds: number[], dLon: number, dLat: number): OpResult {
  for (const id of new Set(nodeIds)) {
    const n = g.mustNode(id)
    g = g.put({ ...n, lon: n.lon + dLon, lat: n.lat + dLat })
  }
  return { graph: g, warnings: [] }
}

export function moveNode(g: Graph, nodeId: number, lon: number, lat: number): OpResult {
  const n = g.mustNode(nodeId)
  return { graph: g.put({ ...n, lon, lat }), warnings: [] }
}

/** Put a node on a segment of another way (after position `index`), at lon/lat: the two ways then share it. */
export function connectToWay(g: Graph, nodeId: number, wayId: number, index: number, lon: number, lat: number): OpResult {
  const w = g.mustWay(wayId)
  if (w.nodes.includes(nodeId)) throw new OpError('the node is already on this way')
  if (index < 0 || index >= w.nodes.length - 1) throw new OpError('no such segment')
  const n = g.mustNode(nodeId)
  const nodes = [...w.nodes.slice(0, index + 1), nodeId, ...w.nodes.slice(index + 1)]
  return { graph: g.put({ ...n, lon, lat }, { ...w, nodes }), warnings: [], select: g.parentWays(nodeId)[0]?.id }
}

/** Add a new node to a way, after position `index`. */
export function addNode(g: Graph, wayId: number, index: number, lon: number, lat: number): OpResult {
  const w = g.mustWay(wayId)
  if (index < 0 || index >= w.nodes.length - 1) throw new OpError('the new node must be inside the way')
  const [id, g2] = g.newId()
  const nodes = [...w.nodes.slice(0, index + 1), id, ...w.nodes.slice(index + 1)]
  return {
    graph: g2.put({ type: 'node', id, version: 0, lon, lat, tags: {} }, { ...w, nodes }),
    warnings: [],
    select: wayId,
  }
}

/** Remove a node from every coastline way, then delete it if nothing else uses it. */
export function deleteNode(g: Graph, nodeId: number): OpResult {
  const n = g.mustNode(nodeId)
  if (Object.keys(n.tags).length) throw new OpError(`node ${nodeId} has tags, delete it in the OHM editor`)
  const ways = g.parentWays(nodeId)
  for (const w of ways) {
    let nodes = w.nodes.filter((x) => x !== nodeId)
    // a closed way keeps its ring closed
    if (isClosed(w) && nodes.length && nodes[0] !== nodes[nodes.length - 1]) nodes = [...nodes, nodes[0]]
    if (nodes.length < 2) throw new OpError(`way ${w.id} would have fewer than 2 nodes, delete the way instead`)
    g = g.put({ ...w, nodes })
  }
  g = g.remove('node', nodeId)
  return { graph: g, warnings: [], select: ways[0]?.id }
}

/**
 * Replace the geometry of a closed way with a new ring (same way, tags and relations).
 * Refuses when the ring shares nodes with other ways: realign the parts between them instead.
 */
export function replaceRing(g: Graph, wayId: number, ring: [number, number][]): OpResult {
  const w = g.mustWay(wayId)
  if (w.nodes[0] !== w.nodes[w.nodes.length - 1]) throw new OpError('the way is not closed')
  const shared = w.nodes.filter((n) => g.parentWays(n).some((o) => o.id !== wayId))
  if (shared.length) throw new OpError(`the ring shares ${shared.length} node(s) with other ways: realign the parts between them instead`)
  const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring
  if (pts.length < 3) throw new OpError('the ring would have fewer than 3 nodes')
  const nodes: number[] = []
  for (const [lon, lat] of pts) {
    const [id, g2] = g.newId()
    g = g2.put({ type: 'node', id, version: 0, lon, lat, tags: {} })
    nodes.push(id)
  }
  nodes.push(nodes[0])
  const old = w.nodes
  g = g.put({ ...w, nodes })
  g = deleteOrphanNodes(g, old)
  return { graph: g, warnings: [], select: wayId }
}

/** Rebuild a closed way from kept node ids and new points (same way, tags and relations). */
export function rebuildRing(g: Graph, wayId: number, seq: DrawPoint[]): OpResult {
  const w = g.mustWay(wayId)
  if (w.nodes[0] !== w.nodes[w.nodes.length - 1]) throw new OpError('the way is not closed')
  const items = seq.slice(0, -1)
  if (items.length < 3) throw new OpError('the ring would have fewer than 3 nodes')
  const nodes: number[] = []
  for (const p of items) {
    if ('id' in p) {
      g.mustNode(p.id)
      nodes.push(p.id)
    } else {
      const [id, g2] = g.newId()
      g = g2.put({ type: 'node', id, version: 0, lon: p.lon, lat: p.lat, tags: {} })
      nodes.push(id)
    }
  }
  const clean = nodes.filter((n, i) => i === 0 || n !== nodes[i - 1])
  clean.push(clean[0])
  const old = w.nodes
  g = g.put({ ...w, nodes: clean })
  g = deleteOrphanNodes(g, old.filter((n) => !clean.includes(n)))
  return { graph: g, warnings: [], select: wayId }
}

/** Add one way through existing nodes ({id}) and new points ({lon, lat}). */
export function addWayPath(g: Graph, path: DrawPoint[], tags: Tags): OpResult & { wayId: number } {
  const nodes: number[] = []
  for (const p of path) {
    if ('id' in p) {
      g.mustNode(p.id)
      nodes.push(p.id)
    } else {
      const [id, g2] = g.newId()
      g = g2.put({ type: 'node', id, version: 0, lon: p.lon, lat: p.lat, tags: {} })
      nodes.push(id)
    }
  }
  const clean = nodes.filter((n, i) => i === 0 || n !== nodes[i - 1])
  if (clean.length < 2) throw new OpError('the way would have fewer than 2 nodes')
  const [wayId, g3] = g.newId()
  g = g3.put({ type: 'way', id: wayId, version: 0, nodes: clean, tags: { ...tags } })
  return { graph: g, warnings: [], select: wayId, wayId }
}

/** Add new ways from coordinates (closed lines reuse their first node). Selects the first one. */
export function addLines(g: Graph, lines: [number, number][][], tags: Tags): OpResult & { wayIds: number[] } {
  const wayIds: number[] = []
  for (const line of lines) {
    if (line.length < 2) continue
    const closed = line.length > 3 && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1]
    const pts = closed ? line.slice(0, -1) : line
    const nodes: number[] = []
    for (const [lon, lat] of pts) {
      const [id, g2] = g.newId()
      g = g2.put({ type: 'node', id, version: 0, lon, lat, tags: {} })
      nodes.push(id)
    }
    if (closed) nodes.push(nodes[0])
    const [wid, g3] = g.newId()
    g = g3.put({ type: 'way', id: wid, version: 0, nodes, tags: { ...tags } })
    wayIds.push(wid)
  }
  if (!wayIds.length) throw new OpError('nothing to add')
  return { graph: g, warnings: [], select: wayIds[0], wayIds }
}

/**
 * Split a closed way at two of its nodes: the way keeps the part from `a` to `b` (in its
 * direction), a new way gets the part from `b` back to `a`. Both keep the tags and relations.
 */
export function splitRing(g: Graph, wayId: number, a: number, b: number): OpResult & { newId: number } {
  const w = g.mustWay(wayId)
  if (!isClosed(w)) throw new OpError('the way is not closed')
  const ring = w.nodes.slice(0, -1)
  const ia = ring.indexOf(a)
  const ib = ring.indexOf(b)
  if (ia < 0 || ib < 0) throw new OpError('both nodes must be on the ring')
  if (ia === ib) throw new OpError('pick two different nodes')
  const walk = (from: number, to: number) => {
    const out: number[] = []
    for (let i = from; ; i = (i + 1) % ring.length) {
      out.push(ring[i])
      if (i === to) break
    }
    return out
  }
  const first = walk(ia, ib)
  const second = walk(ib, ia)
  const [newId, g2] = g.newId()
  g = g2.put({ ...w, nodes: first }, { type: 'way', id: newId, version: 0, nodes: second, tags: { ...w.tags } })
  for (const rel of g.parentRelations(wayId)) g = g.put(replaceMember(g, rel, wayId, [wayId, newId]))
  return { graph: g, warnings: [], select: wayId, newId }
}

/**
 * Cut a closed way at one node: it stays closed, but starts and ends at this node, so a way
 * that leaves or reaches the ring here meets it at a way end (what the land change rules need).
 */
export function openRingAt(g: Graph, wayId: number, nodeId: number): OpResult {
  const w = g.mustWay(wayId)
  if (!isClosed(w)) throw new OpError('the way is not closed')
  const ring = w.nodes.slice(0, -1)
  const i = ring.indexOf(nodeId)
  if (i < 0) throw new OpError('the node is not on the ring')
  if (i === 0) throw new OpError('the ring already starts and ends at this node')
  const nodes = [...ring.slice(i), ...ring.slice(0, i), nodeId]
  return { graph: g.put({ ...w, nodes }), warnings: [], select: wayId }
}

/** Result of cleaning the self crossings of a way. */
export interface UntangleResult extends OpResult {
  /** new closed ways made from loops that hold land */
  islands: number[]
  /** loops cut out and dropped */
  dropped: number
}

/**
 * Cut the self crossings out of a way, smallest loop first, keeping its id, tags and relations.
 * On a coastline a counterclockwise loop holds land: it becomes its own island way (same
 * natural/source tags), the others are dropped. Returns the graph unchanged when nothing crosses.
 */
export function untangleWay(g: Graph, wayId: number): UntangleResult {
  const w = g.mustWay(wayId)
  const closed = isClosed(w)
  const ids = closed ? w.nodes.slice(0, -1) : w.nodes
  type P = { id: number } | { lon: number; lat: number }
  const at = (p: P): [number, number] => {
    if ('id' in p) {
      const n = g.mustNode(p.id)
      return [n.lon, n.lat]
    }
    return [p.lon, p.lat]
  }
  const coast = w.tags.natural === 'coastline'
  const r = untangle<P>(ids.map((id) => ({ id })), at, ([lon, lat]) => ({ lon, lat }), { islands: coast })
  if (!r.dropped && !r.islands.length) return { graph: g, warnings: [], select: wayId, islands: [], dropped: 0 }
  // one node per new point, shared when the same point object is used twice (the crossing)
  const made = new Map<P, number>()
  const nodeOf = (p: P) => {
    if ('id' in p) return p.id
    let id = made.get(p)
    if (id === undefined) {
      const [nid, g2] = g.newId()
      g = g2.put({ type: 'node', id: nid, version: 0, lon: p.lon, lat: p.lat, tags: {} })
      made.set(p, nid)
      id = nid
    }
    return id
  }
  const nodes = r.line.map(nodeOf)
  if (closed) nodes.push(nodes[0])
  g = g.put({ ...w, nodes })
  const islandTags: Tags = { natural: 'coastline' }
  for (const k of ['source', 'source:date']) if (w.tags[k]) islandTags[k] = w.tags[k]
  const islands: number[] = []
  const used = new Set(nodes)
  for (const ring of r.islands) {
    const rn = ring.map(nodeOf)
    rn.forEach((n) => used.add(n))
    const [id, g2] = g.newId()
    g = g2.put({ type: 'way', id, version: 0, nodes: rn, tags: { ...islandTags } })
    islands.push(id)
  }
  g = deleteOrphanNodes(g, w.nodes.filter((n) => !used.has(n)))
  const warnings = islands.length ? [`${islands.length} loop(s) kept as island(s): ${islands.map((i) => `w${i}`).join(', ')}`] : []
  return { graph: g, warnings, select: wayId, islands, dropped: r.dropped }
}

/** Cut the loops out of a way (where it crosses itself); loops holding land become islands. */
export function removeWayLoops(g: Graph, wayId: number): OpResult {
  const r = untangleWay(g, wayId)
  if (r.graph === g) throw new OpError('the way does not cross itself')
  return r
}

/**
 * Cut a way at two of its nodes: the part between them becomes its own way (closed way: two
 * ways). Every part keeps the tags and relations.
 */
export function splitAtTwo(g: Graph, wayId: number, a: number, b: number): OpResult {
  const w = g.mustWay(wayId)
  if (isClosed(w)) return splitRing(g, wayId, a, b)
  let ia = w.nodes.indexOf(a)
  let ib = w.nodes.indexOf(b)
  if (ia < 0 || ib < 0 || ia === ib) throw new OpError('pick two different nodes of the way')
  if (ia > ib) [ia, ib] = [ib, ia]
  const last = w.nodes.length - 1
  if (ia === 0 && ib === last) throw new OpError('those are the two ends: nothing to cut')
  // cut at the later node first so the earlier one is still in this way
  if (ib < last) g = split(g, wayId, w.nodes[ib]).graph
  if (ia > 0) g = split(g, wayId, w.nodes[ia]).graph
  // the part between them is the way that starts at node a
  const mid = g.parentWays(w.nodes[ia]).find((x) => x.nodes[0] === w.nodes[ia] && x.nodes.includes(w.nodes[ib]))
  return { graph: g, warnings: [], select: mid?.id ?? wayId }
}

/** Remove the nodes between two nodes of a way: that part becomes a straight segment. */
export function straightenPart(g: Graph, wayId: number, a: number, b: number): OpResult {
  const w = g.mustWay(wayId)
  const ia = w.nodes.indexOf(a)
  const ib = w.nodes.indexOf(b)
  if (ia < 0 || ib < 0 || ia === ib) throw new OpError('pick two different nodes of the way')
  const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
  if (hi - lo < 2) throw new OpError('no node between them')
  const removed = w.nodes.slice(lo + 1, hi)
  const nodes = [...w.nodes.slice(0, lo + 1), ...w.nodes.slice(hi)]
  g = g.put({ ...w, nodes })
  g = deleteOrphanNodes(g, removed.filter((n) => !nodes.includes(n)))
  return { graph: g, warnings: [], select: wayId }
}

/**
 * Delete key on a way. A way that is in relations (a boundary) is never deleted, so the
 * boundary ring stays closed: a coastline only loses natural=coastline and stays as the
 * boundary line; any other way is refused.
 */
export function deleteCoastline(g: Graph, wayId: number): OpResult {
  const w = g.mustWay(wayId)
  const rels = g.parentRelations(wayId)
  if (!rels.length) return deleteWay(g, wayId)
  const list = rels.map((r) => `r${r.id}`).join(', ')
  if (w.tags.natural !== 'coastline')
    throw new OpError(`way ${wayId} is in ${list}: deleting it opens the boundary. Use Replace, or cut its relations (Ctrl+X) to another way first`)
  const tags = { ...w.tags }
  delete tags.natural
  return { graph: g.put({ ...w, tags }), warnings: [`w${wayId} is in ${list}: kept as boundary line, only natural=coastline removed`], select: wayId }
}

/**
 * Split a coastline that is also a boundary line into two ways: the old way stays the boundary
 * (same nodes and relations, natural=coastline removed) and a new coastline way gets its own copy
 * of the middle nodes, so moving or aligning the coast does not move the boundary.
 * The end nodes stay shared, so the coastline chain stays joined.
 */
export function detachCoastline(g: Graph, wayId: number, keepCoastEnds = false, keepNodes: number[] = []): OpResult & { newId: number } {
  const w = g.mustWay(wayId)
  if (w.tags.natural !== 'coastline') throw new OpError('the way is not a coastline')
  // every node is copied, the ends too: the new coastline shares nothing with the boundary,
  // so it can be moved and joined to other coastlines freely. With keepCoastEnds, an end where
  // another coastline goes on stays shared, so the coast stays connected there
  const closed = w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1]
  // keepNodes: ends that stay shared (the far end when you separate near one end)
  const keep = new Set<number>(closed ? [] : keepNodes.filter((n) => n === w.nodes[0] || n === w.nodes[w.nodes.length - 1]))
  if (keepCoastEnds && !closed)
    for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]])
      if (g.parentWays(n).some((o) => o.id !== wayId && o.tags.natural === 'coastline')) keep.add(n)
  const copy = new Map<number, number>()
  const nodes = w.nodes.map((id) => {
    if (keep.has(id)) return id
    let c = copy.get(id)
    if (c === undefined) {
      const n = g.mustNode(id)
      const [nid, g2] = g.newId()
      g = g2.put({ type: 'node', id: nid, version: 0, lon: n.lon, lat: n.lat, tags: {} })
      copy.set(id, nid)
      c = nid
    }
    return c
  })
  const tags: Tags = { natural: 'coastline' }
  for (const k of ['source', 'source:date', 'start_date', 'end_date']) if (w.tags[k]) tags[k] = w.tags[k]
  const [newId, g2] = g.newId()
  const old = { ...w.tags }
  delete old.natural
  g = g2.put({ type: 'way', id: newId, version: 0, nodes, tags }, { ...w, tags: old })
  return { graph: g, warnings: [keep.size === 2 ? `w${wayId} stays the boundary, w${newId} is the new coastline (its ends stay connected)` : `w${wayId} stays the boundary, w${newId} is the new coastline with its own nodes: join its loose end(s) to the coastline`], select: newId, newId }
}

/** Delete a way, remove it from its relations and delete its unused nodes. */
export function deleteWay(g: Graph, wayId: number): OpResult {
  const w = g.mustWay(wayId)
  const warnings: string[] = []
  for (const rel of g.parentRelations(wayId)) {
    const members = rel.members.filter((m) => !wayMember(m, wayId))
    if (!members.length) throw new OpError(`relation ${rel.id} would have no members`)
    g = g.put({ ...rel, members })
    warnings.push(`way ${wayId} was removed from relation ${rel.id}`)
  }
  g = g.remove('way', wayId)
  g = deleteOrphanNodes(g, w.nodes)
  return { graph: g, warnings }
}

export function setTags(g: Graph, wayId: number, tags: Tags): OpResult {
  const w = g.mustWay(wayId)
  const clean: Tags = {}
  for (const [k, v] of Object.entries(tags)) if (k.trim() && v.trim()) clean[k.trim()] = v.trim()
  return { graph: g.put({ ...w, tags: clean }), warnings: [], select: wayId }
}

/** Change the tags of several ways at once: `set` on all of them, `remove` from all of them. Other tags stay. */
export function changeTags(g: Graph, wayIds: number[], set: Tags, remove: string[] = []): OpResult {
  let out = g
  for (const id of wayIds) {
    const w = out.mustWay(id)
    const tags: Tags = { ...w.tags }
    for (const k of remove) delete tags[k]
    for (const [k, v] of Object.entries(set)) if (k.trim() && v.trim()) tags[k.trim()] = v.trim()
    if (JSON.stringify(tags) !== JSON.stringify(w.tags)) out = out.put({ ...w, tags })
  }
  return { graph: out, warnings: [] }
}

/**
 * Rename a key on several ways: each way that has `from` gets `to` with its own value, in the same
 * place. A way that already has `to` keeps the value of `from`.
 */
export function renameTagKey(g: Graph, wayIds: number[], from: string, to: string): OpResult {
  const key = to.trim()
  let out = g
  if (!key || key === from) return { graph: out, warnings: [] }
  for (const id of wayIds) {
    const w = out.mustWay(id)
    if (!(from in w.tags)) continue
    const tags: Tags = {}
    for (const [k, v] of Object.entries(w.tags)) {
      if (k === from) tags[key] = v
      else if (k !== key) tags[k] = v
    }
    out = out.put({ ...w, tags })
  }
  return { graph: out, warnings: [] }
}

export interface Membership {
  relId: number
  role: string
}

export function memberships(g: Graph, wayId: number): Membership[] {
  return g.parentRelations(wayId).flatMap((r) =>
    r.members.filter((m) => wayMember(m, wayId)).map((m) => ({ relId: r.id, role: m.role })),
  )
}

/**
 * Add a way to relations, with the copied role. It goes right after a member that
 * shares a node with it, so the ring stays in order, or at the end.
 */
export function pasteMemberships(g: Graph, wayId: number, ms: Membership[]): OpResult {
  const w = g.mustWay(wayId)
  const ends = new Set([first(w), last(w)])
  const warnings: string[] = []
  let added = 0
  for (const { relId, role } of ms) {
    const rel = g.relation(relId)
    if (!rel) {
      warnings.push(`relation ${relId} is not loaded, skipped`)
      continue
    }
    if (rel.members.some((m) => wayMember(m, wayId) && m.role === role)) continue
    const at = rel.members.findIndex((m) => {
      const o = m.type === 'way' ? g.way(m.ref) : undefined
      return o && (ends.has(first(o)) || ends.has(last(o)))
    })
    const members = [...rel.members]
    members.splice(at >= 0 ? at + 1 : members.length, 0, { type: 'way', ref: wayId, role })
    g = g.put({ ...rel, members })
    added++
  }
  if (!added && !warnings.length) throw new OpError('the way is already in these relations')
  return { graph: g, warnings, select: wayId }
}

/** Merge copied tags into a way. Copied values win. */
export function pasteTags(g: Graph, wayId: number, tags: Tags): OpResult {
  const w = g.mustWay(wayId)
  return { graph: g.put({ ...w, tags: { ...w.tags, ...tags } }), warnings: [], select: wayId }
}

/**
 * Add a node at the start or end of an open way (iD "Continue").
 * `to` is a new position, or an existing node to connect to.
 */
export function continueWay(
  g: Graph,
  wayId: number,
  atEnd: boolean,
  to: { lon: number; lat: number } | { nodeId: number },
): OpResult & { nodeId: number } {
  const w = g.mustWay(wayId)
  if (isClosed(w)) throw new OpError('the way is closed')
  let nodeId: number
  if ('nodeId' in to) {
    g.mustNode(to.nodeId)
    if (to.nodeId === (atEnd ? last(w) : first(w))) throw new OpError('that is already the end of the way')
    nodeId = to.nodeId
  } else {
    const [id, g2] = g.newId()
    g = g2.put({ type: 'node', id, version: 0, lon: to.lon, lat: to.lat, tags: {} })
    nodeId = id
  }
  const nodes = atEnd ? [...w.nodes, nodeId] : [nodeId, ...w.nodes]
  return { graph: g.put({ ...w, nodes }), warnings: [], select: wayId, nodeId }
}

/**
 * Merge node `drop` into node `keep`: every loaded way and relation that uses `drop`
 * now uses `keep`, and `drop` is deleted. Used when a dragged node snaps onto another.
 */
export function mergeNodes(g: Graph, keep: number, drop: number): OpResult {
  if (keep === drop) throw new OpError('same node')
  const k = g.mustNode(keep)
  const d = g.mustNode(drop)
  const kTags = Object.keys(k.tags).length > 0
  const dTags = Object.keys(d.tags).length > 0
  // the node with tags survives (like iD), placed where `keep` is
  if (dTags && !kTags) {
    g = g.put({ ...d, lon: k.lon, lat: k.lat })
    return mergeNodes(g, drop, keep)
  }
  if (dTags && kTags) {
    const conflicts = Object.keys(d.tags).filter((t) => t in k.tags && k.tags[t] !== d.tags[t])
    if (conflicts.length)
      throw new OpError(`nodes ${keep} and ${drop} have different ${conflicts.join(', ')}: merge them in the OHM editor`)
    g = g.put({ ...k, tags: { ...d.tags, ...k.tags } })
  }
  for (const w of g.parentWays(drop)) {
    let nodes = w.nodes.map((n) => (n === drop ? keep : n))
    // no node twice in a row (a zero length segment)
    nodes = nodes.filter((n, i) => i === 0 || n !== nodes[i - 1])
    if (nodes.length < 2) throw new OpError(`way ${w.id} would have fewer than 2 nodes`)
    g = g.put({ ...w, nodes })
  }
  for (const r of g.relations())
    if (r.members.some((m) => m.type === 'node' && m.ref === drop))
      g = g.put({ ...r, members: r.members.map((m) => (m.type === 'node' && m.ref === drop ? { ...m, ref: keep } : m)) })
  return { graph: g.remove('node', drop), warnings: [] }
}

/** Move some tags from one way to another: set on `to` (the moved value wins), removed from `from`. */
export function moveTags(g: Graph, fromId: number, toId: number, keys: string[]): OpResult {
  const from = g.mustWay(fromId)
  const to = g.mustWay(toId)
  if (!keys.length) throw new OpError('pick at least one tag')
  const moved: Tags = {}
  const left: Tags = { ...from.tags }
  for (const k of keys) {
    if (!(k in from.tags)) continue
    moved[k] = from.tags[k]
    delete left[k]
  }
  return {
    graph: g.put({ ...to, tags: { ...to.tags, ...moved } }, { ...from, tags: left }),
    warnings: [],
    select: toId,
  }
}

export type DrawPoint = { id: number } | { lon: number; lat: number }

/**
 * Replace the part of a way between two of its nodes by a new path (JOSM-like "follow").
 * Points with an id reuse that node (shared with other ways), the others become new nodes.
 * Old middle nodes that nothing else uses are deleted.
 */
export function redrawSection(g: Graph, wayId: number, fromNode: number, toNode: number, path: DrawPoint[]): OpResult {
  const w = g.mustWay(wayId)
  const a = w.nodes.indexOf(fromNode)
  const b = w.nodes.indexOf(toNode)
  if (a < 0 || b < 0) throw new OpError('start and end must be nodes of the way')
  if (a === b) throw new OpError('end on another node of the way')
  const mid: number[] = []
  for (const p of path) {
    if ('id' in p) {
      if (p.id === fromNode || p.id === toNode) continue
      g.mustNode(p.id)
      mid.push(p.id)
    } else {
      const [id, g2] = g.newId()
      g = g2.put({ type: 'node', id, version: 0, lon: p.lon, lat: p.lat, tags: {} })
      mid.push(id)
    }
  }
  const [lo, hi] = a < b ? [a, b] : [b, a]
  const ordered = a < b ? mid : [...mid].reverse()
  const removed = w.nodes.slice(lo + 1, hi)
  const nodes = [...w.nodes.slice(0, lo + 1), ...ordered, ...w.nodes.slice(hi)].filter(
    (n, i, arr) => i === 0 || n !== arr[i - 1],
  )
  if (nodes.length < 2) throw new OpError('the way would have fewer than 2 nodes')
  g = g.put({ ...w, nodes })
  g = deleteOrphanNodes(g, removed.filter((n) => !nodes.includes(n)))
  return { graph: g, warnings: [], select: wayId }
}

/**
 * Nodes of way `viaId` strictly between nodes `x` and `y`, along the shorter side
 * (both directions on a closed way). Empty when they are not both on the way.
 */
export function nodesBetween(g: Graph, viaId: number, x: number, y: number): number[] {
  const v = g.way(viaId)
  if (!v) return []
  const closed = v.nodes.length > 3 && v.nodes[0] === v.nodes[v.nodes.length - 1]
  const ring = closed ? v.nodes.slice(0, -1) : v.nodes
  const i = ring.indexOf(x)
  const j = ring.indexOf(y)
  if (i < 0 || j < 0 || i === j) return []
  const forward = i < j ? ring.slice(i + 1, j) : [...ring.slice(j + 1, i)].reverse()
  if (!closed) return forward
  const n = ring.length
  const other: number[] = []
  for (let k = (i - 1 + n) % n; k !== j; k = (k - 1 + n) % n) other.push(ring[k])
  return forward.length <= other.length ? forward : other
}

/**
 * Merge many nodes into one. The survivor is a node with tags if there is one (kept in place),
 * else the first node, moved to the average position. Ways that would lose too many nodes stop it.
 */
export function mergeManyNodes(g: Graph, ids: number[]): OpResult & { survivor: number } {
  const nodes = [...new Set(ids)].map((id) => g.mustNode(id))
  if (nodes.length < 2) throw new OpError('pick at least two nodes')
  const tagged = nodes.filter((n) => Object.keys(n.tags).length)
  const survivor = tagged[0] ?? nodes[0]
  if (!tagged.length) {
    const lon = nodes.reduce((s, n) => s + n.lon, 0) / nodes.length
    const lat = nodes.reduce((s, n) => s + n.lat, 0) / nodes.length
    g = g.put({ ...survivor, lon, lat })
  }
  for (const n of nodes) if (n.id !== survivor.id) g = mergeNodes(g, survivor.id, n.id).graph
  return { graph: g, warnings: [], survivor: survivor.id }
}

/**
 * Join several ways that form one line (end to end, any direction). The result follows the
 * direction of `refId` (for example the correct coastline); ways that point the other way are
 * reversed. Keeps the oldest way, moves the relations of the others to it.
 */
export function joinMany(g: Graph, ids: number[], refId?: number, resolvedTags: Tags = {}): OpResult {
  const ways = [...new Set(ids)].map((id) => g.mustWay(id))
  if (ways.length < 2) throw new OpError('pick at least two ways')
  if (ways.some(isClosed)) throw new OpError('closed ways can not be joined')
  // ends -> ways
  const at = new Map<number, OsmWay[]>()
  for (const w of ways) for (const n of [first(w), last(w)]) at.set(n, [...(at.get(n) ?? []), w])
  for (const [n, list] of at) if (list.length > 2) throw new OpError(`${list.length} ways meet at node ${n}: join them two at a time`)
  // walk the chain from a way with a free end
  const start = ways.find((w) => at.get(first(w))!.length === 1 || at.get(last(w))!.length === 1) ?? ways[0]
  let nodes = at.get(first(start))!.length === 1 ? [...start.nodes] : [...start.nodes].reverse()
  const used = new Set([start.id])
  while (used.size < ways.length) {
    const end = nodes[nodes.length - 1]
    const next = (at.get(end) ?? []).find((w) => !used.has(w.id))
    if (!next) throw new OpError('the ways do not form one line: select ways that touch end to end')
    used.add(next.id)
    const part = first(next) === end ? next.nodes : [...next.nodes].reverse()
    nodes = [...nodes, ...part.slice(1)]
  }
  // follow the direction of the reference way
  const ref = ways.find((w) => w.id === refId)
  if (ref) {
    const i = nodes.indexOf(ref.nodes[0])
    const j = nodes.indexOf(ref.nodes[1])
    if (i >= 0 && j >= 0 && j < i) nodes = nodes.reverse()
  }
  const older = (x: number, y: number) => (x > 0 && (y < 0 || x < y) ? x : y)
  const keepId = ways.map((w) => w.id).reduce(older)
  const keep = ways.find((w) => w.id === keepId)!
  let tags: Tags = { ...keep.tags }
  for (const w of ways) if (w.id !== keepId) tags = mergeTags(tags, w.tags, resolvedTags)
  g = g.put({ ...keep, nodes, tags })
  for (const w of ways) {
    if (w.id === keepId) continue
    g = moveMemberships(g, w.id, keepId)
    g = g.remove('way', w.id)
  }
  const warnings = ref ? [] : ['no reference way: the direction of the first way was kept']
  return { graph: g, warnings, select: keepId }
}

/**
 * Split a shared node (iD "Disconnect"). With `wayId`, only that way gets its own new node
 * at the same place; without it, every way but the first gets its own. The original node keeps
 * its tags and its relation memberships. Returns the new node of `wayId` (if given).
 */
export function disconnectNode(g: Graph, nodeId: number, wayId?: number): OpResult & { newNode?: number } {
  const n = g.mustNode(nodeId)
  const ways = g.parentWays(nodeId)
  if (ways.length < 2) throw new OpError('this node is used by only one way')
  const targets = wayId !== undefined ? ways.filter((w) => w.id === wayId) : ways.slice(1)
  if (!targets.length) throw new OpError(`way ${wayId} does not use node ${nodeId}`)
  let newNode: number | undefined
  for (const w of targets) {
    const [id, g2] = g.newId()
    g = g2.put({ type: 'node', id, version: 0, lon: n.lon, lat: n.lat, tags: {} }, { ...w, nodes: w.nodes.map((x) => (x === nodeId ? id : x)) })
    if (w.id === wayId) newNode = id
  }
  return { graph: g, warnings: [], select: wayId ?? ways[0].id, newNode }
}

/**
 * Remove the nodes that add little to the shape (Douglas-Peucker, `tolM` metres).
 * Kept: the ends, tagged nodes, nodes shared with other ways and node members of relations.
 * Same way, tags and relations; loops made by the cut are removed after.
 */
export function simplifyWay(g: Graph, wayId: number, tolM: number): OpResult {
  const w = g.mustWay(wayId)
  const closed = isClosed(w)
  const inRel = new Set<number>()
  for (const r of g.relations()) for (const m of r.members) if (m.type === 'node') inRel.add(m.ref)
  const anchor = (id: number, i: number) =>
    i === 0 ||
    i === w.nodes.length - 1 ||
    Object.keys(g.mustNode(id).tags).length > 0 ||
    g.parentWays(id).length > 1 ||
    inRel.has(id) ||
    // the way passes this node twice
    w.nodes.indexOf(id) !== w.nodes.lastIndexOf(id)
  const lat0 = (g.mustNode(w.nodes[0]).lat * Math.PI) / 180
  const xy = (id: number): Pt => {
    const n = g.mustNode(id)
    return [n.lon * 111320 * Math.cos(lat0), n.lat * 110540]
  }
  const cuts = w.nodes.map((id, i) => (anchor(id, i) ? i : -1)).filter((i) => i >= 0)
  // a closed ring with only its start as anchor: also keep the farthest node, so each half is a line
  if (closed && cuts.length === 2) {
    const p0 = xy(w.nodes[0])
    let far = 1
    let best = -1
    for (let i = 1; i < w.nodes.length - 1; i++) {
      const p = xy(w.nodes[i])
      const d = (p[0] - p0[0]) ** 2 + (p[1] - p0[1]) ** 2
      if (d > best) [best, far] = [d, i]
    }
    cuts.splice(1, 0, far)
  }
  const keep = new Set<number>(cuts)
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k]
    const b = cuts[k + 1]
    if (b - a < 2) continue
    const idx = w.nodes.slice(a, b + 1).map((_, j) => a + j)
    const pts = idx.map((i) => xy(w.nodes[i]))
    // spikes go first (a node where the line turns back), then the zigzags
    const kept = new Set(simplify(despike(pts), tolM))
    pts.forEach((p, j) => kept.has(p) && keep.add(idx[j]))
  }
  const nodes = w.nodes.filter((_, i) => keep.has(i))
  if (closed && nodes.length < 4) throw new OpError('the ring would be too small, zoom in to simplify less')
  if (nodes.length === w.nodes.length) throw new OpError('nothing to simplify at this zoom, zoom out to simplify more')
  const removed = w.nodes.length - nodes.length
  g = g.put({ ...w, nodes })
  g = deleteOrphanNodes(g, w.nodes.filter((n) => !nodes.includes(n)))
  const u = untangleWay(g, wayId)
  return { graph: u.graph, warnings: [`${removed} node(s) removed`, ...u.warnings], select: wayId }
}

/** Chaikin corner cutting on a line, the first and last point stay. */
export function chaikin(pts: Pt[], iterations = 2): Pt[] {
  let out = pts
  for (let it = 0; it < iterations && out.length > 2; it++) {
    const next: Pt[] = [out[0]]
    for (let i = 0; i + 1 < out.length; i++) {
      const [a, b] = [out[i], out[i + 1]]
      if (i > 0) next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
      if (i + 2 < out.length) next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(out[out.length - 1])
    out = next
  }
  return out
}

/**
 * Round the corners of a way (Chaikin, then a light simplify so the node count stays sane).
 * Ends, nodes shared with other ways, tagged nodes and relation nodes stay where they are.
 */
export function smoothWay(g: Graph, wayId: number, tolM: number): OpResult {
  const w = g.mustWay(wayId)
  const closed = isClosed(w)
  const inRel = new Set<number>()
  for (const r of g.relations()) for (const m of r.members) if (m.type === 'node') inRel.add(m.ref)
  const anchor = (id: number, i: number) =>
    i === 0 ||
    i === w.nodes.length - 1 ||
    Object.keys(g.mustNode(id).tags).length > 0 ||
    g.parentWays(id).length > 1 ||
    inRel.has(id) ||
    w.nodes.indexOf(id) !== w.nodes.lastIndexOf(id)
  const lat0 = (g.mustNode(w.nodes[0]).lat * Math.PI) / 180
  const kx = 111320 * Math.cos(lat0)
  const ky = 110540
  const xy = (id: number): Pt => {
    const n = g.mustNode(id)
    return [n.lon * kx, n.lat * ky]
  }
  const cuts = w.nodes.map((id, i) => (anchor(id, i) ? i : -1)).filter((i) => i >= 0)
  // a closed ring with only its start as anchor: also cut at the farthest node
  if (closed && cuts.length === 2) {
    const p0 = xy(w.nodes[0])
    let far = 1
    let best = -1
    for (let i = 1; i < w.nodes.length - 1; i++) {
      const p = xy(w.nodes[i])
      const d = (p[0] - p0[0]) ** 2 + (p[1] - p0[1]) ** 2
      if (d > best) [best, far] = [d, i]
    }
    cuts.splice(1, 0, far)
  }
  const nodes: number[] = [w.nodes[0]]
  let changed = false
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k]
    const b = cuts[k + 1]
    if (b - a < 2) {
      nodes.push(w.nodes[b])
      continue
    }
    const pts = w.nodes.slice(a, b + 1).map(xy)
    const smooth = simplify(chaikin(despike(pts), 3), tolM)
    for (const p of smooth.slice(1, -1)) {
      const [id, g2] = g.newId()
      g = g2.put({ type: 'node', id, version: 0, lon: p[0] / kx, lat: p[1] / ky, tags: {} })
      nodes.push(id)
    }
    nodes.push(w.nodes[b])
    changed = true
  }
  if (!changed) throw new OpError('nothing to smooth: the way has no free nodes between its ends and connections')
  g = g.put({ ...w, nodes })
  g = deleteOrphanNodes(g, w.nodes.filter((n) => !nodes.includes(n)))
  const u = untangleWay(g, wayId)
  return { graph: u.graph, warnings: [`smoothed: ${w.nodes.length} → ${nodes.length} nodes`, ...u.warnings], select: wayId }
}
