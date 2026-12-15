import { useEffect, useState } from 'react'
import { PNOA_YEARS, SENTINEL_YEARS, imageryById, imageryDate, waybackReleases, type ImageryDate, type WaybackRelease } from '../map/imagery'
import { mapRef } from '../map/MapView'
import { LAYER_GROUPS, LAYER_TOGGLES } from '../map/layers'
import { store, useStore } from '../store'
import { resetConfirms, useSkippedConfirms } from './confirm'

/** Layers menu: background, satellite brightness and what is drawn on the map. */
export function LayersPanel() {
  const open = useStore((s) => s.layersOpen)
  const skipped = useSkippedConfirms()
  const layers = useStore((s) => s.layers)
  const background = useStore((s) => s.background)
  const brightness = useStore((s) => s.satBrightness)
  const showBoundaries = useStore((s) => s.showBoundaries)
  const imagery = useStore((s) => s.imagery)
  const [releases, setReleases] = useState<WaybackRelease[] | null>(null)
  const [wbError, setWbError] = useState('')
  const kind = imagery.startsWith('wayback:') ? 'wayback' : imagery.startsWith('sentinel:') ? 'sentinel' : imagery.startsWith('pnoa:') ? 'pnoa' : imagery
  useEffect(() => {
    if (open && kind === 'wayback' && !releases)
      waybackReleases()
        .then(setReleases)
        .catch((e) => setWbError(String(e)))
  }, [open, kind, releases])
  if (!open) return null
  const pickWayback = async () => {
    const list = releases ?? (await waybackReleases().catch(() => null))
    if (!list?.length) return setWbError('could not load the Wayback dates')
    setReleases(list)
    store.setImagery(`wayback:${list[0].num}:${list[0].date}`)
  }
  return (
    <div className="layers-panel">
      <div className="row between">
        <strong>Map layers</strong>
        <button className="link" onClick={() => store.set({ layersOpen: false })}>
          close
        </button>
      </div>
      <div className="layers-section">Background</div>
      <label className="check">
        <input type="radio" checked={background === 'land'} onChange={() => store.setBackground('land')} /> Land colors
      </label>
      <label className="check">
        <input type="radio" checked={background === 'satellite'} onChange={() => store.setBackground('satellite')} /> Satellite
      </label>
      {background === 'satellite' && (
        <div className="imagery-pick">
          <select
            value={kind}
            onChange={(e) =>
              e.target.value === 'wayback'
                ? void pickWayback()
                : store.setImagery(
                    e.target.value === 'sentinel'
                      ? `sentinel:${SENTINEL_YEARS[0]}`
                      : e.target.value === 'pnoa'
                        ? 'pnoa:actual'
                        : e.target.value,
                  )
            }
          >
            <option value="esri">Esri World Imagery (latest)</option>
            <option value="bing">Bing aerial</option>
            <option value="osm">OpenStreetMap (view only, do not trace)</option>
            <option value="wayback">Esri Wayback (by date)</option>
            <option value="sentinel">Sentinel-2 cloudless (by year, 10 m)</option>
            <option value="pnoa">PNOA Spain (by year, only Spain)</option>
          </select>
          {kind === 'pnoa' && (
            <select value={imagery} onChange={(e) => store.setImagery(e.target.value)} title="Flight year (blank = no flight here)">
              <option value="pnoa:actual">latest</option>
              {PNOA_YEARS.map((y) => (
                <option key={y} value={`pnoa:${y}`}>
                  {y}
                </option>
              ))}
            </select>
          )}
          {kind === 'sentinel' && (
            <select value={imagery} onChange={(e) => store.setImagery(e.target.value)} title="Year of the cloud-free mosaic">
              {SENTINEL_YEARS.map((y) => (
                <option key={y} value={`sentinel:${y}`}>
                  {y}
                </option>
              ))}
            </select>
          )}
          {kind === 'wayback' && (
            <select value={imagery} onChange={(e) => store.setImagery(e.target.value)} title="Release date of the imagery">
              {!releases && <option value={imagery}>{imagery.split(':')[2] ?? 'loading…'}</option>}
              {releases?.map((r) => (
                <option key={r.num} value={`wayback:${r.num}:${r.date}`}>
                  {r.date}
                </option>
              ))}
            </select>
          )}
          {wbError && <span className="small danger">{wbError}</span>}
          <PhotoDate imagery={imagery} />
          <span className="small muted">
            Each source has different dates and sharpness: switch when the coast is not clear.
          </span>
        </div>
      )}
      {background === 'satellite' && (
        <label className="check small">
          brightness
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={brightness}
            onChange={(e) => store.setSatBrightness(Number(e.target.value))}
          />
        </label>
      )}
      {LAYER_GROUPS.map((grp) => (
        <div key={grp.group} className="layers-group">
          <div className="layers-section" title={grp.hint}>
            {grp.title}
          </div>
          <div className="small muted layers-group-hint">{grp.hint}</div>
          {grp.group === 'edit' && (
            <label className="check layer-row">
              <input type="checkbox" checked={showBoundaries} onChange={(e) => store.set({ showBoundaries: e.target.checked })} />
              <span>
                Boundaries
                <span className="layer-hint">loaded boundary ways, editable</span>
              </span>
            </label>
          )}
          {LAYER_TOGGLES.filter((t) => t.group === grp.group).map((t) => (
            <label key={t.key} className="check layer-row">
              <input type="checkbox" checked={!!layers[t.key]} onChange={(e) => store.setLayer(t.key, e.target.checked)} />
              <span>
                {t.label}
                {t.hint && <span className="layer-hint">{t.hint}</span>}
              </span>
            </label>
          ))}
        </div>
      ))}
      {skipped.length > 0 && (
        <div className="small muted layers-confirm">
          Not asking before: {skipped.join(', ')} ·{' '}
          <button className="link small" onClick={resetConfirms}>
            ask again
          </button>
        </div>
      )}
    </div>
  )
}

/** Date of the photo at the centre of the map, updated when the map stops moving. */
function PhotoDate({ imagery }: { imagery: string }) {
  const [d, setD] = useState<ImageryDate | null | 'loading' | 'none'>('loading')
  useEffect(() => {
    const map = mapRef
    if (!map) return
    let alive = true
    const read = () => {
      const c = map.getCenter()
      const z = map.getZoom()
      if (imagery === 'bing' || imagery === 'osm') return setD('none')
      setD('loading')
      void imageryDate(imageryById(imagery), c.lng, c.lat, z).then((x) => alive && setD(x))
    }
    read()
    map.on('moveend', read)
    return () => {
      alive = false
      map.off('moveend', read)
    }
  }, [imagery])
  return (
    <span className="small photo-date" title="Capture date of the photo at the centre of the map (Esri metadata)">
      Photo here:{' '}
      {d === 'loading' ? '…' : d === 'none' ? (imagery === 'osm' ? 'a map, not a photo' : 'Bing gives no date') : d ? (
        <>
          <strong className="mono">{d.date}</strong>
          {d.provider && ` · ${d.provider}`}
          {d.resM ? ` · ${d.resM} m` : ''}
        </>
      ) : (
        'no date at this zoom'
      )}
    </span>
  )
}
