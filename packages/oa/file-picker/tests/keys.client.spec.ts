import { normalizeBinding, presentBinding, type ShortcutBinding, type ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/protocol'
/** The keys of an open picker: which press does what, and which stay with a text field. */
import type { ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { expect, it, vi } from 'vitest'
import { capsOf, pickerKeyFor, type DialogControls } from '../src/client/keys.ts'

const pressed = (code: string, held: Partial<ShortcutGesture> = {}): ShortcutGesture =>
  ({ code, alt: false, control: false, meta: true, shift: false, ...held }) as ShortcutGesture
const content = { region: 'other' } as never
const field = { region: 'editable' } as never

function shortcuts(platform: ShortcutPlatform) {
  return { platform, describeBinding: (key: ShortcutBinding | null) => {
    const binding = key && normalizeBinding(key, platform)
    return { binding, keys: presentBinding(binding, platform).keys, issue: null, conflicts: [] }
  } }
}

it('goes home, makes a folder and searches from anywhere in the dialog', () => {
  const picker = { goTo: vi.fn(), startPath: vi.fn() }
  const controls = { focusSearch: vi.fn(), newFolder: vi.fn(), openMenu: vi.fn() } satisfies DialogControls
  const press = (gesture: ShortcutGesture, context = content) => {
    pickerKeyFor(gesture, context, 'macos')?.(picker as never, controls)
  }
  press(pressed('KeyD', { shift: true }), field)
  expect(picker.goTo).toHaveBeenCalledExactlyOnceWith('desktop')
  press(pressed('KeyN', { alt: true }))
  expect(controls.newFolder).toHaveBeenCalledOnce()
  press(pressed('KeyG', { shift: true }))
  expect([picker.startPath.mock.calls.length, controls.focusSearch.mock.calls.length]).toEqual([1, 1])
  press(pressed('F10', { meta: false, shift: true }))
  expect(controls.openMenu).toHaveBeenCalledOnce()
})

it('leaves the keys that edit text to a text field', () => {
  for (const code of ['KeyC', 'KeyX', 'KeyV', 'KeyD', 'Backspace', 'ArrowUp']) {
    expect([code, pickerKeyFor(pressed(code), field, 'macos')]).toEqual([code, undefined])
    expect(pickerKeyFor(pressed(code), content, 'macos')).toBeTypeOf('function')
  }
})

it('takes no plain N, which a browser keeps, and no press with another key held', () => {
  expect(pickerKeyFor(pressed('KeyN', { shift: true }), content, 'macos')).toBeUndefined()
  expect(pickerKeyFor(pressed('KeyF', { control: true }), content, 'macos')).toBeUndefined()
  expect(pickerKeyFor(pressed('KeyF', { control: true, meta: false }), content, 'windows')).toBeTypeOf('function')
})

it('writes keys as the device does', () => {
  expect([capsOf('newFolder', shortcuts('macos')), capsOf('newFolder', shortcuts('windows')), capsOf('goUp', shortcuts('macos'))])
    .toEqual([['⌥', '⌘', 'N'], ['Ctrl', 'Alt', 'N'], ['⌘', '↑']])
})
