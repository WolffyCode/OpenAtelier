/**
 * Cards draw by zoom tier (画布交互规格 2, S6 6): as usual from 50%, view only from 30%, a summary face from 15%, a block of
 * color below; 3% hysteresis going down.
 */
import { describe, expect, it } from 'vitest'
import { zoomTier } from '../src/layout/camera.ts'

describe('zoom tiers', () => {
  it('names the tier from the zoom alone when coming from far away', () => {
    expect(zoomTier(1, 'block')).toBe('normal')
    expect(zoomTier(0.5, 'summary')).toBe('normal')
    expect(zoomTier(0.49, 'summary')).toBe('view')
    expect(zoomTier(0.3, 'summary')).toBe('view')
    expect(zoomTier(0.29, 'normal')).toBe('summary')
    expect(zoomTier(0.15, 'normal')).toBe('summary')
    expect(zoomTier(0.14, 'view')).toBe('block')
    expect(zoomTier(0.1, 'normal')).toBe('block')
  })

  it('waits 3% below an edge before going down, so a zoom resting on it does not flicker', () => {
    expect(zoomTier(0.48, 'normal')).toBe('normal')
    expect(zoomTier(0.47, 'normal')).toBe('normal')
    expect(zoomTier(0.46, 'normal')).toBe('view')
    expect(zoomTier(0.28, 'view')).toBe('view')
    expect(zoomTier(0.27, 'view')).toBe('view')
    expect(zoomTier(0.26, 'view')).toBe('summary')
    expect(zoomTier(0.13, 'summary')).toBe('summary')
    expect(zoomTier(0.12, 'summary')).toBe('summary')
    expect(zoomTier(0.11, 'summary')).toBe('block')
  })

  it('goes up at the edge itself', () => {
    expect(zoomTier(0.15, 'block')).toBe('summary')
    expect(zoomTier(0.3, 'summary')).toBe('view')
    expect(zoomTier(0.5, 'view')).toBe('normal')
  })
})
