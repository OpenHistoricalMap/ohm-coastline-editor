import { useEffect, useMemo } from 'react'
import { SERVERS } from '../config'
import { typeInfo } from '../issues'
import { closeGap, joinMany, moveMember, removeMember, reverse, split } from '../osm/ops'
import type { Issue, Meta, OsmRelation, OsmWay } from '../osm/types'
import { wayStatus } from '../osm/validate'
import { nodeReport } from '../osm/nodeReport'
import { clashHelp } from './nodeHelp'
import { mapRef } from '../map/MapView'
import { joinReference } from './actions'
import { wayKind } from '../wayKind'
import { aligned } from '../osm/geo'
import { store, useStore } from '../store'
import { Icon } from './Icon'
import { MultiTagEditor, TagEditor } from './TagEditor'

function zoomToArea(polygons: [number, number][][][], open: [number, number][][]) {
  if (!mapRef) return
  // a loop, not Math.min(...): country rings have too many points for spread
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const line of [...polygons.map((p) => p[0]), ...open])
    for (const [x, y] of line) {
      if (x < w) w = x
      if (x > e) e = x
      if (y < s) s = y
      if (y > n) n = y
    }
  if (w === Infinity) return
  mapRef.fitBounds(
    [
      [w, s],
      [e, n],
    ],
    { padding: 40 },
  )
}

function flyTo(p: [number, number]) {
  mapRef?.flyTo({ center: p, zoom: Math.max(mapRef.getZoom(), 16) })
}

/** Where the shown relation's ring is open, and loaded ways that close it. */
function RingReport() {
  const area = useStore((s) => s.area)
  const busy = useStore((s) => s.busy)
  if (!area) return null
  const { gaps, ends, branches } = area.problems
  if (!ends.length && !branches.length)
    return <div className="ring-report ok small">Ring closed.</div>
  const m = (d: number) => (d < 1000 ? `${d.toFixed(1)} m` : `${(d / 1000).toFixed(2)} km`)
  return (
    <div className="ring-report small">
      {ends.length > 0 && (
        <div>
          <b>Ring open</b> at {ends.length} point(s), red marks on the map.
        </div>
      )}
      <ul>
        {gaps.map((g, i) => (
          <li key={`g${i}`}>
            gap {m(g.distanceM)} · {g.ways.map((w) => `w${w}`).join(', ')}{' '}
            <button className="link" onClick={() => flyTo(g.from)}>
              zoom
            </button>
          </li>
        ))}
        {branches.map((b, i) => (
          <li key={`b${i}`}>
            branch: {b.ways.length} ends meet · {b.ways.map((w) => `w${w}`).join(', ')}{' '}
            <button className="link" onClick={() => flyTo(b.at)}>
              zoom
            </button>
          </li>
        ))}
      </ul>
      {area.coastGaps.length > 0 && (
        <div>
          <b>Close the coast</b>
          {area.coastGaps.map((cg) => (
            <div key={`${cg.nodeA}-${cg.nodeB}`} className="row">
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  flyTo(cg.at)
                  void store.apply('close gap', cg.ways, (g) => closeGap(g, cg.nodeA, cg.nodeB), undefined, [cg.nodeA, cg.nodeB])
                }}
              >
                close coast gap
              </button>
              <span className="muted">
                {cg.distanceM.toFixed(1)} m between w{cg.ways[0]} and w{cg.ways[1]}: closing the coastline also closes the
                ring
              </span>
            </div>
          ))}
        </div>
      )}
      {area.chains.length > 0 && (
        <div>
          <b>Add a chain</b>
          {area.chains.map((ch) => (
            <div key={ch.wayIds.join(',')} className="row">
              <button className="primary" disabled={!!busy} onClick={() => void store.addChain(ch.wayIds, ch.role)}>
                add {ch.wayIds.length} way(s)
              </button>
              <span className="muted">
                {ch.wayIds.slice(0, 4).map((w) => `w${w}`).join(', ')}
                {ch.wayIds.length > 4 ? '…' : ''} · {ch.after === 0 ? 'closes the ring' : `leaves ${ch.after} open end(s)`}
              </span>
            </div>
          ))}
        </div>
      )}
      {area.removals.length > 0 && (
        <div>
          <b>Extra member</b>
          {area.removals.map((rm) => (
            <div key={rm.wayId} className="row">
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => void store.apply('remove member', [rm.wayId], (g) => removeMember(g, area.relId, rm.wayId))}
              >
                remove w{rm.wayId}
              </button>
              <button className="link" onClick={() => store.select([rm.wayId])}>
                select
              </button>
              <span className="muted">{rm.after === 0 ? 'closes the ring' : `leaves ${rm.after} open end(s)`}</span>
            </div>
          ))}
        </div>
      )}
      {area.splits.length > 0 && (
        <div>
          <b>Split first</b>
          {area.splits.map((sp) => (
            <div key={`${sp.wayId}-${sp.nodeId}`} className="row">
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  flyTo(sp.at)
                  void store.apply('split', [sp.wayId], (g) => split(g, sp.wayId, sp.nodeId))
                }}
              >
                split w{sp.wayId} here
              </button>
              <span className="muted">
                the open end is in the middle of this {sp.coastline ? 'coastline' : 'boundary way'}; after the split, add the
                right part
              </span>
            </div>
          ))}
        </div>
      )}
      {area.suggestions.length > 0 ? (
        <div>
          <b>Suggested fix</b>
          {area.suggestions.map((sg) => (
            <div key={sg.wayId} className="row">
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  store.select([sg.wayId])
                  void store.addSuggested(sg.wayId, sg.role)
                }}
              >
                add w{sg.wayId}
              </button>
              <span className="muted">
                {sg.coastline ? 'coastline' : 'boundary way'} ·{' '}
                {sg.after === 0 ? 'closes the ring' : `leaves ${sg.after} open end(s)`}
              </span>
            </div>
          ))}
        </div>
      ) : (
        ends.length > 0 &&
        !area.splits.length &&
        !area.chains.length &&
        !area.coastGaps.length &&
        !area.removals.length && (
          <div className="muted">
            No loaded way closes it. Download the area around the red marks, or the way may need a split or a join
            first (for example a coastline cut in a different place).
          </div>
        )
      )}
    </div>
  )
}

/** The gap being fixed: its ways, end nodes and the relations that use those ways. */
function GapCard({ gap }: { gap: Issue }) {
  const graph = useStore((s) => s.graph)
  const busy = useStore((s) => s.busy)
  const area = useStore((s) => s.area)
  const server = SERVERS[useStore((s) => s.server)]
  // the relations of these ways come from the API
  useEffect(() => void store.loadRelationsOf(gap.wayIds), [gap.issueId])
  const rels = [...new Map(gap.wayIds.flatMap((id) => graph.parentRelations(id)).map((r) => [r.id, r])).values()]
  return (
    <div className="card">
      <div className="row between">
        <strong>Gap {gap.distanceM.toFixed(2)} m</strong>
        <button className="link small" onClick={() => flyTo([gap.lon, gap.lat])}>
          zoom
        </button>
      </div>
      <div className="small">
        Ways:{' '}
        {gap.wayIds.map((id) => (
          <span key={id}>
            <a href={`${server.web}/way/${id}`} target="_blank" rel="noreferrer">
              w{id}
            </a>{' '}
            <button className="link small" onClick={() => store.select([id])}>
              select
            </button>{' '}
          </span>
        ))}
        {gap.wayIds.length === 2 && (
          <button className="link small" onClick={() => store.select(gap.wayIds)}>
            select both
          </button>
        )}
      </div>
      <div className="small muted">
        End nodes: {gap.nodeIds.map((n) => `n${n}`).join(' · ')}
        {gap.message ? ` · ${gap.message}` : ''}
      </div>
      <div className="small">
        <b>Relations ({rels.length})</b>
        {rels.length === 0 && <span className="muted"> none (or still loading)</span>}
        <ul className="rels">
          {rels.map((r) => {
            const usedBy = gap.wayIds.filter((id) => r.members.some((m) => m.type === 'way' && m.ref === id))
            return (
              <li key={r.id}>
                <a href={`${server.web}/relation/${r.id}`} target="_blank" rel="noreferrer">
                  r{r.id}
                </a>{' '}
                {r.tags.name ?? ''}{' '}
                <span className="muted">
                  al{r.tags.admin_level ?? '?'}
                  {r.tags.start_date || r.tags.end_date ? ` · ${r.tags.start_date ?? '…'} – ${r.tags.end_date ?? '…'}` : ''} · uses{' '}
                  {usedBy.map((id) => `w${id}`).join(', ')}
                </span>{' '}
                <button className={`link small${area?.relId === r.id ? ' on' : ''}`} onClick={() => void store.showArea(r.id)}>
                  {area?.relId === r.id ? 'hide area' : 'show area'}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="row wrap">
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => void store.apply('close gap', gap.wayIds, (g) => closeGap(g, gap.nodeIds[0], gap.nodeIds[1]), undefined, gap.nodeIds)}
        >
          Close gap
        </button>
        <span className="muted small">
          {gap.distanceM <= 1 ? 'merges the two end nodes' : `adds a ${gap.distanceM.toFixed(1)} m segment, then Join`}
        </span>
      </div>
    </div>
  )
}

/** "· user · date" of the last server edit; hidden for the fake meta of the OHM Overpass import. */
function EditedBy({ meta, web, compact }: { meta?: Meta; web: string; compact?: boolean }) {
  if (!meta?.user || /^\s*osmosis_user/.test(meta.user) || (meta.timestamp ?? '').startsWith('1970')) return null
  const date = meta.timestamp ? meta.timestamp.slice(0, 10) : ''
  const title = `last edit by ${meta.user}${date ? ` on ${date}` : ''}${meta.changeset ? `, changeset ${meta.changeset}` : ''}`
  if (compact)
    return (
      <a
        className="edited-by"
        href={meta.changeset ? `${web}/changeset/${meta.changeset}` : `${web}/user/${encodeURIComponent(meta.user)}`}
        target="_blank"
        rel="noreferrer"
        title={title}
      >
        {meta.user}
      </a>
    )
  return (
    <span className="edited-by" title={title}>
      {' · '}
      <a href={`${web}/user/${encodeURIComponent(meta.user)}`} target="_blank" rel="noreferrer">
        {meta.user}
      </a>
      {date && (
        <>
          {' · '}
          {meta.changeset ? (
            <a href={`${web}/changeset/${meta.changeset}`} target="_blank" rel="noreferrer">
              {date}
            </a>
          ) : (
            date
          )}
        </>
      )}
    </span>
  )
}

/** Closed / open ring badge of a relation row. */
function RingChip({ state }: { state: { open: number } | 'loading' | 'error' | 'unknown' | 'big' }) {
  if (state === 'unknown') return null
  if (state === 'big')
    return (
      <span className="ring-chip" title="Big relation: its ring is not checked by itself, to keep the editor fast. Use Show area to check it">
        big
      </span>
    )
  if (state === 'loading') return <span className="ring-chip loading" title="checking the ring…">ring…</span>
  if (state === 'error') return <span className="ring-chip error" title="could not load the geometry from Overpass">ring ?</span>
  return state.open === 0 ? (
    <span className="ring-chip ok" title="every ring of this relation closes">closed</span>
  ) : (
    <span className="ring-chip open" title={`${state.open} open end(s): show the area to see where`}>
      open · {state.open}
    </span>
  )
}

const KIND_LABEL = { coastline: 'Coastline', boundary: 'Boundary', plain: 'Untagged' } as const

/** Way title: kind (same color as on the map), id and version, status, then the facts in one line. */
function WayHeader({ way, status, order }: { way: OsmWay; status: 'ok' | 'error' | 'warning'; order?: '1st' | '2nd' }) {
  const graph = useStore((s) => s.graph)
  const server = SERVERS[useStore((s) => s.server)]
  const kind = wayKind(graph, way, store.boundaryDownload)
  const edited = graph.isModified('way', way.id)
  const meta = (graph.baseEntity('way', way.id) as OsmWay | undefined)?.meta ?? way.meta
  return (
    <div className="way-head">
      <div className="way-head-top">
        <span className={`kind-pill kind-${kind}`}>{KIND_LABEL[kind]}</span>
        {order && <span className="order">{order}</span>}
        <a className="mono way-id" href={`${server.web}/way/${way.id}/history`} target="_blank" rel="noreferrer" title="open its history in OHM">
          w{way.id}
          <span className="ver">v{way.version > 0 ? way.version : '?'}</span>
        </a>
        <span className="grow" />
        <span className={`tag ${status}`}>{STATUS_LABEL[status]}</span>
      </div>
      <div className="way-facts">
        <span className="mono">{way.nodes.length}</span> nodes
        <span className="sep" />
        {way.tags.start_date || way.tags.end_date ? (
          <span className="mono">
            {way.tags.start_date ?? '…'}–{way.tags.end_date ?? '…'}
          </span>
        ) : (
          <span className="muted">no dates</span>
        )}
        {edited && (
          <>
            <span className="sep" />
            <span className="edited-flag">edited</span>
          </>
        )}
        <EditedBy meta={meta} web={server.web} />
      </div>
    </div>
  )
}

/** Comparable number of an OHM date (year, month, day; missing parts = 1), or null. */
function dateNum(v?: string): number | null {
  const m = /^(-?\d{1,4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec((v ?? '').trim())
  return m ? Number(m[1]) * 10000 + Number(m[2] ?? 1) * 100 + Number(m[3] ?? 1) : null
}

/** How the next era follows the previous one in the same admin level. */
function eraLink(end?: string, start?: string): { kind: 'ok' | 'gap' | 'overlap' | 'unknown'; text: string } {
  const a = dateNum(end)
  const b = dateNum(start)
  if (a === null || b === null) return { kind: end || start ? 'unknown' : 'ok', text: `${end ?? '?'} → ${start ?? '?'}` }
  if (a === b) return { kind: 'ok', text: '' }
  return { kind: a < b ? 'gap' : 'overlap', text: `${end} → ${start}` }
}


/**
 * Relations of a way as compact rows. Each row has a small timeline on a scale shared by all
 * the rows, so the eras of the boundaries read at a glance.
 */
function RelationList({ way, rels, others }: { way: OsmWay; rels: OsmRelation[]; others: OsmWay[] }) {
  const graph = useStore((s) => s.graph)
  const area = useStore((s) => s.area)
  const server = SERVERS[useStore((s) => s.server)]
  // lower admin_level first (more important), then by start date
  const lvlOf = (r: OsmRelation) => Number(r.tags.admin_level) || 99
  const sorted = [...rels].sort(
    (a, b) => lvlOf(a) - lvlOf(b) || (dateNum(a.tags.start_date) ?? -1e12) - (dateNum(b.tags.start_date) ?? -1e12),
  )
  const ringTick = useStore((s) => s.ringTick)
  const ringLoading = useStore((s) => s.ringLoading)
  const relKey = rels.map((r) => r.id).join(',')
  useEffect(() => {
    store.checkRings(rels.map((r) => r.id))
  }, [relKey])
  // recomputed with the edits, so it follows what you change
  const rings = useMemo(() => new Map(rels.map((r) => [r.id, store.ringState(r.id)])), [graph, ringTick, ringLoading, relKey])
  const perLevel = new Map<number, number>()
  for (const r of sorted) perLevel.set(lvlOf(r), (perLevel.get(lvlOf(r)) ?? 0) + 1)
  return (
    <div className="rels-block">
      <div className="rels-head">
        <span>Relations</span>
        <span className="count mono">{rels.length}</span>
        <span className="grow" />
      </div>
      {rels.length === 0 && <div className="muted small">none loaded</div>}
      <ul className="rel-list">
        {sorted.flatMap((r, i) => {
          const lv = lvlOf(r)
          const head =
            i === 0 || lvlOf(sorted[i - 1]) !== lv ? (
              <li key={`h${lv}`} className="lvl-head">
                <span className={`lvl lvl-${Math.min(lv, 10)}`}>{lv === 99 ? '?' : lv}</span>
                admin_level {lv === 99 ? '?' : lv}
                <span className="muted mono">· {perLevel.get(lv)}</span>
              </li>
            ) : null
          const role = r.members.find((m) => m.type === 'way' && m.ref === way.id)?.role ?? ''
          const on = area?.relId === r.id
          // sequence inside the level: does this era start where the previous one ended?
          // compare with the previous era of the same name (Lima → Lima), not with a neighbour
          const prev = sorted
            .slice(0, i)
            .reverse()
            .find((p) => lvlOf(p) === lv && (p.tags.name ?? '') === (r.tags.name ?? ''))
          const link = prev ? eraLink(prev.tags.end_date, r.tags.start_date) : null
          const last = i === sorted.length - 1 || lvlOf(sorted[i + 1]) !== lv
          const current = !r.tags.end_date
          const joint =
            link && link.kind !== 'ok' ? (
              <li key={`j${r.id}`} className={`era-joint ${link.kind}`}>
                {link.kind === 'gap' ? 'gap' : link.kind === 'overlap' ? 'overlap' : 'no dates'}
                <span className="joint-name">{r.tags.name ?? ''}</span>
                <span className="mono">{link.text}</span>
              </li>
            ) : null
          const row = (
            <li
              key={r.id}
              className={['seq', on ? 'on' : '', head ? 'first' : '', last ? 'last' : '', current ? 'current' : ''].join(' ')}
            >
              <div className="rel-body">
                <div className="rel-name-row">
                  <span className="rel-name" title={r.tags.name ?? ''}>
                    {r.tags.name ?? <span className="muted">relation {r.id}</span>}
                  </span>
                  <span className="role">{role || 'no role'}</span>
                </div>
                <div className="rel-meta mono">
                  <a href={`${server.web}/relation/${r.id}/history`} target="_blank" rel="noreferrer" title="open its history in OHM">
                    r{r.id}
                    <span className="ver">v{r.version > 0 ? r.version : '?'}</span>
                  </a>
                  {graph.isModified('relation', r.id) && <span className="edited-flag">edited</span>}
                  <RingChip state={rings.get(r.id) ?? 'unknown'} />
                  <EditedBy meta={r.meta} web={server.web} compact />
                </div>
                <div className="era">
                  <span className="era-dates mono">
                    {r.tags.start_date ?? '?'} – {r.tags.end_date ?? '…'}
                  </span>
                </div>
              </div>
              <div className="rel-icons">
                <button
                  className={`icon-btn${on ? ' active' : ''}`}
                  title={on ? (area!.status === 'loading' ? 'loading area…' : 'hide area') : 'show area (and load its members)'}
                  onClick={() => void store.showArea(r.id)}
                >
                  <Icon name="area" size={15} />
                </button>
                {on && area!.status === 'ok' && (
                  <button className="icon-btn" title="zoom to area" onClick={() => zoomToArea(area!.polygons, area!.open)}>
                    <Icon name="framed-dot" size={15} />
                  </button>
                )}
                <button className="icon-btn" title="load its coastlines" onClick={() => void store.loadRelation(r.id)}>
                  <Icon name="load" size={15} />
                </button>
                <a className="icon-btn" title={`open r${r.id} in OHM`} href={`${server.web}/relation/${r.id}`} target="_blank" rel="noreferrer">
                  <Icon name="out-link" size={15} />
                </a>
                <button
                  className="icon-btn danger"
                  title={`remove w${way.id} from this relation`}
                  onClick={() => void store.apply('remove member', [way.id], (g) => removeMember(g, r.id, way.id))}
                >
                  <Icon name="delete" size={15} />
                </button>
              </div>
              {others.length > 0 && (
                <div className="rel-move">
                  {others.map((o) => (
                    <button
                      key={o.id}
                      className="link small"
                      onClick={() => void store.apply('move member', [way.id, o.id], (g) => moveMember(g, r.id, way.id, o.id))}
                    >
                      move to w{o.id}
                    </button>
                  ))}
                </div>
              )}
              {on && area!.status === 'ok' && <RingReport />}
            </li>
          )
          return [head, joint, row].filter(Boolean)
        })}
      </ul>
    </div>
  )
}

const STATUS_LABEL = { ok: 'correct', error: 'has errors', warning: 'has warnings' }

/** The ways that meet at the selected node, with their dates: shows why a node has an issue. */
function NodeCard({ nodeId }: { nodeId: number }) {
  const graph = useStore((s) => s.graph)
  const issues = useStore((s) => s.issues)
  const r = nodeReport(graph, issues, nodeId)
  if (!r.rows.length) return null
  return (
    <div className="card node-card">
      <div className="row between">
        <strong>Node {nodeId > 0 ? `n${nodeId}` : '(new)'}</strong>
        <span className="muted small">{r.rows.length} coastline way(s) meet here</span>
      </div>
      {r.issues.length > 0 && (
        <ul className="small node-issues">
          {r.issues.map((i) => (
            <li key={i.issueId}>
              <b>{typeInfo(i.type)?.label ?? i.type}:</b> {i.message}
            </li>
          ))}
        </ul>
      )}
      <table className="node-ways small">
        <thead>
          <tr>
            <th>way</th>
            <th>at this node</th>
            <th>start_date</th>
            <th>end_date</th>
          </tr>
        </thead>
        <tbody>
          {r.rows.map((row) => (
            <tr key={row.way.id} className={row.clash ? 'clash' : ''}>
              <td>
                <button className="link mono" onClick={() => store.select([row.way.id])}>
                  w{row.way.id}
                </button>
              </td>
              <td>{row.role}</td>
              <td className="mono">{row.startDate || '—'}</td>
              <td className="mono">
                {row.endDate || '—'}
                {row.badDate && <span className="danger"> · wrong date</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {r.clashRole && <p className="small">{clashHelp(r.clashRole)}</p>}
    </div>
  )
}

export function WayPanel() {
  const graph = useStore((s) => s.graph)
  const selected = useStore((s) => s.selected)
  const node = useStore((s) => s.selectedNode)
  const issues = useStore((s) => s.issues)
  const focus = useStore((s) => s.focus)
  const busy = useStore((s) => s.busy)
  const ways = selected.map((id) => graph.way(id)).filter(Boolean) as OsmWay[]

  const gap = focus?.type === 'gap' && focus.nodeIds.length === 2 && focus.nodeIds.every((n) => graph.node(n)) ? focus : null

  return (
    <div className="panel">
      <h2>Selection</h2>
      {!ways.length && (
        <p className="muted small">
          Click a coastline (shift+click adds more). Shift+drag a box: below zoom 17 it adds all the coastlines in
          it, from zoom 17 it picks the nodes (merge, split… with right click). Drag a node to move it, drag a small
          blue point to add a node.
        </p>
      )}

      {gap && <GapCard gap={gap} />}

      {node !== null && graph.node(node) && <NodeCard nodeId={node} />}

      {ways.length > 3 && <p className="small">{ways.length} ways selected (chain)</p>}

      {ways.length > 1 && (
        <div className="card">
          <strong>Tags of the {ways.length} ways</strong>
          <MultiTagEditor ways={ways} />
        </div>
      )}

      {ways.slice(0, 3).map((w) => {
        const st = wayStatus(issues, w.id)
        const mine = issues.filter((i) => i.wayIds.includes(w.id) && i.type !== 'overlap_dated')
        const rels = graph.parentRelations(w.id)
        const others = ways.filter((o) => o.id !== w.id)
        return (
          <div key={w.id} className={`card way-card kind-${wayKind(graph, w, store.boundaryDownload)}`}>
            <WayHeader way={w} status={st} order={ways.length === 2 ? (ways.indexOf(w) === 0 ? '1st' : '2nd') : undefined} />
            {wayKind(graph, w, store.boundaryDownload) === 'plain' && (
              <div className="small plain-note">
                Untagged way, in no loaded relation: it is neither coastline nor boundary. Give it tags (natural=coastline,
                boundary=…), add it to a relation (paste or Replace), or delete it.
              </div>
            )}
            {wayKind(graph, w, store.boundaryDownload) === 'boundary' && (
              <div className="small boundary-note">
                Boundary way: editable like a coastline, without the coast checks. Add natural=coastline if it is also the coast.
              </div>
            )}
            {w.tags.natural === 'coastline' && (w.tags.boundary || rels.length > 0) && (
              <div className="small boundary-note">
                Also a boundary
                {w.tags.boundary ? `: ${w.tags.boundary} admin_level ${w.tags.admin_level ?? '?'} (tags on the way)` : ''}
                {rels.length ? ` · in ${rels.length} relation(s)` : ''}. Moving its nodes also moves those boundaries.
              </div>
            )}
            {mine.length > 0 && (
              <ul className="small issues">
                {mine.map((i) => (
                  <li key={i.issueId}>
                    <span className={`dot p${i.priority}`} /> {typeInfo(i.type)?.label}: {i.message}
                  </li>
                ))}
              </ul>
            )}
            <details open={ways.length === 1}>
              <summary className="small">tags ({Object.keys(w.tags).length})</summary>
              <TagEditor way={w} />
            </details>
            {w.tags.natural === 'coastline' && (
            <div className="row wrap">
              <button disabled={!!busy} onClick={() => void store.apply('reverse', [w.id], (g) => reverse(g, w.id))}>
                Reverse
              </button>
              <button
                disabled={!!busy || !node || !w.nodes.includes(node)}
                title="Click a node of the way first"
                onClick={() => void store.apply('split', [w.id], (g) => split(g, w.id, node!))}
              >
                Split at node
              </button>
              <button disabled={!!busy} onClick={() => void store.followChain(w.id)}>
                Follow chain
              </button>
            </div>
            )}

            <div className="small">
              <RelationList way={w} rels={rels} others={others} />
            </div>
          </div>
        )
      })}

      {ways.length === 2 && (
        <div className="card">
          <strong>Two ways</strong>
          <div className="row wrap">
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => {
                const ids = ways.map((w) => w.id)
                const ref = joinReference(store.state)
                void store.apply('join', ids, (g, t) => joinMany(g, ids, ref, t))
              }}
            >
              Join
            </button>
            {(() => {
              const al = aligned(graph.coords(ways[0]), graph.coords(ways[1]))
              return (
                <button
                  disabled={!!busy || !al.ok}
                  title={
                    al.ok
                      ? 'the 1st is deleted, its relations move to the 2nd'
                      : `not aligned: ends ${al.endGapM.toFixed(1)} m apart, up to ${al.deviationM.toFixed(1)} m between the lines`
                  }
                  onClick={() => void store.deleteFirstKeepSecond(ways[0].id, ways[1].id)}
                >
                  Delete 1st, keep 2nd
                </button>
              )
            })()}
            <button disabled={!!busy} onClick={() => void store.replaceInRelations(ways[0].id, ways[1].id)}>
              Replace 1st → 2nd
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
