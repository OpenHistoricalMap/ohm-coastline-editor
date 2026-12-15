import { useEffect, useMemo, useState } from 'react'
import { changesetUrl } from '../api/osm'
import { SERVERS } from '../config'
import { mapRef } from '../map/MapView'
import type { Graph } from '../osm/graph'
import { changeCount } from '../osm/osmchange'
import { changeSummary } from '../osm/changeSummary'
import { autoComment, COMMENT_PRESETS, HASHTAG, withHashtag } from '../osm/changesetComment'
import type { Entity, EntityType } from '../osm/types'
import { confirmAsk } from './confirm'
import { Icon } from './Icon'
import { store, useStore } from '../store'

type Kind = 'create' | 'modify' | 'delete'
const TYPES: EntityType[] = ['way', 'relation', 'node']
const PLURAL: Record<EntityType, string> = { way: 'Ways', relation: 'Relations', node: 'Nodes' }
const VERB: Record<Kind, string> = { create: 'created', modify: 'modified', delete: 'deleted' }

/** A point to zoom to for a changed entity (deleted ones use the server version). */
function where(g: Graph, e: Entity): [number, number] | null {
  if (e.type === 'node') return [e.lon, e.lat]
  if (e.type === 'way') {
    const w = g.way(e.id) ?? (g.baseEntity('way', e.id) as typeof e | undefined)
    const ids = w?.type === 'way' ? w.nodes : []
    const n = ids.map((id) => g.node(id) ?? (g.baseEntity('node', id) as { lon: number; lat: number } | undefined)).find(Boolean)
    return n ? [n.lon, n.lat] : null
  }
  return null
}

export function UploadPanel() {
  const graph = useStore((s) => s.graph)
  const selected = useStore((s) => s.selected)
  const user = useStore((s) => s.user)
  const busy = useStore((s) => s.busy)
  const imageryUsed = useStore((s) => s.imageryUsed)
  const server = SERVERS[useStore((s) => s.server)]
  // the comment follows the edits until you write your own (or pick a ready one)
  const [own, setOwn] = useState<string | null>(null)
  const [source, setSource] = useState('')
  const [last, setLast] = useState<number | null>(null)

  const changes = useMemo(() => store.changes(), [graph])
  const problems = useMemo(() => store.problems(), [graph])
  const n = changeCount(changes)
  // relations whose members change: cgimap checks every member of each one, big ones are slow
  const relEdits = useMemo(() => {
    const rels = [...changes.modify, ...changes.delete].filter((e) => e.type === 'relation')
    const size = (id: number) => {
      const r = graph.relation(id) ?? graph.baseEntity('relation', id)
      return r && r.type === 'relation' ? r.members.length : 0
    }
    return { count: rels.length, biggest: Math.max(0, ...rels.map((r) => size(r.id))) }
  }, [changes, graph])
  const fixedIds = useMemo(() => store.fixedNow(), [graph])
  const fixedCount = fixedIds.length
  const auto = useMemo(() => autoComment(graph, changes, fixedIds), [graph, changes, fixedIds])
  const comment = own ?? auto
  // items with no known version: fetch them from the server right away, no manual step
  const unknownVersions = problems.some((p) => p.includes('no known version'))
  useEffect(() => {
    if (unknownVersions && !busy) void store.resolveVersions()
  }, [unknownVersions, busy])

  // rows grouped by entity type, each with its kind of change
  const groups = useMemo(() => {
    const out: Record<EntityType, { kind: Kind; e: Entity }[]> = { way: [], relation: [], node: [] }
    for (const kind of ['create', 'modify', 'delete'] as Kind[]) for (const e of changes[kind]) out[e.type].push({ kind, e })
    return out
  }, [changes])

  const summary = TYPES.filter((t) => groups[t].length).map((t) => {
    const parts = (['create', 'modify', 'delete'] as Kind[])
      .map((k) => [k, groups[t].filter((r) => r.kind === k).length] as const)
      .filter(([, c]) => c)
      .map(([k, c]) => `${c} ${VERB[k]}`)
    return `${PLURAL[t]}: ${parts.join(', ')}`
  })

  const upload = async () => {
    const id = await store.upload(withHashtag(comment), source)
    if (id) {
      setLast(id)
      setOwn(null)
    }
  }

  const zoom = (e: Entity) => {
    const p = where(graph, e)
    if (p) mapRef?.flyTo({ center: p, zoom: Math.max(mapRef.getZoom(), 17) })
    // select it to see it on the map, but stay in this list
    if (e.type === 'way' && graph.way(e.id)) {
      // same selection: no change, so nothing would clear the flag
      if (selected.length === 1 && selected[0] === e.id) return
      store.keepTab = true
      store.select([e.id])
    }
  }

  return (
    <div className="panel">
      {last && (
        <p className="small card status-ok">
          Uploaded{' '}
          <a href={changesetUrl(server, last)} target="_blank" rel="noreferrer">
            changeset {last}
          </a>
          . Overpass can take a few minutes to show it.
        </p>
      )}
      {n === 0 ? (
        <p className="muted small">No changes yet.</p>
      ) : (
        <>
          {/* upload first, like iD: no scrolling to reach the button */}
          <div className="card upload-box">
            <label className="field">
              Comment
              <textarea value={comment} onChange={(e) => setOwn(e.target.value)} rows={2} />
            </label>
            <div className="row wrap comment-presets">
              <button className={own === null ? 'chip on' : 'chip'} title="Write the comment from what you changed" onClick={() => setOwn(null)}>
                Auto
              </button>
              {COMMENT_PRESETS.map((c) => (
                <button key={c} className={own === c ? 'chip on' : 'chip'} onClick={() => setOwn(c)}>
                  {c}
                </button>
              ))}
            </div>
            <div className="small muted">
              Sent as: <span className="mono">{withHashtag(comment)}</span>
              {comment.toLowerCase().includes(HASHTAG) ? '' : ` (${HASHTAG} added)`}
            </div>
            <label className="field">
              Source (optional)
              <input value={source} onChange={(e) => setSource(e.target.value)} />
            </label>
            {imageryUsed.length > 0 && (
              <div className="small muted imagery-used">
                <strong>imagery_used</strong> (added to the changeset)
                <ul>
                  {imageryUsed.map((x) => (
                    <li key={x} className="mono">
                      {x}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {problems.length > 0 && (
              <div className="status-error small problems">
                <strong>Fix before upload</strong>
                <ul>
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {relEdits.count > 0 && (
              <div className={`small ${relEdits.biggest >= 1000 ? 'card warn-card' : 'muted'}`}>
                This upload changes the members of {relEdits.count} relation(s), the biggest has {relEdits.biggest} members.
                {relEdits.biggest >= 1000 &&
                  ' Big relations can make the upload very slow and lock these ways for minutes. Upload them in a changeset of their own, or undo and use "Separate from boundary" so the relations do not change.'}
              </div>
            )}
            <div className="row">
              {user ? (
                <button
                  className="primary grow"
                  disabled={!!busy || problems.length > 0 || !comment.trim()}
                  onClick={() => void upload()}
                >
                  Upload {n} change(s) to {server.label}
                </button>
              ) : (
                <button className="primary grow" onClick={() => store.login()}>
                  Log in to upload
                </button>
              )}
            </div>
            <div className="row small">
              <button className="link" onClick={() => store.undo()} disabled={!!busy}>
                undo
              </button>
              <button className="link" onClick={() => store.redo()} disabled={!!busy}>
                redo
              </button>
              <button className="link" onClick={() => void store.checkEditsOnServer()}>
                check against the server
              </button>
            </div>
            {/* only an upload blocks it: a stuck load must not keep you from starting clean */}
            <button
              className="discard-all"
              onClick={async () => {
                const ok = await confirmAsk({
                  title: `Discard all ${n} change(s)?`,
                  message: 'Every local edit is dropped and the map goes back to the server data. Ctrl+Z brings them back until you reload the page.',
                  ok: 'Discard all',
                  danger: true,
                })
                if (ok) void store.discardAll()
              }}
              disabled={busy === 'uploading'}
              title="Drop every local change and start from the server data (Ctrl+Z brings them back until you reload)"
            >
              <Icon name="delete" size={16} />
              Discard all {n} change(s)
            </button>
          </div>

          <div className="small summary">
            {summary.map((l) => (
              <div key={l}>{l}</div>
            ))}
            <div className="muted">
              Fixes {fixedCount} pipeline issue(s) in view · saved in this browser until you upload
            </div>
          </div>

          {TYPES.filter((t) => groups[t].length).map((t) => (
            // nodes are many and rarely interesting: closed by default
            <details key={t} className="change-group" open={t !== 'node'}>
              <summary>
                {PLURAL[t]} ({groups[t].length})
              </summary>
              <ul className="small list plain">
                {groups[t].map(({ kind, e }) => (
                  <li
                    key={`${kind}${e.id}`}
                    className={`change-row${e.type === 'way' && selected.includes(e.id) ? ' active' : ''}`}
                    title={e.type !== 'relation' ? 'Go to it on the map' : undefined}
                    onClick={() => e.type !== 'relation' && zoom(e)}
                  >
                    <span className={`tag ${kind}`}>{VERB[kind]}</span>
                    <span className="grow">
                      {e.id < 0 ? 'new' : e.id}
                      {e.type === 'relation' && e.tags.name ? ` · ${e.tags.name}` : ''}
                      {e.type === 'way' && e.tags.natural === 'coastline' ? ' · coastline' : ''}
                      {e.type === 'way' && e.tags.boundary ? ` · ${e.tags.boundary}` : ''}
                      {kind === 'modify' && (
                        <span className="change-what">{changeSummary(graph.baseEntity(e.type, e.id), e).join(' · ') || 'server version not loaded'}</span>
                      )}
                    </span>
                    {e.id > 0 && (
                      <button
                        className="link small"
                        title="put it back as it is on the server"
                        onClick={(ev) => {
                          ev.stopPropagation()
                          store.revert(e.type, e.id)
                        }}
                      >
                        revert
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </div>
  )
}
