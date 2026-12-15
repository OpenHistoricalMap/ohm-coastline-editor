// What happens at one node: the coastline ways that meet there, with their dates, and which of
// them clash (two ways that both arrive, or both leave, at the same time).
import type { Graph } from './graph'
import type { Issue, OsmWay } from './types'
import { cleanDates } from './validate'

export type NodeRole = 'arrives' | 'leaves' | 'passes' | 'ring'

export interface NodeWayRow {
  way: OsmWay
  role: NodeRole
  start: number | null
  end: number | null
  /** the dates as written in the tags ('' when there is none) */
  startDate: string
  endDate: string
  badDate: boolean
  clash: boolean
}

export interface NodeReport {
  issues: Issue[]
  rows: NodeWayRow[]
  /** the role of the ways that clash, if any */
  clashRole: 'arrives' | 'leaves' | null
}

export function nodeReport(g: Graph, issues: Issue[], nodeId: number): NodeReport {
  const rows: NodeWayRow[] = g
    .parentWays(nodeId)
    .filter((w) => w.tags.natural === 'coastline')
    .map((w) => {
      const i = w.nodes.indexOf(nodeId)
      const closed = w.nodes[0] === w.nodes[w.nodes.length - 1]
      const role: NodeRole = closed && i === 0 ? 'ring' : i === 0 ? 'leaves' : i === w.nodes.length - 1 ? 'arrives' : 'passes'
      const d = cleanDates(w)
      const s = w.tags.start_date ?? ''
      const e = w.tags.end_date ?? ''
      return { way: w, role, start: d.start, end: d.end, startDate: s, endDate: e, badDate: !!d.problem, clash: false }
    })
  // same role and shared time: end_date is the first day it is gone, so 1956 / 1956 do not clash
  const overlaps = (a: NodeWayRow, b: NodeWayRow) =>
    (a.start ?? -Infinity) < (b.end ?? Infinity) && (b.start ?? -Infinity) < (a.end ?? Infinity)
  let clashRole: NodeReport['clashRole'] = null
  for (const a of rows)
    for (const b of rows)
      if (a !== b && a.role === b.role && (a.role === 'arrives' || a.role === 'leaves') && overlaps(a, b)) {
        a.clash = true
        clashRole = a.role
      }
  return { issues: issues.filter((i) => i.nodeIds.includes(nodeId)), rows, clashRole }
}
