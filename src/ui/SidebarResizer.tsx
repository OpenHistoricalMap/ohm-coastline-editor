import { useEffect } from 'react'
import { mapRef } from '../map/MapView'

const MIN = 300
const MAX = 760
const KEY = 'sidebarWidth'

function setWidth(px: number) {
  const w = Math.round(Math.min(MAX, Math.max(MIN, px, 0)))
  document.documentElement.style.setProperty('--ce-sidebar-w', `${w}px`)
  mapRef?.resize()
  return w
}

/** Drag handle on the right edge of the sidebar. Double click goes back to the default width. */
export function SidebarResizer() {
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(KEY))
      if (saved) setWidth(saved)
    } catch {
      /* storage blocked */
    }
  }, [])

  const start = (e: React.PointerEvent) => {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing')
    let w = 0
    const move = (ev: PointerEvent) => (w = setWidth(ev.clientX))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
      try {
        if (w) localStorage.setItem(KEY, String(w))
      } catch {
        /* storage blocked */
      }
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  return (
    <div
      className="sidebar-resizer"
      title="Drag to resize the sidebar (double click: default width)"
      onPointerDown={start}
      onDoubleClick={() => {
        setWidth(360)
        try {
          localStorage.removeItem(KEY)
        } catch {
          /* storage blocked */
        }
      }}
    />
  )
}
