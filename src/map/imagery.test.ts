import { describe, expect, it } from 'vitest'
import { imageryById, pickImageryDate, quadkey, tileBbox, tileUrl } from './imagery'

describe('imagery', () => {
  it('bing quadkey', () => {
    expect(quadkey(3, 5, 3)).toBe('213')
    expect(tileUrl('a{quadkey}', 3, 3, 5)).toBe('a213')
  })
  it('ids round trip and fall back to Esri', () => {
    expect(imageryById('wayback:119:2020-10-14').source).toBe('Esri World Imagery (Wayback 2020-10-14)')
    expect(imageryById('bing').source).toBe('Bing')
    expect(imageryById('nope').id).toBe('esri')
    expect(imageryById('osm').traceable).toBe(false)
    expect(imageryById('sentinel:2016').tiles[0]).toContain('/s2cloudless_3857/')
    expect(imageryById('sentinel:2024').tiles[0]).toContain('/s2cloudless-2024_3857/')
    expect(imageryById('sentinel:1999').id).toBe('esri')
    expect(imageryById('pnoa:2010').tiles[0]).toContain('LAYERS=PNOA2010')
    expect(imageryById('pnoa:actual').tiles[0]).toContain('pnoa-ma')
    expect(imageryById('pnoa:1900').id).toBe('esri')
  })
})

describe('pickImageryDate', () => {
  const feats = [
    { SRC_DATE: 20250111, SRC_RES: 0.5, NICE_DESC: 'Vantor', MinMapLevel: 12, MaxMapLevel: 17 },
    { SRC_DATE: 20240302, SRC_RES: 0.3, NICE_DESC: 'Vantor', MinMapLevel: 18, MaxMapLevel: 19 },
    { SRC_DATE: null, SRC_RES: 15, NICE_DESC: 'Earthstar Geographics', MinMapLevel: 0, MaxMapLevel: 11 },
  ]
  it('picks the photo of the zoom level', () => {
    expect(pickImageryDate(feats, 16)).toEqual({ date: '2025-01-11', provider: 'Vantor', resM: 0.5 })
    expect(pickImageryDate(feats, 18.4)).toEqual({ date: '2024-03-02', provider: 'Vantor', resM: 0.3 })
  })
  it('has no date for undated low zoom imagery', () => {
    expect(pickImageryDate(feats, 9)).toBeNull()
  })
  it('reads string attributes (Wayback identify)', () => {
    expect(pickImageryDate([{ SRC_DATE: '20250111', SRC_RES: '0.5', NICE_DESC: 'Vantor', MinMapLevel: '18', MaxMapLevel: '19' }], 18)?.date).toBe('2025-01-11')
  })
  it('fills the WMS box of a tile', () => {
    expect(tileBbox(0, 0, 0)).toBe('-20037508.342789244,-20037508.342789244,20037508.342789244,20037508.342789244')
    expect(tileUrl('a?BBOX={bbox-epsg-3857}', 1, 1, 0)).toBe('a?BBOX=0,0,20037508.342789244,20037508.342789244')
  })
})
