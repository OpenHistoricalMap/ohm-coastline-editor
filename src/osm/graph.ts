import { key, type Entity, type EntityType, type OsmNode, type OsmRelation, type OsmWay } from './types'

export interface GraphSnapshot {
  base: Entity[]
  local: [string, Entity | null][]
  nextId: number
}

/**
 * Immutable store. `base` holds what the server has, `local` holds edits
 * (null = deleted). Every edit returns a new Graph and only copies `local`.
 */
export class Graph {
  constructor(
    readonly base: ReadonlyMap<string, Entity> = new Map(),
    readonly local: ReadonlyMap<string, Entity | null> = new Map(),
    private nextId = -1,
  ) {}

  get<T extends Entity>(type: T['type'], id: number): T | undefined {
    const k = key(type, id)
    if (this.local.has(k)) return (this.local.get(k) ?? undefined) as T | undefined
    return this.base.get(k) as T | undefined
  }

  node(id: number) {
    return this.get<OsmNode>('node', id)
  }
  way(id: number) {
    return this.get<OsmWay>('way', id)
  }
  relation(id: number) {
    return this.get<OsmRelation>('relation', id)
  }

  mustNode(id: number): OsmNode {
    const n = this.node(id)
    if (!n) throw new Error(`node ${id} is not loaded`)
    return n
  }
  mustWay(id: number): OsmWay {
    const w = this.way(id)
    if (!w) throw new Error(`way ${id} is not loaded`)
    return w
  }

  *entities(type?: EntityType): Generator<Entity> {
    for (const e of this.local.values()) if (e && (!type || e.type === type)) yield e
    for (const [k, e] of this.base) {
      if (this.local.has(k)) continue
      if (!type || e.type === type) yield e
    }
  }

  ways(): OsmWay[] {
    return [...this.entities('way')] as OsmWay[]
  }
  relations(): OsmRelation[] {
    return [...this.entities('relation')] as OsmRelation[]
  }

  coastlines(): OsmWay[] {
    return this.ways().filter((w) => w.tags.natural === 'coastline')
  }

  /** Ways that are not coastline: boundary ways loaded to look at. */
  otherWays(): OsmWay[] {
    return this.ways().filter((w) => w.tags.natural !== 'coastline')
  }

  /** Relations that have this way as member. */
  parentRelations(wayId: number): OsmRelation[] {
    return this.relations().filter((r) => r.members.some((m) => m.type === 'way' && m.ref === wayId))
  }

  /** Ways that use this node. */
  parentWays(nodeId: number): OsmWay[] {
    return this.ways().filter((w) => w.nodes.includes(nodeId))
  }

  coords(way: OsmWay): [number, number][] {
    return way.nodes.map((id) => {
      const n = this.mustNode(id)
      return [n.lon, n.lat]
    })
  }

  // ---- edits, each returns a new Graph

  put(...es: Entity[]): Graph {
    const local = new Map(this.local)
    for (const e of es) local.set(key(e.type, e.id), e)
    return new Graph(this.base, local, this.nextId)
  }

  remove(type: EntityType, id: number): Graph {
    const local = new Map(this.local)
    const k = key(type, id)
    if (id < 0) local.delete(k)
    else local.set(k, null)
    return new Graph(this.base, local, this.nextId)
  }

  newId(): [number, Graph] {
    return [this.nextId, new Graph(this.base, this.local, this.nextId - 1)]
  }

  /** Add or replace server data. Entities with local edits keep the edit. */
  merge(es: Entity[]): Graph {
    const base = new Map(this.base)
    for (const e of es) {
      const k = key(e.type, e.id)
      const old = base.get(k)
      if (!old || old.version <= e.version) base.set(k, e)
    }
    return new Graph(base, this.local, this.nextId)
  }

  /** Server state after an upload: new base, no local edits. */
  commit(es: Entity[], deleted: string[]): Graph {
    const base = new Map(this.base)
    for (const k of this.local.keys()) base.delete(k)
    for (const k of deleted) base.delete(k)
    for (const e of es) base.set(key(e.type, e.id), e)
    return new Graph(base, new Map(), this.nextId)
  }

  /** Same server data and id counter, other edits. */
  withLocal(local: ReadonlyMap<string, Entity | null>): Graph {
    return new Graph(this.base, local, this.nextId)
  }

  /** This server data with the edits of another graph (undo / redo keep loaded data). */
  withEdits(from: Graph): Graph {
    return new Graph(this.base, from.local, from.nextId)
  }

  /**
   * What is needed to rebuild the edits after a reload: the edits, the server version of every
   * edited entity, and the nodes of edited ways (to draw them and to upload).
   */
  snapshot(): GraphSnapshot {
    const base = new Map<string, Entity>()
    const addBase = (k: string) => {
      const e = this.base.get(k)
      if (e) base.set(k, e)
    }
    for (const [k, e] of this.local) {
      addBase(k)
      if (e?.type === 'way')
        for (const n of e.nodes) {
          const nk = key('node', n)
          if (!this.local.has(nk)) addBase(nk)
        }
    }
    return { base: [...base.values()], local: [...this.local.entries()], nextId: this.nextId }
  }

  static fromSnapshot(s: GraphSnapshot): Graph {
    return new Graph(new Map(s.base.map((e) => [key(e.type, e.id), e])), new Map(s.local), s.nextId)
  }

  hasChanges() {
    return this.local.size > 0
  }

  isModified(type: EntityType, id: number) {
    return this.local.has(key(type, id))
  }

  baseEntity(type: EntityType, id: number) {
    return this.base.get(key(type, id))
  }
}
