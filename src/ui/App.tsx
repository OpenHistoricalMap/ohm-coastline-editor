import { useEffect, useState } from 'react'
import { EDIT_MIN_ZOOM } from '../config'
import { MapView, mapRef } from '../map/MapView'
import { store, useStore } from '../store'
import { runShortcut } from './actions'
import { ConfirmDialog } from './ConfirmDialog'
import { TopProgress } from './TopProgress'
import { ContextMenu } from './ContextMenu'
import { LayersPanel } from './LayersPanel'
import { InfoPanel } from './InfoPanel'
import { SidebarResizer } from './SidebarResizer'
import { MoveTagsDialog } from './MoveTagsDialog'
import { PasteDialog } from './PasteDialog'
import { Icon } from './Icon'
import { IssueNav, IssuePanel } from './IssuePanel'
import { UploadPanel } from './UploadPanel'
import { WayPanel } from './WayPanel'
import { TimeBar } from './TimeBar'

type Tab = 'issues' | 'selection' | 'changes'

function viewBounds(): [number, number, number, number] {
  const b = mapRef!.getBounds()
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]
}

export function App() {
  const user = useStore((s) => s.user)
  const busy = useStore((s) => s.busy)
  const selected = useStore((s) => s.selected)
  const changes = useStore((s) => s.graph.local.size)
  const drawing = useStore((s) => s.drawing)
  const redraw = useStore((s) => s.redraw)
  const chain = useStore((s) => s.chain)
  const layersOpen = useStore((s) => s.layersOpen)
  const lockBoundaries = useStore((s) => s.lockBoundaries)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const [tab, setTab] = useState<Tab>('issues')
  const [zoom, setZoom] = useState(0)
  const [viewLoaded, setViewLoaded] = useState(false)

  useEffect(() => void store.init(), [])
  // the done / ignored marks of the other editors: on start and every minute
  useEffect(() => {
    void store.loadMarks()
    const t = setInterval(() => void store.loadMarks(), 60_000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    // in the Issues tab, the ways of the issue picked with Next / Previous are selected too: stay to keep going
    if (!selected.length) return
    // picked from the Changes list: stay there
    if (store.keepTab) {
      store.keepTab = false
      return
    }
    const focus = store.state.focus
    const fromIssue = !!focus && selected.every((id) => focus.wayIds.includes(id))
    setTab((t) => (t === 'issues' && fromIssue ? t : 'selection'))
  }, [selected])
  useEffect(() => {
    const t = setInterval(() => {
      if (!mapRef) return
      setZoom(mapRef.getZoom())
      setViewLoaded(store.boundsLoaded(viewBounds()))
    }, 500)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) store.redo()
        else store.undo()
        return
      }
      if (store.state.redraw) {
        if (e.key === 'Escape') store.cancelRedraw()
        if (e.key === 'Enter') {
          e.preventDefault()
          void store.finishRedraw()
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault()
          store.redrawBack()
        }
        return
      }
      if (store.state.ringSplit && e.key === 'Escape') {
        store.set({ ringSplit: null })
        return
      }
      if (store.state.moveTagsDialog && e.key === 'Escape') {
        store.set({ moveTagsDialog: null })
        return
      }
      if (store.state.paste && e.key === 'Escape') {
        store.closePaste()
        return
      }
      if (store.state.moving) {
        if (e.key === 'Escape') store.cancelMove()
        return
      }
      if (store.state.draft) {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault()
          void store.finishDraft()
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault()
          store.draftBack()
        }
        return
      }
      // 1 2: draw a line, an area (like iD's add buttons); both are coastlines
      if (!e.metaKey && !e.ctrlKey && !e.altKey && ['1', '2'].includes(e.key) && (mapRef?.getZoom() ?? 0) >= EDIT_MIN_ZOOM) {
        e.preventDefault()
        store.startDraft(e.key === '1' ? 'line' : 'area')
        return
      }
      if (store.state.drawing && (e.key === 'Escape' || e.key === 'Enter')) {
        store.stopContinue()
        return
      }
      if (e.key === 'Escape') {
        store.set({ menu: null, bubbleInfo: null })
        store.select([])
        return
      }
      runShortcut(e)
    }
    window.addEventListener('keydown', onKey)
    const onUnload = (e: BeforeUnloadEvent) => {
      // edits are saved in the browser; only warn if the last one is not written yet
      if (store.savePending) e.preventDefault()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [])

  // drop a .osm file on the window to open it
  const [dropping, setDropping] = useState(false)
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDropping(true)
    }
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDropping(false)
      const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(osm|xml)$/i.test(f.name))
      if (file) void store.importOsm(file)
      else store.msg('warn', 'drop a .osm file')
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  const ringSplit = useStore((s) => s.ringSplit)
  const draft = useStore((s) => s.draft)
  const loadProgress = useStore((s) => s.loadProgress)
  const canEdit = zoom >= EDIT_MIN_ZOOM
  const status = draft
    ? `${draft.kind}: ${draft.points.length} point(s) · double click or Enter finishes · Backspace undoes`
    : ringSplit
    ? `Split ring w${ringSplit.wayId}: click the 2nd node · Esc cancels`
    : redraw
    ? `Redraw w${redraw.wayId}: ${redraw.points.length} point(s). Click the path · Enter finish · Backspace undo · Esc cancel`
    : drawing
    ? `Continuing way ${drawing.wayId}: click to add nodes, Enter or Esc to finish`
    : loadProgress
      ? `Loading data ${loadProgress.done}/${loadProgress.total}…`
    : busy
      ? `${busy}…`
      : zoom < EDIT_MIN_ZOOM
        ? `Zoom in to ${EDIT_MIN_ZOOM}+ to edit`
        : viewLoaded
          ? ''
          : 'Loading the data of this area…'

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-header">
          <h1>OHM Coastlines</h1>
          <a className="link docs-link" href="docs/index.html" target="_blank" rel="noreferrer" title="How to map coastlines that change over time">
            Docs
          </a>
          {user ? (
            <span className="user">
              <Icon name="avatar" size={16} /> {user}
              <button className="link" onClick={() => store.logout()}>
                log out
              </button>
            </span>
          ) : (
            <button className="link" onClick={() => store.login()}>
              Log in
            </button>
          )}
        </div>
        <nav className="tabs">
          {(['issues', 'selection', 'changes'] as Tab[]).map((t) => (
            <button
              key={t}
              className={tab === t ? 'tab active' : 'tab'}
              onClick={() => {
                setTab(t)
              }}
            >
              {t === 'changes'
                ? `Changes (${changes})`
                : t === 'selection'
                  ? `Selection (${selected.length})`
                  : 'Issues'}
            </button>
          ))}
        </nav>
        <IssueNav />
        {tab === 'issues' && <IssuePanel />}
        {tab === 'selection' && <WayPanel />}
        {tab === 'changes' && <UploadPanel />}
      </aside>
      <SidebarResizer />

      <div className="main-map">
        <MapView />
        <TopProgress />
        {dropping && <div className="drop-overlay">Drop the .osm file to open it</div>}

        <div className="top-toolbar">
          <div className="toolbar-group joined">
            {(
              [
                ['line', 'coast', 'Line', 'Draw a coastline (water on the right). Right click it to make it a boundary'],
                ['area', 'island', 'Area', 'Draw an island or lake shore: a closed coastline'],
              ] as const
            ).map(([kind, icon, label, hint], i) => (
              <button
                key={kind}
                className={`bar-button${draft?.kind === kind ? ' active' : ''}`}
                disabled={!canEdit}
                title={canEdit ? `${hint} (${i + 1})` : `Zoom in to ${EDIT_MIN_ZOOM}+`}
                onClick={() => (draft?.kind === kind ? store.cancelDraft() : store.startDraft(kind))}
              >
                <Icon name={icon} />
                <span className="label">{label}</span>
              </button>
            ))}
          </div>
          <div className="toolbar-group joined">
            <button
              className="bar-button"
              title="Undo (Ctrl+Z)"
              disabled={!canUndo}
              onClick={() => store.undo()}
            >
              <Icon name="undo" />
            </button>
            <button
              className="bar-button"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!canRedo}
              onClick={() => store.redo()}
            >
              <Icon name="redo" />
            </button>
          </div>
          <div className="toolbar-group">
            <button
              className={`bar-button lock${lockBoundaries ? ' active' : ''}`}
              title={
                lockBoundaries
                  ? 'Boundaries locked: a coastline that is also a border is separated before you edit it, a new coast only snaps to free border ends, nodes of other borders do not move. Click to unlock'
                  : 'Boundaries unlocked: edits can move borders too. Click to lock'
              }
              onClick={() => store.setLockBoundaries(!lockBoundaries)}
            >
              <Icon name="boundary" />
              <span className="label">{lockBoundaries ? 'Locked' : 'Unlocked'}</span>
            </button>
          </div>
          <div className="toolbar-status">
            {chain ? (
              <span className="with-action">
                Following chain: {chain.ways} ways, round {chain.round}
                <button className="link" onClick={() => store.stopChain()}>
                  Stop
                </button>
              </span>
            ) : (
              status && <span>{status}</span>
            )}
          </div>
          <div className="toolbar-group joined">
            <button
              className="bar-button"
              title="Clear the downloaded data to make the editor fast again. Your changes are kept, the undo history is cleared, the area loads again"
              onClick={() => store.clearLoaded()}
            >
              <Icon name="clear" />
              <span className="label">Clear</span>
            </button>
            <button
              className="bar-button"
              title="Save the loaded data with your changes as a .osm file (opens in JOSM; changed ways keep action=modify). Drop a .osm file on the map to open it"
              onClick={() => store.downloadOsm()}
            >
              <Icon name="load" />
              <span className="label">Download</span>
            </button>
            <button
              className="bar-button"
              disabled={!changes}
              title="Discard all your changes and go back to the server data (Ctrl+Z brings them back until you reload)"
              onClick={() => void store.discardAll()}
            >
              <Icon name="delete" />
              <span className="label">Discard</span>
            </button>
          </div>
          <div className="toolbar-group">
            <button className="bar-button save" disabled={!changes} title="Review and upload" onClick={() => setTab('changes')}>
              <Icon name="save" />
              <span className="label">Save</span>
              {changes > 0 && <span className="count">{changes}</span>}
            </button>
          </div>
        </div>

        <div className="map-controls">
          <button className="map-control" title="Zoom in" onClick={() => mapRef?.zoomIn()}>
            <Icon name="plus" />
          </button>
          <button className="map-control" title="Zoom out" onClick={() => mapRef?.zoomOut()}>
            <Icon name="minus" />
          </button>
          <span className="gap" />
          <button
            className={`map-control${layersOpen ? ' active' : ''}`}
            title="Map layers: background, water, land, boundaries, issues"
            onClick={() => store.set({ layersOpen: !layersOpen })}
          >
            <Icon name="layers" />
          </button>
        </div>

        <LayersPanel />
        {/* one card at the top right: the land change problem, the node or the issue picked last */}
        <div className="map-cards">
          <InfoPanel />
        </div>
        <Corner />
        <Messages />
      </div>
      <TagConflict />
      <ContextMenu />
      <PasteDialog />
      <MoveTagsDialog />
      <ConfirmDialog />
    </div>
  )
}

/** Bottom left corner: the time filter or the legend, one at a time (or nothing). */
type CornerView = 'time' | 'legend' | 'none'
function Corner() {
  const [view, setView] = useState<CornerView>(() => {
    try {
      const v = localStorage.getItem('cornerView')
      return v === 'legend' || v === 'none' ? v : 'time'
    } catch {
      return 'time'
    }
  })
  const pick = (v: CornerView) => {
    setView(v)
    try {
      localStorage.setItem('cornerView', v)
    } catch {
      /* storage blocked */
    }
  }
  return (
    <div className="corner">
      <div className="corner-tabs">
        <button className={view === 'time' ? 'on' : ''} onClick={() => pick(view === 'time' ? 'none' : 'time')} title="Time filter: see the map of one year">
          Time
        </button>
        <button className={view === 'legend' ? 'on' : ''} onClick={() => pick(view === 'legend' ? 'none' : 'legend')} title="What the colors mean">
          Legend
        </button>
      </div>
      {view === 'time' && <TimeBar />}
      {view === 'legend' && (
        <div className="legend">
      <div>
        <i className="sw sel" /> <b>selected</b>
      </div>
      <div>
        Coastline: <i className="sw ok" /> correct <i className="sw error" /> error <i className="sw warning" /> warning
      </div>
      <div>
        Issues: <i className="sw dot ring" /> weekly run (pmtiles), a dotted line when the issue is a whole way <i className="sw dot fill" /> now, in the downloaded data
      </div>
      <div>
        <i className="sw land" /> land side (left) <i className="sw water-side" /> water side (right) · arrows = direction · dashed = edited
      </div>
      <div>
        Boundary: <i className="sw bnd" /> boundary way <i className="sw rel" /> coastline that is also a boundary{' '}
        <i className="sw plain" /> no tags, no relation
      </div>
      <div>
        <i className="sw box ohm-land" /> land closed in OHM (ok){' '}
        <i className="sw coast-ok" /> weekly way joined <i className="sw coast-loose" /> loose end / reversed (below zoom 12; white dashed above){' '}
        <i className="sw ctx" /> weekly file
      </div>
        </div>
      )}
    </div>
  )
}

function Messages() {
  const messages = useStore((s) => s.messages)
  return (
    <div className="messages">
      {messages.map((m) => (
        <div key={m.id} className={`msg ${m.kind}`} onClick={() => store.dismiss(m.id)}>
          {m.text}
        </div>
      ))}
    </div>
  )
}

function TagConflict() {
  const c = useStore((s) => s.tagConflict)
  const [pick, setPick] = useState<Record<string, string>>({})
  if (!c) return null
  const keys = Object.keys(c.conflicts)
  return (
    <div className="modal">
      <div className="card">
        <strong>Tags do not match</strong>
        <p className="small">
          Pick the value to keep for each tag. <code>(none)</code> removes the tag, use it so boundary tags do not spread
          to a part that is only coastline.
        </p>
        {keys.map((k) => (
          <div key={k} className="field">
            <code>{k}</code>
            {c.conflicts[k].map((v) => (
              <label key={v} className="check small">
                <input type="radio" name={k} checked={pick[k] === v} onChange={() => setPick({ ...pick, [k]: v })} /> {v}
              </label>
            ))}
          </div>
        ))}
        <div className="row">
          <button onClick={() => store.set({ tagConflict: null })}>Cancel</button>
          <span className="grow" />
          <button
            className="primary"
            disabled={keys.some((k) => pick[k] === undefined)}
            onClick={() => {
              c.retry(pick)
              setPick({})
            }}
          >
            Join
          </button>
        </div>
      </div>
    </div>
  )
}
