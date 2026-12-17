import { describe, expect, it } from 'vitest'
import { linkLineShape } from '../src/layout/link-lines.ts'

const source = { x: 100, y: 100, w: 400, h: 300 }

describe('where a linkage line runs (S9 三 linkPath)', () => {
  it('leaves the source\'s right edge 56 below its top and arrives level at the target\'s left edge', () => {
    const line = linkLineShape(source, { x: 700, y: 200, w: 300, h: 200 }, 0)
    expect(line.start).toEqual({ x: 500, y: 156 })
    expect(line.end).toEqual({ x: 700, y: 256 })
    expect(line.path).toBe('M500,156 C600,156 600,256 700,256')
    expect(line.arrow).toBe('693,252 693,260 700,256')
    expect(line.middle).toEqual({ x: 600, y: 206 })
  })

  it('leaves 18 lower for each further line of the source, and pulls its handles at least 40', () => {
    const line = linkLineShape(source, { x: 510, y: 100, w: 300, h: 200 }, 2)
    expect(line.start.y).toBe(100 + 56 + 36)
    expect(line.path).toBe('M500,192 C540,192 470,156 510,156')
  })

  it('goes down from the source\'s bottom to the top of a target that starts left of its right edge', () => {
    const line = linkLineShape(source, { x: 200, y: 600, w: 300, h: 200 }, 1)
    expect(line.start).toEqual({ x: 300, y: 400 })
    expect(line.end).toEqual({ x: 350, y: 600 })
    expect(line.path).toBe('M300,400 C300,440 350,560 350,600')
    expect(line.arrow).toBe('346,593 354,593 350,600')
  })
})
