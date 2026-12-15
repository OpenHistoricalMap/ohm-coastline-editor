// Test helpers to build small graphs.
import { Graph } from './graph'
import type { Entity, Member, Tags } from './types'

export const M = 1 / 111_320 // about 1 m in degrees at the equator

export class Builder {
  es: Entity[] = []
  private nid = 1000

  node(lon: number, lat: number, tags: Tags = {}): number {
    const id = ++this.nid
    this.es.push({ type: 'node', id, version: 1, lon, lat, tags })
    return id
  }

  way(id: number, nodes: number[], tags: Tags = {}): number {
    this.es.push({ type: 'way', id, version: 2, nodes, tags: { natural: 'coastline', ...tags } })
    return id
  }

  rel(id: number, members: [number, string][] | Member[], tags: Tags = { type: 'boundary', boundary: 'administrative' }) {
    const ms: Member[] = members.map((m) => (Array.isArray(m) ? { type: 'way', ref: m[0], role: m[1] } : m))
    this.es.push({ type: 'relation', id, version: 5, members: ms, tags })
    return id
  }

  line(lon: number, lat: number, n: number, step = 0.001): number[] {
    return Array.from({ length: n }, (_, i) => this.node(lon + i * step, lat))
  }

  graph(): Graph {
    return new Graph().merge(this.es)
  }
}
