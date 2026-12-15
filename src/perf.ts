// Slow steps in the console (only in dev): to see what makes the editor slow with a lot of data.
const SLOW_MS = 30

export function timed<T>(label: string, fn: () => T): T {
  if (!import.meta.env.DEV) return fn()
  const t = performance.now()
  const out = fn()
  const ms = performance.now() - t
  if (ms > SLOW_MS) console.debug(`[slow] ${label}: ${ms.toFixed(0)} ms`)
  return out
}
