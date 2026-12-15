import { describe, expect, it } from 'vitest'
import { parseOsmXml } from './parse'

describe('parseOsmXml', () => {
  it('splits server data, changes and deletes', () => {
    const f = parseOsmXml(`<?xml version="1.0"?>
<osm version="0.6">
<node id="1" version="2" lat="43.1" lon="-3.1"></node>
<node id='2' version='1' lat='43.2' lon='-3.2'/>
<node id="-5" lat="43.3" lon="-3.3"/>
<way action="modify" user="a" id="10" version="4"><nd ref="1"/><nd ref="2"/><tag k="natural" v="coastline"/><tag k="note" v="a &amp; b"/></way>
<way action='delete' id='11' version='1'><nd ref='1'/></way>
<relation id="20" version="3"><member type="way" ref="10" role="outer"/><tag k="type" v="multipolygon"/></relation>
</osm>`)
    expect(f.base.map((e) => e.id)).toEqual([1, 2, 20])
    expect(f.edited.map((e) => e.id)).toEqual([-5, 10])
    expect(f.deleted.map((e) => e.id)).toEqual([11])
    const w = f.edited[1]
    expect(w.type === 'way' && w.nodes).toEqual([1, 2])
    expect(w.tags).toEqual({ natural: 'coastline', note: 'a & b' })
    expect(w.version).toBe(4)
    expect(f.edited[0].version).toBe(0)
    const r = f.base[2]
    expect(r.type === 'relation' && r.members).toEqual([{ type: 'way', ref: 10, role: 'outer' }])
  })
})
