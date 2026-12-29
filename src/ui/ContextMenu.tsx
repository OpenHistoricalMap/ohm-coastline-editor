import { useEffect, useState } from 'react'
import { store, useStore } from '../store'
import { actionsFor, type Action } from './actions'
import { Icon } from './Icon'

/** Menu sections, in order. 'row' sections show as a line of icon buttons to keep the menu short. */
const GROUPS: { ids: string[]; row?: boolean }[] = [
  {
    ids: ['move', 'reverse', 'simplify', 'loops', 'split', 'split-ring-at', 'split-ring', 'split-two', 'straighten', 'connect-straight', 'continue', 'redraw', 'disconnect', 'join', 'dup', 'replace'],
  },
  { ids: ['detach', 'boundary', 'move-tags'] },
  { ids: ['copy-tags', 'copy-rel', 'cut', 'paste'], row: true },
  { ids: ['chain', 'zoom', 'ohm'], row: true },
  { ids: ['delete-node', 'delete-way'] },
]

/** Short form of a shortcut for the icon rows: Ctrl+Shift+C -> ⌃⇧C. */
const shortKey = (k: string) => k.replace('Ctrl+', '⌃').replace('Shift+', '⇧').replace('Delete', 'Del')

/** Right click menu, in the style of the iD edit menu. */
export function ContextMenu() {
  const menu = useStore((s) => s.menu)
  const state = useStore((s) => s)
  const [hover, setHover] = useState<{ a: Action; top: number } | null>(null)
  useEffect(() => {
    if (!menu) return
    setHover(null)
    const close = () => store.set({ menu: null })
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])
  if (!menu) return null
  // actions that can not run now are left out of the menu (their key still explains why)
  const actions = actionsFor(state).filter((a) => !a.disabled)
  if (!actions.length) return null
  const known = new Set(GROUPS.flatMap((g) => g.ids))
  // 'join-<way id>' (join one way with a neighbour) goes with 'join'
  const base = (id: string) => (id.startsWith('join-') ? 'join' : id)
  const sections = [
    ...GROUPS.map((g) => ({ row: !!g.row, items: g.ids.flatMap((id) => actions.filter((a) => base(a.id) === id)) })),
    { row: false, items: actions.filter((a) => !known.has(base(a.id))) },
  ].filter((s) => s.items.length)
  const ITEM = 34
  const ROW = 56
  const height = sections.reduce((h, s) => h + (s.row ? ROW : s.items.length * ITEM) + 9, 0)
  // keep the menu inside the window, open to the left near the right edge
  const W = 250
  const left = menu.x + 12 + W + 230 > window.innerWidth ? menu.x - 12 - W : menu.x + 12
  const top = Math.max(8, Math.min(menu.y - 4, window.innerHeight - height - 8))
  const tipLeft = left + W + 230 > window.innerWidth ? left - 230 - 6 : left + W + 6
  const run = (a: Action) => {
    store.set({ menu: null })
    a.run()
  }
  const enter = (a: Action) => (e: React.MouseEvent) => setHover({ a, top: e.currentTarget.getBoundingClientRect().top })
  return (
    <>
      <div className="edit-menu" style={{ left, top }} onContextMenu={(e) => e.preventDefault()}>
        {sections.map((s, si) => (
          <div key={si} className={`edit-menu-section${s.row ? ' row' : ''}`}>
            {s.items.map((a) =>
              s.row ? (
                <button
                  key={a.id}
                  className="edit-menu-icon"
                  aria-label={a.label}
                  onMouseEnter={enter(a)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => run(a)}
                >
                  <Icon name={a.icon} />
                  {a.key && <kbd className="menu-key">{shortKey(a.key)}</kbd>}
                </button>
              ) : (
                <button
                  key={a.id}
                  className={`edit-menu-item${a.danger ? ' danger' : ''}`}
                  style={{ height: ITEM }}
                  onMouseEnter={enter(a)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => run(a)}
                >
                  <Icon name={a.icon} />
                  <span className="label">{a.label}</span>
                  {a.key && <kbd className="menu-key">{shortKey(a.key)}</kbd>}
                </button>
              ),
            )}
          </div>
        ))}
      </div>
      {hover && (
        <div className="id-tooltip" style={{ left: tipLeft, top: hover.top }}>
          <div>
            <b>{hover.a.label}</b>
          </div>
          {hover.a.help && <div>{hover.a.help}</div>}
          {hover.a.key && (
            <div className="keys">
              {hover.a.key.split('+').map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
