// @vitest-environment jsdom
/** The one icon table (G4, S8): every icon draws on its own grid, says what it is only when asked, and draws in currentColor. */
import { FISH_LOGO_PATH, FISH_LOGO_VIEWBOX } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CliMark, Icon, ICON_NAMES } from '../src/client/icons.tsx'

/** The expui icons S8 shows in their own colors. */
const COLORED = new Set([
  'status/warning', 'status/error', 'status/info', 'status/success', 'nodes/folder',
  'fileTypes/typeScript', 'fileTypes/markdown', 'github/comment', 'oi/database/disconnect', 'nodes/plugin', 'cli/claude', 'cli/claude-quiet',
])

/**
 * @param name - an icon of the table.
 * @returns the grid it is drawn on: 24 for the g- glyphs, v1's icons and the marks of others, 12 for the two small chips, 16 for the rest.
 */
function gridOf(name: string): number {
  if (name.startsWith('g-') || name.startsWith('lucide/') || name.startsWith('cli/') || name.startsWith('brand/') || name === 'folder-switch') return 24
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

  it.each([[14, 1.25], [16, 1.25], [20, 1.5], [24, 1.5]])('keeps v1 lucide icons at their screen line width when drawn %i px', (size, screenPixels) => {
    const view = render(<Icon name='lucide/folder' size={size} />)
    const strokeWidth = Number(view.container.querySelector('svg')?.getAttribute('stroke-width'))
    expect(strokeWidth * size / 24).toBeCloseTo(screenPixels, 6)
  })

  it('draws the CLI marks at their own stroke, Claude in its brand color', () => {
    const claude = render(<Icon name='cli/claude' size={15} />).container.querySelector('svg')
    expect([claude?.getAttribute('stroke'), claude?.getAttribute('stroke-width')]).toEqual(['#d97757', '2.6'])
    const codex = render(<Icon name='cli/codex' size={15} />).container.querySelector('svg')
    expect([codex?.getAttribute('stroke'), codex?.getAttribute('stroke-width')]).toEqual(['currentColor', '2'])
  })

  it('draws a CLI by its catalog icon, thinner among the steps of a conversation, and a bot for one it does not know', () => {
    const nameOf = (cliId: string | undefined, isQuiet: boolean) => render(<CliMark cliId={cliId} size={14} isQuiet={isQuiet} />)
      .container.querySelector('svg')?.getAttribute('data-oa-icon')
    expect(['claude', 'codex', 'deepseek', 'other', undefined].map(cliId => [nameOf(cliId, false), nameOf(cliId, true)])).toEqual([
      ['cli/claude', 'cli/claude-quiet'], ['cli/codex', 'cli/codex-quiet'], ['cli/deepseek', 'cli/deepseek'],
      ['lucide/bot', 'lucide/bot'], ['lucide/bot', 'lucide/bot'],
    ])
  })

  it('draws DeepSeek as the whale DSH has, inside the icon\'s square', () => {
    const whale = render(<Icon name='cli/deepseek' size={16} />).container.querySelector('svg')
    const path = whale?.querySelector('path')
    expect([whale?.getAttribute('fill'), path?.getAttribute('d')]).toEqual(['currentColor', FISH_LOGO_PATH])
    const [top = 0, scale = 0] = (path?.getAttribute('transform') ?? '').match(/[\d.]+/gu)?.slice(1).map(Number) ?? []
    expect(FISH_LOGO_VIEWBOX.width * scale).toBeCloseTo(24, 6)
    expect(top * 2 + FISH_LOGO_VIEWBOX.height * scale).toBeCloseTo(24, 6)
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
