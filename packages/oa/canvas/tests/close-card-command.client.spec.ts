// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { initialShortcutConfig } from '../../../client/shortcuts/src/persistence.ts'
import { closeCardCommand, CLOSE_CARD_COMMAND } from '../src/client/close-card-command.ts'
import type { StageController } from '../src/client/stage.ts'
import type { CardId } from '../src/types.ts'

/** The part of the stage the command reads, with the card in sight set by each test. */
function stageWith(maximized: string | undefined, focused: string | undefined) {
  const closed: string[] = []
  const stage = {
    model: {
      maximized: { getSnapshot: () => maximized },
      focused: { getSnapshot: () => focused === undefined ? undefined : { cardId: focused, componentId: 'tab' } },
    },
    closeCard: (cardId: CardId) => { closed.push(cardId) },
  }
  return { stage: stage as unknown as StageController, closed }
}

describe('⇧⌘W close card command', () => {
  it.each(['macos', 'windows', 'linux'] as const)('passes DSH registration checks and is bound on %s', (platform) => {
    for (const runtime of ['desktop', 'web'] as const) {
      const registry = new ShortcutRegistry(runtime, platform, initialShortcutConfig())
      expect(() => registry.register(closeCardCommand(stageWith(undefined, undefined).stage, () => 'Close card', () => 'none'))).not.toThrow()
      const entry = registry.catalog.getSnapshot().find(candidate => candidate.id === CLOSE_CARD_COMMAND)
      const isBound = runtime === 'desktop' || platform !== 'linux'
      expect(entry?.binding === null).toBe(!isBound)
    }
  })

  it('closes the maximized card first, then the focused one, and is blocked with neither', () => {
    const maximized = stageWith('card-a', 'card-b')
    const run = closeCardCommand(maximized.stage, () => 'Close card', () => 'Select a tab first').resolve({} as never)
    if (run.status !== 'handled') throw new Error('expected handled')
    run.run()
    expect(maximized.closed).toEqual(['card-a'])
    const focused = stageWith(undefined, 'card-b')
    const focusRun = closeCardCommand(focused.stage, () => 'Close card', () => 'none').resolve({} as never)
    if (focusRun.status !== 'handled') throw new Error('expected handled')
    focusRun.run()
    expect(focused.closed).toEqual(['card-b'])
    expect(closeCardCommand(stageWith(undefined, undefined).stage, () => 'Close card', () => 'Select a tab first').resolve({} as never))
      .toEqual({ status: 'blocked', reason: 'Select a tab first' })
  })
})
