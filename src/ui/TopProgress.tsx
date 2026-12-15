import { useStore } from '../store'

/** Thin bar over the top edge of the map while something loads: tile downloads show real progress. */
export function TopProgress() {
  const p = useStore((s) => s.loadProgress)
  const busy = useStore((s) => s.busy)
  if (!busy && !p) return null
  // known progress: tiles; else an endless sweep
  const frac = p ? Math.max(0.06, (p.done + 0.35) / p.total) : null
  const label = p ? `Loading data · ${p.done}/${p.total} area(s)` : (busy ?? 'Working')
  return (
    <div className="top-progress" role="progressbar" aria-label={label} title={label}>
      {frac !== null ? (
        <div className="top-progress-fill" style={{ width: `${Math.min(1, frac) * 100}%` }} />
      ) : (
        <div className="top-progress-sweep" />
      )}
    </div>
  )
}
