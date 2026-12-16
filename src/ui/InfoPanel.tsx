import { useEffect, useRef } from 'react'
import { issueShown } from '../issues'
import { nodeReport } from '../osm/nodeReport'
import { store, useStore } from '../store'
import { bubblePopupContent } from './bubblePopup'
import { nodePopupContent } from './nodePopup'
import { IssueCard } from './IssuePanel'

/**
 * The one card at the top right of the map: the land change problem you clicked, else the selected
 * node with an issue, else the picked issue (weekly run or live). It is built again after each edit.
 */
export function InfoPanel() {
  const info = useStore((s) => s.bubbleInfo)
  const node = useStore((s) => s.selectedNode)
  const graph = useStore((s) => s.graph)
  const issues = useStore((s) => s.issues)
  const issueTypes = useStore((s) => s.issueTypes)
  const issueMaxPriority = useStore((s) => s.issueMaxPriority)
  // not while drawing or moving
  const editing = useStore((s) => !!(s.drawing || s.draft || s.redraw || s.moving))
  const body = useRef<HTMLDivElement>(null)

  let content: HTMLElement | null = null
  if (info) content = bubblePopupContent(graph, info, (ids) => store.select(ids))
  else if (node !== null && !editing && graph.node(node)) {
    const all = nodeReport(graph, issues, node)
    // only the issue types picked in the Issues tab; a date clash is a 'Variant not joined'
    const r = {
      ...all,
      issues: all.issues.filter((i) => issueShown(i, issueTypes, issueMaxPriority)),
      clashRole: issueTypes.includes('variant_open') ? all.clashRole : null,
    }
    if (r.issues.length || r.clashRole) content = nodePopupContent(r, node, (ids) => store.select(ids))
  }

  useEffect(() => {
    if (body.current && content) body.current.replaceChildren(content)
  })
  if (!content) return <IssueCard />
  const close = () => (info ? store.set({ bubbleInfo: null }) : store.select(store.state.selected))
  return (
    <div className="bubble-panel">
      <button className="bubble-panel-close" title="Close (Esc)" onClick={close}>
        ×
      </button>
      <div ref={body} />
    </div>
  )
}
