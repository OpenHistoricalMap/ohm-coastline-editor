// iD icons (ISC license, see icons/LICENSE.md), inlined so they take the text color.
const raw = import.meta.glob('./icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const ICONS: Record<string, string> = {}
for (const [path, svg] of Object.entries(raw)) {
  const name = path.replace('./icons/', '').replace('.svg', '')
  ICONS[name] = svg
    .replace(/<\?xml[^>]*>/, '')
    .replace(/<!DOCTYPE[^>]*>/, '')
    .replace(/fill="(inherit|#[0-9a-fA-F]+|black)"/g, 'fill="currentColor"')
    .replace(/<svg /, '<svg aria-hidden="true" ')
}

export type IconName =
  | 'reverse' | 'split' | 'delete' | 'continue' | 'merge' | 'copy' | 'paste' | 'move'
  | 'framed-dot' | 'undo' | 'redo' | 'save' | 'plus' | 'minus' | 'layers' | 'load'
  | 'out-link' | 'relation' | 'line' | 'close' | 'alert' | 'error' | 'data'
  | 'forward' | 'backward' | 'avatar' | 'edit' | 'search' | 'no' | 'area'
  | 'coast' | 'island' | 'boundary' | 'clear'

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <span
      className="icon"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: ICONS[name] ?? '' }}
    />
  )
}
