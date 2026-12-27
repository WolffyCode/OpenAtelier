// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LongOutline } from '../src/client/history/PromptNavigation.tsx'

afterEach(cleanup)

it('bounds a thousand prompts and lets the keyboard reach both ends', () => {
  const items = Array.from({ length: 1000 }, (_, turn) => ({
    turn, prompt: String(turn), response: '', anchor: { kind: 'loaded' as const, key: String(turn) },
  }))
  const go = vi.fn()
  const { container, getByRole } = render(<LongOutline items={items} active={999} go={go} label="Outline" />)
  const nav = getByRole('navigation')
  const rows = () => container.querySelectorAll('[data-prompt]')
  const tick = container.querySelectorAll('button')[12]!
  fireEvent.mouseEnter(tick)
  expect(rows().length).toBeGreaterThan(10)
  expect(rows().length).toBeLessThanOrEqual(18)
  const scroll = rows()[0]!.parentElement!.parentElement!.parentElement!
  fireEvent.scroll(scroll, { target: { scrollTop: 8327 } })
  expect(rows().length).toBeLessThanOrEqual(18)
  expect(container.querySelector('[data-prompt="300"]')).toBeTruthy()
  for (const [key, index] of [['End', 999], ['ArrowUp', 998], ['Home', 0], ['ArrowDown', 1], ['End', 999]] as const) {
    fireEvent.keyDown(nav, { key })
    expect(document.activeElement?.getAttribute('data-prompt')).toBe(String(index))
    expect(rows().length).toBeLessThanOrEqual(18)
  }
  expect(document.activeElement?.getAttribute('aria-current')).toBe('true')
  fireEvent.click(document.activeElement!)
  expect(go).toHaveBeenCalledWith(items.at(-1))
})
