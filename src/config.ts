export type ServerName = 'production'

export interface Server {
  name: ServerName
  label: string
  web: string
  api: string
  overpass: string
  pmtiles: string
  issues: string
  clientId: string
}

const env = import.meta.env

/** Production only. */
export const SERVERS: Record<ServerName, Server> = {
  production: {
    name: 'production',
    label: 'OpenHistoricalMap',
    web: 'https://www.openhistoricalmap.org',
    api: 'https://www.openhistoricalmap.org/api/0.6',
    overpass: 'https://overpass-api.openhistoricalmap.org/api/interpreter',
    pmtiles: (env.VITE_PMTILES_URL as string) || 'https://planet.openhistoricalmap.org/coastline/coastline-ohm.pmtiles',
    issues: (env.VITE_ISSUES_URL as string) || 'https://planet.openhistoricalmap.org/coastline/coastline-issues.json',
    clientId: (env.VITE_OAUTH_CLIENT_ID as string) || '',
  },
}

export const OHM_VTILES = 'https://vtiles.openhistoricalmap.org/maps/ohm/{z}/{x}/{y}.pbf'
/** Land of the OHM base map (OSM land polygons), only as a reference. */
export const OSM_LAND_VTILES = 'https://vtiles.openhistoricalmap.org/maps/osm_land/{z}/{x}/{y}.pbf'
/** Satellite background, the same Esri imagery that OHM's iD offers. */
export const SATELLITE = {
  tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  attribution: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
}
export const GENERATOR = 'ohm-coastline-editor 0.1.0'
/** Overpass tiles are loaded at this zoom, from EDIT_MIN_ZOOM. */
export const LOAD_TILE_ZOOM = 10
export const EDIT_MIN_ZOOM = 12
/** Entities edited in this session are not overwritten by Overpass for this long. */
export const FRESH_MS = 30 * 60 * 1000

export function loadServer(): ServerName {
  return 'production'
}

export function saveServer(_s: ServerName) {
  /* one server only */
}
