import { store, useStore } from '../store'

/** List of copied relations to paste, each checked so its ring stays closed. */
export function PasteDialog() {
  const p = useStore((s) => s.paste)
  const busy = useStore((s) => s.busy)
  useStore((s) => s.graph) // recompute end distances after edits
  if (!p) return null
  const matches = store.endMatches()
  const canConnect = p.targets.length === 1 && matches.length > 0 && matches.every((m) => m.distanceM <= 200)
  const through = store.passThrough()
  const ok = p.items.filter((i) => i.status === 'ok')
  const picked = p.items.filter((i) => i.checked)
  const checking = p.items.some((i) => i.status === 'checking')
  const targets = p.targets.map((t) => `w${t}`).join(', ')
  return (
    <div className="modal">
      <div className="card paste">
        <div className="row between">
          <strong>{p.cut ? 'Cut and paste relations' : 'Paste relations'}</strong>
          <button className="link" onClick={() => store.closePaste()}>
            close
          </button>
        </div>
        <p className="small">
          {p.cut ? (
            <>
              <span className="order">1st</span> <b>w{p.from}</b> leaves the relations, <span className="order">2nd</span>{' '}
              <b>{targets}</b> takes its place.{' '}
            </>
          ) : (
            <>
              From <b>w{p.from}</b> to <b>{targets}</b>.{' '}
            </>
          )}
          Only relations whose ring stays closed after the paste can be picked. If you replace a way by several new
          ways, select all of them before pasting.
        </p>
        <div className="row small">
          <button className="link" disabled={!ok.length} onClick={() => ok.forEach((i) => !i.checked && store.togglePasteItem(i.relId))}>
            pick all closed
          </button>
          <button className="link" disabled={!picked.length} onClick={() => picked.forEach((i) => store.togglePasteItem(i.relId))}>
            pick none
          </button>
          <span className="grow" />
          <span className="muted">
            {checking ? 'checking rings…' : `${ok.length} closed · ${p.items.filter((i) => i.status === 'open' || i.status === 'error').length} open or failed`}
          </span>
        </div>
        <ul className="list paste-list">
          {p.items.map((i) => (
            <li key={i.relId} className={i.status} onClick={() => store.togglePasteItem(i.relId)}>
              <input type="checkbox" checked={i.checked} disabled={i.status !== 'ok'} readOnly />
              <span className="grow">
                <b>{i.name}</b> <span className="muted small">r{i.relId} · {i.detail}</span>
              </span>
              <span className={`tag ${i.status === 'ok' ? 'ok' : i.status === 'checking' || i.status === 'member' ? '' : 'error'}`}>
                {i.status === 'ok'
                  ? 'ring closed'
                  : i.status === 'open'
                    ? `ring open · ${i.after} end(s)`
                    : i.status === 'error'
                      ? 'error'
                      : i.status === 'member'
                        ? 'already a member'
                        : 'checking'}
              </span>
              {i.status === 'open' && i.openAt?.length ? (
                <button
                  className="link small"
                  title="Close this list and show where the ring breaks"
                  onClick={(e) => {
                    e.stopPropagation()
                    store.showPasteProblem(i.openAt!)
                  }}
                >
                  show
                </button>
              ) : null}
              <button
                className="link small"
                title="Shade this relation on the map"
                onClick={(e) => {
                  e.stopPropagation()
                  void store.showArea(i.relId, false)
                }}
              >
                area
              </button>
            </li>
          ))}
        </ul>
        {p.items.some((i) => i.status === 'open' && i.before === 0) && (
          <div className="small">
            <p className="danger">
              Closed now, open after the paste: the ends of the 2nd (w{p.targets.join(', w')}) do not meet the ends of the
              1st (w{p.from}).
            </p>
            {through.length > 0 ? (
              <div className="row">
                <button className="primary" disabled={!!busy} onClick={() => void store.splitNewAtOldEnds()}>
                  split w{p.targets[0]} where w{p.from} ends and check again
                </button>
                <span className="muted">
                  w{p.targets[0]} passes the end of w{p.from} and goes on: only the part along w{p.from} takes its place
                </span>
              </div>
            ) : canConnect ? (
              <div className="row">
                <button className="primary" disabled={!!busy} onClick={() => void store.connectEndsAndRecheck()}>
                  connect ends and check again
                </button>
                <span className="muted">
                  snaps the end(s) of w{p.targets[0]} onto w{p.from}: {matches.map((m) => `${m.distanceM.toFixed(1)} m`).join(', ')}
                </span>
              </div>
            ) : (
              <p className="muted">
                The ends are more than {50} m apart, so they were not snapped. Use <b>show</b> to see where, drag the 2nd
                way ends onto the 1st way ends, then Replace again.
              </p>
            )}
          </div>
        )}
        <div className="row">
          <button onClick={() => store.closePaste()}>Cancel</button>
          <span className="grow" />
          <button className="primary" disabled={!picked.length || !!busy} onClick={() => void store.applyPaste()}>
            {p.cut ? 'Move' : 'Paste'} {picked.length} relation(s)
          </button>
        </div>
      </div>
    </div>
  )
}
