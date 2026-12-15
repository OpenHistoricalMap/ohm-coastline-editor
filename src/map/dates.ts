// Time filter, like the OHM time slider: a year, or null for all dates.
// OHM tile layers use @openhistoricalmap/maplibre-gl-dates. The layers of our PMTiles
// write "" for no date, which the plugin reads as a date, so they get their own filter.
import type maplibregl from 'maplibre-gl'
import type { FilterSpecification } from 'maplibre-gl'
import { constrainLayerToDateRange, dateRangeFromDate } from '@openhistoricalmap/maplibre-gl-dates'
import type { OsmWay } from '../osm/types'
import { cleanDates } from '../osm/validate'

// global state names used by the plugin filters
const P = 'maplibre_gl_dates__'
const START_DEC = `${P}startDecimalYear`
const START_ISO = `${P}startISODate`
const END_DEC = `${P}endDecimalYear`
const END_ISO = `${P}endISODate`

/** Year as an OHM date string: 1997 -> "1997", -500 -> "-0500". */
export const yearText = (y: number) => (y < 0 ? `-${String(-y).padStart(4, '0')}` : String(y).padStart(4, '0'))

/** Our filter for a PMTiles layer: no date or "" is open, like the coastline processor. */
function pmtConstraint(filter: unknown): FilterSpecification {
  const start = [
    'case',
    ['==', null, ['global-state', END_ISO]], true,
    ['!', ['has', 'start_date']], true,
    ['==', ['get', 'start_date'], ''], true,
    ['<', ['get', 'start_date'], ['global-state', END_ISO]],
  ]
  const end = [
    'case',
    ['==', null, ['global-state', START_ISO]], true,
    ['!', ['has', 'end_date']], true,
    ['==', ['get', 'end_date'], ''], true,
    // end_date is the first day it is gone
    ['>', ['get', 'end_date'], ['global-state', START_ISO]],
  ]
  return (filter ? ['all', start, end, filter] : ['all', start, end]) as unknown as FilterSpecification
}

const constrained = new WeakSet<maplibregl.Map>()

/** Add the date conditions to every vector layer, once per map. */
function constrain(map: maplibregl.Map) {
  if (constrained.has(map)) return
  constrained.add(map)
  for (const layer of map.getStyle().layers) {
    if (!('source-layer' in layer)) continue
    const f = map.getFilter(layer.id)
    map.setFilter(layer.id, layer.source === 'pmt' ? pmtConstraint(f) : (constrainLayerToDateRange(f) as FilterSpecification))
  }
}

/** Show the map in a year, or every date with null. */
export function setMapYear(map: maplibregl.Map, year: number | null) {
  constrain(map)
  const r = year === null ? null : dateRangeFromDate(yearText(year))
  map.setGlobalStateProperty(START_DEC, r?.startDecimalYear ?? null)
  map.setGlobalStateProperty(START_ISO, r?.startISODate ?? null)
  map.setGlobalStateProperty(END_DEC, r?.endDecimalYear ?? null)
  map.setGlobalStateProperty(END_ISO, r?.endISODate ?? null)
}

/** A way exists at some time in the year (wrong dates count as no date). */
export function activeIn(w: OsmWay, year: number | null): boolean {
  if (year === null) return true
  const { start, end } = cleanDates(w)
  if (start !== null && start > year * 10000 + 1231) return false
  if (end !== null && end <= year * 10000 + 101) return false
  return true
}
