// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { initialShortcutConfig } from '../../../client/shortcuts/src/persistence.ts'
import { maximizeCommand, MAXIMIZE_COMMAND, type MaximizeStage } from '../src/client/maximize-command.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { FocusTarget } from '../src/contract.ts'
import type { CardId, ComponentId } from '../src/types.ts'

/** The part of the stage the command reads, with the card in sight set by each test. */
function stageWith(maximized: string | undefined, focused: string | undefined) {
  const toggled: string[] = []
  const focusedTarget = focused === undefined ? undefined : { cardId: focused as CardId, componentId: 'tab' as ComponentId }
  const stage: MaximizeStage = {
    model: {
      maximized: new ValueSource<CardId | undefined>(maximized as CardId | undefined),
      focused: new ValueSource<FocusTarget | undefined>(focusedTarget),
    },
    toggleMaximize: (cardId: CardId) => { toggled.push(cardId) },
  }
  return { stage, toggled }
}

describe('⇧⌘↩ maximize command', () => {
  it.each(['macos', 'windows', 'linux'] as const)('passes DSH registration checks on %s', (platform) => {
    for (const runtime of ['desktop', 'web'] as const) {
      const registry = new ShortcutRegistry(runtime, platform, initialShortcutConfig())
      expect(() => registry.register(maximizeCommand(stageWith(undefined, undefined).stage, () => 'Maximize', () => 'none'))).not.toThrow()
    }
  })

  it('is ⇧⌘↩ on macOS and Windows, desktop and web alike, and has no default on Linux (owner 2026-12-18)', () => {
    const { defaults } = maximizeCommand(stageWith(undefined, undefined).stage, () => 'Maximize', () => 'none')
    const shiftPrimaryEnter = { code: 'Enter', modifiers: ['primary', 'shift'] }
    expect(defaults).toEqual({
      'desktop:macos': shiftPrimaryEnter, 'desktop:windows': shiftPrimaryEnter, 'web:macos': shiftPrimaryEnter, 'web:windows': shiftPrimaryEnter,
    })
  })

  it('toggles the maximized card first, then the focused one, and is blocked with neither', () => {
    const maximized = stageWith('card-a', 'card-b')
    const run = maximizeCommand(maximized.stage, () => 'Maximize', () => 'Select a tab first').resolve({} as never)
    if (run.status !== 'handled') throw new Error('expected handled')
    run.run()
    expect(maximized.toggled).toEqual(['card-a'])
    const focused = stageWith(undefined, 'card-b')
    const focusRun = maximizeCommand(focused.stage, () => 'Maximize', () => 'none').resolve({} as never)
    if (focusRun.status !== 'handled') throw new Error('expected handled')
    focusRun.run()
    expect(focused.toggled).toEqual(['card-b'])
    expect(maximizeCommand(stageWith(undefined, undefined).stage, () => 'Maximize', () => 'Select a tab first').resolve({} as never))
      .toEqual({ status: 'blocked', reason: 'Select a tab first' })
    expect(MAXIMIZE_COMMAND).toBe('canvas.maximize')
  })
})
