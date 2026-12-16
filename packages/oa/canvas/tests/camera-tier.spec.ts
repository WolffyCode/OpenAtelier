/** Cards draw by zoom tier (spec「缩放三档」): as usual from 50%, a thumbnail from 30%, a summary below; 3% hysteresis going down. */
import { describe, expect, it } from 'vitest'
import { zoomTier } from '../src/layout/camera.ts'

describe('zoom tiers', () => {
  it('names the tier from the zoom alone when coming from far away', () => {
    expect(zoomTier(1, 'summary')).toBe('normal')
    expect(zoomTier(0.5, 'summary')).toBe('normal')
    expect(zoomTier(0.49, 'summary')).toBe('thumb')
    expect(zoomTier(0.3, 'summary')).toBe('thumb')
    expect(zoomTier(0.29, 'normal')).toBe('summary')
    expect(zoomTier(0.1, 'thumb')).toBe('summary')
  })

  it('waits 3% below an edge before going down, so a zoom resting on it does not flicker', () => {
    expect(zoomTier(0.48, 'normal')).toBe('normal')
    expect(zoomTier(0.47, 'normal')).toBe('normal')
    expect(zoomTier(0.46, 'normal')).toBe('thumb')
    expect(zoomTier(0.28, 'thumb')).toBe('thumb')
    expect(zoomTier(0.27, 'thumb')).toBe('thumb')
    expect(zoomTier(0.26, 'thumb')).toBe('summary')
  })

  it('goes up at the edge itself', () => {
    expect(zoomTier(0.3, 'summary')).toBe('thumb')
    expect(zoomTier(0.5, 'thumb')).toBe('normal')
  })
})
