// The changeset comment: written from what you changed, always with the project hashtag.
import type { Graph } from './graph'
import type { Changes } from './osmchange'
import type { Entity } from './types'

export const HASHTAG = '#osmcoastlines'

/** Ready comments to pick in the upload panel. */
export const COMMENT_PRESETS = [
  'Fix coastline gaps',
  'Add start_date / end_date to coastlines',
  'Remove duplicate coastlines',
  'Fix coastline direction',
  'Map historic coastline changes',
]

/** The comment with the hashtag at the end, once. */
export function withHashtag(comment: string): string {
  const c = comment.trim()
  return c.toLowerCase().includes(HASHTAG) ? c : `${c} ${HASHTAG}`.trim()
}

const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What fixing each issue type means, for the comment. */
const ISSUE_TEXT: Record<string, (n: number) => string> = {
  gap: (n) => `close ${s(n, 'gap')}`,
  pipeline_fix: (n) => `close ${s(n, 'gap')} found by osmcoastline`,
  reversed_neighbour: (n) => `reverse ${s(n, 'coastline way')}`,
  duplicate: (n) => `remove ${s(n, 'duplicate coastline')}`,
  overlap: (n) => `fix ${s(n, 'overlapping coastline')}`,
  self_intersection: (n) => `fix ${s(n, 'self intersection')}`,
  clockwise_ring: (n) => `fix the direction of ${s(n, 'island')}`,
  dangling_end: (n) => `join ${s(n, 'loose end')}`,
  tiny_way: (n) => `clean ${s(n, 'tiny way')}`,
  bad_date: (n) => `fix ${s(n, 'date')}`,
  bubble_open: (n) => `join ${s(n, 'dated coast')}`,
  bubble_crossing: (n) => `fix ${s(n, 'crossing of old and new coast', 'crossings of old and new coast')}`,
  variant_open: (n) => `fix ${s(n, 'coastline version')}`,
}

const isCoast = (e: Entity | undefined) => e?.type === 'way' && e.tags.natural === 'coastline'
const dateKey = (e: Entity) => `${e.tags.start_date ?? ''}|${e.tags.end_date ?? ''}`

/**
 * A comment from the changes: the issues it fixes (from their ids, "type:ways[:nodes]"), the dates it
 * adds, the coastlines it draws. "Fix coastlines" when there is nothing more to say.
 */
export function autoComment(g: Graph, changes: Changes, fixedIssueIds: string[]): string {
  const parts: string[] = []
  const byType = new Map<string, number>()
  for (const id of fixedIssueIds) {
    const t = id.split(':')[0]
    byType.set(t, (byType.get(t) ?? 0) + 1)
  }
  for (const [t, n] of [...byType].sort((a, b) => b[1] - a[1])) parts.push(ISSUE_TEXT[t]?.(n) ?? `fix ${s(n, `${t} issue`)}`)

  const dated = changes.modify.filter((e) => {
    const old = g.baseEntity(e.type, e.id)
    return isCoast(e) && old && dateKey(old as Entity) !== dateKey(e)
  }).length
  if (dated) parts.push(`add dates to ${s(dated, 'coastline way')}`)
  const drawn = changes.create.filter(isCoast).length
  if (drawn) parts.push(`draw ${s(drawn, 'coastline way')}`)
  if (!byType.has('duplicate')) {
    const deleted = changes.delete.filter((e) => e.type === 'way').length
    if (deleted) parts.push(`delete ${s(deleted, 'way')}`)
  }
  if (!parts.length) return 'Fix coastlines'
  const text = parts.slice(0, 4).join(', ')
  return text[0].toUpperCase() + text.slice(1)
}
