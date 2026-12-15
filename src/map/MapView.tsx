import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Protocol } from 'pmtiles'
import { useEffect, useMemo, useRef, useState } from 'react'
import { EDIT_MIN_ZOOM, SERVERS } from '../config'
import type { Graph } from '../osm/graph'
import type { Issue, IssueType, OsmWay } from '../osm/types'
import { wayStatus } from '../osm/validate'
import { store, useStore } from '../store'
import { issueShown, issueStatus, pipelineIssue, pipelineIssuesInView } from '../issues'
import { waterPreview } from './waterPreview'
import { activeIn, setMapYear } from './dates'
import { bubblesGeoJSON } from '../osm/bubbles'
import { nodeReport } from '../osm/nodeReport'
import { nodePopupContent } from '../ui/nodePopup'
import { boundaryRelationWays, wayKind } from '../wayKind'
import { imageryById, setImagery } from './imagery'
import { applyLayers } from './layers'
import { arrowImage, baseStyle, setBackground } from './style'
import { timed } from '../perf'

const protocol = new Protocol()
maplibregl.addProtocol('pmtiles', protocol.tile)

/** From this zoom a shift+box or shift+click picks nodes; below it, it selects whole ways. */
const NODE_PICK_ZOOM = 17

export let mapRef: maplibregl.Map | null = null
let styleReady = false
const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

// Read the URL hash (#zoom/lat/lon) once: removing a map clears it (StrictMode mounts twice)
const START = (() => {
  const [z, lat, lon] = location.hash.slice(1).split('/').map(Number)
  if ([z, lat, lon].every(Number.isFinite)) return { zoom: z, center: [lon, lat] as [number, number] }
  return { zoom: 2, center: [0, 0] as [number, number] }
})()

function liveData(g: Graph, issues: Issue[], selected: number[], year: number | null) {
  const status = new Map<number, string>()
  for (const w of g.coastlines()) status.set(w.id, 'ok')
  const ids = new Set(issues.flatMap((i) => i.wayIds))
  for (const id of ids) status.set(id, wayStatus(issues, id))
  const sel = new Set(selected)
  const inBoundary = new Set<number>()
  for (const r of g.relations())
    if (r.tags.boundary) for (const m of r.members) if (m.type === 'way') inBoundary.add(m.ref)
  const features = g
    .coastlines()
    // ways of another year are hidden, except the ones you selected or edited: they stay, faint and dotted
    .filter((w) => w.nodes.length >= 2 && w.nodes.every((n) => g.node(n)) && (activeIn(w, year) || sel.has(w.id) || g.isModified('way', w.id)))
    .map((w) => ({
      type: 'Feature' as const,
      id: w.id,
      geometry: { type: 'LineString' as const, coordinates: g.coords(w) },
      properties: {
        id: w.id,
        status: status.get(w.id) ?? 'ok',
        modified: g.isModified('way', w.id),
        selected: sel.has(w.id),
        inactive: !activeIn(w, year),
        // shared with a boundary: tags on the way, or a loaded boundary relation
        boundary: Boolean(w.tags.boundary) || inBoundary.has(w.id),
        start_date: w.tags.start_date ?? '',
        end_date: w.tags.end_date ?? '',
      },
    }))
  return { type: 'FeatureCollection' as const, features }
}

/**
 * Bounding box of each way, per graph (a node move makes a new graph): the snapping on mouse move
 * only looks at the ways near the pointer instead of projecting every loaded node.
 */
const boxCache = new WeakMap<Graph, WeakMap<OsmWay, [number, number, number, number]>>()
function wayBox(g: Graph, w: OsmWay): [number, number, number, number] {
  let byWay = boxCache.get(g)
  if (!byWay) boxCache.set(g, (byWay = new WeakMap()))
  let b = byWay.get(w)
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity]
    for (const id of w.nodes) {
      const n = g.node(id)
      if (!n) continue
      if (n.lon < b[0]) b[0] = n.lon
      if (n.lat < b[1]) b[1] = n.lat
      if (n.lon > b[2]) b[2] = n.lon
      if (n.lat > b[3]) b[3] = n.lat
    }
    byWay.set(w, b)
  }
  return b
}
const boxHit = (b: readonly number[], q: readonly number[]) => b[0] <= q[2] && b[2] >= q[0] && b[1] <= q[3] && b[3] >= q[1]

/** Min distance in pixels between drawn middle vertices (iD hides the ones that overlap). */
const VERTEX_MIN_PX = 12
/** Midpoints only on segments at least this long, in pixels. */
const MIDPOINT_MIN_PX = 40

type Project = (p: [number, number]) => { x: number; y: number }

/** Below this zoom only the ends and the picked nodes of a selected way are drawn, not every node. */
const VERTEX_ALL_ZOOM = 14

function vertexData(g: Graph, selected: number[], node: number | null, project: Project, picked: number[] = [], zoom = 20) {
  const seen = new Set<number>()
  const ends: { x: number; y: number }[] = []
  const features = selected.flatMap((id) => {
    const w = g.way(id)
    if (!w || w.nodes.length > 5000) return []
    let last: { x: number; y: number } | null = null
    return w.nodes.flatMap((n, i) => {
      const p = g.node(n)
      if (!p || seen.has(n)) return []
      const end = i === 0 || i === w.nodes.length - 1
      const px = project([p.lon, p.lat])
      if (n !== node && !picked.includes(n)) {
        if (!end && zoom < VERTEX_ALL_ZOOM) return []
        // middle vertices only when there is room; ends only when they do not cover another end
        if (!end && last && Math.hypot(px.x - last.x, px.y - last.y) < VERTEX_MIN_PX) return []
        if (end && ends.some((e) => Math.hypot(px.x - e.x, px.y - e.y) < VERTEX_MIN_PX / 2)) return []
      }
      seen.add(n)
      last = px
      if (end) ends.push(px)
      return [
        {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
          properties: { node: n, way: id, end, selected: n === node || picked.includes(n), picked: picked.indexOf(n) + 1 },
        },
      ]
    })
  })
  return { type: 'FeatureCollection' as const, features }
}

/** Segment middles of the selected ways, drag one to add a node. */
function midpointData(g: Graph, selected: number[], project: Project, zoom: number) {
  if (zoom < 16) return { type: 'FeatureCollection' as const, features: [] }
  const features = selected.flatMap((id) => {
    const w = g.way(id)
    if (!w || w.nodes.length > 5000) return []
    const cs = w.nodes.map((n) => g.node(n))
    return cs.slice(0, -1).flatMap((a, i) => {
      const b = cs[i + 1]
      if (!a || !b) return []
      const pa = project([a.lon, a.lat])
      const pb = project([b.lon, b.lat])
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < MIDPOINT_MIN_PX) return []
      return [
        {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [(a.lon + b.lon) / 2, (a.lat + b.lat) / 2] },
          properties: { way: id, index: i },
        },
      ]
    })
  })
  return { type: 'FeatureCollection' as const, features }
}

/** Boundary ways (not coastline), view only. */
function boundaryData(g: Graph, selected: number[], show: boolean, areaRel: number | null) {
  const relWays = boundaryRelationWays(g)
  const inArea = new Set<number>()
  const rel = areaRel !== null ? g.relation(areaRel) : undefined
  for (const m of rel?.members ?? []) if (m.type === 'way') inArea.add(m.ref)
  // members of the shown area are drawn even when boundaries are hidden
  if (!show && !inArea.size) return { type: 'FeatureCollection' as const, features: [] }
  const sel = new Set(selected)
  const features = g
    .otherWays()
    .filter((w) => (show || inArea.has(w.id)) && w.nodes.length >= 2 && w.nodes.every((n) => g.node(n)))
    .map((w) => ({
      type: 'Feature' as const,
      geometry: { type: 'LineString' as const, coordinates: g.coords(w) },
      properties: {
        id: w.id,
        selected: sel.has(w.id),
        inArea: inArea.has(w.id),
        kind: wayKind(g, w, store.boundaryDownload, relWays),
        admin_level: w.tags.admin_level ?? '',
      },
    }))
  return { type: 'FeatureCollection' as const, features }
}

function issueData(issues: Issue[], ignored: ReadonlySet<string>, types: readonly IssueType[], maxPriority: number) {
  return {
    type: 'FeatureCollection' as const,
    features: issues
      .filter((i) => !ignored.has(i.issueId) && issueShown(i, types, maxPriority))
      .map((i) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [i.lon, i.lat] },
        properties: { issueId: i.issueId, priority: i.priority },
      })),
  }
}

export function MapView() {
  const el = useRef<HTMLDivElement>(null)
  const serverName = useStore((s) => s.server)
  const graph = useStore((s) => s.graph)
  const issues = useStore((s) => s.issues)
  const selected = useStore((s) => s.selected)
  const selectedNode = useStore((s) => s.selectedNode)
  const ignored = useStore((s) => s.ignored)
  const focus = useStore((s) => s.focus)
  const background = useStore((s) => s.background)
  const showBoundaries = useStore((s) => s.showBoundaries)
  const satBrightness = useStore((s) => s.satBrightness)
  const layers = useStore((s) => s.layers)
  const pickedNodes = useStore((s) => s.pickedNodes)
  const imagery = useStore((s) => s.imagery)
  const area = useStore((s) => s.area)
  const marks = useStore((s) => s.marks)
  // bumps after each zoom, to recompute what vertices fit
  const [zoomTick, setZoomTick] = useState(0)

  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style: baseStyle(SERVERS[serverName].pmtiles),
      center: START.center,
      zoom: START.zoom,
      hash: true,
      attributionControl: { compact: true },
    })
    mapRef = map
    // shift+click adds a way to the selection (like iD), so no shift+drag box zoom
    map.boxZoom.disable()
    if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map
    map.addControl(new maplibregl.ScaleControl({}), 'bottom-left')
    map.on('styleimagemissing', (e) => {
      if (e.id === 'arrow' && !map.hasImage('arrow')) map.addImage('arrow', arrowImage(), { pixelRatio: 1.4 })
    })

    const load = () => {
      if (!store.state.autoLoad) return
      const b = map.getBounds()
      void store.loadBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom())
    }
    map.on('moveend', load)
    // like iD: the data of the first view loads without a button
    map.once('load', load)

    map.on('zoomend', () => setZoomTick((t) => t + 1))
    // pipeline issues in the loaded tiles feed the Issues queue. Not on 'idle': the
    // selection pulse repaints the map all the time. Debounced, and only when it changed.
    let readTimer: ReturnType<typeof setTimeout> | undefined
    let lastKey = ''
    const readIssues = () => {
      clearTimeout(readTimer)
      readTimer = setTimeout(() => {
        const list = pipelineIssuesInView(map)
        const key = `${list.length}:${list[0]?.issueId ?? ''}:${list[list.length - 1]?.issueId ?? ''}`
        if (key === lastKey) return
        lastKey = key
        store.set({ pipeline: list })
      }, 400)
    }
    map.on('moveend', readIssues)
    map.on('sourcedata', (e) => {
      if (e.sourceId === 'pmt' && e.isSourceLoaded) readIssues()
    })
    map.on('load', load)
    map.on('load', () => {
      styleReady = true
      setImagery(map, imageryById(store.state.imagery))
      setBackground(map, store.state.background, store.state.satBrightness)
      applyLayers(map, store.state.layers, store.state.background === 'satellite')
    })

    const pick = (layers: string[], e: maplibregl.MapMouseEvent): MapGeoJSONFeature | undefined => {
      const box: [maplibregl.PointLike, maplibregl.PointLike] = [
        [e.point.x - 8, e.point.y - 8],
        [e.point.x + 8, e.point.y + 8],
      ]
      const fs = map.queryRenderedFeatures(box, { layers: layers.filter((l) => map.getLayer(l)) })
      // where a coastline and a border overlap, the coastline wins: first by the order of
      // `layers`, then (for vertices) the vertex of a coastline way
      const g = store.state.graph
      const coast = (f: MapGeoJSONFeature) => {
        const vertexOf = f.properties.way as number | undefined
        const id = (vertexOf ?? f.properties.id) as number | undefined
        // a vertex of the selected way comes first, so its node stays usable
        if (vertexOf !== undefined && store.state.selected.includes(vertexOf)) return 0
        return id !== undefined && g.way(id)?.tags.natural === 'coastline' ? 1 : 2
      }
      const rank = (f: MapGeoJSONFeature) => layers.indexOf(f.layer.id) * 3 + coast(f)
      return fs.length > 1 ? fs.map((f, k) => ({ f, k })).sort((x, y) => rank(x.f) - rank(y.f) || x.k - y.k)[0].f : fs[0]
    }

    /**
     * A way whose nodes and segments we may snap to. With Lock boundaries, a border (also a
     * coastline that is a border) only lets us snap to its end nodes, so drawing a coast does not touch it.
     * To edit a border itself, turn Lock boundaries off.
     */
    const snapAll = (w: OsmWay) => !store.state.lockBoundaries || (w.tags.natural === 'coastline' && !store.isBoundaryWay(w))

    /**
     * On a border: only a free end (the first or last node, used by no other way). A border is
     * cut into many ways, so a node where two border ways meet is not an end to snap to.
     */
    const openEnd = (w: OsmWay, k: number) =>
      (k === 0 || k === w.nodes.length - 1) && store.state.graph.parentWays(w.nodes[k]).length === 1

    /** lon/lat box of `px` pixels around a screen point */
    const around = (pt: { x: number; y: number }, px: number): [number, number, number, number] => {
      const a = map.unproject([pt.x - px, pt.y + px])
      const b = map.unproject([pt.x + px, pt.y - px])
      return [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)]
    }
    const inBox = (q: readonly number[], lon: number, lat: number) => lon >= q[0] && lon <= q[2] && lat >= q[1] && lat <= q[3]

    /** Nearest node of any loaded way within SNAP_PX of a screen point, except `skip`. */
    const nodeNear = (pt: { x: number; y: number }, skip?: number): number | null => {
      const g = store.state.graph
      let best: number | null = null
      let bd = 12
      const q = around(pt, bd)
      const seen = new Set<number>()
      for (const w of g.ways()) {
        if (!boxHit(wayBox(g, w), q)) continue
        const all = snapAll(w)
        for (let k = 0; k < w.nodes.length; k++) {
          const id = w.nodes[k]
          if (id === skip || seen.has(id)) continue
          if (!all && !openEnd(w, k)) continue
          seen.add(id)
          const n = g.node(id)
          if (!n || !inBox(q, n.lon, n.lat)) continue
          const p = map.project([n.lon, n.lat])
          const d = Math.hypot(p.x - pt.x, p.y - pt.y)
          if (d < bd) {
            bd = d
            best = id
          }
        }
      }
      return best
    }

    /** Nearest segment of a loaded way within 10 px, not of the ways of node `skip`; with the point on it. */
    const edgeNear = (pt: { x: number; y: number }, skip: number): { way: number; index: number; lon: number; lat: number } | null => {
      const g = store.state.graph
      let best: { way: number; index: number; lon: number; lat: number } | null = null
      let bd = 10
      const q = around(pt, bd)
      for (const w of g.ways()) {
        if (!boxHit(wayBox(g, w), q) || w.nodes.includes(skip) || !snapAll(w)) continue
        let prev: { x: number; y: number } | null = null
        for (let i = 0; i < w.nodes.length; i++) {
          const n = g.node(w.nodes[i])
          if (!n) {
            prev = null
            continue
          }
          const p = map.project([n.lon, n.lat])
          if (prev) {
            const dx = p.x - prev.x
            const dy = p.y - prev.y
            const len2 = dx * dx + dy * dy || 1
            const t = Math.max(0, Math.min(1, ((pt.x - prev.x) * dx + (pt.y - prev.y) * dy) / len2))
            const x = prev.x + t * dx
            const y = prev.y + t * dy
            const d = Math.hypot(pt.x - x, pt.y - y)
            if (d < bd) {
              bd = d
              const ll = map.unproject([x, y])
              best = { way: w.id, index: i - 1, lon: ll.lng, lat: ll.lat }
            }
          }
          prev = p
        }
      }
      return best
    }

    // ---- drag a node to move it, drag a midpoint to add a node
    type Edge = { way: number; index: number; lon: number; lat: number }
    type Drag = { node?: number; way: number; index?: number; pos?: [number, number]; from: [number, number][]; snap?: number | null; edge?: Edge | null }
    let drag: Drag | null = null
    const dragSource = () => map.getSource('drag') as GeoJSONSource | undefined
    const startDrag = (e: maplibregl.MapLayerMouseEvent, d: Omit<Drag, 'from'>) => {
      // a vertex wins over a midpoint under the same pixel
      if (e.originalEvent.button !== 0 || e.originalEvent.shiftKey || drag || store.state.drawing || store.state.draft || store.state.moving || store.state.redraw) return
      e.preventDefault()
      const g = store.state.graph
      const w = g.way(d.way)
      if (!w) return
      // neighbours, to draw the moved segments
      const idx = d.node !== undefined ? w.nodes.indexOf(d.node) : -1
      const near = d.node !== undefined ? [w.nodes[idx - 1], w.nodes[idx + 1]] : [w.nodes[d.index!], w.nodes[d.index! + 1]]
      const from = near
        .map((n) => (n !== undefined ? g.node(n) : undefined))
        .filter((n) => n !== undefined)
        .map((n) => [n.lon, n.lat] as [number, number])
      drag = { ...d, from }
      map.getCanvas().style.cursor = 'grabbing'
    }
    map.on('mousedown', 'vertices', (e) => {
      const f = e.features?.[0]
      if (f) startDrag(e, { node: f.properties.node as number, way: f.properties.way as number })
    })
    map.on('mousedown', 'midpoints', (e) => {
      const f = e.features?.[0]
      if (f) startDrag(e, { way: f.properties.way as number, index: f.properties.index as number })
    })
    map.on('mousemove', (e) => {
      if (!drag) return
      drag.pos = [e.lngLat.lng, e.lngLat.lat]
      // dragging a node near another node: show it snapped there
      drag.snap = drag.node !== undefined ? nodeNear(e.point, drag.node) : null
      const sn = drag.snap !== null ? store.state.graph.node(drag.snap) : undefined
      // else near a segment of another way: show it snapped onto the line
      drag.edge = !sn && drag.node !== undefined ? edgeNear(e.point, drag.node) : null
      if (sn) drag.pos = [sn.lon, sn.lat]
      else if (drag.edge) drag.pos = [drag.edge.lon, drag.edge.lat]
      dragSource()?.setData({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Point', coordinates: drag.pos }, properties: {} },
          ...drag.from.map((p) => ({
            type: 'Feature' as const,
            geometry: { type: 'LineString' as const, coordinates: [p, drag!.pos!] },
            properties: {},
          })),
        ],
      })
    })
    map.on('mouseup', () => {
      if (!drag) return
      if (!drag.pos) {
        // a click without moving: keep the default click behaviour
        drag = null
        map.getCanvas().style.cursor = ''
        return
      }
      const d = drag
      drag = null
      map.getCanvas().style.cursor = ''
      if (!d.pos) return
      const [lon, lat] = d.pos
      const clear = () => dragSource()?.setData({ type: 'FeatureCollection', features: [] })
      // a coastline that is also a boundary line: ask to separate it first, then move the node
      // at the same place on the new coastline way
      const idx = d.node !== undefined ? (store.state.graph.way(d.way)?.nodes.indexOf(d.node) ?? -1) : -1
      void store.guardShared(d.way).then((r) => {
        if (r === 'cancel') return clear()
        let node = d.node
        let way = d.way
        if (r === 'rerun') {
          const nw = store.state.graph.way(store.state.selected[0])
          if (nw) {
            way = nw.id
            if (node !== undefined && idx >= 0) node = nw.nodes[idx]
          }
        }
        // released on another node: merge into it, so the ends really meet
        const done =
          node !== undefined && d.snap != null
            ? store.connectNodes(node, d.snap)
            : node !== undefined && d.edge
              ? store.connectToWay(node, d.edge.way, d.edge.index, d.edge.lon, d.edge.lat)
              : node !== undefined
              ? store.moveNode(node, lon, lat)
              : store.addNode(way, d.index!, lon, lat)
        void done.finally(clear)
      })
    })

    // ---- double click on a way: add a node there (like iD); no zoom then
    map.on('dblclick', (e) => {
      // double click ends a hand drawn way: no zoom
      if (store.state.draft || store.state.drawing || Date.now() - lastDraftClick < 500) {
        e.preventDefault()
        return
      }
      if (store.state.drawing || store.state.draft || store.state.moving || store.state.redraw) return
      const f = pick(['live-line', 'live-selected', 'live-selected-casing', 'boundary-line', 'boundary-member', 'boundary-selected'], e)
      if (!f) return
      e.preventDefault()
      const wayId = f.properties.id as number
      const g = store.state.graph
      const w = g.way(wayId)
      if (!w) return
      // closest segment on screen, and the point on it
      let best: { i: number; t: number; d: number } | null = null
      for (let i = 0; i < w.nodes.length - 1; i++) {
        const a = g.node(w.nodes[i])
        const b = g.node(w.nodes[i + 1])
        if (!a || !b) continue
        const pa = map.project([a.lon, a.lat])
        const pb = map.project([b.lon, b.lat])
        const dx = pb.x - pa.x
        const dy = pb.y - pa.y
        const len = dx * dx + dy * dy
        const t = len ? Math.max(0, Math.min(1, ((e.point.x - pa.x) * dx + (e.point.y - pa.y) * dy) / len)) : 0
        const d = Math.hypot(pa.x + t * dx - e.point.x, pa.y + t * dy - e.point.y)
        if (!best || d < best.d) best = { i, t, d }
      }
      if (!best || best.t <= 0.001 || best.t >= 0.999) return // on an existing node
      const a = g.node(w.nodes[best.i])!
      const b = g.node(w.nodes[best.i + 1])!
      const lon = a.lon + best.t * (b.lon - a.lon)
      const lat = a.lat + best.t * (b.lat - a.lat)
      void store.addNode(wayId, best.i, lon, lat).then(() => {
        const nw = store.state.graph.way(wayId)
        if (nw) store.select(store.state.selected.includes(wayId) ? store.state.selected : [wayId], nw.nodes[best!.i + 1])
      })
    })

    // ---- shift + drag: draw a box, every node inside is merged into one
    const boxEl = document.createElement('div')
    boxEl.className = 'merge-box'
    map.getCanvasContainer().appendChild(boxEl)
    let box: { x0: number; y0: number; x1: number; y1: number } | null = null
    let suppressClick = false
    let lastContinue: { t: number; x: number; y: number } | null = null
    const onDown = (e: MouseEvent) => {
      if (!e.shiftKey || e.button !== 0 || store.state.drawing || store.state.draft || store.state.moving || store.state.redraw) return
      const r = map.getCanvas().getBoundingClientRect()
      box = { x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top }
      map.dragPan.disable()
    }
    const onMove = (e: MouseEvent) => {
      if (!box) return
      const r = map.getCanvas().getBoundingClientRect()
      box.x1 = e.clientX - r.left
      box.y1 = e.clientY - r.top
      const [x, y, w, h] = [Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0)]
      Object.assign(boxEl.style, { display: w > 4 || h > 4 ? 'block' : 'none', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
    }
    const onUp = () => {
      if (!box) return
      const b = box
      box = null
      boxEl.style.display = 'none'
      map.dragPan.enable()
      // a small move is a shift+click (add a way to the selection), not a box
      if (Math.abs(b.x1 - b.x0) < 5 && Math.abs(b.y1 - b.y0) < 5) return
      suppressClick = true // the click that ends the box is not a selection
      const [x0, x1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)]
      const [y0, y1] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)]
      const g = store.state.graph
      const inBoxPx = (id: number) => {
        const n = g.node(id)
        if (!n) return false
        const p = map.project([n.lon, n.lat])
        return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1
      }
      // a box only selects, it never changes the data:
      // zoomed out it adds the coastlines in the box to the selection, zoomed in it picks the nodes
      // (merge, split, align… are then in the right click menu)
      if (map.getZoom() < NODE_PICK_ZOOM) {
        const cur = store.state.selected
        const add = g
          .coastlines()
          .filter((w) => !cur.includes(w.id) && w.nodes.some(inBoxPx))
          .map((w) => w.id)
        if (!add.length) return store.msg('info', 'no coastline in the box')
        store.select([...cur, ...add])
        store.msg('info', `${add.length} way(s) added to the selection (${cur.length + add.length} selected)`)
        return
      }
      const inside = new Set<number>()
      for (const w of g.ways()) for (const id of w.nodes) if (!inside.has(id) && inBoxPx(id)) inside.add(id)
      if (!inside.size) return
      const picked = store.state.pickedNodes
      const nodes = [...picked, ...[...inside].filter((id) => !picked.includes(id))]
      store.set({ pickedNodes: nodes, selectedNode: nodes[nodes.length - 1] })
      store.msg('info', `${nodes.length} node(s) picked: right click for merge, split, align…`)
    }
    map.getCanvasContainer().addEventListener('mousedown', onDown, true)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)

    // ---- right click: select what is under the mouse and open the menu
    map.on('contextmenu', (e) => {
      e.preventDefault()
      const vertex = pick(['vertices'], e)
      const line = pick(['live-line', 'live-selected', 'live-selected-casing', 'boundary-line', 'boundary-member', 'boundary-selected'], e)
      const cur = store.state.selected
      const picked = store.state.pickedNodes
      // with nodes picked (shift+click), a right click keeps them and opens their menu
      if (picked.length >= 2) {
        store.set({ menu: { x: e.originalEvent.clientX, y: e.originalEvent.clientY } })
        return
      }
      if (vertex) store.select(cur.length ? cur : [vertex.properties.way as number], vertex.properties.node as number)
      else if (line) {
        const id = line.properties.id as number
        store.select(cur.includes(id) ? cur : [id])
      }
      if (vertex || line || cur.length)
        store.set({ menu: { x: e.originalEvent.clientX, y: e.originalEvent.clientY, lon: e.lngLat.lng, lat: e.lngLat.lat } })
      // empty map: the actions for a place (detect the coast here)
      else store.set({ menu: { x: e.originalEvent.clientX, y: e.originalEvent.clientY, lon: e.lngLat.lng, lat: e.lngLat.lat } })
    })

    // ---- Continue mode: preview segment and snapping to coastline nodes
    const SNAP_PX = 12
    const snapNode = (e: maplibregl.MapMouseEvent): number | null => {
      const g = store.state.graph
      let best: number | null = null
      let bd = SNAP_PX
      const q = around(e.point, bd)
      for (const w of g.coastlines()) {
        if (!boxHit(wayBox(g, w), q)) continue
        const all = snapAll(w)
        for (let k = 0; k < w.nodes.length; k++) {
          const id = w.nodes[k]
          if (!all && !openEnd(w, k)) continue
          const n = g.node(id)
          if (!n || !inBox(q, n.lon, n.lat)) continue
          const p = map.project([n.lon, n.lat])
          const d = Math.hypot(p.x - e.point.x, p.y - e.point.y)
          if (d < bd) {
            bd = d
            best = id
          }
        }
      }
      return best
    }
    const drawFrom = (): [number, number] | null => {
      const d = store.state.drawing
      const w = d ? store.state.graph.way(d.wayId) : undefined
      if (!d || !w) return null
      const n = store.state.graph.node(d.atEnd ? w.nodes[w.nodes.length - 1] : w.nodes[0])
      return n ? [n.lon, n.lat] : null
    }
    map.on('mousemove', (e) => {
      if (!store.state.drawing || drag) return
      const from = drawFrom()
      if (!from) return
      const snap = snapNode(e)
      const sn = snap !== null ? store.state.graph.node(snap) : undefined
      const to: [number, number] = sn ? [sn.lon, sn.lat] : [e.lngLat.lng, e.lngLat.lat]
      map.getCanvas().style.cursor = 'crosshair'
      ;(map.getSource('drag') as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'LineString', coordinates: [from, to] }, properties: {} },
          { type: 'Feature', geometry: { type: 'Point', coordinates: to }, properties: {} },
        ],
      })
    })
    const unsubscribe = store.subscribe(() => {
      if (!store.state.drawing && !store.state.redraw && !drag) {
        const src = map.getSource('drag') as GeoJSONSource | undefined
        if (src && map.getCanvas().style.cursor === 'crosshair') {
          src.setData({ type: 'FeatureCollection', features: [] })
          map.getCanvas().style.cursor = ''
        }
      }
    })

    // ---- Redraw mode: preview from the start node through the clicked points to the mouse
    const redrawPreview = (to?: [number, number]) => {
      const r = store.state.redraw
      const src = map.getSource('drag') as GeoJSONSource | undefined
      if (!r || !src) return
      const g = store.state.graph
      const start = g.node(r.from)
      if (!start) return
      const coords: [number, number][] = [[start.lon, start.lat], ...r.points.map((p) => [p.lon, p.lat] as [number, number])]
      if (to) coords.push(to)
      src.setData({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} },
          ...(to ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: to }, properties: {} }] : []),
        ],
      })
    }
    map.on('mousemove', (e) => {
      if (!store.state.redraw || drag) return
      const snap = nodeNear(e.point)
      const sn = snap !== null ? store.state.graph.node(snap) : undefined
      map.getCanvas().style.cursor = 'crosshair'
      redrawPreview(sn ? [sn.lon, sn.lat] : [e.lngLat.lng, e.lngLat.lat])
    })
    // ---- hand drawing preview: the clicked points and the mouse
    let lastDraftClick = 0
    let draftMouse: [number, number] | null = null
    const draftPreview = () => {
      const d = store.state.draft
      const src = map.getSource('drag') as GeoJSONSource | undefined
      if (!d || !src) return
      const coords: [number, number][] = d.points.map((p) => [p.lon, p.lat])
      if (draftMouse) coords.push(draftMouse)
      if (d.kind === 'area' && d.points.length >= 2 && draftMouse) coords.push([d.points[0].lon, d.points[0].lat])
      src.setData({
        type: 'FeatureCollection',
        features: [
          ...(coords.length >= 2 ? [{ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: coords }, properties: {} }] : []),
          ...coords.slice(0, d.points.length + (draftMouse ? 1 : 0)).map((c) => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: c },
            properties: {},
          })),
        ],
      })
      map.getCanvas().style.cursor = 'crosshair'
    }
    map.on('mousemove', (e) => {
      const d = store.state.draft
      if (!d) return
      const snap = snapNode(e) ?? nodeNear(e.point)
      const n = snap !== null ? store.state.graph.node(snap) : undefined
      draftMouse = n ? [n.lon, n.lat] : [e.lngLat.lng, e.lngLat.lat]
      draftPreview()
    })
    let hadDraft = false
    const unsubDraft = store.subscribe(() => {
      const on = !!store.state.draft
      if (on) draftPreview()
      else if (hadDraft) {
        draftMouse = null
        ;(map.getSource('drag') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] })
        map.getCanvas().style.cursor = ''
      }
      hadDraft = on
    })

    const unsubRedraw = store.subscribe(() => {
      if (store.state.redraw) redrawPreview()
    })

    // ---- Move mode (M): the selected ways follow the mouse, connected ways stretch
    let moveFrom: [number, number] | null = null
    let moveDelta: [number, number] = [0, 0]
    const movePreview = () => {
      const m = store.state.moving
      if (!m) return
      const g = store.state.graph
      const moved = new Set(m.nodeIds)
      const ways = new Map<number, OsmWay>()
      for (const id of m.nodeIds) for (const w of g.parentWays(id)) ways.set(w.id, w)
      const at = (id: number): [number, number] | null => {
        const n = g.node(id)
        if (!n) return null
        return moved.has(id) ? [n.lon + moveDelta[0], n.lat + moveDelta[1]] : [n.lon, n.lat]
      }
      const features = [...ways.values()].map((w) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: w.nodes.map(at).filter((p): p is [number, number] => p !== null) },
        properties: {},
      }))
      // the nodes shared with ways that are not moved: they keep the ways joined
      const shared = m.nodeIds.filter((id) => g.parentWays(id).length > 1).map((id) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: at(id)! },
        properties: {},
      }))
      dragSource()?.setData({ type: 'FeatureCollection', features: [...features, ...shared.slice(0, 500)] })
      map.getCanvas().style.cursor = 'move'
    }
    map.on('mousemove', (e) => {
      if (!store.state.moving) return
      if (!moveFrom) moveFrom = [e.lngLat.lng, e.lngLat.lat]
      moveDelta = [e.lngLat.lng - moveFrom[0], e.lngLat.lat - moveFrom[1]]
      movePreview()
    })
    let hadMove = false
    const unsubMove = store.subscribe(() => {
      const on = !!store.state.moving
      if (!on && hadMove) {
        moveFrom = null
        moveDelta = [0, 0]
        dragSource()?.setData({ type: 'FeatureCollection', features: [] })
        map.getCanvas().style.cursor = ''
      }
      hadMove = on
    })

    map.on('click', (e) => {
      if (suppressClick) {
        suppressClick = false
        return
      }
      if (store.state.moving) {
        void store.finishMove(moveDelta[0], moveDelta[1])
        return
      }
      const draft = store.state.draft
      if (draft) {
        lastDraftClick = Date.now()
        // a click on the last point again (or the 2nd click of a double click) finishes
        const last = draft.points[draft.points.length - 1]
        if (last) {
          const p = map.project([last.lon, last.lat])
          if (Math.hypot(p.x - e.point.x, p.y - e.point.y) < 5) {
            void store.finishDraft()
            return
          }
        }
        const snap = snapNode(e) ?? nodeNear(e.point)
        store.draftClick(snap !== null ? { nodeId: snap } : { lon: e.lngLat.lng, lat: e.lngLat.lat })
        return
      }
      if (store.state.redraw) {
        const snap = nodeNear(e.point)
        void store.redrawClick(snap !== null ? { nodeId: snap } : { lon: e.lngLat.lng, lat: e.lngLat.lat })
        return
      }
      if (store.state.drawing) {
        // the 2nd click of a double click (or a click on the same spot) finishes
        const now = Date.now()
        if (lastContinue && now - lastContinue.t < 450 && Math.hypot(e.point.x - lastContinue.x, e.point.y - lastContinue.y) < 8) {
          lastContinue = null
          store.stopContinue()
          return
        }
        lastContinue = { t: now, x: e.point.x, y: e.point.y }
        const d = store.state.drawing
        const w = store.state.graph.way(d.wayId)
        const endNode = w ? (d.atEnd ? w.nodes[w.nodes.length - 1] : w.nodes[0]) : undefined
        // a node of any way, else a point on another way: connect there and finish
        const snap = snapNode(e) ?? nodeNear(e.point, endNode)
        if (snap !== null) {
          void store.continueTo({ nodeId: snap })
          return
        }
        const edge = endNode !== undefined ? edgeNear(e.point, endNode) : null
        if (edge) {
          void store.continueTo({ lon: edge.lon, lat: edge.lat, onWay: { way: edge.way, index: edge.index } })
          return
        }
        void store.continueTo({ lon: e.lngLat.lng, lat: e.lngLat.lat })
        return
      }
      const vertex = pick(['vertices'], e)
      if (store.state.ringSplit) {
        const id = vertex ? (vertex.properties.node as number) : nodeNear(e.point)
        if (id !== null && id !== undefined) void store.finishRingSplit(id)
        else store.set({ ringSplit: null })
        return
      }
      // zoomed out, shift+click on a vertex adds its way (quick selection of several ways), not the node
      if (vertex && !(e.originalEvent.shiftKey && map.getZoom() < NODE_PICK_ZOOM)) {
        // shift+click: pick several nodes (for align / trace from the right click menu)
        if (e.originalEvent.shiftKey) store.toggleNodePick(vertex.properties.node as number)
        else store.select(store.state.selected, vertex.properties.node as number)
        return
      }
      const li = pick(['live-issues'], e)
      if (li) {
        const i = store.state.issues.find((x) => x.issueId === li.properties.issueId)
        if (i) store.focusIssue(i)
        return
      }
      const line = pick(['live-line', 'live-selected', 'live-selected-casing'], e)
      if (line) {
        const id = line.properties.id as number
        const cur = store.state.selected
        const shift = e.originalEvent.shiftKey
        store.select(shift ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id])
        return
      }
      const bl = pick(['boundary-line', 'boundary-member', 'boundary-selected'], e)
      if (bl) {
        const id = bl.properties.id as number
        const cur = store.state.selected
        const shift = e.originalEvent.shiftKey
        store.select(shift ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id])
        return
      }
      // the old coast of a bubble diagram: select the real way, also when the slider hides it
      const dg = pick(['bubble-diag-line'], e)
      if (dg && dg.properties.way !== undefined) {
        const id = Number(dg.properties.way)
        const cur = store.state.selected
        store.select(e.originalEvent.shiftKey ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id])
        return
      }
      const pi = pick(['pmt-issues', 'pmt-issues-line'], e)
      if (pi) {
        store.focusIssue(pipelineIssue(pi.properties, [e.lngLat.lng, e.lngLat.lat]))
        if (map.getZoom() < EDIT_MIN_ZOOM) map.flyTo({ center: e.lngLat, zoom: 15 })
        return
      }
      const pc = pick(['pmt-coast', 'pmt-coast-ghost'], e)
      if (pc && map.getZoom() < EDIT_MIN_ZOOM) {
        map.flyTo({ center: e.lngLat, zoom: EDIT_MIN_ZOOM + 1 })
        return
      }
      store.select([])
    })
    for (const l of ['live-line', 'boundary-line', 'boundary-member', 'vertices', 'midpoints', 'live-issues', 'pmt-issues', 'pmt-issues-line', 'bubble-diag-line']) {
      map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''))
    }
    // selection pulse: the yellow glow breathes so it never gets lost
    let pulsing = false
    const pulse = setInterval(() => {
      if (!store.state.selected.length) {
        if (pulsing) for (const id of ['live-selected', 'boundary-selected']) map.getLayer(id) && map.setPaintProperty(id, 'line-opacity', 1)
        pulsing = false
        return
      }
      pulsing = true
      const o = 0.75 + 0.25 * Math.sin(Date.now() / 300)
      for (const id of ['live-selected', 'boundary-selected'])
        if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', o)
    }, 150)

    return () => {
      map.getCanvasContainer().removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      unsubRedraw()
      unsubDraft()
      unsubMove()
      clearInterval(pulse)
      clearTimeout(readTimer)
      unsubscribe()
      mapRef = null
      styleReady = false
      map.remove()
    }
  }, [serverName])

  const setData = (id: string, data: GeoJSON.FeatureCollection) => {
    const map = mapRef
    if (!map) return
    const src = map.getSource(id) as GeoJSONSource | undefined
    // the sources exist once the style is parsed; before that, wait for it
    if (src) src.setData(data)
    else map.once('styledata', () => (map.getSource(id) as GeoJSONSource | undefined)?.setData(data))
  }

  useEffect(() => {
    const map = mapRef
    if (map?.getLayer('satellite')) {
      setImagery(map, imageryById(imagery))
      setBackground(map, background, satBrightness)
      applyLayers(map, layers, background === 'satellite')
    }
  }, [background, satBrightness, layers, imagery])
  const year = useStore((s) => s.year)
  const issueTypes = useStore((s) => s.issueTypes)
  const issueMaxPriority = useStore((s) => s.issueMaxPriority)
  // the line color follows the issue filter too: a way with only hidden or ignored issues is green
  const ignoredSet = useStore((s) => s.ignored)
  const shownIssues = useMemo(
    () => issues.filter((i) => !ignoredSet.has(i.issueId) && issueShown(i, issueTypes, issueMaxPriority)),
    [issues, ignoredSet, issueTypes, issueMaxPriority],
  )
  useEffect(() => setData('live', timed('live lines', () => liveData(graph, shownIssues, selected, year))), [graph, shownIssues, selected, year])
  // the land / water preview and the land changes are slow on big areas: only when shown,
  // and after the edits stop for a moment (not on every step of a drag)
  // a selected node with an issue (or ways whose dates clash there): a popup that says what to do
  const selectedNodeId = useStore((s) => s.selectedNode)
  // not while drawing or moving: the popup would sit on the map where you click next
  const editing = useStore((s) => !!(s.drawing || s.draft || s.redraw || s.moving))
  useEffect(() => {
    const map = mapRef
    if (!map || selectedNodeId === null || editing) return
    const n = graph.node(selectedNodeId)
    if (!n) return
    const all = nodeReport(graph, issues, selectedNodeId)
    // only the issue types picked in the Issues tab; a date clash is a 'Variant not joined'
    const r = {
      ...all,
      issues: all.issues.filter((i) => issueShown(i, issueTypes, issueMaxPriority)),
      clashRole: issueTypes.includes('variant_open') ? all.clashRole : null,
    }
    if (!r.issues.length && !r.clashRole) return
    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: '360px', className: 'node-popup', offset: 14 })
      .setLngLat([n.lon, n.lat])
      .setDOMContent(nodePopupContent(r, (id) => store.select([id])))
      .addTo(map)
    return () => {
      popup.remove()
    }
  }, [selectedNodeId, graph, issues, editing, issueTypes, issueMaxPriority])
  const previewOn = useStore((s) => s.layers.waterPreview)
  const bubblesOn = useStore((s) => s.layers.bubbles)
  useEffect(() => {
    const t = setTimeout(() => {
      setData('waterPreview', previewOn ? timed('land / water preview', () => waterPreview(graph, year)) : EMPTY_FC)
      setData('bubbles', bubblesOn ? timed('land changes by date', () => bubblesGeoJSON(graph, year)) : EMPTY_FC)
    }, 250)
    return () => clearTimeout(t)
  }, [graph, year, previewOn, bubblesOn])
  useEffect(() => {
    const map = mapRef
    if (!map) return
    // the style is ready after 'load' (isStyleLoaded() is false while tiles load)
    if (styleReady) setMapYear(map, year)
    else map.once('load', () => setMapYear(map, store.state.year))
  }, [year])
  useEffect(
    () => setData('boundaries', timed('boundaries', () => boundaryData(graph, selected, showBoundaries, area?.relId ?? null))),
    [graph, selected, showBoundaries, area?.relId],
  )
  useEffect(() => {
    setData('marks', {
      type: 'FeatureCollection',
      features: marks.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: {} })),
    })
    const map = mapRef
    if (map && marks.length) {
      let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity]
      for (const [x, y] of marks) {
        w = Math.min(w, x)
        e = Math.max(e, x)
        s = Math.min(s, y)
        n = Math.max(n, y)
      }
      map.fitBounds([[w, s], [e, n]], { padding: 120, maxZoom: 18 })
    }
  }, [marks])
  useEffect(() => {
    const features: GeoJSON.Feature[] = area
      ? [
          ...area.polygons.map((rings) => ({
            type: 'Feature' as const,
            geometry: { type: 'Polygon' as const, coordinates: rings },
            properties: { kind: 'polygon' },
          })),
          ...area.open.map((coords) => ({
            type: 'Feature' as const,
            geometry: { type: 'LineString' as const, coordinates: coords },
            properties: { kind: 'open' },
          })),
          // where the ring breaks
          ...area.problems.gaps.map((gp) => ({
            type: 'Feature' as const,
            geometry: { type: 'LineString' as const, coordinates: [gp.from, gp.to] },
            properties: { kind: 'gap' },
          })),
          ...area.problems.ends.map((e) => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: e.at },
            properties: { kind: 'end' },
          })),
          ...area.problems.branches.map((b) => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: b.at },
            properties: { kind: 'branch' },
          })),
        ]
      : []
    setData('area', { type: 'FeatureCollection', features })
  }, [area])
  useEffect(() => {
    const map = mapRef
    if (!map) return
    const project: Project = (p) => map.project(p)
    // nodes only of the ways drawn now (the time filter hides some), and only zoomed in:
    // far out, a long selection is a cloud of dots that hides the lines
    const shown = map.getZoom() < EDIT_MIN_ZOOM - 2 ? [] : selected.filter((id) => {
      const w = graph.way(id)
      return !!w && (w.tags.natural !== 'coastline' || activeIn(w, year))
    })
    setData('vertices', vertexData(graph, shown, selectedNode, project, pickedNodes, map.getZoom()))
    setData('midpoints', midpointData(graph, shown, project, map.getZoom()))
  }, [graph, selected, selectedNode, zoomTick, pickedNodes, year])
  // the markers follow the filter of the Issues tab
  useEffect(() => setData('liveIssues', issueData(issues, ignored, issueTypes, issueMaxPriority)), [issues, ignored, issueTypes, issueMaxPriority])
  // pmtiles issues that are done, ignored or no longer in OHM (ways deleted or edited after the run) are hidden
  const pipelineInView = useStore((s) => s.pipeline)
  const fixedSet = useStore((s) => s.fixed)
  const pipelineSince = useStore((s) => s.pipelineSince)
  const loadedTiles = useStore((s) => s.loadedTiles)
  const hiddenPipeline = useMemo(() => {
    const liveIds = new Set(issues.map((i) => i.issueId))
    const ctx = { since: pipelineSince, isLoaded: store.isLoaded }
    return pipelineInView.filter((i) => issueStatus(i, graph, liveIds, ignoredSet, fixedSet, ctx) !== 'open').map((i) => i.issueId)
  }, [pipelineInView, graph, issues, ignoredSet, fixedSet, pipelineSince, loadedTiles])
  useEffect(() => {
    const map = mapRef
    if (!map) return
    const apply = () => {
      if (!map.getLayer('pmt-issues')) return
      const common = [
        ['in', ['get', 'type'], ['literal', issueTypes]],
        ['<=', ['to-number', ['get', 'priority']], issueMaxPriority],
        ['!', ['in', ['to-string', ['get', 'issue_id']], ['literal', hiddenPipeline]]],
      ]
      // points as rings, lines (a duplicate way, a gap) as the line: a circle layer would put a ring on every vertex
      map.setFilter('pmt-issues', ['all', ['==', ['geometry-type'], 'Point'], ...common] as never)
      for (const id of ['pmt-issues-line', 'pmt-issues-line-label'])
        if (map.getLayer(id)) map.setFilter(id, ['all', ['!=', ['geometry-type'], 'Point'], ...common] as never)
    }
    if (styleReady) apply()
    else map.once('load', apply)
  }, [issueTypes, issueMaxPriority, hiddenPipeline])
  useEffect(() => {
    setData('focus', {
      type: 'FeatureCollection',
      features: focus ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [focus.lon, focus.lat] }, properties: {} }] : [],
    })
  }, [focus])

  return <div ref={el} className="map" />
}

export function toggleLayer(id: string, on: boolean) {
  mapRef?.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
}
