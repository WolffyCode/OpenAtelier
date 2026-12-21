// @vitest-environment jsdom
// The color the canvas provides is written on the element the theme's tokens are on, as one variable and nothing else, the
// newest source winning (主人 12-21: the interface's accent is fixed).
import { expect, it } from 'vitest'
import { projectColorVar, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { CanvasTonePresenter, CANVAS_TONE_TOKEN } from '../src/client/canvas-tone.ts'
import type { CanvasToneSource } from '../src/contract.ts'

/** A source the test sets, as the canvas's shown color is. */
function colorSource(initial: ProjectColorName | undefined) {
  let color = initial
  const listeners = new Set<() => void>()
  const source: CanvasToneSource = {
    getSnapshot: () => color,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const set = (next: ProjectColorName | undefined) => {
    color = next
    for (const listener of listeners) listener()
  }
  return { source, set, listeners }
}

function written(element: HTMLElement): string {
  return element.style.getPropertyValue(CANVAS_TONE_TOKEN)
}

it('writes the default canvas color before any source, and the provided color once there is one', () => {
  const element = document.createElement('div')
  const presenter = new CanvasTonePresenter(element)
  expect(written(element)).toBe(projectColorVar('purple'))
  const shown = colorSource('teal')
  presenter.provide(shown.source)
  expect(written(element)).toBe(projectColorVar('teal'))
  shown.set('gold')
  expect(written(element)).toBe(projectColorVar('gold'))
  // No canvas shown: the default color.
  shown.set(undefined)
  expect(written(element)).toBe(projectColorVar('purple'))
})

it('writes only the canvas tone: buttons, checks and focus rings keep the theme\'s blue', () => {
  const element = document.createElement('div')
  const presenter = new CanvasTonePresenter(element)
  presenter.provide(colorSource('blue').source)
  expect([...element.style]).toEqual([CANVAS_TONE_TOKEN])
})

it('follows the newest source; an older one let go changes nothing, releasing the newest restores the default', () => {
  const element = document.createElement('div')
  const presenter = new CanvasTonePresenter(element)
  const older = colorSource('rose')
  const releaseOlder = presenter.provide(older.source)
  const newer = colorSource('green')
  const releaseNewer = presenter.provide(newer.source)
  expect(older.listeners.size).toBe(0)
  older.set('olive')
  expect(written(element)).toBe(projectColorVar('green'))
  releaseOlder()
  expect(written(element)).toBe(projectColorVar('green'))
  releaseNewer()
  expect(newer.listeners.size).toBe(0)
  expect(written(element)).toBe(projectColorVar('purple'))
})

it('takes the color off the element when disposed', () => {
  const element = document.createElement('div')
  const presenter = new CanvasTonePresenter(element)
  presenter.provide(colorSource('lake').source)
  presenter.dispose()
  expect(element.getAttribute('style') ?? '').toBe('')
})
