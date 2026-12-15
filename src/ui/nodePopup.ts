// Popup on the map for a node with an issue: what is wrong and what to do.
// Built with DOM nodes and textContent: tags come from the map data.
import { typeInfo } from '../issues'
import type { NodeReport } from '../osm/nodeReport'
import { clashHelp } from './nodeHelp'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

export function nodePopupContent(r: NodeReport, selectWay: (id: number) => void): HTMLElement {
  const root = el('div', 'node-pop')
  for (const i of r.issues) {
    const info = typeInfo(i.type)
    const p = el('p', 'node-pop-issue')
    p.append(el('b', '', `${info?.label ?? i.type}: `), document.createTextNode(i.message))
    root.append(p)
    if (info?.fix) root.append(el('p', 'node-pop-fix', `Fix: ${info.fix}`))
  }
  // the table of ways only when dates clash here: for a plain gap or open end it is noise
  if (r.clashRole && r.rows.length) {
    const table = el('table', 'node-ways')
    const head = el('tr')
    for (const h of ['way', 'at this node', 'start_date', 'end_date']) head.append(el('th', '', h))
    table.append(head)
    for (const row of r.rows) {
      const tr = el('tr', row.clash ? 'clash' : '')
      const td = el('td')
      const b = el('button', 'link mono', `w${row.way.id}`)
      b.onclick = () => selectWay(row.way.id)
      td.append(b)
      tr.append(td, el('td', '', row.role), el('td', 'mono', row.startDate || '—'), el('td', 'mono', row.endDate || '—'))
      table.append(tr)
    }
    root.append(table)
    if (r.rows.some((x) => x.badDate)) root.append(el('p', 'node-pop-fix', 'A date is not YYYY, YYYY-MM or YYYY-MM-DD: it is ignored until fixed.'))
  }
  if (r.clashRole) root.append(el('p', 'node-pop-fix', clashHelp(r.clashRole)))
  return root
}
