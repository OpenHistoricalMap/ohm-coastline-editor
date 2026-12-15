import { describe, expect, it } from 'vitest'
import { Builder } from './fixture'
import { join, split } from './ops'
import { changesetXml, diff, osmChangeXml, parseDiffResult, preflight } from './osmchange'

describe('osmChange', () => {
  it('builds create, modify and delete blocks', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    const c = [n[2], ...b.line(0.003, 0, 2)]
    b.way(2, c)
    b.rel(900, [
      [1, 'outer'],
      [2, 'outer'],
    ])
    let g = join(b.graph(), 1, 2).graph
    g = split(g, 1, n[1]).graph
    const ch = diff(g)
    expect(ch.create.map((e) => `${e.type}${e.id}`)).toEqual(['way-1'])
    expect(ch.modify.map((e) => `${e.type}${e.id}`)).toEqual(['way1', 'relation900'])
    expect(ch.delete.map((e) => `${e.type}${e.id}`)).toEqual(['way2'])
    const xml = osmChangeXml(ch, 77, 'test')
    expect(xml).toContain('<create><way id="-1" version="0" changeset="77">')
    expect(xml).toContain('<delete><way id="2" version="2" changeset="77"/></delete>')
    expect(xml).toContain('<member type="way" ref="1" role="outer"/><member type="way" ref="-1" role="outer"/>')
    expect(preflight(g)).toEqual([])
  })

  it('deletes nodes only if unused', () => {
    const b = new Builder()
    const n = b.line(0, 0, 3)
    b.way(1, n)
    const g = b.graph().remove('way', 1).remove('node', n[1])
    const xml = osmChangeXml(diff(g), 5, 'test')
    expect(xml).toContain('<delete><way id="1" version="2" changeset="5"/></delete><delete if-unused="true"><node id="')
  })

  it('preflight blocks a deleted way still used by a relation', () => {
    const b = new Builder()
    b.way(1, b.line(0, 0, 2))
    b.rel(900, [[1, 'outer']])
    const g = b.graph().remove('way', 1)
    expect(preflight(g)[0]).toMatch(/relation 900 still uses it/)
  })

  it('escapes and drops empty changeset tags', () => {
    const xml = changesetXml({ comment: 'Fix "coast" & gaps', source: '', created_by: 'x' })
    expect(xml).toBe('<osm><changeset><tag k="comment" v="Fix &quot;coast&quot; &amp; gaps"/><tag k="created_by" v="x"/></changeset></osm>')
  })

  it('parses diffResult', () => {
    const r = parseDiffResult(
      '<diffResult version="0.6"><way old_id="-1" new_id="55" new_version="1"/><way old_id="2"/></diffResult>',
    )
    expect(r).toEqual([
      { type: 'way', oldId: -1, newId: 55, newVersion: 1 },
      { type: 'way', oldId: 2, newId: null, newVersion: null },
    ])
  })
})

describe('osmXml', () => {
  it('writes base, modified, new and deleted entities', async () => {
    const { Graph } = await import('./graph')
    const { osmXml } = await import('./osmchange')
    const g0 = new Graph(
      new Map([
        ['n1', { type: 'node', id: 1, version: 2, lat: 1, lon: 2, tags: {} }],
        ['n2', { type: 'node', id: 2, version: 1, lat: 1, lon: 3, tags: { a: 'x&y' } }],
      ] as never),
      new Map([
        ['n2', null],
        ['n-1', { type: 'node', id: -1, version: 0, lat: 0, lon: 0, tags: {} }],
      ] as never),
      -2,
    )
    const x = osmXml(g0, 'test')
    expect(x).toContain('<node id="1" version="2"')
    expect(x).toContain('<node action="modify" id="-1" lat=')
    expect(x).toContain('<node action="delete" id="2" version="1"')
    expect(x).toContain('v="x&amp;y"')
  })
})
