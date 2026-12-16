import { useSyncExternalStore } from 'react'
import { HASHTAG, withHashtag } from './osm/changesetComment'
import * as auth from './api/auth'
import * as api from './api/osm'
import * as overpass from './api/overpass'
import { confirmAsk, confirmChoice } from './ui/confirm'
import type { BubblePopupInfo } from './ui/bubblePopup'
import { EDIT_MIN_ZOOM, FRESH_MS, LOAD_TILE_ZOOM, SERVERS, loadServer, saveServer, type Server, type ServerName } from './config'
import { Graph, type GraphSnapshot } from './osm/graph'
import { idbGet, idbSet } from './persist'
import * as ops from './osm/ops'
import { OpError, TagConflictError, type Membership, type OpResult } from './osm/ops'
import { MARKS_URL, deleteMark, fetchMarks, putMark, type Mark } from './api/marks'
import { changeCount, diff, osmXml, preflight, type Changes, type DiffResultItem } from './osm/osmchange'
import { key, type Entity, type Issue, type IssueType, type OsmNode, type OsmRelation, type OsmWay, type Tags } from './osm/types'
import { parseOsmXml, type OsmFile } from './osm/parse'
import { validate } from './osm/validate'
import { DEFAULT_ISSUE_TYPES, issueStatus } from './issues'
import { defaultLayers } from './map/layers'
import { checkPaste, endKeys, openEnds, pointKey, relationPolygons, ringProblems, type MemberGeometry, type RingProblems } from './osm/rings'
import { distanceM } from './osm/geo'
import { tileKey, tilesForBounds, type Bounds } from './tiles'
import { timed } from './perf'

function loadFilter<T>(k: string, def: T): T {
  try {
    const v = localStorage.getItem('issueFilter.' + k)
    return v === null ? def : (JSON.parse(v) as T)
  } catch {
    return def
  }
}

function loadYear(): number | null {
  try {
    const v = localStorage.getItem('year')
    return v === null || v === '' ? null : Number(v)
  } catch {
    return null
  }
}

export interface Message {
  id: number
  kind: 'info' | 'warn' | 'error'
  text: string
  /** a newer message of the same group replaces this one */
  group?: string
}

export interface PendingConflict {
  conflicts: Record<string, [string, string]>
  retry: (resolved: Tags) => void
}

export interface PasteItem {
  relId: number
  role: string
  name: string
  detail: string
  status: 'checking' | 'ok' | 'open' | 'error' | 'member'
  /** open ends before and after the paste */
  before?: number
  after?: number
  error?: string
  checked: boolean
  /** where the ring would be open after the paste */
  openAt?: [number, number][]
}

export type DraftKind = 'line' | 'area'
export interface Draft {
  kind: DraftKind
  /** clicked points: an existing node (snapped) or a new position */
  points: ({ nodeId: number; lon: number; lat: number } | { lon: number; lat: number })[]
}

export interface State {
  server: ServerName
  user: string | null
  past: Graph[]
  graph: Graph
  future: Graph[]
  issues: Issue[]
  /** Pipeline issues in the tiles the map has loaded. */
  pipeline: Issue[]
  selected: number[]
  selectedNode: number | null
  /** splitting a closed way: its first node is picked, waiting for the second */
  ringSplit: { wayId: number; nodeId: number } | null
  /** nodes picked with shift+click, in order */
  pickedNodes: number[]
  /** satellite photos used for the edits of this session, for imagery_used of the changeset */
  imageryUsed: string[]
  busy: string | null
  /** tiles of the current download: done / total, for the progress bar */
  loadProgress: { done: number; total: number } | null
  loadedTiles: ReadonlySet<string>
  messages: Message[]
  ignored: ReadonlySet<string>
  fixed: ReadonlySet<string>
  /** done / ignored marks shared by all editors (worker/), by issue id */
  issueMarks: ReadonlyMap<string, Mark>
  focus: Issue | null
  tagConflict: PendingConflict | null
  autoLoad: boolean
  background: 'land' | 'satellite'
  /** satellite imagery id: 'esri', 'bing', 'wayback:<num>:<date>' */
  imagery: string
  /** cut: the source way leaves the relations when they are pasted. */
  /** What was copied: the tags, or the relation memberships (cut: the source leaves them on paste). */
  clipboard: { from: number; kind: 'tags' | 'relations'; tags: Tags; memberships: Membership[]; cut: boolean } | null
  /** Relations to paste, each checked so its ring stays closed. */
  paste: { from: number; targets: number[]; cut: boolean; items: PasteItem[] } | null
  /** right click menu; lon/lat when opened on the empty map */
  menu: { x: number; y: number; lon?: number; lat?: number } | null
  /** Redraw mode: replace the part of a way between two of its nodes by clicked points. */
  redraw: { wayId: number; from: number; points: (ops.DrawPoint & { lon: number; lat: number })[] } | null
  /** Continue mode: each map click adds a node to this end of the way. */
  drawing: { wayId: number; atEnd: boolean } | null
  /** a new way being drawn by hand from the toolbar (like iD's Add line / Add area) */
  draft: Draft | null
  /** time filter: the map shows this year, null = all dates */
  year: number | null
  /** issue filter (Issues tab): the map markers and the node popup follow it too */
  issueTypes: IssueType[]
  issueMaxPriority: number
  /** the issue list also shows fixed and ignored issues */
  issueShowDone: boolean
  /** date of the pipeline run (summary.created), to drop pmtiles issues OHM no longer has */
  pipelineSince?: string
  /** Move mode (M): these nodes follow the mouse until a click */
  moving: { nodeIds: number[] } | null
  /** Follow chain running in the background. */
  chain: { wayId: number; ways: number; round: number } | null
  /** Load and show boundary ways with the coastlines. */
  showBoundaries: boolean
  /** Satellite brightness, 0.2 (dark) to 1 (normal). */
  satBrightness: number
  /** land change problem picked on the map: its ways, in the panel at the top right */
  bubbleInfo: BubblePopupInfo | null
  /** layer toggles of the layers menu */
  layers: Record<string, boolean>
  layersOpen: boolean
  /** relations whose geometry is being fetched for the ring check, and a counter that changes when one arrives */
  ringLoading: number[]
  ringTick: number
  /** Lock boundaries: coastlines that are also boundaries are separated before an edit, and
   *  nodes used by a boundary way that is not a coastline can not be moved or deleted. */
  lockBoundaries: boolean
  /** Move tags dialog between the 1st and the 2nd selected way. */
  moveTagsDialog: { from: number; to: number } | null
  /** Red marks on the map: points to look at (for example where a paste would break a ring). */
  marks: [number, number][]
  /** Boundary area shown on the map for a relation of the selected way. */
  area: {
    relId: number
    name: string
    status: 'loading' | 'ok' | 'error'
    polygons: [number, number][][][]
    open: [number, number][][]
    problems: RingProblems
    /** Loaded ways that close (or shrink) the open ring if added. */
    suggestions: { wayId: number; role: string; after: number; coastline: boolean }[]
    /** Open ends that sit on the middle of a loaded way: split it there first. */
    splits: { wayId: number; nodeId: number; at: [number, number]; coastline: boolean }[]
    /** Chains of loaded ways that join two open ends: add them all. */
    chains: { wayIds: number[]; role: string; after: number }[]
    /** Gaps between two coastline ends: close the coast and the ring closes too. */
    coastGaps: { nodeA: number; nodeB: number; ways: number[]; distanceM: number; at: [number, number] }[]
    /** Members whose removal closes (or shrinks) the open ring: extra or duplicate members. */
    removals: { wayId: number; after: number }[]
  } | null
}

const MAX_WAYS = 50_000
let msgId = 0

/** Relations with more members than this are not loaded on their own (the ring check and the
 *  area): their geometry is huge (an empire) and slows the editor. The user can still ask. */
/** Edits that move or delete the given nodes: blocked on border nodes while boundaries are locked. */
const NODE_MOVING = new Set(['move node', 'delete node', 'move', 'merge nodes', 'connect nodes'])

export const BIG_RELATION = 1000
export function isBigRelation(r: OsmRelation | undefined) {
  return !!r && r.members.length > BIG_RELATION
}

function readSet(k: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(k) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
function writeSet(k: string, s: ReadonlySet<string>) {
  try {
    localStorage.setItem(k, JSON.stringify([...s]))
  } catch {
    /* storage blocked */
  }
}

function readBackground(): 'land' | 'satellite' {
  try {
    return localStorage.getItem('background') === 'satellite' ? 'satellite' : 'land'
  } catch {
    return 'land'
  }
}

function readNumber(k: string, def: number): number {
  try {
    const v = Number(localStorage.getItem(k))
    return localStorage.getItem(k) !== null && Number.isFinite(v) ? v : def
  } catch {
    return def
  }
}

/** Max distance to snap a way end onto the other way's node before cutting (Replace). */
const CUT_TOLERANCE_M = 50

class Store {
  state: State = {
    server: loadServer(),
    user: null,
    past: [],
    graph: new Graph(),
    future: [],
    issues: [],
    pipeline: [],
    selected: [],
    selectedNode: null,
    ringSplit: null,
    pickedNodes: [],
    loadProgress: null,
    imageryUsed: readImageryUsed(),
    busy: null,
    loadedTiles: new Set(),
    messages: [],
    ignored: readSet('ignored'),
    fixed: readSet('fixed'),
    issueMarks: new Map(),
    focus: null,
    tagConflict: null,
    autoLoad: true,
    background: readBackground(),
    imagery: (() => {
      try {
        return localStorage.getItem('imagery') ?? 'esri'
      } catch {
        return 'esri'
      }
    })(),
    clipboard: null,
    paste: null,
    menu: null,
    drawing: null,
    draft: null,
    moving: null,
    year: loadYear(),
    issueTypes: loadFilter<IssueType[]>('types', DEFAULT_ISSUE_TYPES),
    issueMaxPriority: loadFilter('maxPriority', 3),
    issueShowDone: loadFilter('showDone', false),
    redraw: null,
    chain: null,
    showBoundaries: true,
    satBrightness: readNumber('satBrightness', 0.6),
    bubbleInfo: null,
    layers: defaultLayers(),
    layersOpen: false,
    ringLoading: [],
    ringTick: 0,
    lockBoundaries: (() => {
      try {
        return localStorage.getItem('lockBoundaries') !== '0'
      } catch {
        return true
      }
    })(),
    area: null,
    marks: [],
    moveTagsDialog: null,
  }
  private listeners = new Set<() => void>()
  /** entity key -> time it was loaded from the API or uploaded */
  private fresh = new Map<string, number>()
  /** ways that came from the boundary download (members of boundary relations or tagged boundary) */
  readonly boundaryDownload = new Set<number>()
  private loading = new Set<string>()

  get server(): Server {
    return SERVERS[this.state.server]
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  set(p: Partial<State>) {
    this.state = { ...this.state, ...p }
    this.listeners.forEach((l) => l())
  }

  msg(kind: Message['kind'], text: string, group?: string) {
    const m = { id: ++msgId, kind, text, group }
    // the same text again (a key pressed twice): show it once; a message of the same group
    // (the steps of an upload) takes the place of the one before
    const rest = this.state.messages.filter((x) => (x.text !== text || x.kind !== kind) && (!group || x.group !== group))
    this.set({ messages: [...rest.slice(-4), m] })
    if (kind !== 'error') setTimeout(() => this.dismiss(m.id), 8000)
  }

  dismiss(id: number) {
    this.set({ messages: this.state.messages.filter((m) => m.id !== id) })
  }

  // ---------------------------------------------------------------- graph

  isLoaded = (p: [number, number]) => this.state.loadedTiles.has(tileKey(p[0], p[1], LOAD_TILE_ZOOM))

  private setGraph(graph: Graph, extra: Partial<State> = {}, history = true) {
    const issues = timed(`validate (${graph.ways().length} ways)`, () => validate(graph, { isLoaded: this.isLoaded }))
    const p: Partial<State> = { graph, issues, ...extra }
    if (history) {
      p.past = [...this.state.past.slice(-99), this.state.graph]
      p.future = []
    }
    this.set(p)
    this.scheduleSave()
    // the shown area follows the edits (a fix removes its red marks)
    const a = this.state.area
    if (a && a.status === 'ok') {
      const next = this.computeArea(a.relId, a.name)
      if (next) this.set({ area: next })
    }
  }

  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private savedLocal: unknown = null
  private restoring = true
  /** an edit not written to IndexedDB yet */
  savePending = false
  /** the next selection comes from a list (Changes): the sidebar keeps its tab */
  keepTab = false

  /** Save the edits (debounced) so a reload keeps them. Only when the edits changed. */
  private scheduleSave() {
    if (this.restoring) return
    const local = this.state.graph.local
    if (local === this.savedLocal) return
    clearTimeout(this.saveTimer)
    this.savePending = true
    this.saveTimer = setTimeout(() => {
      const g = this.state.graph
      this.savedLocal = g.local
      void idbSet(`edits:${this.state.server}`, g.hasChanges() ? g.snapshot() : undefined).finally(() => {
        this.savePending = false
      })
    }, 400)
  }

  /**
   * Put one entity back as it is on the server. A deleted way also gets its deleted nodes back,
   * so it can be drawn and uploaded again.
   */
  revert(type: 'node' | 'way' | 'relation', id: number) {
    const g = this.state.graph
    const local = new Map(g.local)
    local.delete(key(type, id))
    if (type === 'way') {
      const base = g.baseEntity('way', id)
      if (base?.type === 'way') for (const n of base.nodes) if (local.get(key('node', n)) === null) local.delete(key('node', n))
    }
    this.setGraph(g.withLocal(local))
    this.msg('info', `${type} ${id} is back as on the server`)
  }

  private resolving = false

  /**
   * Modified or deleted entities with no known version (nodes from Overpass geometry):
   * ask the server for their current version and fill it in, keeping the local edits.
   * Entities gone on the server are dropped from the changes. Returns how many were fixed.
   */
  async resolveVersions(): Promise<number> {
    if (this.resolving) return 0
    const g0 = this.state.graph
    const c = diff(g0)
    const unknown = [...c.modify, ...c.delete].filter((e) => e.version < 1 && e.id > 0)
    if (!unknown.length) return 0
    this.resolving = true
    try {
      const byType: Record<'node' | 'way' | 'relation', number[]> = { node: [], way: [], relation: [] }
      for (const e of unknown) byType[e.type].push(e.id)
      const server: Entity[] = []
      for (const type of ['node', 'way', 'relation'] as const)
        if (byType[type].length) server.push(...(await api.fetchMany(this.server, type, byType[type])))
      let g = this.state.graph
      const local = new Map(g.local)
      const gone: string[] = []
      const moved: string[] = []
      for (const e of server) {
        const k = key(e.type, e.id)
        if ((e.tags as Record<string, string>)._deleted) {
          // deleted on the server: nothing to upload for it
          local.delete(k)
          gone.push(k)
          continue
        }
        const mine = local.get(k)
        if (mine) {
          local.set(k, { ...mine, version: e.version } as Entity)
          const was = g.baseEntity(e.type, e.id)
          if (e.type === 'node' && was?.type === 'node' && (was.lon !== e.lon || was.lat !== e.lat)) moved.push(k)
        }
      }
      g = g.withLocal(local).merge(server.filter((e) => !(e.tags as Record<string, string>)._deleted))
      this.setGraph(g, {}, false)
      if (gone.length) this.msg('warn', `${gone.length} item(s) were already deleted on the server, removed from your changes`)
      if (moved.length)
        this.msg('warn', `${moved.length} node(s) moved on the server since you loaded them (${moved.slice(0, 3).join(', ')}…): check them before upload`)
      return unknown.length
    } catch (e) {
      this.msg('error', `could not get versions from the server: ${e instanceof Error ? e.message : String(e)}`)
      return 0
    } finally {
      this.resolving = false
    }
  }

  /**
   * Forget the downloaded data to make the editor fast again. The edits stay (with the server
   * version of what they change), the undo history is cleared, and the view loads again.
   */
  /** save the loaded data and the edits as a .osm file */
  downloadOsm() {
    const blob = new Blob([osmXml(this.state.graph, 'OHM Coastline Editor')], { type: 'application/xml' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `ohm-coastlines-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.osm`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  /**
   * Open a .osm file (dropped on the map): its data joins the loaded data, and its changes
   * (action="modify" / "delete", new entities) become local edits. Ctrl+Z takes the changes back.
   */
  async importOsm(file: File) {
    let f: OsmFile
    try {
      f = parseOsmXml(await file.text())
    } catch (e) {
      return this.msg('error', `could not read ${file.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
    const nChanges = f.edited.length + f.deleted.length
    if (!f.base.length && !nChanges) return this.msg('warn', `${file.name}: no OSM data found`)
    if (nChanges && this.state.graph.hasChanges()) {
      const ok = await confirmAsk({
        title: 'Load the changes of the file?',
        message: `${file.name} has ${nChanges} change(s). They are added on top of your ${this.state.graph.local.size} change(s). Ctrl+Z takes them back.`,
        ok: 'Load',
      })
      if (!ok) return
    }
    // server data first (a newer version already loaded wins), then the edits as one undo step.
    // Deleted entities go in as server data too: a delete is only uploaded when its server version is known
    this.setGraph(this.state.graph.merge([...f.base, ...f.deleted.filter((e) => e.id > 0)]), {}, false)
    let g = this.state.graph
    // new entities get ids of this session, so they do not clash with the ones already drawn
    const ids = new Map<string, number>()
    for (const e of f.edited) {
      if (e.id >= 0) continue
      const [id, next] = g.newId()
      ids.set(key(e.type, e.id), id)
      g = next
    }
    const id = (type: Entity['type'], i: number) => ids.get(key(type, i)) ?? i
    const edited = f.edited.map((e): Entity => {
      if (e.type === 'node') return { ...e, id: id('node', e.id) }
      if (e.type === 'way') return { ...e, id: id('way', e.id), nodes: e.nodes.map((n) => id('node', n)) }
      return { ...e, id: id('relation', e.id), members: e.members.map((m) => ({ ...m, ref: id(m.type, m.ref) })) }
    })
    if (edited.length) g = g.put(...edited)
    for (const e of f.deleted) if (e.id > 0) g = g.remove(e.type, e.id)
    if (nChanges) this.setGraph(g)
    void this.loadServerVersions(f.edited.filter((e) => e.id > 0 && !this.state.graph.baseEntity(e.type, e.id)))
    const ways = [...f.base, ...edited].filter((e) => e.type === 'way').length
    this.msg('info', `opened ${file.name}: ${ways} way(s), ${nChanges} change(s)`)
    // show the file area: its coastlines (boundary ways in the file can cover a much bigger area)
    const all = [...f.base, ...edited]
    const coastNodes = new Set(all.flatMap((e) => (e.type === 'way' && e.tags.natural === 'coastline' ? e.nodes : [])))
    const ns = all.filter(
      (e): e is OsmNode => e.type === 'node' && Number.isFinite(e.lon) && (!coastNodes.size || coastNodes.has(e.id)),
    )
    if (!ns.length) return
    const lons = ns.map((n) => n.lon)
    const lats = ns.map((n) => n.lat)
    void import('./map/MapView').then(({ mapRef: map }) =>
      map?.fitBounds(
        [
          [Math.min(...lons), Math.min(...lats)],
          [Math.max(...lons), Math.max(...lats)],
        ],
        { padding: 40, duration: 0 },
      ),
    )
  }

  /** Get the server version of edited entities that are not loaded, to show what changed. */
  private async loadServerVersions(es: Entity[]) {
    try {
      for (const type of ['way', 'relation', 'node'] as const) {
        const ids = es.filter((e) => e.type === type).map((e) => e.id)
        for (let i = 0; i < ids.length; i += 100) {
          const got = await api.fetchMany(this.server, type, ids.slice(i, i + 100))
          this.setGraph(this.state.graph.merge(got), {}, false)
        }
      }
    } catch {
      /* offline: the list shows "server version not loaded" */
    }
  }

  clearLoaded() {
    if (this.state.busy) return this.msg('warn', 'wait until the current task ends')
    const g = Graph.fromSnapshot(this.state.graph.snapshot())
    this.fresh.clear()
    this.relGeoCache.clear()
    this.ringQueue = []
    this.ringFailed.clear()
    this.boundaryDownload.clear()
    this.set({ draft: null, drawing: null, redraw: null, ringSplit: null, pickedNodes: [], menu: null, moving: null, area: null, marks: [], ringLoading: [] })
    this.setGraph(g, { selected: [], selectedNode: null, focus: null, loadedTiles: new Set(), past: [], future: [] }, false)
    const n = g.local.size
    this.msg('info', `downloaded data cleared${n ? `, your ${n} change(s) are kept` : ''}. Move the map to load the area again`)
    void import('./map/MapView').then(({ mapRef: map }) => {
      const b = map?.getBounds()
      if (map && b) void this.loadBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom())
    })
  }

  /** Drop every local edit (it can be undone with Ctrl+Z in this session). */
  async discardAll() {
    const g = this.state.graph
    if (!g.hasChanges()) return
    const ok = await confirmAsk({
      title: 'Discard all changes?',
      message: `${g.local.size} change(s) will be dropped. You can undo this with Ctrl+Z until you reload.`,
      ok: 'Discard',
      danger: true,
    })
    if (!ok) return
    // the graph may have changed while the dialog was open (data loaded): use the current one
    this.set({ draft: null, drawing: null, redraw: null, ringSplit: null, pickedNodes: [], menu: null, moving: null })
    const now = this.state.graph
    this.setGraph(now.withLocal(new Map()), { selected: [], selectedNode: null })
    this.msg('info', 'all changes discarded')
  }

  /** Bring back the edits saved before a reload, then check them against the server. */
  private restoreStarted = false

  private async restoreEdits() {
    if (this.restoreStarted) return
    this.restoreStarted = true
    const snap = await idbGet<GraphSnapshot>(`edits:${this.state.server}`)
    this.restoring = false
    if (!snap || !snap.local?.length) return
    const restored = Graph.fromSnapshot(snap)
    this.savedLocal = restored.local
    this.setGraph(restored.merge([...this.state.graph.base.values()]), {}, false)
    this.msg('info', `restored ${snap.local.length} unsaved change(s) from your last session`)
    void this.checkEditsOnServer()
  }

  /**
   * Edited entities that changed on the server after they were loaded: someone else edited them.
   * Uploading would conflict, so tell the user which ones.
   */
  async checkEditsOnServer() {
    const g = this.state.graph
    const byType: Record<'node' | 'way' | 'relation', number[]> = { node: [], way: [], relation: [] }
    for (const k of g.local.keys()) {
      const type = k[0] === 'n' ? 'node' : k[0] === 'w' ? 'way' : 'relation'
      const id = Number(k.slice(1))
      if (id > 0) byType[type].push(id)
    }
    try {
      const changed: string[] = []
      for (const type of ['way', 'relation', 'node'] as const) {
        if (!byType[type].length) continue
        const server = await api.fetchMany(this.server, type, byType[type])
        for (const e of server) {
          const mine = g.baseEntity(type, e.id)
          if (mine && mine.version > 0 && e.version > mine.version) changed.push(`${type[0]}${e.id}`)
        }
      }
      if (changed.length)
        this.msg(
          'warn',
          `${changed.length} of your edited item(s) changed on the server since you loaded them (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? '…' : ''}). Upload will fail for them: undo those edits, reload the area and edit again.`,
        )
    } catch {
      /* offline: checked again at upload */
    }
  }

  /** Server data in. Entities edited or loaded from the API in this session win over Overpass. */
  private mergeOverpass(es: Entity[]) {
    const now = Date.now()
    const keep = es.filter((e) => {
      const t = this.fresh.get(key(e.type, e.id))
      return !(t && now - t < FRESH_MS)
    })
    this.setGraph(this.state.graph.merge(keep), {}, false)
  }

  private mergeApi(es: Entity[]) {
    const now = Date.now()
    for (const e of es) this.fresh.set(key(e.type, e.id), now)
    this.setGraph(this.state.graph.merge(es), {}, false)
  }

  undo() {
    const { past, graph, future } = this.state
    if (!past.length) return
    this.setGraph(graph.withEdits(past[past.length - 1]), { past: past.slice(0, -1), future: [graph, ...future] }, false)
  }

  redo() {
    const { past, graph, future } = this.state
    if (!future.length) return
    this.setGraph(graph.withEdits(future[0]), { past: [...past, graph], future: future.slice(1) }, false)
  }

  // ---------------------------------------------------------------- loading

  private async run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    this.set({ busy: label })
    try {
      return await fn()
    } catch (e) {
      this.msg('error', e instanceof Error ? e.message : String(e))
      return undefined
    } finally {
      this.set({ busy: null })
    }
  }

  /** True when every tile of these bounds is loaded. */
  boundsLoaded(b: Bounds) {
    return tilesForBounds(b, LOAD_TILE_ZOOM).every((t) => this.state.loadedTiles.has(t.key))
  }

  /**
   * Load the coastlines of these bounds from Overpass. `force` loads tiles again.
   * Local edits always win over loaded data (see Graph.get), so a reload never undoes them.
   */
  async loadBounds(b: Bounds, zoom: number, force = false) {
    if (zoom < EDIT_MIN_ZOOM) {
      if (force) this.msg('warn', `zoom in to ${EDIT_MIN_ZOOM}+ to download data`)
      return
    }
    const tiles = tilesForBounds(b, LOAD_TILE_ZOOM).filter(
      (t) => (force || !this.state.loadedTiles.has(t.key)) && !this.loading.has(t.key),
    )
    if (!tiles.length) return
    if (tiles.length > 12) {
      this.msg('warn', 'area too big, zoom in to load data')
      return
    }
    tiles.forEach((t) => this.loading.add(t.key))
    const total = tiles.length
    let done = 0
    this.set({ loadProgress: { done: 0, total } })
    await this.run(`loading ${tiles.length} tile(s)`, async () => {
      for (const t of tiles) {
        try {
          const es = await overpass.loadBbox(this.server, t.bbox)
          this.set({ loadedTiles: new Set([...this.state.loadedTiles, t.key]) })
          this.mergeOverpass(es)
          if (this.state.showBoundaries) {
            // one query at a time: OHM Overpass allows 2 per IP
            try {
              const bs = await overpass.loadBoundaries(this.server, t.bbox)
              for (const e of bs) if (e.type === 'way') this.boundaryDownload.add(e.id)
              this.mergeOverpass(bs)
            } catch (e) {
              this.msg('warn', `boundaries not loaded: ${e instanceof Error ? e.message : String(e)}`)
            }
          }
        } finally {
          this.loading.delete(t.key)
          done++
          this.set({ loadProgress: { done, total } })
        }
      }
    })
    this.set({ loadProgress: null })
  }

  /** Follow the chain of connected coastlines from the selected way, both directions. */
  /** Follow the chain of connected coastlines from a way, both directions. Runs in the background. */
  async followChain(wayId: number) {
    if (this.state.chain) return
    this.set({ chain: { wayId, ways: 0, round: 0 } })
    const seen = new Set<number>()
    const MAX_ROUNDS = 30
    try {
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        if (!this.state.chain) return // stopped by the user
        const g = this.state.graph
        if (g.coastlines().length > MAX_WAYS) {
          this.msg('warn', `stopped at ${MAX_WAYS} ways, load the rest in parts`)
          break
        }
        const chain = connected(g, wayId)
        this.set({ chain: { wayId, ways: chain.length, round } })
        // only the open ends: an end used by two ways of the chain is already connected
        const count = new Map<number, number>()
        for (const w of chain) for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]]) count.set(n, (count.get(n) ?? 0) + 1)
        const open = [...count].filter(([n, c]) => c === 1 && !seen.has(n)).map(([n]) => n)
        if (!open.length) break
        open.forEach((n) => seen.add(n))
        for (let k = 0; k < open.length; k += 100) {
          if (!this.state.chain) return
          this.mergeOverpass(await overpass.loadAtNodes(this.server, open.slice(k, k + 100)))
        }
        if (round === MAX_ROUNDS) this.msg('warn', `chain is long, stopped after ${MAX_ROUNDS} rounds, run it again to go on`)
      }
      const chain = connected(this.state.graph, wayId)
      const count = new Map<number, number>()
      for (const w of chain) for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]]) count.set(n, (count.get(n) ?? 0) + 1)
      const closed = [...count.values()].every((c) => c % 2 === 0)
      const nodes = new Set(chain.flatMap((w) => w.nodes))
      this.msg('info', `chain: ${chain.length} ways, ${nodes.size} nodes, ${closed ? 'closed' : 'open'}`)
      if (this.state.selected.includes(wayId)) this.set({ selected: chain.map((w) => w.id) })
    } catch (e) {
      this.msg('error', e instanceof Error ? e.message : String(e))
    } finally {
      this.set({ chain: null })
    }
  }

  stopChain() {
    this.set({ chain: null })
  }

  async loadRelation(relId: number) {
    await this.run(`loading relation ${relId}`, async () => {
      const es = await overpass.loadRelation(this.server, relId)
      this.mergeOverpass(es)
      this.msg('info', `relation ${relId}: ${es.filter((e) => e.type === 'way').length} coastline ways`)
    })
  }

  /** Reload ways (and their nodes and relations) from the API before an edit. */
  private async ensureFresh(wayIds: number[]) {
    // relations of every involved way, also of ways already edited here: an edit (delete, join,
    // replace) must see every relation that uses the way, or the upload is refused
    const edited = wayIds.filter((id) => id > 0 && this.state.graph.isModified('way', id))
    if (edited.length) {
      const rels = await Promise.all(edited.map((id) => api.fetchWayRelations(this.server, id).catch(() => [])))
      this.mergeApi(rels.flat()) // local edits of these relations still win
    }
    const stale = wayIds.filter((id) => id > 0 && !this.state.graph.isModified('way', id) && !this.isFresh('way', id))
    if (!stale.length) return
    const before = new Map(stale.map((id) => [id, this.state.graph.way(id)?.version]))
    let all: Entity[][]
    try {
      all = await Promise.all(stale.map((id) => api.fetchWayWithRelations(this.server, id)))
    } catch (e) {
      if (e instanceof api.ApiError && (e.status === 404 || e.status === 410))
        throw new OpError(`${e.message}. The way was deleted on ${this.server.label}, reload the area`)
      throw e
    }
    this.mergeApi(all.flat())
    for (const [id, v] of before) {
      const now = this.state.graph.way(id)?.version
      if (v !== undefined && v > 0 && now !== v) this.msg('warn', `way ${id} changed on the server (v${v} -> v${now}), reloaded`)
    }
  }

  private isFresh(type: 'way', id: number) {
    const t = this.fresh.get(key(type, id))
    return Boolean(t && Date.now() - t < FRESH_MS)
  }

  // ---------------------------------------------------------------- edits

  /** Run an op on fresh data. `wayIds` are reloaded from the API first. */
  async apply(label: string, wayIds: number[], op: (g: Graph, tags?: Tags) => OpResult, tags?: Tags, nodeIds: number[] = []) {
    await this.run(label, async () => {
      await this.ensureFresh(wayIds)
      // every way that uses these nodes, also boundaries that are not coastline
      for (const n of nodeIds) if (n > 0) this.mergeApi(await api.fetchNodeWays(this.server, n))
      if (this.state.lockBoundaries) {
        const g = this.state.graph
        // only edits that move or remove a node: adding a way on a border node, or disconnecting
        // the coast from it, leaves the border as it is. 'connect nodes' moves only the 1st (drop)
        const moved = NODE_MOVING.has(label) ? (label === 'connect nodes' ? nodeIds.slice(0, 1) : nodeIds) : []
        for (const n of moved) {
          const b = g.parentWays(n).find((w) => w.tags.natural !== 'coastline' && this.isBoundaryWay(w))
          if (b)
            throw new OpError(
              `node ${n} is also on boundary way w${b.id}: boundaries are locked (Locked button at the top). Separate the coastline first, or unlock`,
            )
        }
      }
      try {
        const r = op(this.state.graph, tags)
        // keep the selection when the op does not say what to select
        const selected = r.select ? [r.select] : this.state.selected.filter((id) => r.graph.way(id))
        const node = this.state.selectedNode
        const selectedNode = !r.select && node !== null && r.graph.node(node) ? node : null
        this.setGraph(r.graph, { selected, selectedNode, tagConflict: null })
        r.warnings.forEach((w) => this.msg('warn', w))
      } catch (e) {
        if (e instanceof TagConflictError) {
          this.set({
            tagConflict: { conflicts: e.conflicts, retry: (resolved) => void this.apply(label, wayIds, op, resolved, nodeIds) },
          })
          return
        }
        if (e instanceof OpError) {
          this.msg('error', e.message)
          return
        }
        throw e
      }
    })
  }

  setImagery(id: string) {
    try {
      localStorage.setItem('imagery', id)
    } catch {
      /* storage blocked */
    }
    this.set({ imagery: id })
    if (this.state.background !== 'satellite') this.setBackground('satellite')
  }

  setBackground(bg: 'land' | 'satellite') {
    try {
      localStorage.setItem('background', bg)
    } catch {
      /* storage blocked */
    }
    this.set({ background: bg })
  }

  /** Loaded ways that use a node, the ones to reload before a node edit. */
  waysOfNode(nodeId: number) {
    return this.state.graph.parentWays(nodeId).map((w) => w.id)
  }

  moveNode(nodeId: number, lon: number, lat: number) {
    return this.apply('move node', this.waysOfNode(nodeId), (g) => ops.moveNode(g, nodeId, lon, lat), undefined, [nodeId])
  }

  /** Disconnect a shared node; with a way, only that way gets its own node (then selected). */
  async disconnect(nodeId: number, wayId?: number) {
    const ways = this.waysOfNode(nodeId)
    let created: number | undefined
    await this.apply('disconnect', ways, (g) => {
      const r = ops.disconnectNode(g, nodeId, wayId)
      created = r.newNode
      return r
    }, undefined, [nodeId])
    if (created !== undefined && this.state.graph.node(created)) {
      this.set({ selectedNode: created })
      this.msg('info', `w${wayId} has its own node now: drag it to move only this way`)
    }
  }

  /** Merge every node in a box into one (shift + drag on the map). */
  async mergeNodesInBox(nodeIds: number[]) {
    if (nodeIds.length < 2) return this.msg('warn', `${nodeIds.length} node in the box: nothing to merge`)
    if (nodeIds.length > 50) return this.msg('warn', `${nodeIds.length} nodes in the box: zoom in, at most 50 at once`)
    const ok = await confirmAsk({
      key: 'merge-nodes',
      title: 'Merge nodes?',
      message: `${nodeIds.length} nodes in the box become one node.`,
      ok: 'Merge',
    })
    if (!ok || nodeIds.some((n) => !this.state.graph.node(n))) return
    const ways = [...new Set(nodeIds.flatMap((n) => this.waysOfNode(n)))]
    let survivor: number | null = null
    await this.apply('merge nodes', ways, (g) => {
      const r = ops.mergeManyNodes(g, nodeIds)
      survivor = r.survivor
      return r
    }, undefined, nodeIds.slice(0, 20))
    if (survivor !== null && this.state.graph.node(survivor)) {
      this.set({ selectedNode: survivor })
      this.msg('info', `${nodeIds.length} nodes merged into node ${survivor}`)
    }
  }

  /** A dragged node dropped on a segment of another way: it becomes a node of that way too. */
  connectToWay(nodeId: number, wayId: number, index: number, lon: number, lat: number) {
    const ways = [...new Set([...this.waysOfNode(nodeId), wayId])]
    return this.apply('connect to way', ways, (g) => ops.connectToWay(g, nodeId, wayId, index, lon, lat), undefined, [nodeId]).then(() => {
      if (this.state.graph.way(wayId)?.nodes.includes(nodeId)) this.msg('info', `node ${nodeId} connected to way ${wayId}`)
    })
  }

  /** Merge a dragged node into the node it was dropped on. */
  connectNodes(drop: number, keep: number) {
    const ways = [...new Set([...this.waysOfNode(drop), ...this.waysOfNode(keep)])]
    return this.apply('connect nodes', ways, (g) => ops.mergeNodes(g, keep, drop), undefined, [drop, keep]).then(() => {
      const g = this.state.graph
      if (!g.node(drop) || !g.node(keep)) this.msg('info', `node ${drop} connected to node ${keep}`)
    })
  }

  addNode(wayId: number, index: number, lon: number, lat: number) {
    return this.apply('add node', [wayId], (g) => ops.addNode(g, wayId, index, lon, lat))
  }

  deleteNode(nodeId: number) {
    return this.apply('delete node', this.waysOfNode(nodeId), (g) => ops.deleteNode(g, nodeId), undefined, [nodeId])
  }

  async deleteWay(wayId: number) {
    const w = this.state.graph.way(wayId)
    if (!w) return
    const rels = this.state.graph.parentRelations(wayId).length
    const tags = Object.keys(w.tags).length
    // in a boundary: the op keeps the way (only natural=coastline goes), so nothing breaks
    if (rels) return this.apply('remove coastline', [wayId], (g) => ops.deleteCoastline(g, wayId))
    const ok = await confirmAsk({
      key: 'delete-way',
      title: `Delete way ${wayId}?`,
      message: `It has ${tags ? `${tags} tag(s)` : 'no tags'}, in no relation. You can undo with Ctrl+Z.`,
      ok: 'Delete',
      danger: true,
    })
    if (!ok || !this.state.graph.way(wayId)) return
    // relations load before the edit: a way found in one now is kept, not deleted
    return this.apply('delete way', [wayId], (g) => ops.deleteCoastline(g, wayId))
  }

  /**
   * Before a geometry edit of a coastline that is also the line of boundary relations: ask to
   * separate it first. Editing the shared way changes those boundaries too, and an upload that
   * changes the members of big relations can block for minutes (cgimap). Returns 'run' to go on
   * with the way as it is, 'rerun' when the coastline was separated (the selection is now on the
   * new way, with the same node positions picked), or 'cancel'.
   */
  /** A way that draws a border: boundary tags, or a member of a boundary relation. */
  isBoundaryWay(w: OsmWay) {
    return (
      !!w.tags.boundary ||
      this.state.graph.parentRelations(w.id).some((r) => r.tags.boundary || r.tags.type === 'boundary') ||
      // from the boundary download (its relations are not loaded), not changed here
      (w.id > 0 && this.boundaryDownload.has(w.id) && !this.state.graph.isModified('way', w.id))
    )
  }

  setLockBoundaries(on: boolean) {
    try {
      localStorage.setItem('lockBoundaries', on ? '1' : '0')
    } catch {
      /* storage blocked */
    }
    this.set({ lockBoundaries: on })
  }

  async guardShared(wayId: number): Promise<'run' | 'rerun' | 'cancel'> {
    const w = this.state.graph.way(wayId)
    if (!w || w.tags.natural !== 'coastline') return 'run'
    try {
      await this.ensureFresh([wayId])
    } catch {
      // offline or not on the server yet: go on with what is loaded
    }
    // boundary relations, and relations without tags (a boundary with broken tags)
    const rels = this.state.graph
      .parentRelations(wayId)
      .filter((r) => r.tags.boundary || r.tags.type === 'boundary' || !Object.keys(r.tags).some((k) => k !== 'type'))
    if (!rels.length) return 'run'
    const web = this.server.web
    const dates = (t: Record<string, string>) =>
      t.start_date || t.end_date ? `${t.start_date ?? '…'}–${t.end_date ?? ''}` : ''
    const choice = this.state.lockBoundaries ? 'ok' : await confirmChoice({
      key: 'separate-shared-coastline',
      title: `w${wayId} is also a boundary`,
      message: `This coastline is also the line of ${rels.length} boundary relation(s). If you edit it, these borders change too:`,
      items: rels.map((r) => ({
        label: r.tags.name ?? `relation ${r.id}`,
        href: `${web}/relation/${r.id}`,
        meta: [dates(r.tags), r.tags.admin_level ? `admin_level ${r.tags.admin_level}` : '', `${r.members.length} members`].filter(Boolean).join(' · '),
      })),
      notes: [
        'Separate and edit (recommended): the coastline gets its own way and nodes, the borders stay as they are and the upload stays fast.',
        'Edit both: the coastline and these borders change together.',
      ],
      ok: 'Separate and edit',
      alt: 'Edit both',
    })
    if (choice === 'cancel') return 'cancel'
    if (choice === 'alt') return 'run'
    let newId: number | null = null
    await this.apply('separate from boundary', [wayId], (g) => {
      // before an edit: the ends that go on to other coastlines stay connected
      const r = ops.detachCoastline(g, wayId, true)
      newId = r.newId
      return r
    })
    const nw = newId !== null ? this.state.graph.way(newId) : undefined
    if (!nw) return 'cancel'
    // the new way has a node at each position of the old one: keep the picked nodes there
    const map = (id: number) => {
      const i = w.nodes.indexOf(id)
      return i >= 0 ? nw.nodes[i] : id
    }
    const node = this.state.selectedNode
    this.set({
      selected: [nw.id],
      selectedNode: node !== null ? map(node) : null,
      pickedNodes: this.state.pickedNodes.map(map),
    })
    return 'rerun'
  }

  /** Menu / Shift+B: make a coastline that is also a boundary line its own way. */
  /**
   * Separate a coastline from its boundary. With a point (the right click, or the selected node),
   * only the end closest to it is disconnected: the far end stays connected to the next way.
   */
  async separateCoastline(wayId: number, near?: { lon: number; lat: number }) {
    try {
      await this.ensureFresh([wayId])
    } catch {
      // go on with what is loaded
    }
    const w = this.state.graph.way(wayId)
    if (!w) return
    // any relation: some boundaries have no boundary tag (old or broken data)
    const rels = this.state.graph.parentRelations(wayId)
    if (!rels.length && !w.tags.boundary) return this.msg('info', `w${wayId} is in no relation and has no boundary tag: nothing to separate`)
    const ends = [w.nodes[0], w.nodes[w.nodes.length - 1]]
    let keep: number[] = []
    const at = near ?? (this.state.selectedNode !== null ? this.state.graph.node(this.state.selectedNode) : undefined)
    if (at && ends[0] !== ends[1]) {
      const d = (id: number) => {
        const n = this.state.graph.node(id)
        return n ? (n.lon - at.lon) ** 2 + (n.lat - at.lat) ** 2 : Infinity
      }
      keep = [d(ends[0]) <= d(ends[1]) ? ends[1] : ends[0]]
    }
    await this.apply('separate from boundary', [wayId], (g) => ops.detachCoastline(g, wayId, false, keep))
  }

  /** Copy the tags of a way. */
  copyTags(wayId: number) {
    const w = this.state.graph.way(wayId)
    if (!w) return
    this.set({ clipboard: { from: wayId, kind: 'tags', tags: { ...w.tags }, memberships: [], cut: false } })
    this.msg('info', `copied ${Object.keys(w.tags).length} tag(s) of w${wayId}, select another way and paste (Ctrl+V)`)
  }

  /** Copy (or cut) the relation memberships of a way. */
  async copy(wayId: number, cut = false) {
    await this.run(cut ? 'cut' : 'copy', async () => {
      await this.ensureFresh([wayId])
      const w = this.state.graph.mustWay(wayId)
      const ms = ops.memberships(this.state.graph, wayId)
      this.set({ clipboard: { from: wayId, kind: 'relations', tags: { ...w.tags }, memberships: ms, cut } })
      this.msg(
        'info',
        cut
          ? `cut ${ms.length} relation(s) of w${wayId}. Select the new way(s) and paste (Ctrl+V), w${wayId} leaves them`
          : `copied ${ms.length} relation(s) of w${wayId}, select another way and paste (Ctrl+V)`,
      )
    })
  }

  /** Paste what was copied: tags, or relations (with the ring check). */
  async paste(wayIds: number[]) {
    const c = this.state.clipboard
    if (!c) return
    if (c.kind === 'tags') return this.pasteTags(wayIds)
    return this.pasteRelations(wayIds)
  }

  private relGeoCache = new Map<number, overpass.RelationGeometry>()

  private async relationGeo(relId: number) {
    let geo = this.relGeoCache.get(relId)
    if (!geo) {
      geo = await overpass.relationGeometry(this.server, relId)
      this.relGeoCache.set(relId, geo)
    }
    return geo
  }

  /**
   * Points where `long` must be cut so a piece of it spans `short`: the ends of `short` that are
   * not ends of `long` but sit on a middle node of `long` (same node, or within 5 m).
   */
  private cutsFor(longId: number, shortId: number): { at: number; node: number; distanceM: number }[] {
    const g = this.state.graph
    const L = g.way(longId)
    const S = g.way(shortId)
    if (!L || !S) return []
    const near = (a: number, b: number) => {
      const x = g.node(a)
      const y = g.node(b)
      return x && y ? distanceM([x.lon, x.lat], [y.lon, y.lat]) : Infinity
    }
    const lEnds = [L.nodes[0], L.nodes[L.nodes.length - 1]]
    const out: { at: number; node: number; distanceM: number }[] = []
    for (const e of [S.nodes[0], S.nodes[S.nodes.length - 1]]) {
      // already meets an end of the long way (same node, or on top of it)
      if (lEnds.some((le) => le === e || near(le, e) <= 1)) continue
      let best: { id: number; d: number } | null = null
      for (let i = 1; i < L.nodes.length - 1; i++) {
        const d = L.nodes[i] === e ? 0 : near(e, L.nodes[i])
        if (d <= CUT_TOLERANCE_M && (!best || d < best.d)) best = { id: L.nodes[i], d }
      }
      if (best) out.push({ at: e, node: best.id, distanceM: best.d })
    }
    return out
  }

  /** Ends of two ways that sit on top of each other (under 1 m) but are different nodes: merge them. */
  private async mergeTouchingEnds(a: number, b: number) {
    const g = this.state.graph
    const A = g.way(a)
    const B = g.way(b)
    if (!A || !B) return
    const pairs: [number, number][] = []
    for (const x of [A.nodes[0], A.nodes[A.nodes.length - 1]])
      for (const y of [B.nodes[0], B.nodes[B.nodes.length - 1]]) {
        if (x === y) continue
        const nx = g.node(x)
        const ny = g.node(y)
        if (nx && ny && distanceM([nx.lon, nx.lat], [ny.lon, ny.lat]) <= 1) pairs.push([x, y])
      }
    if (!pairs.length) return
    await this.apply('join touching ends', [a, b], (gr) => {
      for (const [x, y] of pairs) {
        // keep the node with tags, else the first way's node
        const yTagged = Object.keys(gr.node(y)?.tags ?? {}).length > 0
        gr = yTagged ? ops.mergeNodes(gr, y, x).graph : ops.mergeNodes(gr, x, y).graph
      }
      return { graph: gr, warnings: [] }
    })
  }

  /**
   * Cut `long` at the ends of `short` and return the piece of `long` that spans `short`
   * (null when no piece matches).
   */
  private async cutToMatch(longId: number, shortId: number): Promise<number | null> {
    const cuts = this.cutsFor(longId, shortId)
    if (!cuts.length) return null
    const before = new Set(this.state.graph.ways().map((w) => w.id))
    await this.apply(`cut w${longId} to match w${shortId}`, [longId, shortId], (g) => {
      for (const c of cuts) {
        // same place, two nodes: merge them so the ends really meet. Keep the one with tags.
        // the short way's end snaps onto the long way's node (the long way does not move),
        // unless only the short end has tags: then that node is kept
        let cutAt = c.node
        if (c.node !== c.at) {
          const tagged = (id: number) => Object.keys(g.node(id)?.tags ?? {}).length > 0
          if (tagged(c.at) && !tagged(c.node)) {
            g = ops.mergeNodes(g, c.at, c.node).graph
            cutAt = c.at
          } else g = ops.mergeNodes(g, c.node, c.at).graph
        }
        g = ops.split(g, longId, cutAt).graph
      }
      return { graph: g, warnings: [] }
    })
    const g = this.state.graph
    const S = g.way(shortId)
    if (!S) return null
    const sEnds = new Set([S.nodes[0], S.nodes[S.nodes.length - 1]])
    const pieces = [longId, ...g.ways().map((w) => w.id).filter((id) => !before.has(id))]
    return (
      pieces.find((id) => {
        const w = g.way(id)
        return w && sEnds.has(w.nodes[0]) && sEnds.has(w.nodes[w.nodes.length - 1])
      }) ?? null
    )
  }

  /**
   * Replace way `from` by way `to` in all its relations: cut + paste, with the ring check.
   * First cuts whichever way is longer so the two match end to end.
   */
  async replaceInRelations(from: number, to: number) {
    await this.run('preparing replace', () => this.ensureFresh([from, to]))
    // ends on top of each other but not joined: join them first
    await this.mergeTouchingEnds(from, to)
    const moved = (cuts: { distanceM: number }[]) => {
      const m = Math.max(0, ...cuts.map((c) => c.distanceM))
      return m > 1 ? ` (an end moved ${m.toFixed(1)} m to meet it)` : ''
    }
    const newCuts = this.cutsFor(to, from)
    const oldCuts = this.cutsFor(from, to)
    if (newCuts.length) {
      // the 2nd goes past the 1st: use only its piece along the 1st
      const piece = await this.cutToMatch(to, from)
      if (piece) {
        this.msg('info', `cut the 2nd (w${to}) where the 1st ends${moved(newCuts)}: w${piece} takes the place of w${from}`)
        to = piece
      }
    } else if (oldCuts.length) {
      // the 1st is longer: replace only the piece that the 2nd covers
      const piece = await this.cutToMatch(from, to)
      if (piece) {
        this.msg('info', `cut the 1st (w${from}) where the 2nd ends${moved(oldCuts)}: only that piece is replaced, the rest stays`)
        from = piece
      }
    }
    this.set({ selected: [from, to] })
    await this.copy(from, true)
    await this.pasteRelations([to])
  }

  /** Open the paste list and check every copied relation, one at a time. */
  async pasteRelations(targets: number[]) {
    const c = this.state.clipboard
    if (!c || !c.memberships.length) return
    targets = targets.filter((id) => id !== c.from)
    if (!targets.length) return this.msg('warn', 'select the way(s) to paste on, not the copied way')
    await this.run('preparing paste', () => this.ensureFresh([...targets, c.from]))
    const g0 = this.state.graph
    const items: PasteItem[] = c.memberships.map((m) => {
      const r = g0.relation(m.relId)
      const dates = r?.tags.start_date || r?.tags.end_date ? ` · ${r?.tags.start_date ?? '…'} – ${r?.tags.end_date ?? '…'}` : ''
      return {
        relId: m.relId,
        role: m.role,
        name: r?.tags.name ?? `relation ${m.relId}`,
        detail: `al${r?.tags.admin_level ?? '?'} · ${m.role || 'no role'}${dates}`,
        status: 'checking',
        checked: false,
      }
    })
    this.set({ paste: { from: c.from, targets, cut: c.cut, items } })
    const update = (relId: number, p: Partial<PasteItem>) => {
      const cur = this.state.paste
      if (!cur) return
      this.set({ paste: { ...cur, items: cur.items.map((i) => (i.relId === relId ? { ...i, ...p } : i)) } })
    }
    for (const it of items) {
      if (!this.state.paste) return // closed
      try {
        const geo = await this.relationGeo(it.relId)
        const g = this.state.graph
        const rel = g.relation(it.relId)
        const fromGeo = new Map(geo.parts.map((p) => [p.ref, p.coords]))
        // members as they are now (local edits included); coords from the graph when loaded
        const coordsOf = (id: number) => {
          const w = g.way(id)
          return w && w.nodes.every((n) => g.node(n)) ? g.coords(w) : fromGeo.get(id)
        }
        const members = (rel?.members ?? geo.parts.map((p) => ({ type: 'way' as const, ref: p.ref, role: p.role })))
          .filter((m) => m.type === 'way')
          .flatMap((m) => {
            const coords = coordsOf(m.ref)
            return coords ? [{ ref: m.ref, role: m.role, coords }] : []
          })
        // nothing to do when every target is already in the relation with that role (and nothing is cut)
        const isMember = (id: number) => (rel?.members ?? []).some((m) => m.type === 'way' && m.ref === id && m.role === it.role)
        if (!c.cut && targets.every(isMember)) {
          update(it.relId, { status: 'member', checked: false })
          continue
        }
        const add = targets.flatMap((id) => {
          const coords = coordsOf(id)
          return coords ? [{ ref: id, role: it.role, coords }] : []
        })
        const remove = new Set(c.cut ? [c.from] : [])
        const { before, after } = checkPaste(members, remove, add)
        // where it would break, to show it on the map
        const openAt =
          after > 0
            ? ringProblems([...members.filter((m) => !remove.has(m.ref)), ...add]).ends.map((e) => e.at)
            : undefined
        update(it.relId, { status: after === 0 ? 'ok' : 'open', before, after, checked: after === 0, openAt })
      } catch (e) {
        update(it.relId, { status: 'error', error: e instanceof Error ? e.message : String(e) })
      }
    }
  }

  /**
   * Ends of the new way that do not meet the old way's ends: pairs of (new end node, old end node)
   * with their distance. Used by "connect ends" in the paste list.
   */
  endMatches(): { drop: number; keep: number; distanceM: number }[] {
    const p = this.state.paste
    if (!p || p.targets.length !== 1) return []
    const g = this.state.graph
    const a = g.way(p.from)
    const b = g.way(p.targets[0])
    if (!a || !b) return []
    const ends = (w: OsmWay) => [w.nodes[0], w.nodes[w.nodes.length - 1]]
    const [a1, a2] = ends(a)
    const [b1, b2] = ends(b)
    const d = (x: number, y: number) => {
      const n1 = g.node(x)
      const n2 = g.node(y)
      return n1 && n2 ? distanceM([n1.lon, n1.lat], [n2.lon, n2.lat]) : Infinity
    }
    // pair the ends the closest way round
    const straight = d(b1, a1) + d(b2, a2)
    const crossed = d(b1, a2) + d(b2, a1)
    const pairs = straight <= crossed ? [[b1, a1], [b2, a2]] : [[b1, a2], [b2, a1]]
    return pairs.filter(([x, y]) => x !== y).map(([x, y]) => ({ drop: x, keep: y, distanceM: d(x, y) }))
  }

  /**
   * The new way runs past an end of the old way (it passes through that point and goes on).
   * Returns, per old end, the node of the new way at that point (within 5 m), if any.
   */
  passThrough(): { oldEnd: number; newNode: number; index: number }[] {
    const p = this.state.paste
    if (!p || p.targets.length !== 1) return []
    const g = this.state.graph
    const a = g.way(p.from)
    const b = g.way(p.targets[0])
    if (!a || !b) return []
    const out: { oldEnd: number; newNode: number; index: number }[] = []
    for (const e of [a.nodes[0], a.nodes[a.nodes.length - 1]]) {
      if (e === b.nodes[0] || e === b.nodes[b.nodes.length - 1]) continue
      const en = g.node(e)
      if (!en) continue
      let best: { i: number; d: number } | null = null
      for (let i = 1; i < b.nodes.length - 1; i++) {
        const n = g.node(b.nodes[i])
        if (!n) continue
        const d = distanceM([en.lon, en.lat], [n.lon, n.lat])
        if (d <= 5 && (!best || d < best.d)) best = { i, d }
      }
      if (best) out.push({ oldEnd: e, newNode: b.nodes[best.i], index: best.i })
    }
    return out
  }

  /**
   * Cut the new way where it passes the old way's end(s), keep the piece that spans the old way,
   * and check the paste again with that piece. One undo step per edit.
   */
  async splitNewAtOldEnds() {
    const p = this.state.paste
    if (!p) return
    const cuts = this.passThrough()
    const target = p.targets[0]
    const before = new Set(this.state.graph.ways().map((w) => w.id))
    await this.apply('split at old way end', [target, p.from], (g) => {
      for (const c of cuts) {
        // same place, two nodes: use the old way's node, so the ends really meet
        if (c.newNode !== c.oldEnd) g = ops.mergeNodes(g, c.oldEnd, c.newNode).graph
        g = ops.split(g, target, c.oldEnd).graph
      }
      return { graph: g, warnings: [], select: target }
    })
    // the piece whose ends are the old way's ends
    const g = this.state.graph
    const a = g.way(p.from)
    const aEnds = a ? new Set([a.nodes[0], a.nodes[a.nodes.length - 1]]) : new Set<number>()
    const pieces = [target, ...g.ways().map((w) => w.id).filter((id) => !before.has(id))]
    const piece = pieces.find((id) => {
      const w = g.way(id)
      return w && aEnds.has(w.nodes[0]) && aEnds.has(w.nodes[w.nodes.length - 1])
    })
    this.set({ paste: null })
    if (!piece) return this.msg('warn', 'split done, but no piece matches both ends of the old way. Check it on the map')
    this.set({ selected: [p.from, piece] })
    await this.pasteRelations([piece])
  }

  /** Snap the new way's ends onto the old way's ends, then check the paste again. */
  async connectEndsAndRecheck() {
    const p = this.state.paste
    if (!p) return
    for (const m of this.endMatches()) await this.connectNodes(m.drop, m.keep)
    this.set({ paste: null })
    await this.pasteRelations(p.targets)
  }

  togglePasteItem(relId: number) {
    const p = this.state.paste
    if (!p) return
    this.set({ paste: { ...p, items: p.items.map((i) => (i.relId === relId && i.status === 'ok' ? { ...i, checked: !i.checked } : i)) } })
  }

  closePaste() {
    this.set({ paste: null })
  }

  /** Paste the checked relations (only the ones whose ring stays closed). One undo step. */
  async applyPaste() {
    const p = this.state.paste
    if (!p) return
    const items = p.items.filter((i) => i.checked && i.status === 'ok')
    if (!items.length) return
    await this.apply(p.cut ? 'cut and paste relations' : 'paste relations', [...p.targets, p.from], (g) => {
      for (const it of items) {
        for (const t of p.targets) {
          try {
            g = ops.pasteMemberships(g, t, [{ relId: it.relId, role: it.role }]).graph
          } catch (e) {
            if (!(e instanceof OpError)) throw e // already a member: fine
          }
        }
        if (p.cut) g = ops.removeMember(g, it.relId, p.from).graph
      }
      return { graph: g, warnings: [], select: p.targets[0] }
    })
    this.set({ selected: p.targets, paste: null })
    if (p.cut && items.length === p.items.length) this.set({ clipboard: null })
    this.msg('info', `${p.cut ? 'moved' : 'pasted'} ${items.length} relation(s) to ${p.targets.map((t) => `w${t}`).join(', ')}`)
  }

  async pasteTags(wayIds: number[]) {
    const c = this.state.clipboard
    if (!c) return
    for (const id of wayIds) await this.apply('paste tags', [id], (g) => ops.pasteTags(g, id, c.tags))
  }

  // ---- hand drawing from the toolbar: coastline, island, boundary

  startDraft(kind: DraftKind) {
    this.set({ draft: { kind, points: [] }, drawing: null, redraw: null, ringSplit: null, menu: null, selected: [], selectedNode: null, pickedNodes: [] })
    const how =
      kind === 'area'
        ? 'click around the island or lake, any direction (fixed on finish)'
        : 'click along the shore with the water on your right (land on the left)'
    this.msg('info', `${how}. Click a node to connect · double click, Enter or the first point finishes · Backspace undoes · Esc cancels`)
  }

  /** Coastline ⇄ boundary line: drop or add natural=coastline, keeping geometry and relations. */
  async toggleBoundary(wayId: number) {
    const w = this.state.graph.way(wayId)
    if (!w) return
    const toBoundary = w.tags.natural === 'coastline'
    const tags = { ...w.tags }
    if (toBoundary) delete tags.natural
    else tags.natural = 'coastline'
    await this.apply(toBoundary ? 'make boundary' : 'make coastline', [wayId], (g) => ops.setTags(g, wayId, tags))
    this.msg(
      'info',
      toBoundary
        ? `w${wayId} is a boundary line now: copy the relations of a boundary next to it (Ctrl+Shift+C) and paste them here (Ctrl+V)`
        : `w${wayId} is a coastline again`,
    )
  }

  /** Issue filter of the Issues tab, kept in the browser. */
  setIssueFilter(f: { types?: IssueType[]; maxPriority?: number; showDone?: boolean }) {
    if (f.showDone !== undefined) {
      this.set({ issueShowDone: f.showDone })
      try {
        localStorage.setItem('issueFilter.showDone', JSON.stringify(f.showDone))
      } catch {
        // storage blocked
      }
    }
    const next = { issueTypes: f.types ?? this.state.issueTypes, issueMaxPriority: f.maxPriority ?? this.state.issueMaxPriority }
    // the focused issue goes away when its type is hidden
    const focus = this.state.focus
    const keep = !focus || (next.issueTypes.includes(focus.type) && focus.priority <= next.issueMaxPriority)
    this.set({ ...next, ...(keep ? {} : { focus: null }) })
    try {
      localStorage.setItem('issueFilter.types', JSON.stringify(next.issueTypes))
      localStorage.setItem('issueFilter.maxPriority', JSON.stringify(next.issueMaxPriority))
    } catch {
      // storage blocked
    }
  }

  /** Time filter: show the map in a year, or all dates with null. */
  setYear(year: number | null) {
    if (year !== null && !Number.isFinite(year)) return
    this.set({ year })
    try {
      localStorage.setItem('year', year === null ? '' : String(year))
    } catch {
      // storage blocked
    }
  }

  /** Move the selected ways (or the selected node): they follow the mouse, a click puts them down. */
  startMove() {
    const g = this.state.graph
    const s = this.state
    const ids = s.selectedNode !== null ? [s.selectedNode] : s.selected.flatMap((id) => g.way(id)?.nodes ?? [])
    const nodeIds = [...new Set(ids)].filter((id) => g.node(id))
    if (!nodeIds.length) return
    this.set({ moving: { nodeIds }, menu: null })
    this.msg('info', 'move the mouse, click to put it down (Esc cancels). Connected ways stretch with it')
  }

  cancelMove() {
    if (this.state.moving) this.set({ moving: null })
  }

  finishMove(dLon: number, dLat: number) {
    const m = this.state.moving
    if (!m) return
    this.set({ moving: null })
    if (!dLon && !dLat) return
    const ways = [...new Set(m.nodeIds.flatMap((n) => this.waysOfNode(n)))]
    return this.apply('move', ways, (g) => ops.moveNodes(g, m.nodeIds, dLon, dLat), undefined, m.nodeIds.slice(0, 20))
  }

  cancelDraft() {
    if (this.state.draft) this.set({ draft: null })
  }

  draftClick(p: { nodeId: number } | { lon: number; lat: number }) {
    const d = this.state.draft
    if (!d) return
    let pt: Draft['points'][number]
    if ('nodeId' in p) {
      const n = this.state.graph.node(p.nodeId)
      if (!n) return
      pt = { nodeId: n.id, lon: n.lon, lat: n.lat }
    } else pt = p
    const last = d.points[d.points.length - 1]
    // same point again: finish
    if (last && 'nodeId' in pt && 'nodeId' in last && last.nodeId === pt.nodeId) return void this.finishDraft()
    // back on the first point of an island: close it
    const first = d.points[0]
    if (d.kind === 'area' && first && d.points.length >= 3 && 'nodeId' in pt && 'nodeId' in first && first.nodeId === pt.nodeId)
      return void this.finishDraft()
    this.set({ draft: { ...d, points: [...d.points, pt] } })
    // a line that reaches an existing node after the start is connected: done
    if (d.kind !== 'area' && 'nodeId' in pt && d.points.length >= 1) void this.finishDraft()
  }

  draftBack() {
    const d = this.state.draft
    if (!d) return
    if (!d.points.length) return this.cancelDraft()
    this.set({ draft: { ...d, points: d.points.slice(0, -1) } })
  }

  async finishDraft() {
    const d = this.state.draft
    if (!d) return
    const need = d.kind === 'area' ? 3 : 2
    if (d.points.length < need) {
      this.set({ draft: null })
      if (d.points.length) this.msg('warn', `${d.kind}: at least ${need} points, nothing added`)
      return
    }
    let path: ops.DrawPoint[] = d.points.map((p) => ('nodeId' in p ? { id: p.nodeId } : { lon: p.lon, lat: p.lat }))
    if (d.kind === 'area') {
      // land on the left: counterclockwise
      let a = 0
      for (let i = 0; i < d.points.length; i++) {
        const p = d.points[i], q = d.points[(i + 1) % d.points.length]
        a += p.lon * q.lat - q.lon * p.lat
      }
      if (a < 0) path = path.reverse()
    }
    // both are coastlines: an area is an island ring. Make boundary (B) turns a line into a border
    const tags: Record<string, string> = { natural: 'coastline' }
    const nodeIds = d.points.flatMap((p) => ('nodeId' in p ? [p.nodeId] : []))
    this.set({ draft: null })
    let wayId: number | null = null
    await this.apply(
      `add ${d.kind}`,
      [],
      (g) => {
        if (d.kind === 'area') {
          const r = ops.addWayPath(g, path, tags)
          // close the ring on its first node
          const w = r.graph.mustWay(r.wayId)
          wayId = r.wayId
          return untangled({ ...r, graph: r.graph.put({ ...w, nodes: [...w.nodes, w.nodes[0]] }) }, [r.wayId])
        }
        const r = ops.addWayPath(g, path, tags)
        wayId = r.wayId
        return untangled(r, [r.wayId])
      },
      undefined,
      nodeIds,
    )
    if (wayId !== null && this.state.graph.way(wayId)) {
      this.select([wayId])
      this.msg('info', `w${wayId} added as natural=coastline · right click: make boundary (B)`)
    }
  }

  /** Start Continue mode from the selected end node of a way. */
  startContinue(wayId: number, nodeId: number) {
    const w = this.state.graph.way(wayId)
    if (!w) return
    const atEnd = w.nodes[w.nodes.length - 1] === nodeId
    if (!atEnd && w.nodes[0] !== nodeId) return this.msg('warn', 'pick the first or last node of the way')
    this.set({ drawing: { wayId, atEnd }, selected: [wayId], selectedNode: nodeId, menu: null })
    this.msg('info', 'click to add nodes, click a coastline node to connect, Enter or Esc to finish')
  }

  /** Start Redraw from the selected node of the selected way. */
  startRedraw(wayId: number, from: number) {
    this.set({ redraw: { wayId, from, points: [] }, drawing: null, menu: null, selected: [wayId], selectedNode: from })
    this.msg('info', 'Redraw: click along the new path (2 clicks on the same line follow it). Enter finishes (on the nearest node of the way). Backspace undoes a point, Esc cancels')
  }

  /** Remember a photo used for an edit (kept until the next upload). */
  addImageryUsed(labels: string[]) {
    const next = [...new Set([...this.state.imageryUsed, ...labels.filter(Boolean)])]
    if (next.length === this.state.imageryUsed.length) return
    try {
      localStorage.setItem('imageryUsed', JSON.stringify(next))
    } catch {
      // storage blocked: kept only in this tab
    }
    this.set({ imageryUsed: next })
  }

  clearImageryUsed() {
    try {
      localStorage.removeItem('imageryUsed')
    } catch {
      // storage blocked
    }
    this.set({ imageryUsed: [] })
  }

  /** Shift+click on a vertex: add it to the picked nodes, or take it out. */
  toggleNodePick(id: number) {
    const p = this.state.pickedNodes
    const pickedNodes = p.includes(id) ? p.filter((x) => x !== id) : [...p, id]
    this.set({ pickedNodes, selectedNode: id })
  }

  /** Split a closed way: remember the first node, the next vertex click is the second. */
  startRingSplit(wayId: number, nodeId: number) {
    this.set({ ringSplit: { wayId, nodeId }, menu: null })
    this.msg('info', `split w${wayId}: click the 2nd node on the ring (Esc cancels)`)
  }

  async finishRingSplit(nodeId: number) {
    const rs = this.state.ringSplit
    if (!rs) return
    this.set({ ringSplit: null })
    if (nodeId === rs.nodeId) return this.msg('warn', 'pick a different node')
    await this.apply('split ring', [rs.wayId], (g) => ops.splitRing(g, rs.wayId, rs.nodeId, nodeId))
  }

  cancelRedraw() {
    if (this.state.redraw) this.set({ redraw: null })
  }

  /** Remove the last clicked point (and the points that a follow added with it). */
  redrawBack() {
    const r = this.state.redraw
    if (!r || !r.points.length) return
    const pts = [...r.points]
    const last = pts.pop()!
    // drop the followed nodes that came with the last click
    while (pts.length && (pts[pts.length - 1] as { auto?: boolean }).auto) pts.pop()
    void last
    this.set({ redraw: { ...r, points: pts } })
  }

  /** One click in Redraw mode: a node (snapped) or a new point. Ending on the way finishes. */
  async redrawClick(p: { nodeId: number } | { lon: number; lat: number }) {
    const r = this.state.redraw
    if (!r || this.state.busy) return
    const g = this.state.graph
    const w = g.way(r.wayId)
    if (!w) return this.cancelRedraw()
    if ('nodeId' in p && p.nodeId !== r.from && w.nodes.includes(p.nodeId)) {
      // end: follow the line between the last point and the end too, if they share one
      const pts = [...r.points]
      const prev = pts.length ? pts[pts.length - 1] : { id: r.from }
      if ('id' in prev) pts.push(...this.followPoints(prev.id, p.nodeId, r.wayId))
      await this.apply('redraw', [r.wayId], (gr) => untangled(ops.redrawSection(gr, r.wayId, r.from, p.nodeId, pts), [r.wayId]))
      this.set({ redraw: null })
      return
    }
    const pts = [...r.points]
    if ('nodeId' in p) {
      const n = g.node(p.nodeId)
      if (!n) return
      const prev = pts.length ? pts[pts.length - 1] : { id: r.from }
      // two clicks on nodes of the same line: take every node of that line in between
      if ('id' in prev) pts.push(...this.followPoints(prev.id, p.nodeId, r.wayId))
      pts.push({ id: n.id, lon: n.lon, lat: n.lat })
    } else pts.push({ lon: p.lon, lat: p.lat })
    this.set({ redraw: { ...r, points: pts } })
  }

  /**
   * Enter in Redraw mode: end on the node of the way closest to the last clicked point,
   * and replace the part between the start node and that node by the drawn path.
   */
  async finishRedraw() {
    const r = this.state.redraw
    if (!r || this.state.busy) return
    if (!r.points.length) return this.msg('warn', 'click the new path first, then Enter')
    const g = this.state.graph
    const w = g.way(r.wayId)
    if (!w) return this.cancelRedraw()
    const last = r.points[r.points.length - 1]
    // the last point is already a node of the way: end there
    if ('id' in last && last.id !== r.from && w.nodes.includes(last.id)) {
      const pts = r.points.slice(0, -1)
      await this.apply('redraw', [r.wayId], (gr) => untangled(ops.redrawSection(gr, r.wayId, r.from, last.id, pts), [r.wayId]))
      this.set({ redraw: null })
      return
    }
    let end: number | null = null
    let best = Infinity
    for (const id of w.nodes) {
      if (id === r.from) continue
      const n = g.node(id)
      if (!n) continue
      const d = distanceM([last.lon, last.lat], [n.lon, n.lat])
      if (d < best) {
        best = d
        end = id
      }
    }
    if (end === null) return this.msg('warn', 'the way has no other node to end on')
    const to = end
    await this.apply('redraw', [r.wayId], (gr) => untangled(ops.redrawSection(gr, r.wayId, r.from, to, r.points), [r.wayId]))
    this.set({ redraw: null })
    this.msg('info', `redrawn from node ${r.from} to node ${to} (${best.toFixed(1)} m from your last point)`)
  }

  /** Nodes between two nodes along a loaded way that has both (not the way being redrawn). */
  private followPoints(x: number, y: number, skipWay: number) {
    const g = this.state.graph
    let best: number[] = []
    for (const v of g.parentWays(x)) {
      if (v.id === skipWay || !v.nodes.includes(y)) continue
      const between = ops.nodesBetween(g, v.id, x, y)
      if (!best.length || between.length < best.length) best = between
    }
    return best.flatMap((id) => {
      const n = g.node(id)
      return n ? [{ id, lon: n.lon, lat: n.lat, auto: true }] : []
    })
  }

  stopContinue() {
    if (this.state.drawing) this.set({ drawing: null })
  }

  /** One click in Continue mode. */
  async continueTo(to: { lon: number; lat: number; onWay?: { way: number; index: number } } | { nodeId: number }) {
    const d = this.state.drawing
    if (!d || this.state.busy) return
    const w = this.state.graph.way(d.wayId)
    if (!w) return this.stopContinue()
    const endNode = d.atEnd ? w.nodes[w.nodes.length - 1] : w.nodes[0]
    // click on the last node: finish
    if ('nodeId' in to && to.nodeId === endNode) return this.stopContinue()
    let added: number | null = null
    await this.apply('continue', [d.wayId], (g) => {
      if ('nodeId' in to) {
        const r = ops.continueWay(g, d.wayId, d.atEnd, to)
        added = r.nodeId
        return r
      }
      const r = ops.continueWay(g, d.wayId, d.atEnd, { lon: to.lon, lat: to.lat })
      added = r.nodeId
      // a point on another way: the new node is also put on that way
      if (!to.onWay) return r
      const c = ops.connectToWay(r.graph, r.nodeId, to.onWay.way, to.onWay.index, to.lon, to.lat)
      return { ...c, select: d.wayId }
    })
    if (added === null) return this.stopContinue()
    this.set({ selectedNode: added })
    // connected to another way: stop, the user can Join next
    const shared = 'nodeId' in to ? to.nodeId : to.onWay ? added : null
    if (shared !== null) {
      this.stopContinue()
      const other = this.state.graph.parentWays(shared).find((o) => o.id !== d.wayId)
      if (other) {
        this.set({ selected: [d.wayId, other.id] })
        this.msg('info', `connected to way ${other.id}, use Join (C) to make one way`)
      }
    }
  }

  private emptyProblems: RingProblems = { ends: [], gaps: [], branches: [] }

  /** Members of a relation with geometry: local graph first (edits included), then Overpass. */
  private relationMembers(relId: number, geo: overpass.RelationGeometry): MemberGeometry[] {
    const g = this.state.graph
    const rel = g.relation(relId)
    const fromGeo = new Map(geo.parts.map((p) => [p.ref, p.coords]))
    const list = rel?.members ?? geo.parts.map((p) => ({ type: 'way' as const, ref: p.ref, role: p.role }))
    return list
      .filter((m) => m.type === 'way')
      .flatMap((m) => {
        const w = g.way(m.ref)
        if (w === undefined && g.isModified('way', m.ref)) return [] // deleted here
        const coords = w && w.nodes.every((n) => g.node(n)) ? g.coords(w) : fromGeo.get(m.ref)
        return coords ? [{ ref: m.ref, role: m.role, coords }] : []
      })
  }

  private ringCache = new WeakMap<Graph, Map<number, number>>()
  private ringQueue: number[] = []
  private ringRunning = 0
  private ringFailed = new Set<number>()

  /**
   * Fetch the geometry of these relations in the background (2 at a time, small areas first),
   * so the panel can say at once if each ring is closed.
   */
  checkRings(relIds: number[]) {
    const g = this.state.graph
    const lvl = (id: number) => Number(g.relation(id)?.tags.admin_level) || 0
    const todo = relIds.filter(
      (id) => id > 0 && !isBigRelation(g.relation(id)) && !this.relGeoCache.has(id) && !this.ringFailed.has(id) && !this.ringQueue.includes(id) && !this.state.ringLoading.includes(id),
    )
    if (!todo.length) return
    this.ringQueue.push(...todo)
    this.ringQueue.sort((a, b) => lvl(b) - lvl(a))
    this.pumpRings()
  }

  private pumpRings() {
    while (this.ringRunning < 2 && this.ringQueue.length) {
      const id = this.ringQueue.shift()!
      this.ringRunning++
      this.set({ ringLoading: [...this.state.ringLoading, id] })
      this.relationGeo(id)
        .catch(() => this.ringFailed.add(id))
        .finally(() => {
          this.ringRunning--
          this.set({ ringLoading: this.state.ringLoading.filter((x) => x !== id), ringTick: this.state.ringTick + 1 })
          this.pumpRings()
        })
    }
  }

  /** Ring state of a relation with the local edits: open ends (0 = closed), or a fetch state. */
  ringState(relId: number): { open: number } | 'loading' | 'error' | 'unknown' | 'big' {
    const geo = this.relGeoCache.get(relId)
    if (geo) {
      // cached per graph: a big ring is not walked again on every render
      let byRel = this.ringCache.get(this.state.graph)
      if (!byRel) this.ringCache.set(this.state.graph, (byRel = new Map()))
      let open = byRel.get(relId)
      if (open === undefined) byRel.set(relId, (open = openEnds(this.relationMembers(relId, geo))))
      return { open }
    }
    if (isBigRelation(this.state.graph.relation(relId))) return 'big'
    if (this.state.ringLoading.includes(relId) || this.ringQueue.includes(relId)) return 'loading'
    if (this.ringFailed.has(relId)) return 'error'
    return 'unknown'
  }

  /** Polygons, ring problems and fix suggestions for the shown relation. */
  private computeArea(relId: number, name: string): NonNullable<State['area']> | null {
    const geo = this.relGeoCache.get(relId)
    if (!geo) return null
    const members = this.relationMembers(relId, geo)
    const { polygons, open } = relationPolygons(members.map((m) => ({ role: m.role, coords: m.coords })))
    const problems = open.length ? ringProblems(members) : this.emptyProblems
    const suggestions: NonNullable<State['area']>['suggestions'] = []
    if (problems.ends.length) {
      const before = openEnds(members)
      const openKeys = new Set(problems.ends.map((e) => pointKey(e.at)))
      const memberIds = new Set(members.map((m) => m.ref))
      const role = members.find((m) => m.role)?.role ?? 'outer'
      const g = this.state.graph
      const candidates = g
        .ways()
        .filter((w) => !memberIds.has(w.id) && w.nodes.length >= 2 && w.nodes.every((n) => g.node(n)))
        .filter((w) => endKeys(g.coords(w)).some((k) => openKeys.has(k)))
        .slice(0, 60)
      for (const w of candidates) {
        const after = openEnds([...members, { ref: w.id, role, coords: g.coords(w) }])
        if (after < before) suggestions.push({ wayId: w.id, role, after, coastline: w.tags.natural === 'coastline' })
      }
      suggestions.sort((a, b) => a.after - b.after)
    }
    // an open end on a middle node of a loaded way: that way must be split there
    const splits: NonNullable<State['area']>['splits'] = []
    if (problems.ends.length) {
      const g = this.state.graph
      const openKeys = new Map(problems.ends.map((e) => [pointKey(e.at), e.at] as const))
      for (const w of g.ways()) {
        if (w.nodes.length < 3) continue
        for (let i = 1; i < w.nodes.length - 1; i++) {
          const n = g.node(w.nodes[i])
          if (!n) continue
          const at = openKeys.get(pointKey([n.lon, n.lat]))
          if (at) splits.push({ wayId: w.id, nodeId: n.id, at, coastline: w.tags.natural === 'coastline' })
        }
        if (splits.length >= 8) break
      }
    }
    const chains: NonNullable<State['area']>['chains'] = []
    const coastGaps: NonNullable<State['area']>['coastGaps'] = []
    if (problems.ends.length) {
      const g = this.state.graph
      const memberIds = new Set(members.map((m) => m.ref))
      const role = members.find((m) => m.role)?.role ?? 'outer'
      const before = openEnds(members)
      // graph of loaded non-member ways, by end points
      const byEnd = new Map<string, number[]>()
      const usable = g.ways().filter((w) => !memberIds.has(w.id) && w.nodes.length >= 2 && w.nodes.every((n) => g.node(n)))
      const ends = new Map<number, [string, string]>()
      for (const w of usable) {
        const k = endKeys(g.coords(w)) as [string, string]
        ends.set(w.id, k)
        for (const x of k) byEnd.set(x, [...(byEnd.get(x) ?? []), w.id])
      }
      const openKeys = new Set(problems.ends.map((e) => pointKey(e.at)))
      const seenChains = new Set<string>()
      for (const start of openKeys) {
        // breadth first, up to 40 ways deep
        const queue: { at: string; path: number[] }[] = [{ at: start, path: [] }]
        const visited = new Set<number>()
        while (queue.length) {
          const { at, path } = queue.shift()!
          if (path.length >= 40) continue
          for (const wid of byEnd.get(at) ?? []) {
            if (visited.has(wid)) continue
            visited.add(wid)
            const [a, b] = ends.get(wid)!
            const other = a === at ? b : a
            const next = [...path, wid]
            if (openKeys.has(other) && other !== start) {
              const sig = [...next].sort().join(',')
              if (!seenChains.has(sig)) {
                seenChains.add(sig)
                const after = openEnds([...members, ...next.map((id) => ({ ref: id, role, coords: g.coords(g.way(id)!) }))])
                if (after < before) chains.push({ wayIds: next, role, after })
              }
            } else queue.push({ at: other, path: next })
          }
        }
      }
      chains.sort((a, b) => a.after - b.after || a.wayIds.length - b.wayIds.length)
      // gaps whose two ends are coastline ends: close the coast
      const nodeAt = (p: [number, number]) => {
        for (const w of g.coastlines())
          for (const id of [w.nodes[0], w.nodes[w.nodes.length - 1]]) {
            const n = g.node(id)
            if (n && pointKey([n.lon, n.lat]) === pointKey(p)) return { node: id, way: w.id }
          }
        return null
      }
      for (const gp of problems.gaps) {
        if (gp.distanceM > 2000) continue
        const a = nodeAt(gp.from)
        const b = nodeAt(gp.to)
        if (a && b && a.way !== b.way)
          coastGaps.push({ nodeA: a.node, nodeB: b.node, ways: [a.way, b.way], distanceM: gp.distanceM, at: gp.from })
      }
    }
    return {
      relId,
      name: geo.tags.name ?? name,
      status: 'ok',
      polygons,
      open,
      problems,
      suggestions: suggestions.slice(0, 8),
      splits,
      chains: chains.slice(0, 5),
      coastGaps,
      removals: (() => {
        if (!problems.ends.length && !problems.branches.length) return []
        const before = openEnds(members)
        const near = new Set([...problems.ends, ...problems.branches].flatMap((e) => e.ways))
        return [...near]
          .map((id) => ({ wayId: id, after: openEnds(members.filter((m) => m.ref !== id)) }))
          .filter((r) => r.after < before)
          .sort((a, b) => a.after - b.after)
          .slice(0, 5)
      })(),
    }
  }

  /** Shade the area of a boundary relation. Same relation again hides it. */
  async showArea(relId: number, toggle = true) {
    if (toggle && this.state.area?.relId === relId) return this.set({ area: null })
    const rel = this.state.graph.relation(relId)
    const name = rel?.tags.name ?? `relation ${relId}`
    const ready = this.computeArea(relId, name)
    if (ready) return this.set({ area: ready })
    this.set({ area: { relId, name, status: 'loading', polygons: [], open: [], problems: this.emptyProblems, suggestions: [], splits: [], chains: [], coastGaps: [], removals: [] } })
    // load every member way too, so they can be seen and selected (in the background)
    void this.loadMembers(relId)
    try {
      await this.relationGeo(relId)
      if (this.state.area?.relId !== relId) return
      const area = this.computeArea(relId, name)!
      this.set({ area })
      if (area.problems.ends.length)
        this.msg('warn', `${area.name}: ring open at ${area.problems.ends.length} point(s), see the red marks`)
    } catch (e) {
      if (this.state.area?.relId === relId)
        this.set({ area: { relId, name, status: 'error', polygons: [], open: [], problems: this.emptyProblems, suggestions: [], splits: [], chains: [], coastGaps: [], removals: [] } })
      this.msg('error', `area of ${name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** Add several ways to the shown relation at once (one undo step). */
  addChain(wayIds: number[], role: string) {
    const a = this.state.area
    if (!a) return
    return this.apply('add chain to relation', wayIds, (g) => {
      for (const id of wayIds) {
        try {
          g = ops.pasteMemberships(g, id, [{ relId: a.relId, role }]).graph
        } catch (e) {
          if (!(e instanceof OpError)) throw e
        }
      }
      return { graph: g, warnings: [], select: wayIds[0] }
    })
  }

  /** Add a suggested way to the shown relation. */
  addSuggested(wayId: number, role: string) {
    const a = this.state.area
    if (!a) return
    return this.apply('add to relation', [wayId], (g) => ops.pasteMemberships(g, wayId, [{ relId: a.relId, role }]))
  }

  private membersLoaded = new Set<number>()

  /** Load all way members of a relation into the editor. */
  async loadMembers(relId: number) {
    if (this.membersLoaded.has(relId)) return
    this.membersLoaded.add(relId)
    try {
      const es = await overpass.loadRelationMembers(this.server, relId)
      for (const e of es) if (e.type === 'way') this.boundaryDownload.add(e.id)
      this.mergeOverpass(es)
      const n = es.filter((e) => e.type === 'way').length
      this.msg('info', `loaded ${n} member way(s) of ${this.state.graph.relation(relId)?.tags.name ?? `relation ${relId}`}`)
    } catch (e) {
      this.membersLoaded.delete(relId)
      this.msg('warn', `members of relation ${relId} not loaded: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  setLayer(key: string, on: boolean) {
    const layers = { ...this.state.layers, [key]: on }
    try {
      localStorage.setItem('layers', JSON.stringify(layers))
    } catch {
      /* storage blocked */
    }
    this.set({ layers })
  }

  setSatBrightness(v: number) {
    try {
      localStorage.setItem('satBrightness', String(v))
    } catch {
      /* storage blocked */
    }
    this.set({ satBrightness: v })
  }

  /**
   * Delete the 1st way and keep the 2nd (they run together): the 1st's ends are merged into the
   * 2nd's ends first, so neighbours and rings stay connected, then its relations move to the 2nd.
   */
  deleteFirstKeepSecond(first: number, second: number) {
    return this.apply('delete 1st, keep 2nd', [first, second], (g) => {
      const a = g.mustWay(first)
      const b = g.mustWay(second)
      const pos = (id: number) => {
        const n = g.mustNode(id)
        return [n.lon, n.lat] as [number, number]
      }
      const [a0, a1] = [a.nodes[0], a.nodes[a.nodes.length - 1]]
      const [b0, b1] = [b.nodes[0], b.nodes[b.nodes.length - 1]]
      // match the ends the closest way round
      const straight = distanceM(pos(a0), pos(b0)) + distanceM(pos(a1), pos(b1))
      const crossed = distanceM(pos(a0), pos(b1)) + distanceM(pos(a1), pos(b0))
      const pairs: [number, number][] = straight <= crossed ? [[b0, a0], [b1, a1]] : [[b1, a0], [b0, a1]]
      let gr = g
      for (const [keep, drop] of pairs) if (keep !== drop && gr.node(drop) && gr.node(keep)) gr = ops.mergeNodes(gr, keep, drop).graph
      return ops.deleteDuplicate(gr, second, first)
    })
  }

  /** Move the picked tags from the 1st way to the 2nd. */
  async moveTags(from: number, to: number, keys: string[]) {
    await this.apply('move tags', [from, to], (g) => ops.moveTags(g, from, to, keys))
    this.set({ moveTagsDialog: null, selected: [from, to] })
    this.msg('info', `moved ${keys.length} tag(s) from w${from} to w${to}`)
  }

  /** Close the paste list and show where a relation would break. */
  showPasteProblem(points: [number, number][]) {
    this.set({ paste: null, marks: points })
    this.msg('info', 'red marks: the ends that do not meet. Snap the new way ends there (drag), then Replace again')
  }

  select(ids: number[], node: number | null = null) {
    const keepArea = this.state.area && ids.some((id) => this.state.graph.parentRelations(id).some((r) => r.id === this.state.area!.relId))
    this.set({ selected: ids, selectedNode: node, pickedNodes: [], drawing: null, redraw: null, marks: [], ...(keepArea ? {} : { area: null }), ...(node !== null ? { bubbleInfo: null } : {}) })
    void this.loadRelationsOf(ids).then(() => {
      // one way in exactly one boundary: show its area right away
      if (ids.length !== 1 || this.state.selected[0] !== ids[0] || this.state.area) return
      const rels = this.state.graph.parentRelations(ids[0]).filter((r) => r.tags.boundary)
      if (rels.length === 1 && !isBigRelation(rels[0])) void this.showArea(rels[0].id, false)
    })
  }

  /** Relations of the selected ways, from the API, in the background. */
  async loadRelationsOf(ids: number[]) {
    const todo = ids.filter((id) => id > 0 && !this.isFresh('way', id) && !this.state.graph.isModified('way', id)).slice(0, 5)
    if (!todo.length) return
    try {
      const all = await Promise.all(todo.map((id) => api.fetchWayWithRelations(this.server, id)))
      // the user may have edited meanwhile: merge keeps local edits
      this.mergeApi(all.flat())
    } catch {
      /* shown when the user edits: ensureFresh reports the error */
    }
  }

  focusIssue(i: Issue | null) {
    // a picked issue is the one card at the top right: drop the node and land change info
    const card = i ? { selectedNode: null, bubbleInfo: null } : {}
    this.set({ focus: i, selected: i ? i.wayIds.filter((id) => this.state.graph.way(id)) : this.state.selected, ...card })
  }

  /** ignored and fixed = the marks of this browser + the shared ones */
  private applyMarks(marks: ReadonlyMap<string, Mark>, since = this.state.pipelineSince) {
    const ignored = readSet('ignored')
    const fixed = readSet('fixed')
    const sinceMs = since ? Date.parse(since) : NaN
    for (const m of marks.values()) {
      if (m.status === 'ignored') ignored.add(m.issue_id)
      // a done mark older than the pmtiles: the issue is still in the new run, so it was not fixed
      else if (!(Date.parse(m.at) < sinceMs)) fixed.add(m.issue_id)
    }
    this.set({ issueMarks: marks, ignored, fixed })
  }

  setPipelineSince(since: string | undefined) {
    if (since === this.state.pipelineSince) return
    this.set({ pipelineSince: since })
    this.applyMarks(this.state.issueMarks, since)
  }

  /** read the shared marks (no-op without VITE_MARKS_URL) */
  async loadMarks() {
    if (!MARKS_URL) return
    try {
      const list = await fetchMarks()
      this.applyMarks(new Map(list.map((m) => [m.issue_id, m])))
    } catch (e) {
      this.msg('warn', `Could not read the shared issue marks: ${(e as Error).message}`, 'marks')
    }
  }

  /** send a mark to the shared list; the local mark stays when it fails */
  private async shareMark(ids: string[], status: Mark['status'] | null, issue?: Issue | null, note = '') {
    if (!MARKS_URL || !ids.length) return
    try {
      const marks = new Map(this.state.issueMarks)
      for (const id of new Set(ids)) {
        if (status === null) {
          if (!marks.has(id)) continue
          await deleteMark(this.state.server, id)
          marks.delete(id)
        } else {
          const r = await putMark(this.state.server, { issue_id: id, status, type: issue?.type ?? '', lon: issue?.lon ?? null, lat: issue?.lat ?? null, note })
          marks.set(id, { issue_id: id, status, type: issue?.type ?? '', lon: issue?.lon ?? null, lat: issue?.lat ?? null, note, ohm_user: r.ohm_user, at: r.at })
        }
      }
      this.applyMarks(marks)
    } catch (e) {
      this.msg('warn', `Saved in this browser only: ${(e as Error).message}`, 'marks')
    }
  }

  ignore(issueId: string, on = true, issue?: Issue | null, note = '') {
    this.ignoreMany([issueId], on, issue, note)
  }

  ignoreMany(ids: string[], on = true, issue?: Issue | null, note = '') {
    const s = readSet('ignored')
    for (const id of ids) if (on) s.add(id)
    else s.delete(id)
    writeSet('ignored', s)
    this.applyMarks(this.state.issueMarks)
    void this.shareMark(ids, on ? 'ignored' : null, issue, note)
  }

  /** Issues the user says are fixed: they leave the issue list (shared when the marks server is set). */
  markFixed(ids: string[], on = true, issue?: Issue | null) {
    const fixed = readSet('fixed')
    for (const id of ids) if (on) fixed.add(id)
    else fixed.delete(id)
    writeSet('fixed', fixed)
    this.applyMarks(this.state.issueMarks)
    void this.shareMark(ids, on ? 'done' : null, issue)
  }

  importIgnored(ids: string[]) {
    const s = new Set([...readSet('ignored'), ...ids])
    writeSet('ignored', s)
    this.applyMarks(this.state.issueMarks)
  }

  // ---------------------------------------------------------------- server, auth, upload

  setServer(name: ServerName) {
    if (name === this.state.server) return
    if (this.state.graph.hasChanges()) return
    saveServer(name)
    this.fresh.clear()
    this.set({ server: name, past: [], future: [], graph: new Graph(), issues: [], selected: [], loadedTiles: new Set(), user: null })
    void this.loadUser()
  }

  async init() {
    await this.restoreEdits()
    try {
      const done = await auth.handleRedirect(SERVERS)
      if (done && done !== this.state.server) this.set({ server: done as ServerName })
    } catch (e) {
      this.msg('error', e instanceof Error ? e.message : String(e))
    }
    await this.loadUser()
  }

  async loadUser() {
    if (!auth.token(this.server)) return
    try {
      this.set({ user: await api.userName(this.server) })
    } catch {
      auth.logout(this.server)
      this.set({ user: null })
    }
  }

  login() {
    auth.login(this.server).catch((e: Error) => this.msg('error', e.message))
  }

  logout() {
    auth.logout(this.server)
    this.set({ user: null })
  }

  changes(): Changes {
    return diff(this.state.graph)
  }

  problems(): string[] {
    return preflight(this.state.graph)
  }

  /** Pipeline issues fixed by the current edits. */
  fixedNow(): string[] {
    const { pipeline, graph, issues, ignored, fixed } = this.state
    const live = new Set(issues.map((i) => i.issueId))
    return pipeline.filter((i) => issueStatus(i, graph, live, ignored, fixed) === 'fixed-pending').map((i) => i.issueId)
  }

  async upload(comment: string, source: string): Promise<number | undefined> {
    return this.run('uploading', async () => {
      // nodes from Overpass have no version: get it from the server first
      this.msg('info', 'upload 1/4: checking the versions on the server…', 'upload')
      await this.resolveVersions()
      // relations on the server that still use a way deleted here: the upload would be refused (412)
      const deletedWays = this.changes()
        .delete.filter((e) => e.type === 'way')
        .map((e) => e.id)
      if (deletedWays.length) {
        const rels = await Promise.all(deletedWays.map((id) => api.fetchWayRelations(this.server, id).catch(() => [])))
        this.mergeApi(rels.flat())
      }
      const problems = this.problems()
      if (problems.length) throw new Error(`fix these first: ${problems.join('; ')}`)
      const s = this.server
      const changes = this.changes()
      const fixedIds = this.fixedNow()
      const tags: Tags = { comment: withHashtag(comment.trim() || 'Fix coastlines'), hashtags: HASHTAG }
      if (source.trim()) tags.source = source.trim()
      const used = this.state.imageryUsed.join(';')
      if (used) tags.imagery_used = used.length > 255 ? `${used.slice(0, 254)}…` : used
      this.msg('info', 'upload 2/4: opening the changeset…', 'upload')
      const id = await api.createChangeset(s, tags)
      let result
      try {
        this.msg('info', `upload 3/4: sending ${changeCount(changes)} change(s) to changeset ${id}…`, 'upload')
        result = await api.uploadChanges(s, id, changes)
      } catch (e) {
        // no answer: the server may still have saved it, so do not send it again blindly
        if (e instanceof api.TimeoutError)
          throw new Error(`${e.message}. Changeset ${id} may be saved anyway: use "check against the server" before you upload again`)
        await api.closeChangeset(s, id).catch(() => undefined)
        if (e instanceof api.ApiError && e.status === 409)
          throw new Error(`${e.message}. Someone changed these entities. Undo your edits on them, reload and edit again.`)
        throw e
      }
      this.msg('info', 'upload 4/4: closing the changeset…', 'upload')
      // the changes are saved: a close that fails is not a reason to upload again (OHM closes it after 1 h)
      await api.closeChangeset(s, id).catch((e) => this.msg('warn', `changeset ${id} is saved but not closed: ${e instanceof Error ? e.message : String(e)}`))
      this.applyDiffResult(changes, result)
      // the pipeline issues these edits fixed: done for everyone until the next run checks them
      if (fixedIds.length) this.markFixed(fixedIds)
      this.clearImageryUsed()
      this.msg('info', `uploaded changeset ${id}`, 'upload')
      return id
    })
  }

  private applyDiffResult(changes: Changes, result: DiffResultItem[]) {
    const ids = new Map(result.map((r) => [`${r.type[0]}${r.oldId}`, r]))
    const nid = (t: string, id: number) => ids.get(`${t[0]}${id}`)?.newId ?? id
    const out: Entity[] = []
    for (const e of [...changes.create, ...changes.modify]) {
      const r = ids.get(key(e.type, e.id))
      const base = { ...e, id: nid(e.type, e.id), version: r?.newVersion ?? e.version }
      if (base.type === 'way') base.nodes = base.nodes.map((n) => nid('node', n))
      if (base.type === 'relation') base.members = base.members.map((m) => ({ ...m, ref: nid(m.type, m.ref) }))
      out.push(base)
    }
    const now = Date.now()
    out.forEach((e) => this.fresh.set(key(e.type, e.id), now))
    const deleted = changes.delete.map((e) => key(e.type, e.id))
    this.setGraph(this.state.graph.commit(out, deleted), { past: [], future: [], selected: [] }, false)
  }
}

/** Coastline ways connected end to end with this way, in the loaded graph. */
export function connected(g: Graph, wayId: number) {
  const ways = g.coastlines()
  const byEnd = new Map<number, number[]>()
  for (const w of ways)
    for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]]) byEnd.set(n, [...(byEnd.get(n) ?? []), w.id])
  const seen = new Set([wayId])
  const stack = [wayId]
  while (stack.length) {
    const w = g.way(stack.pop()!)
    if (!w) continue
    for (const n of [w.nodes[0], w.nodes[w.nodes.length - 1]])
      for (const o of byEnd.get(n) ?? [])
        if (!seen.has(o)) {
          seen.add(o)
          stack.push(o)
        }
  }
  return [...seen].map((id) => g.way(id)!).filter(Boolean)
}

export const store = new Store()

export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.state))
}

if (import.meta.env.DEV) (window as unknown as { store: Store }).store = store

function readImageryUsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem('imageryUsed') ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Clean the self crossings of these ways after an op; loops that hold land become islands. */
function untangled<R extends ops.OpResult>(res: R, wayIds: number[]): R {
  let g = res.graph
  const warnings = [...res.warnings]
  for (const id of wayIds) {
    if (!g.way(id)) continue
    const u = ops.untangleWay(g, id)
    if (u.graph === g) continue
    g = u.graph
    if (u.dropped) warnings.push(`w${id}: ${u.dropped} self crossing(s) cut out`)
    warnings.push(...u.warnings)
  }
  return { ...res, graph: g, warnings }
}
