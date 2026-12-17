// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { initialShortcutConfig } from '../../../client/shortcuts/src/persistence.ts'
import { closeCardCommand, CLOSE_CARD_COMMAND, type CloseCardStage } from '../src/client/close-card-command.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { FocusTarget } from '../src/contract.ts'
import type { CardId, ComponentId } from '../src/types.ts'

/** The part of the stage the command reads, with the card in sight set by each test. */
function stageWith(maximized: string | undefined, focused: string | undefined) {
  const closed: string[] = []
  const focusedTarget = focused === undefined ? undefined : { cardId: focused as CardId, componentId: 'tab' as ComponentId }
  const stage: CloseCardStage = {
    model: {
      maximized: new ValueSource<CardId | undefined>(maximized as CardId | undefined),
      focused: new ValueSource<FocusTarget | undefined>(focusedTarget),
    },
    closeCard: (cardId: CardId) => { closed.push(cardId) },
  }
  return { stage, closed }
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
