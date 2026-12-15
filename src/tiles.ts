export type Bounds = [number, number, number, number] // west, south, east, north

export function lonLatToTile(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z
  const x = Math.floor(((lon + 180) / 360) * n)
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))]
}

function tileToLonLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z
  const lon = (x / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
  return [lon, lat]
}

export const tileKey = (lon: number, lat: number, z: number) => {
  const [x, y] = lonLatToTile(lon, lat, z)
  return `${z}/${x}/${y}`
}

export function tilesForBounds([w, s, e, n]: Bounds, z: number) {
  const [x0, y0] = lonLatToTile(w, n, z)
  const [x1, y1] = lonLatToTile(e, s, z)
  const out: { key: string; bbox: Bounds }[] = []
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) {
      const [tw, tn] = tileToLonLat(x, y, z)
      const [te, ts] = tileToLonLat(x + 1, y + 1, z)
      out.push({ key: `${z}/${x}/${y}`, bbox: [tw, ts, te, tn] })
    }
  return out
}
