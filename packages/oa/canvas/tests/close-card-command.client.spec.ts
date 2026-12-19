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

const COPY = { label: () => 'Close card', noFocus: () => 'Select a tab first', whileMaximized: () => 'Maximized; restore first' }

describe('⇧⌘W close card command', () => {
  it.each(['macos', 'windows', 'linux'] as const)('passes DSH registration checks and is bound on %s', (platform) => {
    for (const runtime of ['desktop', 'web'] as const) {
      const registry = new ShortcutRegistry(runtime, platform, initialShortcutConfig())
      expect(() => registry.register(closeCardCommand(stageWith(undefined, undefined).stage, COPY))).not.toThrow()
      const entry = registry.catalog.getSnapshot().find(candidate => candidate.id === CLOSE_CARD_COMMAND)
      const isBound = runtime === 'desktop' || platform !== 'linux'
      expect(entry?.binding === null).toBe(!isBound)
    }
  })

  it('closes the focused card, is blocked with none, and closes no card while one is maximized (卡片实现规格 7)', () => {
    const focused = stageWith(undefined, 'card-b')
    const focusRun = closeCardCommand(focused.stage, COPY).resolve({} as never)
    if (focusRun.status !== 'handled') throw new Error('expected handled')
    focusRun.run()
    expect(focused.closed).toEqual(['card-b'])
    expect(closeCardCommand(stageWith(undefined, undefined).stage, COPY).resolve({} as never))
      .toEqual({ status: 'blocked', reason: 'Select a tab first' })
    // Maximized is the whole window: neither ⇧⌘W nor the search panel's command closes the card until it is restored.
    const maximized = stageWith('card-a', 'card-a')
    expect(closeCardCommand(maximized.stage, COPY).resolve({} as never)).toEqual({ status: 'blocked', reason: 'Maximized; restore first' })
    expect(maximized.closed).toEqual([])
  })
})
