// Info panel content for a node with an issue: what is wrong, what to do, and the ways there.
// Built with DOM nodes and textContent: tags come from the map data.
import { typeInfo } from '../issues'
import type { NodeReport } from '../osm/nodeReport'
import { clashHelp } from './nodeHelp'
import { roleAt, wayGroup } from './bubblePopup'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

export function nodePopupContent(r: NodeReport, nodeId: number, select: (ids: number[]) => void): HTMLElement {
  const root = el('div', 'node-pop bubble-pop')
  for (const i of r.issues) {
    const info = typeInfo(i.type)
    const p = el('p', 'node-pop-issue')
    p.append(el('b', '', `${info?.label ?? i.type}: `), document.createTextNode(i.message))
    root.append(p)
    if (info?.fix) root.append(el('p', 'node-pop-fix', `Fix: ${info.fix}`))
  }
  // the ways at the node, the ones whose dates clash in red
  const clash = new Set(r.rows.filter((x) => x.clash).map((x) => x.way.id))
  wayGroup(root, 'Ways at this node', r.rows.map((x) => x.way), select, { role: roleAt(nodeId), clash: (w) => clash.has(w.id) })
  if (r.rows.some((x) => x.badDate)) root.append(el('p', 'node-pop-fix', 'A date is not YYYY, YYYY-MM or YYYY-MM-DD: it is ignored until fixed.'))
  if (r.clashRole) root.append(el('p', 'node-pop-fix', clashHelp(r.clashRole)))
  return root
}
