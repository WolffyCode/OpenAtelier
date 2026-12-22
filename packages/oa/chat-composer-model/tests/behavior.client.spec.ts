import { hintOf } from '../src/behavior.ts'
import { describe, expect, it } from 'vitest'
import { composerLayout, type Chosen } from '../src/index.ts'

const item = { id: 'item', label: 'Item' }
const selected: Chosen = {
  cli: { ...item, isDisabled: false }, model: item, strengths: [item], level: 0, mode: null,
  supplier: { ...item, kind: 'custom', isOfficial: false }, isModelLoading: false,
}

describe('composer width', () => {
  it.each([
    [600, 'showAdvancedName'], [545, 'showCliName'], [460, 'showModeName'], [405, 'showSupplier'],
  ] as const)('collapses %i inclusively', (limit, key) => {
    expect(composerLayout(limit + 0.1, selected)[key]).toBe(true)
    expect(composerLayout(limit, selected)[key]).toBe(false)
    expect(composerLayout(limit - 1, selected)[key]).toBe(false)
  })
  it('switches to one column strictly below 626 and only shortens model names', () => {
    expect(composerLayout(626, selected).isSingle).toBe(false)
    expect(composerLayout(625, selected).isSingle).toBe(true)
    expect(composerLayout(260, selected).strength).toBe('hidden')
    expect(composerLayout(261, selected).strength).toBe('bars')
    expect(composerLayout(351, selected).strength).toBe('full')
    // The mark of planning takes its room from the names.
    expect(composerLayout(290, selected, true)).toMatchObject({ isCompact: true, strength: 'hidden' })
    expect(composerLayout(291, selected, true)).toMatchObject({ isCompact: false, strength: 'bars' })
    expect(composerLayout(350, selected).strength).toBe('bars')
    expect(composerLayout(700, { ...selected, strengths: [] }).strength).toBe('hidden')
    for (const kind of ['warning', 'missing'] as const) {
      const chosen = { ...selected, supplier: { ...item, kind, isOfficial: false } }
      expect(composerLayout(290, chosen)).toMatchObject({ showSupplier: true, ellipsis: 'model' })
    }
  })
})

it('describes the DSH bindings without handling editor events', () => {
  expect(hintOf('running', 'ready').parts.map(part => [part.key, part.action])).toEqual([
    [{ key: 'Enter' }, 'steer'], [{ key: 'Enter', ctrl: true }, 'queue'], [{ key: 'Escape' }, 'stop'],
  ])
  expect(hintOf('awaiting', 'ready').parts.map(part => part.action)).toEqual(['approve', 'reject', 'explain'])
  expect(hintOf('idle', 'ready').parts).toEqual([])
  expect(hintOf('draft', 'none').parts[0]?.key).toBeNull()
  expect(hintOf('draft', 'loading').parts[0]?.action).toBe('cliLoading')
})
