import { useEffect, useMemo, useState } from 'react'
import { EDIT_MIN_ZOOM, SERVERS } from '../config'
import { MARKS_URL, type Mark } from '../api/marks'
import { ISSUE_TYPES, issueStatus, pipelineIssuesInView, typeInfo, worldIssues, type IssueStatus } from '../issues'
import { mapRef } from '../map/MapView'
import type { Issue, IssueType } from '../osm/types'
import { store, useStore } from '../store'

interface Summary {
  created?: string
  /** newest edit in the coastline data the run used (the planet can be days older than the run) */
  data_until?: string
  by_type?: Record<string, number>
}

const DEFAULT_TYPES = new Set<IssueType>(ISSUE_TYPES.map((t) => t.type).filter((t) => t !== 'overlap_dated'))
/** Issues that break the ring of a continent today: work on these first. */
const RING_TYPES = new Set<IssueType>(['pipeline_fix', 'gap', 'dangling_end', 'reversed_neighbour', 'bubble_open', 'variant_open'])
const sameSet = (a: Set<IssueType>, b: Set<IssueType>) => a.size === b.size && [...a].every((x) => b.has(x))

function useSummary(url: string) {
  const [s, setS] = useState<Summary | null>(null)
  useEffect(() => {
    let off = false
    fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<Summary>) : null))
      .then((j) => !off && setS(j))
      .catch(() => !off && setS(null))
    return () => {
      off = true
    }
  }, [url])
  return s
}

/** The issue queue: the pmtiles issues with the filters, in a fixed order, and how to move in it. */
export function useIssueQueue() {
  const server = useStore((s) => s.server)
  const live = useStore((s) => s.issues)
  const graph = useStore((s) => s.graph)
  const ignored = useStore((s) => s.ignored)
  const fixed = useStore((s) => s.fixed)
  const focus = useStore((s) => s.focus)
  const pipeline = useStore((s) => s.pipeline)
  const typeList = useStore((s) => s.issueTypes)
  const types = useMemo(() => new Set(typeList), [typeList])
  const maxPriority = useStore((s) => s.issueMaxPriority)
  const showDone = useStore((s) => s.issueShowDone)
  const [world, setWorld] = useState<Issue[]>([])
  const pmtilesUrl = SERVERS[server].pmtiles
  const summary = useSummary(SERVERS[server].issues)
  const loadedTiles = useStore((s) => s.loadedTiles)
  // what the run saw: edits after this are not in it. Not the run date: the planet can be older
  const since = summary?.data_until ?? summary?.created
  useEffect(() => store.setPipelineSince(since), [since])
  const ctx = useMemo(() => ({ since, isLoaded: store.isLoaded }), [since, loadedTiles])
  useEffect(() => {
    let on = true
    void worldIssues(pmtilesUrl).then((l) => on && setWorld(l))
    return () => {
      on = false
    }
  }, [pmtilesUrl])

  const liveIds = useMemo(() => new Set(live.map((i) => i.issueId)), [live])
  const rows = useMemo(() => {
    // A static queue: the world list (all pipeline issues of the pmtiles) gives the order and the
    // count. Pipeline issues missing from the world list (an older file) go at the end.
    const exact = new Map(pipeline.map((i) => [i.issueId, i]))
    const group = (i: Issue) => (i.wayIds.length ? `${i.type}:${i.wayIds.join(',')}` : '')
    const liveByGroup = new Map(live.filter((i) => i.wayIds.length).map((i) => [group(i), i]))
    const usedLive = new Set<string>()
    const items: { i: Issue; pos: Issue; tail: number }[] = []
    const add = (b: Issue, tail: number) => {
      // the live issue of the same ways replaces the pipeline one (it follows the edits)
      const l = liveByGroup.get(group(b))
      if (l) usedLive.add(l.issueId)
      items.push({ i: l ?? exact.get(b.issueId) ?? b, pos: b, tail })
    }
    const inWorld = new Set(world.map((i) => i.issueId))
    for (const w of world) add(w, 0)
    for (const p of pipeline) if (!inWorld.has(p.issueId)) add(p, 1)
    // live issues of other places (found in the loaded area) stay on the map, not in the queue:
    // the count is the pmtiles one and does not grow while you look around
    // a fixed order (priority, then 2° bands snaking west-east) from the first point seen
    const band = (x: Issue) => Math.floor(x.lat / 2)
    const key = (x: Issue) => (band(x) % 2 ? -x.lon : x.lon)
    return items
      .map((r) => {
        // done or ignored on the pipeline issue counts for the live one that stands in for it
        const st: IssueStatus = ignored.has(r.pos.issueId) ? 'ignored' : fixed.has(r.pos.issueId) ? 'fixed' : issueStatus(r.i, graph, liveIds, ignored, fixed, ctx)
        return { ...r, st }
      })
      .filter(({ i, st }) => types.has(i.type) && i.priority <= maxPriority && (showDone || st === 'open'))
      .sort(
        (a, b) =>
          a.tail - b.tail ||
          a.pos.priority - b.pos.priority ||
          band(a.pos) - band(b.pos) ||
          key(a.pos) - key(b.pos) ||
          (a.pos.issueId < b.pos.issueId ? -1 : 1),
      )
  }, [live, pipeline, world, graph, liveIds, ignored, fixed, types, maxPriority, showDone, ctx])


  // the focused issue can leave the list (a live issue replaced it, or it got fixed):
  // continue from the same ways, else from the closest one
  const idx = useMemo(() => {
    if (!focus || !rows.length) return -1
    const exact = rows.findIndex((r) => r.i.issueId === focus.issueId)
    if (exact >= 0) return exact
    const same = rows.findIndex((r) => r.i.type === focus.type && r.i.wayIds.some((w) => focus.wayIds.includes(w)))
    if (same >= 0) return same
    let best = -1
    let bd = Infinity
    rows.forEach((r, k) => {
      const d = (r.i.lon - focus.lon) ** 2 + (r.i.lat - focus.lat) ** 2
      if (d < bd) [best, bd] = [k, d]
    })
    return best
  }, [rows, focus])
  const exactFocus = !!focus && rows[idx]?.i.issueId === focus.issueId
  const focusStatus = exactFocus ? rows[idx].st : null
  const go = (k: number) => {
    const r = rows[(k + rows.length) % rows.length]
    if (!r) return
    const map = mapRef
    store.focusIssue(r.i)
    if (!map) return
    const inView = store.state.pipeline.some((i) => i.issueId === r.i.issueId)
    map.flyTo({ center: [r.i.lon, r.i.lat], zoom: Math.max(map.getZoom(), EDIT_MIN_ZOOM + 3) })
    if (r.i.source !== 'pipeline' || inView) return
    // the world point is rough: when the tiles there load, move to the exact point
    const id = r.i.issueId
    let tries = 0
    const refine = () => {
      const exact = pipelineIssuesInView(map).find((i) => i.issueId === id)
      if (exact) {
        if (store.state.focus?.issueId === id) store.focusIssue(exact)
        map.easeTo({ center: [exact.lon, exact.lat] })
      } else if (++tries < 20) setTimeout(refine, 500)
    }
    map.once('moveend', () => setTimeout(refine, 300))
  }

  /** skip: go on; ignore / done: take it out of the list for good, then go on */
  const step = (how: 'skip' | 'ignore' | 'done') => {
    const k = exactFocus || idx < 0 ? idx + 1 : idx
    if (focus && exactFocus && how !== 'skip') {
      const ids = [focus.issueId, rows[idx].pos.issueId]
      if (how === 'ignore') store.ignoreMany(ids, true, rows[idx].pos)
      else store.markFixed(ids, true, rows[idx].pos)
    }
    go(k)
  }

  return { rows, idx, exactFocus, focusStatus, go, step, liveIds, focus, ctx }
}

/** Issue by issue, at the top of the sidebar: it stays while you work in the Selection tab. */
export function IssueNav() {
  const { rows, idx, exactFocus, focusStatus, go, step, focus } = useIssueQueue()
  const info = focus ? typeInfo(focus.type) : null
  return (
    <div className="issue-nav-bar">
      <div className="row issue-nav">
        <button onClick={() => go(idx - 1)} disabled={!rows.length} title="Previous issue">
          ◀
        </button>
        <span className="grow center" title={rows.length && idx >= 0 ? `issue ${idx + 1} of ${rows.length}` : ''}>
          {rows.length ? <b>{rows.length} left</b> : 'none left'}
        </span>
        <button onClick={() => go(Math.floor(Math.random() * rows.length))} disabled={!rows.length} title="Go to a random issue">
          Random
        </button>
        <button onClick={() => step('ignore')} disabled={!focus || !exactFocus || focusStatus !== 'open'} title="Not a real problem: hide it for good and go on">
          Ignore
        </button>
        <button onClick={() => step('skip')} disabled={!rows.length} title="Leave it for later and go to the next one (it stays in the list)">
          Skip ▶
        </button>
        <button
          className="primary"
          onClick={() => step('done')}
          disabled={!focus || !exactFocus || focusStatus !== 'open'}
          title="I fixed it: it leaves the list and does not come back, then go to the next one"
        >
          Done ✓
        </button>
      </div>

      {focus && info && (
        <div className="small issue-nav-current" title={focus.message}>
          <b>{info.label}</b> · {focus.message}
        </div>
      )}
    </div>
  )
}

export function IssuePanel() {
  const server = useStore((s) => s.server)
  const graph = useStore((s) => s.graph)
  const ignored = useStore((s) => s.ignored)
  const fixed = useStore((s) => s.fixed)
  const focus = useStore((s) => s.focus)
  const summary = useSummary(SERVERS[server].issues)
  const typeList = useStore((s) => s.issueTypes)
  const types = useMemo(() => new Set(typeList), [typeList])
  const setTypes = (t: Set<IssueType>) => store.setIssueFilter({ types: [...t] })
  const maxPriority = useStore((s) => s.issueMaxPriority)
  const setMaxPriority = (p: number) => store.setIssueFilter({ maxPriority: p })
  const showDone = useStore((s) => s.issueShowDone)
  const setShowDone = (v: boolean) => store.setIssueFilter({ showDone: v })
  const { rows, liveIds, ctx } = useIssueQueue()
  const rawErrorsOn = useStore((s) => s.layers.rawErrors)
  const [rawErrors, setRawErrors] = useState(rawErrorsOn)


  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const { i } of rows) c[i.type] = (c[i.type] ?? 0) + 1
    return c
  }, [rows])

  const exportIgnored = () => {
    const blob = new Blob([JSON.stringify([...ignored], null, 1)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'coastline-ignored.json'
    a.click()
  }
  const importIgnored = async (f: File | undefined) => {
    if (!f) return
    try {
      const ids = JSON.parse(await f.text()) as unknown
      if (!Array.isArray(ids)) throw new Error('expected a JSON list of issue ids')
      store.importIgnored(ids.map(String))
    } catch (e) {
      store.msg('error', `import failed: ${(e as Error).message}`)
    }
  }

  return (
    <div className="panel">
      <div className="row between">
        <h2>Issues</h2>
        <span className="muted small">{summary?.created ? `pipeline ${summary.created.slice(0, 10)}${summary.data_until ? `, data until ${summary.data_until.slice(0, 10)}` : ''}` : 'pipeline: no summary'}</span>
      </div>

      {focus && <FocusCard issue={focus} status={issueStatus(focus, graph, liveIds, ignored, fixed, ctx)} />}

      <details open>
        <summary>Filters</summary>
        <div className="row filter-presets">
          <button
            className={sameSet(types, RING_TYPES) ? 'on' : ''}
            title="Only what breaks the ring of a continent today: closed by osmcoastline, gaps, open ends, reversed ways, new coasts not joined"
            onClick={() => {
              setTypes(new Set(RING_TYPES))
              setMaxPriority(3)
            }}
          >
            Ring breaks
          </button>
          <button className={sameSet(types, DEFAULT_TYPES) ? 'on' : ''} onClick={() => setTypes(new Set(DEFAULT_TYPES))}>
            All
          </button>
        </div>
        <div className="types">
          {ISSUE_TYPES.map((t) => (
            <label key={t.type} className="check">
              <input
                type="checkbox"
                checked={types.has(t.type)}
                onChange={(e) => {
                  const s = new Set(types)
                  if (e.target.checked) s.add(t.type)
                  else s.delete(t.type)
                  setTypes(s)
                }}
              />
              <span>{t.label}</span>
              <button
                className="link small only"
                title="Show only this type"
                onClick={(e) => {
                  e.preventDefault()
                  setTypes(new Set([t.type]))
                }}
              >
                only
              </button>
              <span className="muted small">
                {counts[t.type] ?? 0}
                {summary?.by_type?.[t.type] !== undefined ? ` / ${summary.by_type[t.type]} world` : ''}
              </span>
            </label>
          ))}
        </div>
        <div className="row">
          <label>
            Priority up to{' '}
            <select value={maxPriority} onChange={(e) => setMaxPriority(Number(e.target.value))}>
              {[1, 2, 3, 4].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> fixed / ignored
          </label>
        </div>
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={rawErrors}
              onChange={(e) => {
                setRawErrors(e.target.checked)
                store.setLayer('rawErrors', e.target.checked)
              }}
            />{' '}
            raw osmcoastline errors
          </label>
        </div>
        <div className="row small">
          <span className="muted">{ignored.size} ignored</span>
          <button className="link" onClick={exportIgnored}>
            export
          </button>
          <label className="link">
            import
            <input type="file" accept="application/json" hidden onChange={(e) => void importIgnored(e.target.files?.[0])} />
          </label>
        </div>
      </details>
      {MARKS_URL && <SharedMarks />}

      <ul className="list">
        {rows.slice(0, 200).map(({ i, st }) => (
          <li
            key={i.issueId}
            className={i.issueId === focus?.issueId ? 'active' : ''}
            onClick={() => {
              store.focusIssue(i)
              mapRef?.flyTo({ center: [i.lon, i.lat], zoom: Math.max(mapRef.getZoom(), EDIT_MIN_ZOOM + 3) })
            }}
          >
            <span className={`dot p${i.priority}`} />
            <span className="grow">
              {typeInfo(i.type)?.label ?? i.type}
              {i.distanceM ? ` ${i.distanceM.toFixed(1)} m` : ''}
              <span className="muted small"> {i.wayIds.slice(0, 3).map((w) => `w${w}`).join(' ')}</span>
            </span>
            <StatusTag st={st} live={i.source === 'live'} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function StatusTag({ st, live }: { st: IssueStatus; live: boolean }) {
  if (st === 'open') return <span className="tag">{live ? 'live' : 'pipeline'}</span>
  return <span className={`tag ${st}`}>{st === 'fixed-pending' ? 'fixed, not uploaded' : st === 'outdated' ? 'already changed in OHM' : st}</span>
}

function FocusCard({ issue, status }: { issue: Issue; status: IssueStatus }) {
  const graph = useStore((s) => s.graph)
  const info = typeInfo(issue.type)
  const loaded = issue.wayIds.filter((id) => graph.way(id))
  return (
    <div className="card">
      <div className="row between">
        <strong>
          <span className={`dot p${issue.priority}`} /> {info?.label ?? issue.type}
        </strong>
        <StatusTag st={status} live={issue.source === 'live'} />
      </div>
      <div className="small">{issue.message}</div>
      {issue.distanceM > 0 && <div className="small">distance {issue.distanceM.toFixed(2)} m</div>}
      {issue.areaKm2 > 0 && <div className="small">area {issue.areaKm2.toFixed(3)} km²</div>}
      <div className="small muted">Suggested: {info?.fix}</div>
      <div className="small muted">
        ways {issue.wayIds.join(', ') || '-'} {loaded.length < issue.wayIds.length ? '(zoom in to load)' : ''}
      </div>
      <div className="row wrap">
        {loaded.length > 0 && <button onClick={() => store.select(loaded)}>Select ways</button>}
        {status === 'ignored' && <button onClick={() => store.ignore(issue.issueId, false)}>Unignore</button>}
        {status === 'fixed' && <button onClick={() => store.markFixed([issue.issueId], false)}>Not fixed</button>}
        {status === 'open' && issue.type === 'clockwise_ring' && <button onClick={() => store.ignore(issue.issueId, true, issue, 'it is a lake')}>It is a lake (ignore)</button>}
      </div>
    </div>
  )
}

/** The done / ignored marks of all editors: to review an ignore and open the issue again. */
function SharedMarks() {
  const marks = useStore((s) => s.issueMarks)
  const [status, setStatus] = useState<'ignored' | 'done'>('ignored')
  const [user, setUser] = useState('')
  const list = useMemo(
    () =>
      [...marks.values()]
        .filter((m) => m.status === status && (!user || m.ohm_user.toLowerCase().includes(user.toLowerCase())))
        .sort((a, b) => (a.at < b.at ? 1 : -1)),
    [marks, status, user],
  )
  const go = (m: Mark) => {
    if (m.lon === null || m.lat === null || !mapRef) return
    mapRef.flyTo({ center: [m.lon, m.lat], zoom: Math.max(mapRef.getZoom(), EDIT_MIN_ZOOM + 3) })
    // issue id: type:way ids[:node ids]
    const ways = (m.issue_id.split(':')[1] ?? '').split(',').map(Number).filter((n) => n > 0)
    mapRef.once('idle', () => {
      const loaded = ways.filter((id) => store.state.graph.way(id))
      if (loaded.length) store.select(loaded)
    })
  }
  return (
    <details className="filters">
      <summary>
        Shared marks <span className="muted small">({[...marks.values()].filter((m) => m.status === 'ignored').length} ignored, {[...marks.values()].filter((m) => m.status === 'done').length} done)</span>
      </summary>
      <div className="row small">
        <button className={status === 'ignored' ? 'primary' : ''} onClick={() => setStatus('ignored')}>
          Ignored
        </button>
        <button className={status === 'done' ? 'primary' : ''} onClick={() => setStatus('done')}>
          Done
        </button>
        <input placeholder="user" value={user} onChange={(e) => setUser(e.target.value)} style={{ width: 90 }} />
        <button className="link" onClick={() => void store.loadMarks()} title="Read the marks again">
          reload
        </button>
      </div>
      <ul className="list">
        {list.slice(0, 200).map((m) => (
          <li key={m.issue_id}>
            <div>
              <b>{typeInfo(m.type as IssueType)?.label ?? m.type}</b> <span className="muted small">{m.issue_id.split(':')[1]?.split(',').slice(0, 3).map((w) => `w${w}`).join(' ')}</span>
            </div>
            <div className="muted small">
              {m.ohm_user} · {m.at.slice(0, 10)}
              {m.note ? ` · ${m.note}` : ''}
            </div>
            <div className="row small">
              <button onClick={() => go(m)} disabled={m.lon === null}>
                Go
              </button>
              <button onClick={() => (m.status === 'ignored' ? store.ignore(m.issue_id, false) : store.markFixed([m.issue_id], false))}>
                {m.status === 'ignored' ? 'Unignore' : 'Not fixed'}
              </button>
            </div>
          </li>
        ))}
        {!list.length && <li className="muted small">none</li>}
      </ul>
    </details>
  )
}

/** "1889-1920", "from 1920", "until 1920" or "no dates" */
function datesText(tags: Record<string, string>) {
  const s = tags.start_date
  const e = tags.end_date
  if (s && e) return `${s}-${e}`
  if (s) return `from ${s}`
  if (e) return `until ${e}`
  return 'no dates'
}

/** Fit the map to some lon/lat points. */
function fitTo(pts: [number, number][]) {
  if (!mapRef || !pts.length) return
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  mapRef.fitBounds([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], { padding: 120, maxZoom: 18, duration: 600 })
}

/**
 * The focused issue, on the right of the map: what it is, how to fix it, and its ways and nodes as
 * buttons (click one to select it and go there), so you see what the issue talks about.
 */
export function IssueCard() {
  const focus = useStore((s) => s.focus)
  const graph = useStore((s) => s.graph)
  const selected = useStore((s) => s.selected)
  const selectedNode = useStore((s) => s.selectedNode)
  const layersOpen = useStore((s) => s.layersOpen)
  if (!focus || layersOpen) return null
  const info = typeInfo(focus.type)
  const goIssue = () => mapRef?.flyTo({ center: [focus.lon, focus.lat], zoom: Math.max(mapRef.getZoom(), EDIT_MIN_ZOOM + 3) })
  const goWay = (id: number) => {
    const w = graph.way(id)
    if (!w) return goIssue()
    store.select([id])
    fitTo(graph.coords(w))
  }
  const goNode = (id: number) => {
    const n = graph.node(id)
    if (!n) return goIssue()
    const parents = graph.parentWays(id).map((w) => w.id)
    const ways = focus.wayIds.filter((w) => parents.includes(w))
    store.select(ways.length ? ways : parents.slice(0, 1), id)
    mapRef?.flyTo({ center: [n.lon, n.lat], zoom: Math.max(mapRef.getZoom(), 18) })
  }
  const loaded = focus.wayIds.filter((id) => graph.way(id))
  return (
    <div className="issue-card">
      <div className="row between">
        <strong>
          <span className={`dot p${focus.priority}`} /> {info?.label ?? focus.type}
        </strong>
        <span className="row">
          <span className="tag" title={focus.source === 'live' ? 'found now in the downloaded data' : 'found by the weekly run (pmtiles)'}>
            {focus.source === 'live' ? 'live' : 'weekly run'}
          </span>
          <button className="link" title="Close" onClick={() => store.focusIssue(null)}>
            ×
          </button>
        </span>
      </div>
      <div className="small issue-card-type">
        type <code>{focus.type}</code> · priority {focus.priority}
        {focus.distanceM > 0 && ` · ${focus.distanceM.toFixed(2)} m`}
        {focus.areaKm2 > 0 && ` · ${focus.areaKm2.toFixed(3)} km²`}
      </div>
      {focus.message && <div className="small">{focus.message}</div>}
      {info?.fix && (
        <div className="small issue-card-fix">
          <b>How to fix:</b> {info.fix}
        </div>
      )}
      {focus.wayIds.length > 0 && (
        <>
          <div className="issue-card-head">Ways ({focus.wayIds.length})</div>
          <ul className="issue-card-list">
            {focus.wayIds.map((id) => {
              const w = graph.way(id)
              return (
                <li key={id}>
                  <button className={`chip${selected.length === 1 && selected[0] === id ? ' on' : ''}`} onClick={() => goWay(id)} title={w ? 'select this way and go there' : 'not loaded: go to the issue and zoom in'}>
                    w{id}
                  </button>
                  <span className="small muted">
                    {w ? `${datesText(w.tags)} · ${w.nodes.length} nodes${w.tags.natural === 'coastline' ? '' : ' · not a coastline'}` : 'not loaded, zoom in'}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {focus.nodeIds.length > 0 && (
        <>
          <div className="issue-card-head">Nodes ({focus.nodeIds.length})</div>
          <div className="row wrap">
            {focus.nodeIds.map((id) => (
              <button key={id} className={`chip${selectedNode === id ? ' on' : ''}`} onClick={() => goNode(id)} title={graph.node(id) ? 'select this node and go there' : 'not loaded: go to the issue and zoom in'}>
                n{id}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="row wrap issue-card-actions">
        <button onClick={goIssue}>Go to issue</button>
        {loaded.length > 1 && (
          <button
            onClick={() => {
              store.select(loaded)
              fitTo(loaded.flatMap((id) => graph.coords(graph.way(id)!)))
            }}
          >
            Select all ways
          </button>
        )}
      </div>
    </div>
  )
}
