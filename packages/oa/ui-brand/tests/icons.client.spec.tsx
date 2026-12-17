// @vitest-environment jsdom
/** The one icon table (G4, S8): every icon draws on its own grid, says what it is only when asked, and draws in currentColor. */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Icon, ICON_NAMES } from '../src/client/icons.tsx'

/** The expui icons S8 shows in their own colors. */
const COLORED = new Set([
  'status/warning', 'status/error', 'status/info', 'status/success', 'nodes/folder',
  'fileTypes/typeScript', 'fileTypes/markdown', 'github/comment', 'oi/database/disconnect', 'nodes/plugin',
])

/**
 * @param name - an icon of the table.
 * @returns the grid it is drawn on: 24 for the g- glyphs, 12 for the two small chips, 16 for the rest.
 */
function gridOf(name: string): number {
  if (name.startsWith('g-')) return 24
  if (name === 'sync-cards' || name === 'zoom-locked') return 12
  return 16
}

describe('icon table', () => {
  it.each(ICON_NAMES)('draws %s on its own grid, hidden from assistive technology', (name) => {
    const view = render(<Icon name={name} />)
    const svg = view.container.querySelector('svg')
    const grid = gridOf(name)
    expect(svg?.getAttribute('viewBox')).toBe(`0 0 ${String(grid)} ${String(grid)}`)
    expect(svg?.getAttribute('width')).toBe(String(grid))
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.childElementCount).toBeGreaterThan(0)
    const colors = [...view.container.querySelectorAll('[fill], [stroke]')]
      .flatMap(element => [element.getAttribute('fill'), element.getAttribute('stroke')])
      .filter(color => color !== null && color !== 'none' && color !== 'currentColor')
    if (!COLORED.has(name)) expect(colors).toEqual([])
  })

  it('takes a size and a label', () => {
    const view = render(<Icon name='general/close' size={12} label='Close' className='x' />)
    const svg = view.getByRole('img', { name: 'Close' })
    expect(svg.getAttribute('width')).toBe('12')
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(svg.getAttribute('class')).toBe('x')
    expect(svg.dataset.oaIcon).toBe('general/close')
  })
})
