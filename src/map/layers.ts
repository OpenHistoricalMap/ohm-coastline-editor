// Layers the user can show or hide from the layers menu.

export type LayerGroup = 'edit' | 'weekly' | 'ohm'

export interface LayerToggle {
  key: string
  label: string
  /** map layer ids it controls */
  ids: string[]
  on: boolean
  group: LayerGroup
  hint?: string
}

export const LAYER_GROUPS: { group: LayerGroup; title: string; hint: string }[] = [
  { group: 'edit', title: 'Your edits (live)', hint: 'from the coastlines loaded here, updated with each edit' },
  { group: 'weekly', title: 'Weekly result', hint: 'what the processor made from OHM last week' },
  { group: 'ohm', title: 'OHM map', hint: 'live OHM vector tiles, all dates' },
]

export const LAYER_TOGGLES: LayerToggle[] = [
  // your edits
  { key: 'issues', group: 'edit', label: 'Issues', ids: ['pmt-issues-line', 'pmt-issues-line-label', 'pmt-issues', 'live-issues'], on: true, hint: 'problems to fix (red error, orange warning). Ring or dotted line: weekly run. Filled dot: found now in the downloaded data' },
  { key: 'arrows', group: 'edit', label: 'Direction arrows', ids: ['live-arrows'], on: true, hint: 'land is on the left of the arrow' },
  { key: 'waterPreview', group: 'edit', label: 'Land / water', ids: ['water-preview', 'water-preview-chord', 'water-preview-label', 'water-preview-land', 'water-preview-water', 'live-water-side'], on: true, hint: 'green land, blue water; dotted line: the chain is not closed yet' },
  { key: 'bubbles', group: 'edit', label: 'Land changes by date', ids: ['bubble-fill', 'bubble-outline', 'bubble-label', 'bubble-joint', 'bubble-diag-line', 'bubble-diag-line-label', 'bubble-diag-point', 'bubble-diag-point-label', 'bubble-problem', 'bubble-problem-label'], on: true, hint: 'land gained or lost between an old and a new coast; red: not joined' },
  // weekly result
  { key: 'weeklyCoast', group: 'weekly', label: 'Coastlines', ids: ['pmt-coast', 'pmt-coast-ghost'], on: true, hint: 'all the coastlines of OHM, of all dates' },
  { key: 'ohmLand', group: 'weekly', label: 'Land', ids: ['land'], on: true, hint: 'the land of today made from the coastlines' },
  { key: 'landDated', group: 'weekly', label: 'Land changes by date', ids: ['land-dated', 'land-dated-label'], on: true, hint: 'what the time slider paints over the land of today' },
  { key: 'rawErrors', group: 'weekly', label: 'osmcoastline errors', ids: ['pmt-errors', 'pmt-errors-line'], on: false, hint: 'raw errors of the land tool: pink dots and dashed pink lines' },
  { key: 'ohmWater', group: 'ohm', label: 'Water', ids: ['ohm-water', 'ohm-water-outline', 'ohm-water-lines'], on: false, hint: 'lakes, rivers and bays mapped in OHM (blue)' },
]

export function defaultLayers(): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const t of LAYER_TOGGLES) out[t.key] = t.on
  try {
    const saved = JSON.parse(localStorage.getItem('layers') ?? '{}') as Record<string, boolean>
    for (const k of Object.keys(out)) if (typeof saved[k] === 'boolean') out[k] = saved[k]
  } catch {
    /* storage blocked */
  }
  return out
}

/** Apply the toggles to the map (base land also needs the land colors background). */
export function applyLayers(map: import('maplibre-gl').Map, layers: Record<string, boolean>, satellite: boolean) {
  for (const t of LAYER_TOGGLES) {
    const on = layers[t.key] && !(t.key === 'baseLand' && satellite)
    for (const id of t.ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
  }
}
