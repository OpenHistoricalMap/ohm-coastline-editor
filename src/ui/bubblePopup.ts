// Content of the land change problem panel ("does not rejoin", "the old coast stops here"): the new coast,
// the old coast and the ways at the node, each one to select. Built with DOM nodes and textContent.
import type { Graph } from '../osm/graph'
import type { OsmWay } from '../osm/types'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

export interface BubblePopupInfo {
  label: string
  node: number
  newIds: number[]
  oldIds: number[]
}

const ids = (v: unknown): number[] =>
  String(v ?? '')
    .split(',')
    .filter(Boolean)
    .map(Number)

/** Read the popup data from the properties of a bubble problem feature. */
export function bubblePopupInfo(props: Record<string, unknown>): BubblePopupInfo {
  return {
    label: String(props.split || props.label || props.message || 'land change problem'),
    node: Number(props.node),
    newIds: ids(props.newIds),
    oldIds: ids(props.oldIds),
  }
}

const dates = (w: OsmWay) => `${w.tags.start_date ?? ''}–${w.tags.end_date ?? ''}`.replace(/^–$/, 'no dates')

/** One group of ways in the info panel: a title with "select all", then way · dates · what it does here. */
export function wayGroup(
  root: HTMLElement,
  title: string,
  ways: OsmWay[],
  select: (ids: number[]) => void,
  opts: { role?: (w: OsmWay) => string; clash?: (w: OsmWay) => boolean } = {},
) {
  if (!ways.length) return
  const head = el('div', 'bubble-pop-head')
  head.append(el('b', '', title))
  if (ways.length > 1) {
    const all = el('button', 'link', `select all ${ways.length}`)
    all.onclick = () => select(ways.map((w) => w.id))
    head.append(all)
  }
  root.append(head)
  const table = el('table', 'node-ways')
  for (const w of ways) {
    const tr = el('tr', opts.clash?.(w) ? 'clash' : '')
    const td = el('td')
    const b = el('button', 'link mono', `w${w.id}`)
    b.onclick = () => select([w.id])
    td.append(b)
    tr.append(td, el('td', 'mono', dates(w)))
    if (opts.role) tr.append(el('td', '', opts.role(w)))
    table.append(tr)
  }
  root.append(table)
}

/** What a way does at a node: leaves, arrives or passes. */
export const roleAt = (node: number) => (w: OsmWay) => {
  const i = w.nodes.indexOf(node)
  return i === 0 ? 'leaves' : i === w.nodes.length - 1 ? 'arrives' : 'passes'
}

export function bubblePopupContent(g: Graph, info: BubblePopupInfo, select: (ids: number[]) => void): HTMLElement {
  const root = el('div', 'node-pop bubble-pop')
  root.append(el('p', 'node-pop-issue', info.label))
  const ways = (ids: number[]) => ids.map((id) => g.way(id)).filter((w): w is OsmWay => !!w)
  wayGroup(root, 'New coast', ways(info.newIds), select)
  wayGroup(root, 'Old coast', ways(info.oldIds), select)
  // all the coastlines at this node, with what they do here
  wayGroup(root, 'Ways at this node', g.parentWays(info.node).filter((w) => w.tags.natural === 'coastline'), select, { role: roleAt(info.node) })
  return root
}
