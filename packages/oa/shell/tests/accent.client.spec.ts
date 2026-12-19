// @vitest-environment jsdom
// The accent follows the color the canvas provides: written on the element the theme's tokens are on, four variables
// and nothing else, the newest source winning (主人 12-19).
import { expect, it } from 'vitest'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { ACCENT_TOKENS, AccentPresenter, accentPropertiesOf } from '../src/client/accent.ts'
import type { AccentColorSource } from '../src/contract.ts'

/** A source the test sets, as the canvas's shown color is. */
function colorSource(initial: ProjectColorName | undefined) {
  let color = initial
  const listeners = new Set<() => void>()
  const source: AccentColorSource = {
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

function written(element: HTMLElement): Record<string, string> {
  return Object.fromEntries(Object.values(ACCENT_TOKENS).map(token => [token, element.style.getPropertyValue(token)]))
}

it('writes the default canvas color\'s family before any source, and the provided color\'s once there is one', () => {
  const element = document.createElement('div')
  const presenter = new AccentPresenter(element)
  expect(written(element)).toEqual(accentPropertiesOf('purple'))
  const shown = colorSource('teal')
  presenter.provide(shown.source)
  expect(written(element)).toEqual(accentPropertiesOf('teal'))
  shown.set('gold')
  expect(written(element)).toEqual(accentPropertiesOf('gold'))
  // No canvas shown: the default color's family.
  shown.set(undefined)
  expect(written(element)).toEqual(accentPropertiesOf('purple'))
})

it('writes only the four variables of the family', () => {
  const element = document.createElement('div')
  const presenter = new AccentPresenter(element)
  presenter.provide(colorSource('blue').source)
  expect([...element.style].sort()).toEqual(Object.values(ACCENT_TOKENS).sort())
})

it('follows the newest source; an older one let go changes nothing, releasing the newest restores the default', () => {
  const element = document.createElement('div')
  const presenter = new AccentPresenter(element)
  const older = colorSource('rose')
  const releaseOlder = presenter.provide(older.source)
  const newer = colorSource('green')
  const releaseNewer = presenter.provide(newer.source)
  expect(older.listeners.size).toBe(0)
  older.set('olive')
  expect(written(element)).toEqual(accentPropertiesOf('green'))
  releaseOlder()
  expect(written(element)).toEqual(accentPropertiesOf('green'))
  releaseNewer()
  expect(newer.listeners.size).toBe(0)
  expect(written(element)).toEqual(accentPropertiesOf('purple'))
})

it('takes the family off the element when disposed', () => {
  const element = document.createElement('div')
  const presenter = new AccentPresenter(element)
  presenter.provide(colorSource('lake').source)
  presenter.dispose()
  expect(element.getAttribute('style') ?? '').toBe('')
})
