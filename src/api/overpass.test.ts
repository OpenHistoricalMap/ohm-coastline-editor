import { describe, expect, it } from 'vitest'
import { overpassError } from './overpass'

describe('overpassError', () => {
  it('reads the HTML error page', () => {
    const html =
      '<p>The data included in this document is from www.openhistoricalmap.org.</p>' +
      '<p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::duplicate_query </p>'
    expect(overpassError(200, html)).toMatch(/still running the same query/)
  })
  it('reads the XML remark', () => {
    const xml = '<osm><note>x</note><remark> runtime error: ... rate_limited. Please check /api/status </remark></osm>'
    expect(overpassError(200, xml)).toMatch(/limit for your IP/)
  })
})
