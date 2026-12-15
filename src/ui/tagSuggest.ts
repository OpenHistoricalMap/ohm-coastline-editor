import type { Graph } from '../osm/graph'

/** Common tags on OHM coastlines and boundaries. */
const COMMON: Record<string, string[]> = {
  natural: ['coastline', 'water', 'bay', 'beach', 'cliff'],
  boundary: ['administrative', 'maritime', 'protected_area'],
  admin_level: ['2', '3', '4', '5', '6', '7', '8', '9', '10'],
  border_type: ['territorial', 'contiguous', 'eez', 'baseline'],
  maritime: ['yes'],
  type: ['boundary', 'multipolygon'],
  start_date: [],
  end_date: [],
  'start_date:edtf': [],
  'end_date:edtf': [],
  source: [],
  'source:geometry': [],
  'start_date:source': [],
  'end_date:source': [],
  name: [],
  'name:en': [],
  'name:es': [],
  note: [],
  description: [],
  wikidata: [],
  wikipedia: [],
  fixme: [],
}

/** Keys and values for the tag editor: the common ones plus what the loaded ways use (most used first). */
export function tagSuggestions(g: Graph): { keys: string[]; values: Map<string, string[]> } {
  const keyCount = new Map<string, number>()
  const valCount = new Map<string, Map<string, number>>()
  for (const w of g.ways())
    for (const [k, v] of Object.entries(w.tags)) {
      keyCount.set(k, (keyCount.get(k) ?? 0) + 1)
      const m = valCount.get(k) ?? new Map<string, number>()
      m.set(v, (m.get(v) ?? 0) + 1)
      valCount.set(k, m)
    }
  const keys = [...new Set([...Object.keys(COMMON), ...[...keyCount].sort((a, b) => b[1] - a[1]).map(([k]) => k)])]
  const values = new Map<string, string[]>()
  for (const k of keys) {
    const seen = [...(valCount.get(k) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([v]) => v)
    values.set(k, [...new Set([...seen, ...(COMMON[k] ?? [])])].slice(0, 50))
  }
  return { keys, values }
}
