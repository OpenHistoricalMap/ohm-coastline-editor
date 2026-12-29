import { SERVERS } from '../config'
import { mapRef } from '../map/MapView'
import { aligned, selfIntersection } from '../osm/geo'
import { addWayPath, joinMany, openRingAt, removeWayLoops, reverse, simplifyWay,
  smoothWay, split, splitAtTwo, splitRing, straightenPart, TagConflictError } from '../osm/ops'
import { wayStatus } from '../osm/validate'
import type { OsmWay } from '../osm/types'
import { store, type State } from '../store'
import type { IconName } from './Icon'

export interface Action {
  id: string
  label: string
  icon: IconName
  /** One line for the tooltip. */
  help?: string
  key?: string
  /** other keys that also run it */
  alt?: string[]
  /** Why it can not run now, or empty when it can. */
  disabled?: string
  danger?: boolean
  run: () => void
}

/**
 * The way whose direction a join follows: a coastline with no error (the correct one),
 * the longest of them; else the longest coastline; else none.
 */
export function joinReference(s: State): number | undefined {
  const g = s.graph
  const coasts = s.selected.map((id) => g.way(id)).filter((w) => w !== undefined && w.tags.natural === 'coastline')
  const ok = coasts.filter((w) => wayStatus(s.issues, w!.id) === 'ok' && !s.issues.some((i) => i.type === 'reversed_neighbour' && i.wayIds.includes(w!.id)))
  const pick = (list: typeof coasts) => [...list].sort((x, y) => y!.nodes.length - x!.nodes.length)[0]?.id
  return pick(ok) ?? pick(coasts)
}

/** Actions that change the geometry of the selected way (see store.guardShared). */
const GEOMETRY_ACTIONS = new Set([
  'split', 'split-ring', 'split-ring-at', 'split-two', 'straighten', 'continue', 'redraw', 'delete-node',
  'move', 'reverse', 'loops', 'simplify', 'smooth',
])

/** Actions for the current selection. Same list for the context menu and the keyboard. */
export function actionsFor(s: State): Action[] {
  const g = s.graph
  // every selected way: coastlines and boundary ways get the same geometry edits
  const all = s.selected.map((id) => g.way(id)).filter((w) => w !== undefined)
  const ways = all
  const one = all.length === 1 ? all[0] : null
  const anyOne = all.length === 1 ? all[0] : null
  const nodeId = s.selectedNode
  const node = nodeId !== null && ways.some((w) => w.nodes.includes(nodeId)) ? g.node(nodeId) : undefined
  const splitWay = node ? ways.find((w) => w.nodes.indexOf(node.id) > 0 && w.nodes.indexOf(node.id) < w.nodes.length - 1) : undefined
  const busy = s.busy ? 'busy' : ''
  const out: Action[] = []

  // nodes picked with shift+click: merge, split or straighten between them, or connect them
  const picked = s.pickedNodes.filter((id) => g.node(id))

  if (picked.length >= 2) {
    out.push({
      id: 'merge-picked',
      icon: 'merge',
      help: `Make the ${picked.length} picked nodes one node (ways that use them are joined there)`,
      label: `Merge ${picked.length} nodes`,
      disabled: busy || (picked.length > 50 ? 'at most 50 nodes' : ''),
      danger: true,
      run: () => {
        const ids = [...picked]
        store.set({ pickedNodes: [] })
        void store.mergeNodesInBox(ids)
      },
    })
    const a = picked[0]
    const b = picked[picked.length - 1]
    const same = g.parentWays(a).find((w) => w.nodes.includes(b))
    if (same) {
      const closed = same.nodes[0] === same.nodes[same.nodes.length - 1]
      const between = Math.abs(same.nodes.indexOf(a) - same.nodes.indexOf(b)) - 1
      out.push({
        id: 'split-two',
        icon: 'split',
        key: 'X',
        help: closed
          ? `Cut the ring w${same.id} at both nodes: two ways, both keep the tags and relations`
          : `Cut w${same.id} at both nodes: the part between them becomes its own way (tags and relations kept)`,
        label: closed ? 'Split ring at both nodes' : 'Split at both nodes',
        disabled: busy,
        run: () => {
          store.set({ pickedNodes: [] })
          void store.apply('split at two nodes', [same.id], (gr) => splitAtTwo(gr, same.id, a, b))
        },
      })
      out.push({
        id: 'straighten',
        icon: 'line',
        help: `Remove the ${between} node(s) between them: a straight segment`,
        label: 'Straighten part',
        disabled: busy || (between < 1 ? 'no node between them' : ''),
        danger: true,
        run: () => {
          store.set({ pickedNodes: [] })
          void store.apply('straighten part', [same.id], (gr) => straightenPart(gr, same.id, a, b))
        },
      })
    } else {
      out.push({
        id: 'connect-straight',
        icon: 'continue',
        help: 'Add a new straight coastline joining the picked nodes, in pick order',
        label: 'Connect with a straight line',
        disabled: busy,
        run: () => {
          const ids = [...picked]
          store.set({ pickedNodes: [] })
          void store.apply('connect nodes', [], (gr) => addWayPath(gr, ids.map((id) => ({ id })), { natural: 'coastline' }), undefined, ids)
        },
      })
    }
  }

  const endOf = node
    ? ways.find((w) => w.nodes.length > 1 && w.nodes[0] !== w.nodes[w.nodes.length - 1] && (w.nodes[0] === node.id || w.nodes[w.nodes.length - 1] === node.id))
    : undefined
  if (node && endOf) {
    out.push({
      id: 'continue',
      icon: 'continue',
      help: 'Add nodes after this end of the line',
      label: 'Continue line',
      key: 'A',
      disabled: busy,
      run: () => store.startContinue(endOf.id, node.id),
    })
  }
  const onWay = node ? ways.find((w) => w.nodes.includes(node.id)) : undefined
  if (node && onWay) {
    out.push({
      id: 'redraw',
      icon: 'edit',
      help: 'Redraw the way from this node: click along the new path (two clicks on the same line follow all its nodes), end on another node of the way',
      label: 'Redraw from here',
      key: 'R',
      disabled: busy,
      run: () => store.startRedraw(onWay.id, node.id),
    })
  }
  if (node) {
    const users = g.parentWays(node.id)
    if (users.length >= 2) {
      const mine = onWay && users.some((w) => w.id === onWay.id) ? onWay : undefined
      out.push({
        id: 'disconnect',
        icon: 'split',
        help: mine
          ? `Give w${mine.id} its own node here, the other ${users.length - 1} way(s) keep this one`
          : `Give each of the ${users.length} ways its own node here`,
        label: mine ? 'Disconnect this way' : `Disconnect ${users.length} ways`,
        key: 'Shift+D',
        disabled: busy,
        run: () => void store.disconnect(node.id, mine?.id),
      })
    }
    out.push({
      id: 'delete-node',
      icon: 'delete',
      help: 'Remove this node from the coastline',
      label: `Delete node ${node.id}`,
      key: 'D',
      alt: ['Delete'],
      danger: true,
      disabled: busy,
      run: () => void store.deleteNode(node.id),
    })
    const ringWay = ways.find((w) => w.nodes.length > 3 && w.nodes[0] === w.nodes[w.nodes.length - 1] && w.nodes.includes(node.id))
    if (ringWay) {
      const startsHere = ringWay.nodes[0] === node.id
      out.push({
        id: 'split',
        icon: 'split',
        help: 'The ring stays closed but starts and ends at this node, so a way that leaves or reaches the island here meets it at a way end',
        label: 'Split ring here',
        key: 'X',
        disabled: busy || (startsHere ? 'the ring already starts and ends at this node' : ''),
        run: () => void store.apply('split ring here', [ringWay.id], (gr) => openRingAt(gr, ringWay.id, node.id)),
      })
      // other nodes where a coastline starts or ends on this ring: cut the ring at both in one click
      const ring = ringWay.nodes.slice(0, -1)
      const joints = ring.filter(
        (id) =>
          id !== node.id &&
          g.parentWays(id).some((w) => w.id !== ringWay.id && w.tags.natural === 'coastline' && (w.nodes[0] === id || w.nodes[w.nodes.length - 1] === id)),
      )
      for (const other of joints.slice(0, 3))
        out.push({
          id: 'split-ring-at',
          icon: 'split',
          help: `Cut the ring into two ways at this node and at n${other}, where another coastline starts or ends. Both parts keep the tags and relations`,
          label: `Split ring here and at n${other}`,
          disabled: busy,
          run: () => void store.apply('split ring', [ringWay.id], (gr) => splitRing(gr, ringWay.id, node.id, other)),
        })
      out.push({
        id: 'split-ring',
        icon: 'split',
        help: 'Cut the ring into two ways at two nodes: this one, then click the 2nd node. Both parts keep the tags and relations',
        label: 'Split ring at 2 nodes (pick 2nd node)',
        disabled: busy,
        run: () => store.startRingSplit(ringWay.id, node.id),
      })
    } else
      out.push({
        id: 'split',
        icon: 'split',
        help: 'Split the way in two at this node',
        label: 'Split here',
        key: 'X',
        disabled: busy || (splitWay ? '' : 'pick a node in the middle of the selected way'),
        run: () => splitWay && void store.apply('split', [splitWay.id], (gr) => split(gr, splitWay.id, node.id)),
      })
  }
  if (all.length || node) {
    out.push({
      id: 'move',
      icon: 'move',
      key: 'M',
      help: `Move the ${node ? 'node' : all.length > 1 ? 'ways' : 'way'} with the mouse, click to put it down (Esc cancels). Ways that share its nodes stretch with it, so you see what is connected`,
      label: node ? 'Move node' : 'Move',
      disabled: busy,
      run: () => store.startMove(),
    })
  }
  if (one) {
    out.push({
      id: 'reverse',
      icon: 'reverse',
      help: 'Flip the direction, land must stay on the left',
      label: 'Reverse',
      key: 'V',
      disabled: busy,
      run: () => void store.apply('reverse', [one.id], (gr) => reverse(gr, one.id)),
    })
    if (one.nodes.every((n) => g.node(n)) && selfIntersection(g.coords(one)))
      out.push({
        id: 'loops',
        icon: 'split',
        key: 'L',
        help: 'The way crosses itself: cut the loops out at the crossing points (same way, tags, relations)',
        label: 'Remove loops',
        disabled: busy,
        run: () => void store.apply('remove loops', [one.id], (gr) => removeWayLoops(gr, one.id)),
      })
    out.push({
      id: 'simplify',
      icon: 'line',
      key: 'S',
      help: 'Remove the nodes that make small zigzags (about 3 px at this zoom; zoom out to remove more). Ends, connections and tagged nodes stay',
      label: 'Simplify',
      disabled: busy || (one.nodes.length < 3 ? 'too short' : ''),
      run: () => {
        const z = mapRef?.getZoom() ?? 16
        const lat = g.node(one.nodes[0])?.lat ?? 0
        // metres per pixel at this zoom and latitude, 3 px, 0.5 m at least
        const tol = Math.max(0.5, (3 * 156543.03 * Math.cos((lat * Math.PI) / 180)) / 2 ** z)
        void store.apply('simplify', [one.id], (gr) => simplifyWay(gr, one.id, tol))
      },
    })
    out.push({
      id: 'smooth',
      icon: 'line',
      key: 'Shift+S',
      help: 'Round the corners of the way (a staircase from the image becomes a curve). Ends, connections and tagged nodes stay',
      label: 'Smooth',
      disabled: busy || (one.nodes.length < 3 ? 'too short' : ''),
      run: () => {
        const z = mapRef?.getZoom() ?? 16
        const lat = g.node(one.nodes[0])?.lat ?? 0
        // keep detail of about 1 px at this zoom, 0.3 m at least
        const tol = Math.max(0.3, (156543.03 * Math.cos((lat * Math.PI) / 180)) / 2 ** z)
        void store.apply('smooth', [one.id], (gr) => smoothWay(gr, one.id, tol))
      },
    })
    if (one.tags.natural === 'coastline')
      out.push({
        id: 'detach',
        icon: 'split',
        key: 'Shift+B',
        help: 'Make the coastline its own way: this way stays the boundary (same relations), a new coastline way gets its own nodes. Only the end closest to the click (or the selected node) is disconnected, the far end stays connected. Editing the coast then does not move the boundaries, and the upload does not touch big relations',
        label: 'Separate from boundary',
        disabled: busy,
        run: () => void store.separateCoastline(one.id, s.menu?.lon !== undefined ? { lon: s.menu.lon, lat: s.menu.lat! } : undefined),
      })
    out.push({
      id: 'boundary',
      icon: 'boundary',
      key: 'B',
      help:
        one.tags.natural === 'coastline'
          ? 'Make this line a boundary: remove natural=coastline, keep the geometry and relations. Then paste the boundary relations (Ctrl+V)'
          : 'Make this line a coastline: add natural=coastline',
      label: one.tags.natural === 'coastline' ? 'Make boundary' : 'Make coastline',
      disabled: busy,
      run: () => void store.toggleBoundary(one.id),
    })
    out.push({ id: 'chain',
      icon: 'line',
      key: 'F',
      help: 'Load and select the connected coastlines', label: 'Follow chain', disabled: busy || (s.chain ? 'already following a chain' : ''), run: () => void store.followChain(one.id) })
  }
  if (ways.length === 2) {
    const [a, b] = ways
    void a
    // duplicate in selection order: delete the 1st, keep the 2nd (relations move to it). Only when aligned.
    const al = aligned(g.coords(a), g.coords(b))
    out.push({
      id: 'dup',
      icon: 'delete',
      help: `Delete w${a.id} (1st) and keep w${b.id} (2nd): the 1st's relations move to the 2nd. Only for two ways that run together`,
      label: 'Delete 1st, keep 2nd',
      disabled:
        busy ||
        (al.ok
          ? ''
          : `not aligned: ends ${al.endGapM.toFixed(1)} m apart, up to ${al.deviationM.toFixed(1)} m between the lines (max 5 m / 10 m). Use Replace 1st → 2nd`),
      run: () => void store.deleteFirstKeepSecond(a.id, b.id),
    })
  }
  if (ways.length >= 2) {
    const ref = joinReference(s)
    let why = ''
    try {
      joinMany(g, ways.map((w) => w.id), ref)
    } catch (e) {
      if (!(e instanceof TagConflictError)) why = e instanceof Error ? e.message : String(e)
    }
    out.push({
      id: 'join',
      icon: 'merge',
      help: ref
        ? `Join the ${ways.length} ways into one, in the direction of w${ref} (correct coastline). Relations move to the kept way`
        : `Join the ${ways.length} ways into one. Relations move to the kept way`,
      label: ways.length > 2 ? `Join ${ways.length} ways` : 'Join',
      key: 'C',
      disabled: busy || why,
      run: () => {
        const ids = ways.map((w) => w.id)
        void store.apply('join', ids, (gr, t) => joinMany(gr, ids, ref, t))
      },
    })
  }
  if (one && one.nodes.length > 1 && one.nodes[0] !== one.nodes[one.nodes.length - 1]) {
    // one way: join it with the neighbour at the end closest to the click (or the picked node)
    const ends = [one.nodes[0], one.nodes[one.nodes.length - 1]]
    const click = s.menu?.lon !== undefined ? { lon: s.menu.lon, lat: s.menu.lat! } : null
    const d2 = (n: number) => {
      const p = g.node(n)
      const c = click ?? (nodeId !== null ? g.node(nodeId) : undefined)
      return p && c ? (p.lon - c.lon) ** 2 + (p.lat - c.lat) ** 2 : 0
    }
    const year = (v?: string) => (v ? parseInt(v, 10) : NaN)
    const overlaps = (o: { tags: Record<string, string> }) => {
      const [s1, e1, s2, e2] = [one.tags.start_date, one.tags.end_date, o.tags.start_date, o.tags.end_date].map(year)
      return (isNaN(s1) || isNaN(e2) || s1 < e2) && (isNaN(s2) || isNaN(e1) || s2 < e1)
    }
    const cands: { o: OsmWay; end: number; why: string }[] = []
    for (const n of ends)
      for (const o of g.parentWays(n)) {
        if (o.id === one.id || o.tags.natural !== one.tags.natural || cands.some((c) => c.o.id === o.id)) continue
        if (o.nodes[0] === o.nodes[o.nodes.length - 1] || (o.nodes[0] !== n && o.nodes[o.nodes.length - 1] !== n)) continue
        let why = ''
        try {
          joinMany(g, [one.id, o.id], one.id)
        } catch (e) {
          if (!(e instanceof TagConflictError)) why = e instanceof Error ? e.message : String(e)
        }
        cands.push({ o, end: n, why })
      }
    // closest end first, then one that can be joined, then same dates, then dates that overlap
    const sameDates = (o: OsmWay) => o.tags.start_date === one.tags.start_date && o.tags.end_date === one.tags.end_date
    const score = (c: (typeof cands)[number]) => [d2(c.end), c.why ? 1 : 0, sameDates(c.o) ? 0 : 1, overlaps(c.o) ? 0 : 1]
    cands.sort((x, y) => {
      const a = score(x)
      const b = score(y)
      for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] - b[k]
      return 0
    })
    const best = cands[0]
    if (best && all.length === 1) {
      const ids = [one.id, best.o.id]
      const dates = `${best.o.tags.start_date ?? ''}-${best.o.tags.end_date ?? ''}`
      const more = cands.length > 1 ? `. ${cands.length - 1} other way(s) end there too: select the two ways and use Join to pick another` : ''
      out.push({
        id: 'join-next',
        icon: 'merge',
        key: 'C',
        help: `Join this way with w${best.o.id} (${dates}), at the end closest to the click. If the tags differ you choose which to keep${more}`,
        label: `Join with w${best.o.id} (${dates})`,
        disabled: busy || best.why,
        run: () => void store.apply('join', ids, (gr, t) => joinMany(gr, ids, one.id, t)),
      })
    }
  }
  if (all.length === 2) {
    // selection order: the 1st way leaves its relations, the 2nd takes its place
    const [from, to] = all
    const n = g.parentRelations(from.id).length
    out.push({
      id: 'replace',
      icon: 'move',
      help: `w${to.id} (2nd) takes the place of w${from.id} (1st) in its ${n} relation(s). Each relation is checked: its ring must stay closed`,
      label: 'Replace 1st → 2nd',
      disabled: busy || (n ? '' : `the 1st way (w${from.id}) is in no relation`),
      run: () => void store.replaceInRelations(from.id, to.id),
    })
    out.push({
      id: 'move-tags',
      icon: 'move',
      help: `Pick tags of w${from.id} (1st) to move to w${to.id} (2nd): they are set on the 2nd and removed from the 1st`,
      label: 'Move tags 1st → 2nd',
      disabled: busy || (Object.keys(from.tags).length ? '' : `the 1st way (w${from.id}) has no tags`),
      run: () => store.set({ moveTagsDialog: { from: from.id, to: to.id }, menu: null }),
    })
  }
  if (anyOne) {
    const one = anyOne
    out.push({
      id: 'copy-tags',
      icon: 'copy',
      help: 'Copy the tags of this way, then select another way and paste',
      label: 'Copy tags',
      key: 'Ctrl+C',
      disabled: busy,
      run: () => store.copyTags(one.id),
    })
    if (g.parentRelations(one.id).length) {
      out.push({
        id: 'copy-rel',
        icon: 'copy',
        help: 'Copy the relation memberships, then select another way and paste. Each ring is checked',
        label: 'Copy relations',
        key: 'Ctrl+Shift+C',
        disabled: busy,
        run: () => void store.copy(one.id),
      })
      out.push({
        id: 'cut',
        icon: 'move',
        help: 'Cut the relation memberships: when you paste them on other way(s), this way leaves those relations',
        label: 'Cut relations',
        key: 'Ctrl+X',
        disabled: busy,
        run: () => void store.copy(one.id, true),
      })
    }
  }
  // paste only shows when something was copied, and pastes that thing
  const c = s.clipboard
  const targets = c?.kind === 'tags' ? all : ways
  if (c && targets.length && !targets.every((w) => w.id === c.from)) {
    const n = c.kind === 'tags' ? Object.keys(c.tags).length : c.memberships.length
    out.push({
      id: 'paste',
      icon: 'paste',
      help:
        c.kind === 'tags'
          ? 'Add the copied tags to the selected way(s)'
          : 'Pick the relations to paste. Each one is checked: only relations whose ring stays closed can be pasted',
      label: `Paste ${c.kind === 'tags' ? 'tags' : c.cut ? 'cut relations' : 'relations'} from w${c.from} (${n})`,
      key: 'Ctrl+V',
      disabled: busy || (!n ? `nothing to paste: w${c.from} has no ${c.kind}` : ''),
      run: () => void store.paste(targets.filter((w) => w.id !== c.from).map((w) => w.id)),
    })
  }
  if (anyOne && !node) {
    const w = anyOne
    const rels = g.parentRelations(w.id).length
    const nTags = Object.keys(w.tags).length
    out.push({
      id: 'delete-way',
      icon: 'delete',
      help: rels
        ? `The way is in ${rels} relation(s): it stays as the boundary line, only natural=coastline is removed`
        : `Delete the way` + (nTags ? ` (${nTags} tag(s))` : ' (it has no tags)'),
      label: rels ? (w.tags.natural === 'coastline' ? 'Remove coastline' : `Delete way ${w.id}`) : `Delete way ${w.id}`,
      key: 'D',
      alt: ['Ctrl+Delete'],
      danger: true,
      disabled: busy,
      run: () => void store.deleteWay(w.id),
    })
  }
  if (all.length) {
    out.push({
      id: 'zoom',
      icon: 'framed-dot',
      help: 'Zoom to the selection',
      label: 'Zoom to selection',
      key: 'Z',
      run: () => {
        const cs = all.flatMap((w) => g.coords(w))
        if (!cs.length || !mapRef) return
        const lons = cs.map((c) => c[0])
        const lats = cs.map((c) => c[1])
        mapRef.fitBounds(
          [
            [Math.min(...lons), Math.min(...lats)],
            [Math.max(...lons), Math.max(...lats)],
          ],
          { padding: 60, maxZoom: 18 },
        )
      },
    })
  }
  if (anyOne) {
    const one = anyOne
    out.push({
      id: 'ohm',
      key: 'O',
      icon: 'out-link',
      help: 'Open this way in the OHM website editor',
      label: 'Open in OHM editor',
      run: () => window.open(`${SERVERS[s.server].web}/edit?way=${one.id}`, '_blank', 'noopener'),
    })
  }
  // a coastline that is also the line of boundaries: ask to separate it before a geometry edit,
  // then run the same action again on the new coastline way
  const target = one && one.tags.natural === 'coastline' ? one : null
  if (target)
    for (const a of out) {
      if (!GEOMETRY_ACTIONS.has(a.id)) continue
      const run = a.run
      a.run = () =>
        void store.guardShared(target.id).then((r) => {
          if (r === 'run') run()
          else if (r === 'rerun') {
            const again = actionsFor(store.state).find((x) => x.id === a.id && !x.disabled)
            if (again) again.run()
            else store.msg('info', 'separated: the coastline is its own way now, do the edit again')
          }
        })
    }
  return out
}

const keyOf = (e: KeyboardEvent) => {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key === 'Backspace' ? 'Delete' : e.key
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${k}`
}

/** Run the action bound to this key. Returns true when one ran. */
export function runShortcut(e: KeyboardEvent): boolean {
  const k = keyOf(e)
  // the first action in the menu wins: with a node selected D deletes the node, else the way
  const a = actionsFor(store.state).find((x) => x.key === k || x.alt?.includes(k))
  if (!a || a.disabled) return false
  e.preventDefault()
  a.run()
  return true
}
