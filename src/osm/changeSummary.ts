import type { Entity } from './types'

/** What changed in an edited entity compared with the server version, in short lines. */
export function changeSummary(before: Entity | undefined, after: Entity): string[] {
  if (!before || before.type !== after.type) return []
  const out: string[] = []
  const keys = new Set([...Object.keys(before.tags), ...Object.keys(after.tags)])
  for (const k of keys) {
    const a = before.tags[k]
    const b = after.tags[k]
    if (a === b) continue
    if (a === undefined) out.push(`+ ${k}=${b}`)
    else if (b === undefined) out.push(`− ${k}=${a}`)
    else out.push(`${k}: ${a} → ${b}`)
  }
  if (before.type === 'way' && after.type === 'way') {
    const a = before.nodes
    const b = after.nodes
    const same = a.length === b.length && a.every((n, i) => n === b[i])
    const reversed = !same && a.length === b.length && a.every((n, i) => n === b[b.length - 1 - i])
    if (reversed) out.push('reversed')
    else if (!same) out.push(a.length === b.length ? 'nodes changed' : `nodes ${a.length} → ${b.length}`)
  }
  if (before.type === 'node' && after.type === 'node' && (before.lon !== after.lon || before.lat !== after.lat)) out.push('moved')
  if (before.type === 'relation' && after.type === 'relation') {
    const a = before.members.map((m) => `${m.type}${m.ref}:${m.role}`).join(',')
    const b = after.members.map((m) => `${m.type}${m.ref}:${m.role}`).join(',')
    if (a !== b) out.push(before.members.length === after.members.length ? 'members changed' : `members ${before.members.length} → ${after.members.length}`)
  }
  return out
}
