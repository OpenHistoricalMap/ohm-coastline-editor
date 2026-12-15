import { useEffect, useState } from 'react'
import { store, useStore } from '../store'

/** Pick the tags of the 1st way to move to the 2nd. */
export function MoveTagsDialog() {
  const d = useStore((s) => s.moveTagsDialog)
  const graph = useStore((s) => s.graph)
  const busy = useStore((s) => s.busy)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const from = d ? graph.way(d.from) : undefined
  const to = d ? graph.way(d.to) : undefined
  useEffect(() => {
    // all tags but natural: the 1st keeps being a coastline
    if (from) setPicked(new Set(Object.keys(from.tags).filter((k) => k !== 'natural')))
  }, [d?.from, d?.to])
  if (!d || !from || !to) return null
  const keys = Object.keys(from.tags)
  const toggle = (k: string) => {
    const next = new Set(picked)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    setPicked(next)
  }
  return (
    <div className="modal">
      <div className="card paste">
        <div className="row between">
          <strong>Move tags</strong>
          <button className="link" onClick={() => store.set({ moveTagsDialog: null })}>
            close
          </button>
        </div>
        <p className="small">
          <span className="order">1st</span> <b>w{from.id}</b> → <span className="order">2nd</span> <b>w{to.id}</b>. The
          picked tags are set on the 2nd and removed from the 1st.
        </p>
        <ul className="list paste-list">
          {keys.map((k) => (
            <li key={k} onClick={() => toggle(k)}>
              <input type="checkbox" checked={picked.has(k)} readOnly />
              <span className="grow">
                <code>{k}</code> = <b>{from.tags[k]}</b>
              </span>
              {k in to.tags && to.tags[k] !== from.tags[k] && (
                <span className="tag warning">2nd has {to.tags[k]}</span>
              )}
              {k === 'natural' && <span className="muted small">kept by default</span>}
            </li>
          ))}
        </ul>
        {picked.has('natural') && from.tags.natural === 'coastline' && (
          <p className="small danger">Moving natural=coastline: the 1st stops being a coastline.</p>
        )}
        <div className="row">
          <button onClick={() => store.set({ moveTagsDialog: null })}>Cancel</button>
          <span className="grow" />
          <button
            className="primary"
            disabled={!picked.size || !!busy}
            onClick={() => void store.moveTags(from.id, to.id, [...picked])}
          >
            Move {picked.size} tag(s)
          </button>
        </div>
      </div>
    </div>
  )
}
