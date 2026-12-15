import { useEffect, useMemo, useRef, useState } from 'react'
import { changeTags, renameTagKey, setTags } from '../osm/ops'
import type { OsmWay, Tags } from '../osm/types'
import { store, useStore } from '../store'
import { tagSuggestions } from './tagSuggest'

/**
 * Edit the tags of one way, like iD: every change applies right away
 * (× removes a tag, a field applies on blur or Enter). Each change can be undone.
 */
export function TagEditor({ way }: { way: OsmWay }) {
  const busy = useStore((s) => s.busy)
  const graph = useStore((s) => s.graph)
  // suggestions only change when new data comes in, not on every keystroke
  const suggest = useMemo(() => tagSuggestions(graph), [graph.base, graph.local])
  const [rows, setRows] = useState<[string, string][]>([])
  // only reset the rows when the tags really change, not on every new graph
  const tagsKey = JSON.stringify(way.tags)
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setRows([...Object.entries(way.tags), ['', '']])
  }, [way.id, tagsKey])

  const apply = (next: [string, string][]) => {
    const tags: Tags = {}
    for (const [k, v] of next) if (k.trim() && v.trim()) tags[k.trim()] = v.trim()
    if (JSON.stringify(tags) === JSON.stringify(way.tags)) return
    const keys = Object.keys(tags)
    if (new Set(keys).size !== keys.length) return
    if (way.tags.natural === 'coastline' && tags.natural !== 'coastline')
      store.msg('warn', `w${way.id} is no longer a coastline: the coastline checks stop for it`)
    void store.apply('edit tags', [way.id], (g) => setTags(g, way.id, tags))
  }

  const edit = (i: number, col: 0 | 1, val: string) => {
    const next = rows.map((r, j) => (j === i ? ((col ? [r[0], val] : [val, r[1]]) as [string, string]) : r))
    if (i === next.length - 1 && (next[i][0] || next[i][1])) next.push(['', ''])
    setRows(next)
  }

  const remove = (i: number) => {
    const next = rows.filter((_, j) => j !== i)
    setRows(next)
    apply(next)
  }

  const isCoast = rows.some(([k, v]) => k.trim() === 'natural' && v.trim() === 'coastline')
  const becomesCoast = way.tags.natural !== 'coastline' && isCoast

  return (
    <div className="tagedit">
      <table>
        <tbody>
          {rows.map(([k, v], i) => (
            <tr key={i}>
              {[k, v].map((val, col) => (
                <td key={col}>
                  <input
                    value={val}
                    list={col ? `tag-values-${way.id}-${i}` : `tag-keys-${way.id}`}
                    autoComplete="off"
                    placeholder={col ? 'value' : 'key'}
                    disabled={!!busy}
                    onFocus={() => (editing.current = true)}
                    onChange={(e) => edit(i, col as 0 | 1, e.target.value)}
                    onBlur={() => {
                      editing.current = false
                      apply(rows)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      if (e.key === 'Escape') {
                        editing.current = false
                        setRows([...Object.entries(way.tags), ['', '']])
                        ;(e.target as HTMLInputElement).blur()
                      }
                    }}
                  />
                </td>
              ))}
              <td>
                {(k || v) && (
                  <button className="link danger" title="remove this tag" disabled={!!busy} onClick={() => remove(i)}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id={`tag-keys-${way.id}`}>
        {suggest.keys
          .filter((k) => !rows.some(([rk], j) => rk === k && j < rows.length - 1))
          .map((k) => (
            <option key={k} value={k} />
          ))}
      </datalist>
      {rows.map(([k], i) => (
        <datalist key={i} id={`tag-values-${way.id}-${i}`}>
          {(suggest.values.get(k.trim()) ?? []).map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      ))}
      {becomesCoast && (
        <div className="small boundary-note">with natural=coastline this way becomes a coastline here</div>
      )}
      <div className="small muted">Changes apply right away (Enter or leave the field). × removes a tag. Ctrl+Z undoes.</div>
    </div>
  )
}

/**
 * Edit the tags of several ways at once, like iD: each key of any way is a row. A value that differs
 * between the ways shows "multiple values" and stays as it is until you type one. A new tag goes on
 * all the ways, × removes the key from all of them.
 */
export function MultiTagEditor({ ways }: { ways: OsmWay[] }) {
  const busy = useStore((s) => s.busy)
  const graph = useStore((s) => s.graph)
  const suggest = useMemo(() => tagSuggestions(graph), [graph.base, graph.local])
  // key -> the common value, or null when the ways differ (or some do not have it)
  const common = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const w of ways) for (const k of Object.keys(w.tags)) m.set(k, null)
    for (const k of m.keys()) {
      const vals = new Set(ways.map((w) => w.tags[k] ?? ''))
      m.set(k, vals.size === 1 ? [...vals][0] : null)
    }
    return m
  }, [ways])
  const count = (k: string) => ways.filter((w) => k in w.tags).length
  // the values of a key in the selected ways only, with how many ways have each
  const valuesOf = (k: string): [string, number][] => {
    const m = new Map<string, number>()
    for (const w of ways) if (w.tags[k] !== undefined) m.set(w.tags[k], (m.get(w.tags[k]) ?? 0) + 1)
    return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0]))
  }
  const [draft, setDraft] = useState<Record<string, string>>({})
  // key -> the new name typed for it, until it is applied
  const [keyDraft, setKeyDraft] = useState<Record<string, string>>({})
  const [newKey, setNewKey] = useState('')
  const [newVal, setNewVal] = useState('')
  const ids = ways.map((w) => w.id)
  const idsKey = ids.join(',')
  useEffect(() => {
    setDraft({})
    setKeyDraft({})
  }, [idsKey, graph])

  const change = (set: Tags, remove: string[] = [], label = 'edit tags') => {
    if (set.natural !== undefined && set.natural !== 'coastline' && ways.some((w) => w.tags.natural === 'coastline'))
      store.msg('warn', 'some ways are no longer coastlines: the coastline checks stop for them')
    void store.apply(label, ids, (g) => changeTags(g, ids, set, remove))
  }
  const commitValue = (k: string) => {
    const v = draft[k]
    if (v === undefined) return
    if (!v.trim()) {
      setDraft(({ [k]: _, ...rest }) => rest)
      return
    }
    if (v.trim() !== common.get(k)) change({ [k]: v })
  }
  const commitKey = (k: string) => {
    const nk = keyDraft[k]?.trim()
    if (nk === undefined) return
    if (!nk || nk === k) {
      setKeyDraft(({ [k]: _, ...rest }) => rest)
      return
    }
    if (k === 'natural' && ways.some((w) => w.tags.natural === 'coastline'))
      store.msg('warn', 'some ways are no longer coastlines: the coastline checks stop for them')
    void store.apply('rename tag', ids, (g) => renameTagKey(g, ids, k, nk))
  }
  const add = () => {
    const k = newKey.trim()
    if (!k || !newVal.trim()) return
    change({ [k]: newVal })
    setNewKey('')
    setNewVal('')
  }

  return (
    <div className="tagedit">
      <table>
        <tbody>
          {[...common.entries()].map(([k, v]) => (
            <tr key={k}>
              <td>
                <input
                  value={keyDraft[k] ?? k}
                  list="mtag-keys"
                  autoComplete="off"
                  disabled={!!busy}
                  title={`${count(k)} of ${ways.length} ways have this tag. Type a new key to rename it on all of them`}
                  onChange={(e) => setKeyDraft({ ...keyDraft, [k]: e.target.value })}
                  onBlur={() => commitKey(k)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') setKeyDraft(({ [k]: _, ...rest }) => rest)
                  }}
                />
              </td>
              <td>
                <input
                  value={draft[k] ?? v ?? ''}
                  placeholder={v === null ? 'multiple values' : 'value'}
                  list={`mtag-values-${k}`}
                  autoComplete="off"
                  disabled={!!busy}
                  title={v === null ? ways.map((w) => `w${w.id}: ${w.tags[k] ?? '(none)'}`).join('\n') : `on all ${ways.length} ways`}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                  onBlur={() => commitValue(k)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') setDraft(({ [k]: _, ...rest }) => rest)
                  }}
                />
                <datalist id={`mtag-values-${k}`}>
                  {valuesOf(k).map(([s, n]) => (
                    <option key={s} value={s} label={`on ${n} of ${ways.length} ways`} />
                  ))}
                </datalist>
              </td>
              <td>
                <button className="link danger" title={`remove ${k} from all ${ways.length} ways`} disabled={!!busy} onClick={() => change({}, [k], 'remove tag')}>
                  ×
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td>
              <input value={newKey} placeholder="new key" list="mtag-keys" autoComplete="off" disabled={!!busy} onChange={(e) => setNewKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
            </td>
            <td>
              <input
                value={newVal}
                placeholder="value"
                list={`mtag-values-${newKey.trim()}`}
                autoComplete="off"
                disabled={!!busy}
                onChange={(e) => setNewVal(e.target.value)}
                onBlur={add}
                onKeyDown={(e) => e.key === 'Enter' && add()}
              />
            </td>
            <td>
              <button
                className="link"
                title={`add this tag to all ${ways.length} ways`}
                disabled={!!busy || !newKey.trim() || !newVal.trim()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={add}
              >
                +
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <datalist id="mtag-keys">
        {suggest.keys.filter((k) => !common.has(k)).map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      <div className="small muted">
        Changes go to all {ways.length} ways. Edit a key to rename it, each way keeps its value. "multiple values": the ways differ, type a value to set it on all. × removes the tag from all. Ctrl+Z undoes.
      </div>
    </div>
  )
}
