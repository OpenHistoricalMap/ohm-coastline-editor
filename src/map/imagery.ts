// Satellite imagery sources for the map background.

export interface Imagery {
  id: string
  name: string
  /** tile url templates with {z} {x} {y} or {quadkey} */
  tiles: string[]
  maxzoom: number
  attribution: string
  /** value for the source tag of new ways */
  source: string
  /** false for a map we may only look at (OSM data is ODbL, OHM is CC0): never trace from it */
  traceable?: boolean
}

export const ESRI: Imagery = {
  id: 'esri',
  name: 'Esri World Imagery',
  tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
  maxzoom: 19,
  attribution: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  source: 'Esri World Imagery',
}

/** OpenStreetMap standard map: to compare only, never to trace (ODbL data can not go into OHM). */
export const OSM: Imagery = {
  id: 'osm',
  name: 'OpenStreetMap (view only)',
  tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  maxzoom: 19,
  attribution: '© OpenStreetMap contributors',
  source: 'OpenStreetMap',
  traceable: false,
}

export const BING: Imagery = {
  id: 'bing',
  name: 'Bing aerial',
  tiles: [0, 1, 2, 3].map((i) => `https://ecn.t${i}.tiles.virtualearth.net/tiles/a{quadkey}.jpeg?g=1`),
  maxzoom: 19,
  attribution: '© Microsoft Bing',
  source: 'Bing',
}

/** Years of the EOX Sentinel-2 cloudless mosaic (one cloud-free picture per year, 10 m). */
export const SENTINEL_YEARS = [2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016]

export function sentinel(year: number): Imagery {
  const layer = year === 2016 ? 's2cloudless' : `s2cloudless-${year}`
  return {
    id: `sentinel:${year}`,
    name: `Sentinel-2 cloudless ${year}`,
    tiles: [`https://tiles.maps.eox.at/wmts/1.0.0/${layer}_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg`],
    // 10 m pixels: deeper zooms are only upscaled
    maxzoom: 14,
    attribution: `Sentinel-2 cloudless ${year} by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${year})`,
    source: `Sentinel-2 cloudless ${year} (EOX)`,
  }
}

export interface WaybackRelease {
  num: number
  date: string
  /** MapServer with the capture date of each photo in this release */
  metadata?: string
}

const WAYBACK_CONFIG = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json'
let releases: Promise<WaybackRelease[]> | null = null

/** Esri Wayback releases (old versions of World Imagery), newest first. */
export function waybackReleases(): Promise<WaybackRelease[]> {
  releases ??= fetch(WAYBACK_CONFIG)
    .then((r) => r.json())
    .then((d: Record<string, { itemTitle: string; metadataLayerUrl?: string }>) =>
      Object.entries(d)
        .map(([num, v]) => ({
          num: Number(num),
          date: /(\d{4}-\d{2}-\d{2})/.exec(v.itemTitle)?.[1] ?? '',
          metadata: v.metadataLayerUrl,
        }))
        .filter((r) => r.date)
        .sort((a, b) => b.date.localeCompare(a.date)),
    )
    .catch((e) => {
      releases = null
      throw e
    })
  return releases
}

export function wayback(num: number, date: string): Imagery {
  return {
    id: `wayback:${num}:${date}`,
    name: `Esri Wayback ${date}`,
    tiles: [
      `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${num}/{z}/{y}/{x}`,
    ],
    maxzoom: 19,
    attribution: `Esri World Imagery (Wayback ${date})`,
    source: `Esri World Imagery (Wayback ${date})`,
  }
}

/** Spain orthophotos (IGN PNOA): 'actual' plus yearly flights. Only cover Spain. */
export const PNOA_YEARS = Array.from({ length: 21 }, (_, i) => String(2024 - i)).concat([
  'Nacional_1981-1986',
  'Interministerial_1973-1986',
  'AMS_1956-1957',
])

export function pnoa(year: string): Imagery {
  const attribution = 'PNOA © IGN España (CC BY 4.0)'
  if (year === 'actual')
    return {
      id: 'pnoa:actual',
      name: 'PNOA España (actual)',
      tiles: [
        'https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&VERSION=1.0.0&Layer=OI.OrthoimageCoverage&Style=default&Format=image/jpeg&TileMatrixSet=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}',
      ],
      maxzoom: 19,
      attribution,
      source: 'PNOA IGN España',
    }
  const layer = /^\d{4}$/.test(year) ? `PNOA${year}` : year
  return {
    id: `pnoa:${year}`,
    name: `PNOA España ${year}`,
    // historic flights only come as WMS: one GetMap per tile box
    tiles: [
      `https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/jpeg`,
    ],
    maxzoom: 19,
    attribution,
    source: `PNOA IGN España ${year}`,
  }
}

/** Imagery from its id ('esri', 'bing', 'wayback:<num>:<date>', 'sentinel:<year>', 'pnoa:<year|actual>'). */
export function imageryById(id: string): Imagery {
  if (id === 'bing') return BING
  if (id === 'osm') return OSM
  const es = /^pnoa:(.+)$/.exec(id)
  if (es && (es[1] === 'actual' || PNOA_YEARS.includes(es[1]))) return pnoa(es[1])
  const s2 = /^sentinel:(\d{4})$/.exec(id)
  if (s2 && SENTINEL_YEARS.includes(Number(s2[1]))) return sentinel(Number(s2[1]))
  const m = /^wayback:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(id)
  if (m) return wayback(Number(m[1]), m[2])
  return ESRI
}

export function quadkey(x: number, y: number, z: number) {
  let q = ''
  for (let i = z; i > 0; i--) {
    const mask = 1 << (i - 1)
    q += String((x & mask ? 1 : 0) + (y & mask ? 2 : 0))
  }
  return q
}

/** EPSG:3857 box of a tile: minx,miny,maxx,maxy (for WMS {bbox-epsg-3857}). */
export function tileBbox(z: number, x: number, y: number) {
  const R = 20037508.342789244
  const size = (2 * R) / 2 ** z
  return [-R + x * size, R - (y + 1) * size, -R + (x + 1) * size, R - y * size].join(',')
}

/** Url of one tile from a template. */
export function tileUrl(tpl: string, z: number, x: number, y: number) {
  return tpl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
    .replace('{quadkey}', quadkey(x, y, z))
    .replace('{bbox-epsg-3857}', tileBbox(z, x, y))
}

/** Swap the tiles of the satellite layer (source re-created so the attribution follows). */
export function setImagery(map: import('maplibre-gl').Map, im: Imagery) {
  const src = map.getSource('satellite') as { tiles?: string[] } | undefined
  if (!src || JSON.stringify(src.tiles) === JSON.stringify(im.tiles)) return
  const layers = map.getStyle().layers
  const i = layers.findIndex((l) => l.id === 'satellite')
  const layer = layers[i]
  const before = layers[i + 1]?.id
  map.removeLayer('satellite')
  map.removeSource('satellite')
  map.addSource('satellite', { type: 'raster', tiles: im.tiles, tileSize: 256, maxzoom: im.maxzoom, attribution: im.attribution })
  map.addLayer(layer as never, before)
}

/** When and by whom the photo under a point was taken. */
export interface ImageryDate {
  /** YYYY-MM-DD */
  date: string
  provider: string
  /** ground resolution in metres */
  resM: number | null
}

interface MetaAttrs {
  SRC_DATE?: number | string | null
  SRC_RES?: number | string | null
  NICE_DESC?: string | null
  NICE_NAME?: string | null
  MinMapLevel?: number | string
  MaxMapLevel?: number | string
}

/** Pick the photo shown at this zoom from Esri metadata features. */
export function pickImageryDate(attrs: MetaAttrs[], z: number): ImageryDate | null {
  const zi = Math.round(z)
  const at = (a: MetaAttrs) => Number(a.MinMapLevel ?? 0) <= zi && zi <= Number(a.MaxMapLevel ?? 99)
  const dated = attrs.filter((a) => a.SRC_DATE && /^\d{8}$/.test(String(a.SRC_DATE)))
  // the level asked for, else the nearest level below it with a date
  const a =
    dated.find(at) ??
    dated.filter((x) => Number(x.MaxMapLevel ?? 0) <= zi).sort((x, y) => Number(y.MaxMapLevel) - Number(x.MaxMapLevel))[0]
  if (!a) return null
  const d = String(a.SRC_DATE)
  const res = Number(a.SRC_RES)
  return {
    date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
    provider: String(a.NICE_DESC || a.NICE_NAME || '').trim(),
    resM: Number.isFinite(res) && res > 0 ? res : null,
  }
}

const dateCache = new Map<string, Promise<ImageryDate | null>>()

/** Capture date of the photo at a point (Esri and Wayback; Sentinel gives the year). Bing gives no dates: null. */
export function imageryDate(im: Imagery, lon: number, lat: number, z: number): Promise<ImageryDate | null> {
  if (im.id === 'bing' || im.id === 'osm') return Promise.resolve(null)
  const es = /^pnoa:(.+)$/.exec(im.id)
  // the flight year is the date; no per-photo metadata
  if (es) return Promise.resolve(es[1] === 'actual' ? null : { date: es[1], provider: 'IGN PNOA', resM: null })
  const s2 = /^sentinel:(\d{4})$/.exec(im.id)
  // a yearly mosaic: only the year is known
  if (s2) return Promise.resolve({ date: s2[1], provider: 'Copernicus Sentinel-2', resM: 10 })
  // about 1 km cells: the same photo almost always
  const key = `${im.id}|${Math.round(z)}|${lon.toFixed(2)}|${lat.toFixed(2)}`
  let p = dateCache.get(key)
  if (!p) {
    p = fetchImageryDate(im, lon, lat, z).catch(() => {
      dateCache.delete(key)
      return null
    })
    dateCache.set(key, p)
  }
  return p
}

async function fetchImageryDate(im: Imagery, lon: number, lat: number, z: number): Promise<ImageryDate | null> {
  const wb = /^wayback:(\d+):/.exec(im.id)
  if (wb) {
    const rel = (await waybackReleases()).find((r) => r.num === Number(wb[1]))
    if (!rel?.metadata) return null
    const d = 0.01
    const q = new URLSearchParams({
      geometry: `${lon},${lat}`,
      geometryType: 'esriGeometryPoint',
      sr: '4326',
      layers: 'all',
      tolerance: '0',
      mapExtent: `${lon - d},${lat - d},${lon + d},${lat + d}`,
      imageDisplay: '512,512,96',
      returnGeometry: 'false',
      f: 'json',
    })
    const r = await fetch(`${rel.metadata}/identify?${q}`)
    const j = (await r.json()) as { results?: { attributes: MetaAttrs }[] }
    return pickImageryDate((j.results ?? []).map((x) => x.attributes), z)
  }
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    returnGeometry: 'false',
    outFields: 'SRC_DATE,SRC_RES,NICE_DESC,NICE_NAME,MinMapLevel,MaxMapLevel',
    f: 'json',
  })
  const r = await fetch(`https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/4/query?${q}`)
  const j = (await r.json()) as { features?: { attributes: MetaAttrs }[] }
  return pickImageryDate((j.features ?? []).map((x) => x.attributes), z)
}

/** Text for imagery_used / the panel: "Esri World Imagery 2025-01-11 (Vantor, 0.5 m)". */
export function imageryLabel(im: Imagery, d: ImageryDate | null): string {
  if (!d) return im.source
  const extra = [d.provider, d.resM ? `${d.resM} m` : ''].filter(Boolean).join(', ')
  return `${im.source} ${d.date}${extra ? ` (${extra})` : ''}`
}
