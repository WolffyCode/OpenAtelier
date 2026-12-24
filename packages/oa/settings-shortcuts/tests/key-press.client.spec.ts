import { expect, it } from 'vitest'
import { keycapsOf, matchesTyped, typedKeysOf } from '../src/client/key-press.ts'

it('reads a combination however it is typed, and a name as no combination', () => {
  expect(typedKeysOf('⇧⌘D')).toEqual({ modifiers: ['meta', 'shift'], key: 'd' })
  expect(typedKeysOf('cmd d')).toEqual({ modifiers: ['meta'], key: 'd' })
  expect(typedKeysOf('Ctrl+Shift+D')).toEqual({ modifiers: ['shift', 'control'], key: 'd' })
  expect(typedKeysOf('⇧⌘+')).toEqual({ modifiers: ['meta', 'shift'], key: '+' })
  expect(typedKeysOf('option')).toEqual({ modifiers: ['alt'], key: '' })
  expect(typedKeysOf('command palette')).toEqual({ modifiers: ['meta'], key: 'palette' })
  expect(typedKeysOf('adopt')).toBeUndefined()
})

it('matches the key as written on it or by its name, and one letter as that letter only', () => {
  const erase = { code: 'Backspace', modifiers: ['shift', 'meta'] as const }
  expect(matchesTyped(erase, '⌫', { modifiers: ['meta'], key: '⌫' })).toBe(true)
  expect(matchesTyped(erase, '⌫', { modifiers: ['meta'], key: 'back' })).toBe(true)
  expect(matchesTyped(erase, '⌫', { modifiers: ['meta'], key: 'b' })).toBe(false)
  expect(matchesTyped(erase, '⌫', { modifiers: ['alt'], key: '' })).toBe(false)
  expect(matchesTyped({ code: 'ArrowLeft', modifiers: ['meta'] }, '←', { modifiers: ['meta'], key: 'left' })).toBe(true)
})

it('drops the plus signs between Windows keys and keeps a plus that is a key', () => {
  expect(keycapsOf(['Ctrl', '+', 'Shift', '+', '+'], 'windows')).toEqual(['Ctrl', 'Shift', '+'])
  expect(keycapsOf(['⇧', '⌘', '+'], 'macos')).toEqual(['⇧', '⌘', '+'])
})
