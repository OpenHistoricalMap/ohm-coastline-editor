import { ESRI } from './imagery'
import type { StyleSpecification } from 'maplibre-gl'
import { OHM_VTILES } from '../config'

export const COLORS = {
  water: '#c9dde8',
  /** base map (OSM) land under the OHM land: what stays visible is land OHM is missing (broken coastline) */
  baseLand: '#f4b4ae',
  /** land made from OHM coastlines (ok) */
  land: '#cfe8c8',
  /** weekly coastline joined at both ends */
  coastOk: '#1d4ed8',
  coastOkSat: '#7cb3ff',
  /** coastline family: cyan when correct, red error, orange warning */
  ok: '#22d3ee',
  error: '#ff3b30',
  warning: '#ff8c00',
  /** selection: the only yellow on the map, always with a dark casing */
  selected: '#ffe600',
  selectedCasing: '#000',
  /** boundary family */
  boundary: '#c38ef0',
  boundaryDark: '#8e44ad',
  coast: '#1f2a36',
  coastRel: '#8e44ad',
  admin: '#9b59b6',
  /** background lines that are only context */
  context: '#6b7280',
  /** OHM water bodies from the vector tiles */
  ohmWater: '#3d8fd6',
  /** base map (vector tiles) boundaries: sand, never used for loaded data */
  baseBoundary: '#d2a96a',
  /** way that is neither coastline nor boundary (no tags, no relation) */
  plain: '#b0b4ba',
}

// no yellow here: yellow means selected
export const PRIORITY_COLOR = ['match', ['get', 'priority'], 1, '#ff3b30', 2, '#ff8c00', 3, '#f472b6', '#9ca3af'] as const

/** a way end that does not join the opposite end of another way (open, or reversed neighbour) */
const DANGLING = ['any', ['to-boolean', ['get', 'dangling_start']], ['to-boolean', ['get', 'dangling_end']]] as any

/** weekly coastlines: red when an end is loose, blue when joined (lighter blue on satellite) */
function coastColor(sat: boolean) {
  return ['case', DANGLING, COLORS.error, sat ? COLORS.coastOkSat : COLORS.coastOk] as any
}

export function baseStyle(pmtilesUrl: string): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      satellite: { type: 'raster', tiles: ESRI.tiles, tileSize: 256, maxzoom: ESRI.maxzoom, attribution: ESRI.attribution },
      ohm: { type: 'vector', tiles: [OHM_VTILES], maxzoom: 14, attribution: 'OpenHistoricalMap' },
      pmt: { type: 'vector', url: `pmtiles://${pmtilesUrl}`, attribution: 'OHM coastlines' },
      live: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      boundaries: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      area: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      marks: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      vertices: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      midpoints: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      drag: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      waterPreview: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      bubbles: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      liveIssues: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      focus: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'water', type: 'background', paint: { 'background-color': COLORS.water } },
      { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: 'none' } },
      // land that the OHM coastlines make, opaque so the red does not show through
      { id: 'land', type: 'fill', source: 'pmt', 'source-layer': 'land', paint: { 'fill-color': COLORS.land, 'fill-opacity': 1 } },
      {
        // land_dated (dated_coastlines.py): what the OHM time slider paints on top of the land of today,
        // from start_date to end_date: green = land, blue = water
        id: 'land-dated',
        type: 'fill',
        source: 'pmt',
        'source-layer': 'land_dated',
        paint: {
          'fill-color': ['match', ['get', 'fill'], 'land', '#3ddc84', '#2f7dff'],
          'fill-opacity': 0.4,
          'fill-outline-color': ['match', ['get', 'fill'], 'land', '#3ddc84', '#2f7dff'],
        },
      },
      {
        id: 'land-dated-label',
        type: 'symbol',
        source: 'pmt',
        'source-layer': 'land_dated',
        minzoom: 12,
        layout: {
          // e.g. "water –1888" (water until 1888), "land 2008–2017"
          'text-field': ['concat', ['get', 'fill'], ' ', ['get', 'start_date'], '–', ['get', 'end_date']],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
        },
        paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.4 },
      },
      // OHM water bodies (vector tiles, all dates): helps to see where the coast must go. Off by default
      { id: 'ohm-water', type: 'fill', source: 'ohm', 'source-layer': 'water_areas', layout: { visibility: 'none' }, paint: { 'fill-color': COLORS.ohmWater, 'fill-opacity': 0.35 } },
      { id: 'ohm-water-outline', type: 'line', source: 'ohm', 'source-layer': 'water_areas', minzoom: 10, layout: { visibility: 'none' }, paint: { 'line-color': COLORS.ohmWater, 'line-width': 0.8, 'line-opacity': 0.7 } },
      {
        id: 'ohm-water-lines',
        type: 'line',
        source: 'ohm',
        'source-layer': 'water_lines',
        minzoom: 9,
        layout: { visibility: 'none' },
        paint: { 'line-color': COLORS.ohmWater, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 16, 2], 'line-opacity': 0.8 },
      },
      {
        id: 'pmt-coast',
        type: 'line',
        source: 'pmt',
        'source-layer': 'coastlines',
        // per way: blue when both ends join the next way in the right direction, red when an end is loose
        // only below the edit zoom: there the live data takes over
        maxzoom: 12,
        layout: { 'line-sort-key': ['case', DANGLING, 1, 0] },
        paint: {
          'line-color': coastColor(false),
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, ['case', DANGLING, 3, 2], 8, ['case', DANGLING, 4.5, 3], 11, ['case', DANGLING, 5, 3.5]],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 1, 11, 0.9],
        },
      },
      {
        // from the edit zoom: the weekly file is only a thin grey reference, so it is not taken for an error
        id: 'pmt-coast-ghost',
        type: 'line',
        source: 'pmt',
        'source-layer': 'coastlines',
        minzoom: 12,
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 18, 2],
          'line-opacity': 0.9,
          'line-dasharray': [3, 2],
        },
      },
      {
        // osmcoastline error lines (a ring it could not close, a wrong direction...): a line, not a dot per node
        id: 'pmt-errors-line',
        type: 'line',
        source: 'pmt',
        'source-layer': 'pipeline_errors',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { visibility: 'none' },
        paint: { 'line-color': '#ff00b8', 'line-width': 2, 'line-opacity': 0.8, 'line-dasharray': [1, 1.5] },
      },
      {
        // osmcoastline error points only (a circle layer would put a dot on every node of the error lines)
        id: 'pmt-errors',
        type: 'circle',
        source: 'pmt',
        'source-layer': 'pipeline_errors',
        filter: ['==', ['geometry-type'], 'Point'],
        layout: { visibility: 'none' },
        paint: { 'circle-radius': 4, 'circle-color': '#ff00b8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 },
      },
      // weekly issues that are a line (a duplicate way, a gap...): the line itself, with its type in the middle
      {
        id: 'pmt-issues-line',
        type: 'line',
        source: 'pmt',
        'source-layer': 'issues',
        filter: ['all', ['!=', ['geometry-type'], 'Point'], ['!=', ['get', 'type'], 'overlap_dated']],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': PRIORITY_COLOR as never,
          'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1, 14, 4],
          'line-opacity': 0.7,
          'line-dasharray': [1, 2],
        },
      },
      {
        id: 'pmt-issues-line-label',
        type: 'symbol',
        source: 'pmt',
        'source-layer': 'issues',
        minzoom: 12,
        filter: ['all', ['!=', ['geometry-type'], 'Point'], ['!=', ['get', 'type'], 'overlap_dated']],
        layout: {
          'symbol-placement': 'line-center',
          'text-field': ['get', 'type'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-offset': [0, 1],
        },
        paint: { 'text-color': PRIORITY_COLOR as never, 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      },
      {
        id: 'pmt-issues',
        type: 'circle',
        source: 'pmt',
        'source-layer': 'issues',
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'type'], 'overlap_dated']],
        paint: {
          // weekly run: a ring (empty inside), so it does not look like a live issue (filled dot)
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 2, 8, 4, 14, 7],
          'circle-color': '#ffffff',
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 8, 0.2],
          'circle-stroke-color': PRIORITY_COLOR as never,
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 0, 0, 8, 2, 14, 3],
        },
      },
      // area of the boundary relation picked in the panel
      {
        id: 'area-fill',
        type: 'fill',
        source: 'area',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': COLORS.boundary, 'fill-opacity': 0.22 },
      },
      {
        id: 'area-line',
        type: 'line',
        source: 'area',
        filter: ['in', ['get', 'kind'], ['literal', ['polygon', 'open']]],
        paint: { 'line-color': COLORS.boundaryDark, 'line-width': 2.5, 'line-opacity': 0.9 },
      },
      // boundary ways loaded from Overpass (view only, select to see their relations)
      {
        id: 'boundary-selected-casing',
        type: 'line',
        source: 'boundaries',
        filter: ['get', 'selected'],
        paint: { 'line-color': COLORS.selectedCasing, 'line-width': 14, 'line-opacity': 0.6 },
      },
      {
        id: 'boundary-selected',
        type: 'line',
        source: 'boundaries',
        filter: ['get', 'selected'],
        paint: { 'line-color': COLORS.selected, 'line-width': 9 },
      },
      {
        id: 'boundary-line',
        type: 'line',
        source: 'boundaries',
        filter: ['!', ['get', 'inArea']],
        paint: {
          // a way with no tags and no boundary relation is plain gray, not a boundary
          'line-color': [
            'case',
            ['==', ['get', 'kind'], 'plain'],
            COLORS.plain,
            ['get', 'selected'],
            COLORS.boundaryDark,
            COLORS.boundary,
          ],
          // light until it matters: selected, or a member of the shown area (own layer)
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 2.2],
          'line-dasharray': [4, 2],
          'line-opacity': ['case', ['get', 'selected'], 1, 0.55],
        },
      },
      {
        // members of the relation whose area is shown: solid and thicker
        id: 'boundary-member',
        type: 'line',
        source: 'boundaries',
        filter: ['get', 'inArea'],
        paint: {
          'line-color': COLORS.boundaryDark,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 17, 5],
          'line-opacity': 0.95,
        },
      },
      // land / water that the loaded coastlines make; open chains are closed by a dashed chord
      {
        id: 'water-preview',
        type: 'fill',
        source: 'waterPreview',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: {
          'fill-color': ['match', ['get', 'kind'], 'land', '#3ddc84', '#2f7dff'],
          'fill-opacity': ['case', ['get', 'closed'], 0.14, 0.07],
          'fill-antialias': false,
        },
      },
      {
        id: 'water-preview-chord',
        type: 'line',
        source: 'waterPreview',
        filter: ['==', ['get', 'chord'], true],
        // dotted in the color of its side, so it does not look like a boundary
        paint: {
          'line-color': ['match', ['get', 'kind'], 'land', '#3ddc84', '#2f7dff'],
          'line-width': 2,
          'line-dasharray': [0.5, 2],
          'line-opacity': 0.9,
        },
      },
      {
        id: 'water-preview-label',
        type: 'symbol',
        source: 'waterPreview',
        filter: ['==', ['geometry-type'], 'Polygon'],
        layout: {
          'text-field': [
            'concat',
            ['match', ['get', 'kind'], 'land', 'LAND', 'WATER'],
            ['case', ['get', 'closed'], '', '\n(not closed)'],
          ],
          'text-font': ['Open Sans Semibold'],
          'text-size': 13,
          'text-letter-spacing': 0.1,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': ['match', ['get', 'kind'], 'land', '#0b6b34', '#0b3d91'],
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.6,
        },
      },
      {
        // which side is which, along the coastline: land on the left, water on the right
        id: 'water-preview-land',
        type: 'symbol',
        source: 'live',
        minzoom: 14,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 300,
          'text-field': 'land',
          'text-font': ['Open Sans Semibold'],
          'text-size': 10,
          // follow the way direction, so the left side of the text is the left side of the way
          'text-keep-upright': false,
          'text-offset': [0, -1.1],
        },
        paint: { 'text-color': '#0b6b34', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
      },
      {
        // which side is which, along the coastline: land on the left, water on the right
        id: 'water-preview-water',
        type: 'symbol',
        source: 'live',
        minzoom: 14,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 300,
          'text-field': 'water',
          'text-font': ['Open Sans Semibold'],
          'text-size': 10,
          // follow the way direction, so the left side of the text is the left side of the way
          'text-keep-upright': false,
          'text-offset': [0, 1.1],
        },
        paint: { 'text-color': '#0b3d91', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
      },
      // how the land changes: bubbles between an old and a new coast (live, same rules as the processor)
      {
        id: 'bubble-fill',
        type: 'fill',
        source: 'bubbles',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': ['match', ['get', 'kind'], 'gained', '#3ddc84', '#2f7dff'], 'fill-opacity': 0.3 },
      },
      {
        id: 'bubble-outline',
        type: 'line',
        source: 'bubbles',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'line-color': ['match', ['get', 'kind'], 'gained', '#0b6b34', '#0b3d91'], 'line-width': 1, 'line-dasharray': [2, 2] },
      },
      {
        id: 'bubble-label',
        type: 'symbol',
        source: 'bubbles',
        filter: ['==', ['geometry-type'], 'Polygon'],
        layout: { 'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': 12 },
        paint: {
          'text-color': ['match', ['get', 'kind'], 'gained', '#0b6b34', '#0b3d91'],
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'bubble-joint',
        type: 'circle',
        source: 'bubbles',
        filter: ['==', ['get', 'joint'], true],
        paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': '#7c3aed', 'circle-stroke-width': 3 },
      },
      // "does not rejoin": new coast (green), old coast (orange), dashed red line to where it should join
      {
        id: 'bubble-diag-line',
        type: 'line',
        source: 'bubbles',
        filter: ['all', ['==', ['get', 'diag'], true], ['==', ['geometry-type'], 'LineString']],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': ['match', ['get', 'side'], 'new', '#22c55e', 'old', '#f97316', '#ff3b30'],
          'line-width': ['match', ['get', 'side'], 'gap', 3, 'split', 11, 7],
          'line-opacity': ['match', ['get', 'side'], 'gap', 1, 'split', 0.45, 0.55],
          'line-dasharray': ['match', ['get', 'side'], 'gap', ['literal', [1, 1.5]], ['literal', [1, 0]]],
        },
      },
      {
        id: 'bubble-diag-line-label',
        type: 'symbol',
        source: 'bubbles',
        filter: ['all', ['==', ['get', 'diag'], true], ['==', ['geometry-type'], 'LineString']],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'label'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-offset': [0, -1],
          'symbol-spacing': 300,
        },
        paint: {
          'text-color': ['match', ['get', 'side'], 'new', '#15803d', 'old', '#c2410c', '#d70015'],
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.6,
        },
      },
      // live data from Overpass / API
      {
        id: 'live-land-side',
        type: 'line',
        source: 'live',
        // not on the selected way: the selection stays pure yellow
        filter: ['all', ['!', ['get', 'selected']], ['!', ['get', 'inactive']]],
        paint: { 'line-color': '#3ddc84', 'line-width': 6, 'line-offset': -4, 'line-opacity': 0.55 },
      },
      {
        // water side: on the right of the way
        id: 'live-water-side',
        type: 'line',
        source: 'live',
        filter: ['all', ['!', ['get', 'selected']], ['!', ['get', 'inactive']]],
        paint: { 'line-color': '#2f7dff', 'line-width': 6, 'line-offset': 4, 'line-opacity': 0.55 },
      },
      {
        // coastline that is also a boundary: purple casing, like the pipeline color
        id: 'live-boundary',
        type: 'line',
        source: 'live',
        filter: ['get', 'boundary'],
        paint: { 'line-color': COLORS.boundary, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6], 'line-opacity': 0.6 },
      },
      {
        id: 'live-selected-casing',
        type: 'line',
        source: 'live',
        filter: ['get', 'selected'],
        paint: { 'line-color': COLORS.selectedCasing, 'line-width': 15, 'line-opacity': 0.6 },
      },
      {
        // the line keeps its status color on top, so the error stays visible
        id: 'live-selected',
        type: 'line',
        source: 'live',
        filter: ['get', 'selected'],
        paint: { 'line-color': COLORS.selected, 'line-width': 10 },
      },
      {
        id: 'live-line',
        type: 'line',
        source: 'live',
        paint: {
          'line-color': ['match', ['get', 'status'], 'error', COLORS.error, 'warning', COLORS.warning, COLORS.ok],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 16, 3],
          'line-dasharray': ['case', ['get', 'inactive'], ['literal', [0.6, 1.8]], ['get', 'modified'], ['literal', [2, 1]], ['literal', [1, 0]]],
          // a way of another year (kept because you selected or edited it) is faint
          'line-opacity': ['case', ['get', 'inactive'], 0.5, 1],
        },
      },
      {
        // direction: white arrows with a dark edge, bigger and more spread out as you zoom in
        id: 'live-arrows',
        type: 'symbol',
        source: 'live',
        minzoom: 11,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 11, 45, 15, 80, 19, 140],
          'icon-image': 'arrow',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.45, 14, 0.65, 17, 0.9, 20, 1.2],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      {
        // start_date along the line, to tell the coasts of each era apart
        id: 'live-dates',
        type: 'symbol',
        source: 'live',
        minzoom: 12,
        filter: ['any', ['!=', ['get', 'start_date'], ''], ['!=', ['get', 'end_date'], '']],
        layout: {
          // one label, in the middle of the way: start-end, "1938-" or "-1997"
          'symbol-placement': 'line-center',
          'text-field': ['concat', ['get', 'start_date'], '-', ['get', 'end_date']],
          'text-font': ['Open Sans Semibold'],
          'text-size': 12,
          'text-offset': [0, -1],
          'text-max-angle': 70,
        },
        paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.6 },
      },
      {
        id: 'live-issues',
        type: 'circle',
        source: 'liveIssues',
        paint: {
          'circle-radius': 7,
          'circle-color': PRIORITY_COLOR as never,
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2,
        },
      },
      // bubble problems and their labels on top of the ways, arrows and dates, so nothing hides them
      {
        id: 'bubble-diag-point',
        type: 'circle',
        source: 'bubbles',
        filter: ['all', ['==', ['get', 'diag'], true], ['==', ['geometry-type'], 'Point']],
        paint: {
          'circle-radius': 7,
          'circle-color': '#ffffff',
          'circle-stroke-color': ['match', ['get', 'side'], 'from', '#22c55e', '#ff3b30'],
          'circle-stroke-width': 3,
        },
      },
      {
        id: 'bubble-diag-point-label',
        type: 'symbol',
        source: 'bubbles',
        filter: ['all', ['==', ['get', 'diag'], true], ['==', ['geometry-type'], 'Point']],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-offset': [0, -1.4],
          'text-anchor': 'bottom',
        },
        paint: {
          'text-color': ['match', ['get', 'side'], 'from', '#15803d', '#ff3b30'],
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'bubble-problem',
        type: 'circle',
        source: 'bubbles',
        filter: ['==', ['get', 'problem'], true],
        paint: { 'circle-radius': 9, 'circle-color': '#ff3b30', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      },
      {
        id: 'bubble-problem-label',
        type: 'symbol',
        source: 'bubbles',
        filter: ['==', ['get', 'problem'], true],
        layout: {
          'text-field': ['case', ['!=', ['get', 'split'], ''], ['get', 'split'], ['coalesce', ['get', 'label'], 'new coast not joined']],
          'text-font': ['Open Sans Semibold'],
          'text-size': 11,
          'text-offset': [0, 1.4],
          'text-anchor': 'top',
        },
        paint: { 'text-color': '#ff3b30', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      },
      {
        id: 'midpoints',
        type: 'circle',
        source: 'midpoints',
        minzoom: 15,
        paint: { 'circle-radius': 3, 'circle-color': '#fff', 'circle-opacity': 0.75, 'circle-stroke-color': '#333', 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.75 },
      },
      {
        id: 'drag-lines',
        type: 'line',
        source: 'drag',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': COLORS.selected, 'line-width': 2, 'line-dasharray': [2, 1] },
      },
      {
        id: 'drag-point',
        type: 'circle',
        source: 'drag',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': COLORS.selected, 'circle-stroke-color': COLORS.selectedCasing, 'circle-stroke-width': 2 },
      },
      {
        id: 'vertices',
        type: 'circle',
        source: 'vertices',
        // iD vertices: white with a dark ring, line ends bigger, the selected one filled
        paint: {
          // smaller when zoomed out, like iD
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            12, ['case', ['get', 'selected'], 4.5, ['get', 'end'], 4, 2],
            16, ['case', ['get', 'selected'], 5.5, ['get', 'end'], 5, 3.5],
            19, ['case', ['get', 'selected'], 7, ['get', 'end'], 6, 4.5],
          ],
          'circle-color': ['case', ['get', 'selected'], COLORS.selected, '#fff'],
          'circle-stroke-color': ['case', ['get', 'selected'], COLORS.selectedCasing, '#333'],
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['get', 'end'], 1.5, 1], 16, ['case', ['get', 'end'], 2.5, 1.5]],
        },
      },
      // ring problems of the shown area: red gaps and open ends, orange branches
      {
        id: 'area-gap',
        type: 'line',
        source: 'area',
        filter: ['==', ['get', 'kind'], 'gap'],
        paint: { 'line-color': COLORS.error, 'line-width': 3, 'line-dasharray': [2, 1.5] },
      },
      {
        id: 'area-problem',
        type: 'circle',
        source: 'area',
        filter: ['in', ['get', 'kind'], ['literal', ['end', 'branch']]],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 9],
          'circle-color': ['match', ['get', 'kind'], 'branch', COLORS.warning, COLORS.error],
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2.5,
        },
      },
      {
        id: 'marks',
        type: 'circle',
        source: 'marks',
        paint: { 'circle-radius': 10, 'circle-color': COLORS.error, 'circle-opacity': 0.85, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 },
      },
      {
        id: 'focus',
        type: 'circle',
        source: 'focus',
        paint: { 'circle-radius': 16, 'circle-color': 'transparent', 'circle-stroke-color': COLORS.selected, 'circle-stroke-width': 3 },
      },
    ],
  }
}

/** Arrow pointing along the line (east): white with a dark edge, readable on any background. */
export function arrowImage(): ImageData {
  const s = 48
  const c = document.createElement('canvas')
  c.width = c.height = s
  const ctx = c.getContext('2d')!
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(12, 10)
  ctx.lineTo(38, 24)
  ctx.lineTo(12, 38)
  ctx.lineTo(18, 24)
  ctx.closePath()
  ctx.lineWidth = 6
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  return ctx.getImageData(0, 0, s, s)
}

export type Background = 'land' | 'satellite'

/** Land colors, or satellite with the OHM land as a light overlay. */
export function setBackground(map: import('maplibre-gl').Map, bg: Background, brightness = 1) {
  if (!map.getLayer('satellite')) return
  const sat = bg === 'satellite'
  // darker and less saturated imagery so the lines stand out
  map.setPaintProperty('satellite', 'raster-brightness-max', brightness)
  map.setPaintProperty('satellite', 'raster-saturation', brightness < 1 ? -0.35 * (1 - brightness) * 2 : 0)
  map.setLayoutProperty('satellite', 'visibility', sat ? 'visible' : 'none')
  map.setPaintProperty('land', 'fill-opacity', sat ? 0.18 : 1)
  // context lines: white on the satellite, gray on land colors
  map.setPaintProperty('pmt-coast', 'line-color', coastColor(sat))
}
