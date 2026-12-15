import type { Graph } from './graph'
import type { Entity, EntityType, Tags } from './types'

export interface Changes {
  create: Entity[]
  modify: Entity[]
  delete: Entity[]
}

const ORDER: EntityType[] = ['node', 'way', 'relation']

export function diff(g: Graph): Changes {
  const out: Changes = { create: [], modify: [], delete: [] }
  for (const [k, e] of g.local) {
    if (e === null) {
      const b = g.base.get(k)
      if (b) out.delete.push(b)
    } else if (e.id < 0) out.create.push(e)
    else out.modify.push(e)
  }
  const by = (order: EntityType[]) => (a: Entity, b: Entity) => order.indexOf(a.type) - order.indexOf(b.type) || a.id - b.id
  out.create.sort(by(ORDER))
  out.modify.sort(by(ORDER))
  out.delete.sort(by([...ORDER].reverse()))
  return out
}

export const changeCount = (c: Changes) => c.create.length + c.modify.length + c.delete.length

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;')

const tagsXml = (t: Tags) =>
  Object.entries(t)
    .map(([k, v]) => `<tag k="${esc(k)}" v="${esc(String(v))}"/>`)
    .join('')

export function entityXml(e: Entity, changeset: number, withBody = true): string {
  const head = `id="${e.id}" version="${e.version}" changeset="${changeset}"`
  if (e.type === 'node') {
    const attrs = `${head} lat="${e.lat.toFixed(7)}" lon="${e.lon.toFixed(7)}"`
    return withBody ? `<node ${attrs}>${tagsXml(e.tags)}</node>` : `<node ${attrs}/>`
  }
  if (!withBody) return `<${e.type} ${head}/>`
  if (e.type === 'way') return `<way ${head}>${e.nodes.map((n) => `<nd ref="${n}"/>`).join('')}${tagsXml(e.tags)}</way>`
  return `<relation ${head}>${e.members
    .map((m) => `<member type="${m.type}" ref="${m.ref}" role="${esc(m.role)}"/>`)
    .join('')}${tagsXml(e.tags)}</relation>`
}

export function osmChangeXml(c: Changes, changeset: number, generator: string): string {
  const block = (name: string, es: Entity[], body = true, attrs = '') =>
    es.length ? `<${name}${attrs}>${es.map((e) => entityXml(e, changeset, body)).join('')}</${name}>` : ''
  // Ways and relations we do not load (e.g. land boundaries) may still use a node,
  // so node deletes are skipped by the server when the node is in use.
  const nodes = c.delete.filter((e) => e.type === 'node')
  const others = c.delete.filter((e) => e.type !== 'node')
  return (
    `<osmChange version="0.6" generator="${esc(generator)}">` +
    block('create', c.create) +
    block('modify', c.modify) +
    block('delete', others, false) +
    block('delete', nodes, false, ' if-unused="true"') +
    '</osmChange>'
  )
}

export function changesetXml(tags: Tags): string {
  const clean: Tags = {}
  for (const [k, v] of Object.entries(tags)) if (typeof v === 'string' && v.trim()) clean[k] = v.trim()
  return `<osm><changeset>${tagsXml(clean)}</changeset></osm>`
}

export interface DiffResultItem {
  type: EntityType
  oldId: number
  newId: number | null
  newVersion: number | null
}

export function parseDiffResult(xml: string): DiffResultItem[] {
  const out: DiffResultItem[] = []
  const re = /<(node|way|relation)\s+([^>]*?)\/?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const attr = (n: string) => new RegExp(`${n}="(-?\\d+)"`).exec(m![2])?.[1]
    const oldId = attr('old_id')
    if (!oldId) continue
    const newId = attr('new_id')
    const nv = attr('new_version')
    out.push({ type: m[1] as EntityType, oldId: Number(oldId), newId: newId ? Number(newId) : null, newVersion: nv ? Number(nv) : null })
  }
  return out
}

/** Checks before upload. Returns blocking problems. */
export function preflight(g: Graph): string[] {
  const problems: string[] = []
  const c = diff(g)
  for (const e of [...c.modify, ...c.delete])
    if (e.version < 1) problems.push(`${e.type} ${e.id} has no known version, reload the area and edit again`)
  for (const e of [...c.create, ...c.modify]) {
    if (e.type === 'way') {
      if (e.nodes.length < 2) problems.push(`way ${e.id} has fewer than 2 nodes`)
      for (const n of e.nodes) if (!g.node(n)) problems.push(`way ${e.id} uses node ${n} that is deleted or not loaded`)
    }
    if (e.type === 'relation')
      for (const m of e.members)
        if (!g.get(m.type, m.ref) && g.base.has(`${m.type[0]}${m.ref}`))
          problems.push(`relation ${e.id} points to deleted ${m.type} ${m.ref}`)
  }
  for (const e of c.delete) {
    if (e.type === 'node' && g.ways().some((w) => w.nodes.includes(e.id)))
      problems.push(`node ${e.id} is deleted but a way still uses it`)
    if (e.type === 'way') {
      const users = g.relations().filter((r) => r.members.some((m) => m.type === 'way' && m.ref === e.id))
      if (users.length)
        problems.push(
          `way ${e.id} is deleted but relation ${users.map((r) => r.id).join(', ')} still uses it: revert the way, then delete it again (its relations now load) or replace it first`,
        )
    }
  }
  return problems
}

/** The loaded data with the edits as a JOSM .osm file: changed entities carry action="modify" or action="delete". */
export function osmXml(g: Graph, generator: string): string {
  const one = (e: Entity, action = '') => {
    let xml = entityXml(e, 0).replace(' changeset="0"', '')
    if (e.id < 0) xml = xml.replace(/ version="\d+"/, '')
    const meta = e.meta?.user || e.meta?.timestamp ? `${e.meta.user ? ` user="${esc(e.meta.user)}"` : ''}${e.meta.timestamp ? ` timestamp="${esc(e.meta.timestamp)}"` : ''}` : ''
    return xml.replace(/^<(\w+) /, `<$1${action ? ` action="${action}"` : ''}${meta} `)
  }
  const out: string[] = []
  for (const t of ORDER) {
    for (const e of g.entities(t)) out.push(one(e, g.isModified(e.type, e.id) ? 'modify' : ''))
  }
  for (const e of diff(g).delete) out.push(one(e, 'delete'))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="${esc(generator)}" upload="never">\n${out.join('\n')}\n</osm>\n`
}
