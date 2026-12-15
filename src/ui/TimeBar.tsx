import { useEffect, useMemo, useState } from 'react'
import { changeYears } from '../osm/bubbles'
import { store, useStore } from '../store'

const NOW = new Date().getFullYear()
const MIN = 1700

/** Time filter like the OHM time slider: one year, or all dates. */
export function TimeBar() {
  const year = useStore((s) => s.year)
  const graph = useStore((s) => s.graph)
  const years = useMemo(() => changeYears(graph), [graph])
  const [text, setText] = useState(year === null ? '' : String(year))
  useEffect(() => setText(year === null ? '' : String(year)), [year])
  const shown = year ?? NOW
  const commit = () => {
    const v = Number(text)
    if (text.trim() && Number.isInteger(v)) store.setYear(v)
    else setText(year === null ? '' : String(year))
  }
  return (
    <div className={`timebar${year === null ? ' all' : ''}`} onKeyDown={(e) => e.stopPropagation()}>
      <button className={year === null ? 'on' : ''} title="Show every date" onClick={() => store.setYear(null)}>
        All dates
      </button>
      <button title="Year before" onClick={() => store.setYear(shown - 1)}>
        ◀
      </button>
      <input
        className="year"
        value={text}
        placeholder="year"
        inputMode="numeric"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') store.setYear(null)
        }}
      />
      <button title="Year after" onClick={() => store.setYear(shown + 1)}>
        ▶
      </button>
      <input
        type="range"
        min={MIN}
        max={NOW}
        value={Math.min(Math.max(shown, MIN), NOW)}
        onChange={(e) => store.setYear(Number(e.target.value))}
        title="Drag to change the year"
      />
      {years.length > 0 && (
        <span className="changes" title="Years when the loaded coast changes: click to see the map then">
          {years.slice(0, 12).map((y) => (
            <button key={y} className={y === year ? 'on' : ''} onClick={() => store.setYear(y)}>
              {y}
            </button>
          ))}
        </span>
      )}
    </div>
  )
}
