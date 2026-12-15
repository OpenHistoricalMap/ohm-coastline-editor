export type Tags = Record<string, string>

/** Who last edited an entity on the server, and when (from the API or Overpass `out meta`). */
export interface Meta {
  user?: string
  timestamp?: string
  changeset?: number
}

export interface OsmNode {
  meta?: Meta
  type: 'node'
  id: number
  version: number // 0 for new
  lon: number
  lat: number
  tags: Tags
}

export interface OsmWay {
  meta?: Meta
  type: 'way'
  id: number
  version: number
  nodes: number[]
  tags: Tags
}

export interface Member {
  type: 'node' | 'way' | 'relation'
  ref: number
  role: string
}

export interface OsmRelation {
  meta?: Meta
  type: 'relation'
  id: number
  version: number
  members: Member[]
  tags: Tags
}

export type Entity = OsmNode | OsmWay | OsmRelation
export type EntityType = Entity['type']

export const key = (type: EntityType, id: number) => `${type[0]}${id}`

export interface Issue {
  issueId: string
  type: IssueType
  priority: number
  wayIds: number[]
  nodeIds: number[]
  lon: number
  lat: number
  distanceM: number
  areaKm2: number
  hasDates: boolean
  message: string
  source: 'live' | 'pipeline'
}

export type IssueType =
  | 'gap'
  | 'spike'
  | 'dangling_end'
  | 'reversed_neighbour'
  | 'duplicate'
  | 'overlap'
  | 'overlap_dated'
  | 'variant_overlap'
  | 'variant_open'
  | 'bad_date'
  | 'bubble_open'
  | 'bubble_crossing'
  | 'clockwise_ring'
  | 'self_intersection'
  | 'tiny_way'
  | 'pipeline_fix'
