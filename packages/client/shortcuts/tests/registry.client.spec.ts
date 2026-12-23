import { describe, expect, it, vi } from 'vitest'
import { bindingKey, initialShortcutConfig, normalizeBinding, presentBinding } from '../src/protocol.ts'
import type { ShortcutCommandId } from '../src/protocol.ts'
import { ShortcutRegistry } from '../src/client/registry.ts'
import { isWebBindingAllowed } from '../src/binding.ts'

it.each(['macos', 'windows'] as const)('admits the existing single-modifier Web keys on %s', (platform) => {
  const primary = platform === 'macos' ? 'meta' : 'control'
  for (const code of ['Comma', 'Backslash']) {
    expect(isWebBindingAllowed({ code, modifiers: [primary] }, platform)).toBe(true)
    expect(isWebBindingAllowed({ code, modifiers: ['alt'] }, platform)).toBe(false)
  }
  expect(isWebBindingAllowed({ code: 'Backquote', modifiers: ['control'] }, platform)).toBe(true)
})
import type { ShortcutCommand, ShortcutGesture } from '../src/client/types.ts'

const context = { region: 'page', modal: null, target: null } as const
it('admits modified Web combinations and refuses two-key chords', () => {
  expect(isWebBindingAllowed({ code: 'KeyB', modifiers: ['control', 'alt', 'shift'] }, 'windows')).toBe(true)
  expect(isWebBindingAllowed({ code: 'KeyB', secondCode: 'KeyJ', modifiers: [] }, 'macos')).toBe(false)
})

it('leaves Linux terminal control-W and control-R with the terminal while dispatching other bindings', () => {
  for (const [code, modifiers, status] of [
    ['KeyW', ['control'], 'pass'], ['KeyR', ['control'], 'pass'], ['KeyB', ['control'], 'handled'],
    ['KeyB', ['alt'], 'handled'],
    ['KeyB', ['control', 'alt'], 'handled'], ['KeyB', ['control', 'shift'], 'handled'],
  ] as const) {
    const registry = new ShortcutRegistry('desktop', 'linux')
    const run = vi.fn(), consume = vi.fn()
    registry.register(command({ defaults: { 'desktop:linux': { code, modifiers } }, regions: ['terminal'],
      resolve: () => ({ status: 'handled', run }) }))
    expect(registry.dispatch({ ...gesture, code, control: modifiers.some(value => value === 'control'),
      meta: false, alt: modifiers.some(value => value === 'alt'),
      shift: modifiers.some(value => value === 'shift') }, { ...context, region: 'terminal' }, consume).status).toBe(status)
    expect(run).toHaveBeenCalledTimes(status === 'handled' ? 1 : 0)
    expect(consume).toHaveBeenCalledTimes(status === 'handled' ? 1 : 0)
  }
})

it('dispatches a Windows Web terminal binding with Control, Meta, and Shift', () => {
  const registry = new ShortcutRegistry('web', 'windows')
  const run = vi.fn(), consume = vi.fn()
  registry.register(command({ defaults: { 'web:windows': { code: 'KeyB', modifiers: ['control', 'meta', 'shift'] } },
    regions: ['terminal'], resolve: () => ({ status: 'handled', run }) }))
  expect(registry.dispatch({ ...gesture, control: true, shift: true }, { ...context, region: 'terminal' }, consume).status).toBe('handled')
  expect(run).toHaveBeenCalledOnce()
  expect(consume).toHaveBeenCalledOnce()
})

it.each(['pass', 'blocked'] as const)('does not execute a menu command whose owner returns %s', (status) => {
  const registry = new ShortcutRegistry('desktop', 'macos')
  const resolution = status === 'pass' ? { status } : { status, reason: 'unavailable' }
  const resolve = vi.fn<ShortcutCommand['resolve']>(() => resolution)
  registry.register(command({ resolve }))
  expect(registry.run('test.toggle' as ShortcutCommandId, context)).toEqual(resolution)
  expect(resolve).toHaveBeenCalledWith({ ...context, source: 'menu' })
})

it('runs a command by id and says it ran, and passes on unknown ids and commands outside their modals', () => {
  const registry = new ShortcutRegistry('desktop', 'macos')
  const run = vi.fn()
  registry.register(command({ resolve: () => ({ status: 'handled', run }) }))
  expect(registry.run('test.toggle' as ShortcutCommandId, context)).toEqual({ status: 'handled' })
  expect(run).toHaveBeenCalledOnce()
  expect(registry.run('test.missing' as ShortcutCommandId, context)).toEqual({ status: 'pass' })
  expect(registry.run('test.toggle' as ShortcutCommandId, { ...context, modal: 'settings' })).toEqual({ status: 'pass' })
  expect(run).toHaveBeenCalledOnce()
})

it('carries a command\'s icon into its catalog row, and none when it was registered without one', () => {
  const registry = new ShortcutRegistry('desktop', 'macos')
  registry.register(command({ icon: 'general/add' }))
  registry.register(command({ id: 'test.plain' as ShortcutCommandId, defaults: {} }))
  const rows = registry.catalog.getSnapshot()
  expect(rows.find(row => row.id === 'test.toggle')?.icon).toBe('general/add')
  expect(rows.find(row => row.id === 'test.plain')).not.toHaveProperty('icon')
})
it.each(['desktop', 'web'] as const)('gives an open dialog its own keys before any command on %s, and leaves it alone otherwise', (runtime) => {
  const registry = new ShortcutRegistry(runtime, 'macos')
  const runCommand = vi.fn(), runKey = vi.fn(), consume = vi.fn()
  registry.register(command({ defaults: { 'desktop:macos': { code: 'KeyB', modifiers: ['primary'] }, 'web:macos': { code: 'KeyB', modifiers: ['primary', 'alt'] } },
    resolve: () => ({ status: 'handled', run: runCommand }) }))
  const pressed = { ...gesture, alt: runtime === 'web' }
  const inDialog = { ...context, modal: 'dialog' }
  const takes = vi.fn((): (() => void) | undefined => runKey)
  const release = registry.registerModalKeys('dialog', takes)
  expect(() => registry.registerModalKeys('dialog', takes)).toThrow('Duplicate modal keys: dialog')
  expect(registry.dispatch(pressed, inDialog, consume)).toEqual({ status: 'modal' })
  expect([runKey.mock.calls.length, runCommand.mock.calls.length, consume.mock.calls.length]).toEqual([1, 0, 1])
  // A press the dialog leaves runs no command that does not name the dialog.
  takes.mockReturnValue(undefined)
  expect(registry.dispatch(pressed, inDialog, consume)).toMatchObject({ status: 'blocked', reason: 'modal' })
  expect(runCommand).not.toHaveBeenCalled()
  expect(registry.dispatch(pressed, context, consume).status).toBe('handled')
  release()
  takes.mockReturnValue(runKey)
  registry.dispatch(pressed, inDialog, consume)
  expect(runKey).toHaveBeenCalledOnce()
})
const gesture: ShortcutGesture = { code: 'KeyB', control: false, alt: false, shift: false, meta: true,
  repeat: false, composing: false, defaultPrevented: false }
function command(overrides: Partial<ShortcutCommand> = {}): ShortcutCommand {
  return { id: 'test.toggle' as ShortcutCommandId, label: () => 'Toggle', aliases: ['toggle'],
    defaults: {
      'desktop:macos': { code: 'KeyB', modifiers: ['primary'] },
      'desktop:windows': { code: 'KeyB', modifiers: ['primary'] },
      'desktop:linux': { code: 'KeyB', modifiers: ['primary'] },
    }, regions: ['page', 'editable'], modals: [],
    resolve: () => ({ status: 'handled', run: () => {} }), ...overrides }
}

describe('physical key registry', () => {
  it('normalizes primary/control together on Windows and presents platform-specific keys', () => {
    const binding = { code: 'KeyB', modifiers: ['primary', 'control', 'shift'] as const }
    expect(bindingKey(normalizeBinding(binding, 'windows'))).toBe('control+shift+KeyB')
    expect(presentBinding(normalizeBinding(binding, 'macos'), 'macos')).toEqual({ keys: ['⌃', '⇧', '⌘', 'B'], aria: 'Control+Shift+Meta+B' })
    expect(presentBinding(normalizeBinding({ code: 'Slash', modifiers: ['primary'] }, 'windows'), 'windows'))
      .toEqual({ keys: ['Ctrl', '+', '/'], aria: 'Control+/' })
    expect(presentBinding(null, 'linux')).toEqual({ keys: [], aria: undefined })
    expect(() => normalizeBinding({ code: 'Unidentified', modifiers: [] }, 'macos')).toThrow('Unsupported')
  })

  it('rejects duplicate ids, cross-platform default conflicts, and unverified Web combinations atomically', () => {
    const registry = new ShortcutRegistry('desktop', 'macos')
    const off = registry.register(command())
    expect(() => registry.register(command())).toThrow('Duplicate')
    expect(() => registry.register(command({ id: 'other.toggle' as ShortcutCommandId,
      defaults: {
        'desktop:macos': { code: 'KeyB', modifiers: ['control'] },
        'desktop:windows': { code: 'KeyB', modifiers: ['control'] },
        'desktop:linux': { code: 'KeyB', modifiers: ['control'] },
      } }))).toThrow('windows')
    expect(() => registry.register(command({ id: 'web.new' as ShortcutCommandId,
      defaults: {
        'web:macos': { code: 'KeyN', modifiers: ['primary'] },
        'web:windows': { code: 'KeyN', modifiers: ['primary'] },
        'web:linux': { code: 'KeyN', modifiers: ['primary'] },
      } }))).toThrow('Unsupported Web')
    expect(() => registry.register(command({ id: 'system.copy' as ShortcutCommandId,
      defaults: {
        'desktop:macos': { code: 'KeyC', modifiers: ['primary'] },
        'desktop:windows': { code: 'KeyC', modifiers: ['primary'] },
        'desktop:linux': { code: 'KeyC', modifiers: ['primary'] },
      } }))).toThrow('Reserved')
    expect(registry.catalog.getSnapshot()).toHaveLength(1)
    const changed = vi.fn()
    registry.catalog.subscribe(changed)
    off(); off()
    expect(changed).toHaveBeenCalledOnce()
    expect(registry.catalog.getSnapshot()).toEqual([])
    expect(registry.dispatch(gesture, context, vi.fn())).toEqual({ status: 'pass' })
  })

  it('consumes before executing, ignores repeats, and matches every modifier exactly', () => {
    const registry = new ShortcutRegistry('desktop', 'macos')
    const consumed = vi.fn()
    const run = vi.fn(() => { expect(consumed).toHaveBeenCalled() })
    registry.register(command({ resolve: () => ({ status: 'handled', run }) }))
    expect(registry.dispatch(gesture, context, consumed).status).toBe('handled')
    expect(registry.dispatch({ ...gesture, repeat: true }, context, consumed).status).toBe('handled')
    expect(run).toHaveBeenCalledOnce()
    expect(consumed).toHaveBeenCalledTimes(2)
    const passed = [{ shift: true }, { alt: true }, { control: true }, { meta: false }, { composing: true }, { defaultPrevented: true }]
    for (const extra of passed) {
      expect(registry.dispatch({ ...gesture, ...extra }, context, consumed).status).toBe('pass')
    }
    expect(consumed).toHaveBeenCalledTimes(2)
  })

  it('prioritizes desktop bindings in terminals and modals while retaining owner refusal reasons', () => {
    const registry = new ShortcutRegistry('desktop', 'macos')
    const consumed = vi.fn()
    const resolve = vi.fn<ShortcutCommand['resolve']>(() => ({ status: 'blocked', reason: 'No target' }))
    registry.register(command({ resolve }))
    expect(registry.dispatch(gesture, { ...context, modal: 'settings' }, consumed)).toMatchObject({ status: 'blocked', reason: 'No target' })
    expect(resolve).toHaveBeenCalledOnce()
    expect(registry.dispatch(gesture, { region: 'terminal', modal: null, target: null }, consumed).status).toBe('blocked')
    expect(registry.dispatch(gesture, context, consumed)).toMatchObject({ status: 'blocked', reason: 'No target' })
    resolve.mockReturnValue({ status: 'pass' })
    expect(registry.dispatch(gesture, context, consumed).status).toBe('pass')
    expect(consumed).toHaveBeenCalledTimes(3)
  })

  it('publishes stable effective rows with Windows Web three-key defaults', () => {
    const registry = new ShortcutRegistry('web', 'windows')
    let label = 'Settings'
    registry.register(command({ label: () => label, defaults: { 'web:windows': { code: 'KeyB', modifiers: ['primary', 'alt'] } } }))
    const first = registry.catalog.getSnapshot()
    expect(registry.catalog.getSnapshot()).toBe(first)
    expect(first[0]?.keys).toEqual(['Ctrl', '+', 'Alt', '+', 'B'])
    label = '设置'
    registry.refreshLabels()
    expect(registry.catalog.getSnapshot()[0]?.label).toBe('设置')
    expect(registry.dispatch({ ...gesture, control: true, meta: false }, context, vi.fn()).status).toBe('pass')
  })
})

it.each(['Space', 'Escape', 'Backspace', 'ArrowUp'])('uses standard ARIA names for %s', (code) => {
  expect(presentBinding(normalizeBinding({ code, modifiers: [] }, 'windows'), 'windows').aria).toBe(code)
})

it('writes Backspace as ⌫ on macOS keycaps and by name elsewhere, reading it out as Backspace', () => {
  const binding = { code: 'Backspace', modifiers: ['alt', 'shift', 'primary'] } as const
  expect(presentBinding(normalizeBinding(binding, 'macos'), 'macos')).toEqual({ keys: ['⌥', '⇧', '⌘', '⌫'], aria: 'Alt+Shift+Meta+Backspace' })
  expect(presentBinding(normalizeBinding(binding, 'windows'), 'windows').keys).toEqual(['Ctrl', '+', 'Alt', '+', 'Shift', '+', 'Backspace'])
})


it('writes Delete as ⌦ on macOS keycaps and by name elsewhere, reading it out as Delete', () => {
  const binding = { code: 'Delete', modifiers: ['alt', 'shift', 'primary'] } as const
  expect(presentBinding(normalizeBinding(binding, 'macos'), 'macos')).toEqual({ keys: ['⌥', '⇧', '⌘', '⌦'], aria: 'Alt+Shift+Meta+Delete' })
  expect(presentBinding(normalizeBinding(binding, 'windows'), 'windows').keys).toEqual(['Ctrl', '+', 'Alt', '+', 'Shift', '+', 'Delete'])
})

it('writes Enter as ↩ on macOS keycaps and by name elsewhere, reading it out as Enter', () => {
  const binding = { code: 'Enter', modifiers: ['alt', 'primary'] } as const
  expect(presentBinding(normalizeBinding(binding, 'macos'), 'macos')).toEqual({ keys: ['⌥', '⌘', '↩'], aria: 'Alt+Meta+Enter' })
  expect(presentBinding(normalizeBinding(binding, 'windows'), 'windows').keys).toEqual(['Ctrl', '+', 'Alt', '+', 'Enter'])
})

it('writes Shift and = as ⇧ and +, as a shifted = types +, and reads it out as Plus; = alone stays =', () => {
  const plus = { code: 'Equal', modifiers: ['shift', 'primary'] } as const
  expect(presentBinding(normalizeBinding(plus, 'macos'), 'macos')).toEqual({ keys: ['⇧', '⌘', '+'], aria: 'Shift+Meta+Plus' })
  expect(presentBinding(normalizeBinding({ code: 'Equal', modifiers: ['primary'] }, 'macos'), 'macos').keys).toEqual(['⌘', '='])
})

it('writes the minus key as a minus sign and reads it out as the hyphen it types', () => {
  const minus = { code: 'Minus', modifiers: ['shift', 'primary'] } as const
  expect(presentBinding(normalizeBinding(minus, 'macos'), 'macos')).toEqual({ keys: ['⇧', '⌘', '−'], aria: 'Shift+Meta+-' })
})

it('takes the keypad + and − as keys of their own, written as + and −', () => {
  const add = normalizeBinding({ code: 'NumpadAdd', modifiers: ['shift', 'primary'] }, 'macos')
  const subtract = normalizeBinding({ code: 'NumpadSubtract', modifiers: ['shift', 'primary'] }, 'macos')
  expect(presentBinding(add, 'macos')).toEqual({ keys: ['⇧', '⌘', '+'], aria: 'Shift+Meta+Plus' })
  expect(presentBinding(subtract, 'macos')).toEqual({ keys: ['⇧', '⌘', '−'], aria: 'Shift+Meta+-' })
  expect(bindingKey(add)).not.toBe(bindingKey(normalizeBinding({ code: 'Equal', modifiers: ['shift', 'primary'] }, 'macos')))
})

it('writes a key named by a word in the reader\'s language, still reading it out by its standard name', () => {
  const space = normalizeBinding({ code: 'Space', modifiers: ['shift', 'primary'] }, 'macos')
  expect(presentBinding(space, 'macos', { Space: '空格' })).toEqual({ keys: ['⇧', '⌘', '空格'], aria: 'Shift+Meta+Space' })
  expect(presentBinding(space, 'macos').keys).toEqual(['⇧', '⌘', 'Space'])
})

it('shows the catalog\'s keycaps in the language its key names give, read again at each refresh', () => {
  let names: Record<string, string> = { Space: 'Space' }
  const registry = new ShortcutRegistry('desktop', 'macos', undefined, () => names)
  registry.register(command({ defaults: { 'desktop:macos': { code: 'Space', modifiers: ['shift', 'primary'] } } }))
  expect(registry.catalog.getSnapshot()[0]?.keys).toEqual(['⇧', '⌘', 'Space'])
  names = { Space: '空格' }
  registry.refreshLabels()
  expect(registry.catalog.getSnapshot()[0]?.keys).toEqual(['⇧', '⌘', '空格'])
})

it('keeps commands disabled during startup and publishes config/catalog together before dispatch changes', () => {
  const config = initialShortcutConfig()
  const registry = new ShortcutRegistry('desktop', 'macos', config)
  const run = vi.fn()
  registry.register(command({ resolve: () => ({ status: 'handled', run }) }))
  expect(registry.dispatch(gesture, context, vi.fn()).status).toBe('pass')
  const snapshot = { ...config, status: 'ready' as const, document: { schemaVersion: 1 as const,
    profiles: { 'desktop:macos': { 'test.toggle': { code: 'KeyJ', modifiers: ['primary'] as const } } } } }
  registry.catalog.subscribe(() => {
    expect(registry.config.getSnapshot()).toBe(snapshot)
    expect(registry.catalog.getSnapshot()[0]?.keys).toEqual(['⌘', 'J'])
  })
  registry.configure(snapshot)
  expect(registry.dispatch(gesture, context, vi.fn()).status).toBe('pass')
  expect(registry.dispatch({ ...gesture, code: 'KeyJ' }, context, vi.fn()).status).toBe('handled')
  expect(run).toHaveBeenCalledOnce()
})

it('blocks conflicting dormant overrides when their plugins return, then releases every row on unload', () => {
  const registry = new ShortcutRegistry('desktop', 'macos')
  registry.configure({ ...initialShortcutConfig(), status: 'ready', document: { schemaVersion: 1,
    profiles: { 'desktop:macos': { 'test.toggle': { code: 'KeyJ', modifiers: ['primary'] }, 'other.toggle': { code: 'KeyJ', modifiers: ['primary'] } } } } })
  const run = vi.fn()
  const off = registry.register(command({ resolve: () => ({ status: 'handled', run }) }))
  expect(registry.dispatch({ ...gesture, code: 'KeyJ' }, context, vi.fn()).status).toBe('handled')
  const other = registry.register(command({ id: 'other.toggle' as ShortcutCommandId, defaults: {}, resolve: () => ({ status: 'handled', run }) }))
  const consumed = vi.fn()
  expect(registry.dispatch({ ...gesture, code: 'KeyJ' }, context, consumed).status).toBe('blocked')
  expect(consumed).toHaveBeenCalledOnce()
  expect(run).toHaveBeenCalledOnce()
  other(); off()
  expect(registry.catalog.getSnapshot()).toEqual([])
  expect(registry.dispatch({ ...gesture, code: 'KeyJ' }, context, vi.fn()).status).toBe('pass')
})

it.each(['macos', 'windows'] as const)('keeps %s priority identical before saving, after saving the same default, and after resetting', (platform) => {
  const registry = new ShortcutRegistry('desktop', platform)
  const run = vi.fn()
  registry.register(command({ regions: ['page'], modals: [], resolve: () => ({ status: 'handled', run }) }))
  for (const [index, modified] of [false, true, false].entries()) {
    registry.configure({ ...registry.config.getSnapshot(), revision: `revision-${index}` as never,
      document: { schemaVersion: 2, profiles: modified ? {
        [`desktop:${platform}`]: { 'test.toggle': { code: 'KeyB', modifiers: ['primary'] } },
      } : {} } })
    expect(registry.catalog.getSnapshot()[0]?.modified).toBe(modified)
    const input = { ...gesture, meta: platform === 'macos', control: platform === 'windows' }
    for (const region of ['page', 'editable', 'terminal'] as const) {
      for (const modal of [null, 'settings']) {
        expect(registry.dispatch(input, { region, modal, target: null }, vi.fn()).status).toBe('handled')
      }
    }
  }
  expect(run).toHaveBeenCalledTimes(18)
})
