/** The keys of an open picker: which press does what, and which stay with a text field. */
import type { ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { expect, it, vi } from 'vitest'
import { capsOf, pickerKeyFor, type DialogControls } from '../src/client/keys.ts'
import type { Picker } from '../src/client/model/picker.ts'

const pressed = (code: string, held: Partial<ShortcutGesture> = {}): ShortcutGesture =>
  ({ code, alt: false, control: false, meta: true, shift: false, ...held }) as ShortcutGesture
const content = { region: 'other' } as never
const field = { region: 'editable' } as never

it('goes home, makes a folder and searches from anywhere in the dialog', () => {
  const picker = { goTo: vi.fn(), startPath: vi.fn() }
  const controls = { focusSearch: vi.fn(), newFolder: vi.fn(), openMenu: vi.fn() } satisfies DialogControls
  const press = (gesture: ShortcutGesture, context = content) => {
    pickerKeyFor(gesture, context, 'macos')?.(picker as unknown as Picker, controls)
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
  expect([capsOf('newFolder', 'macos'), capsOf('newFolder', 'windows'), capsOf('goUp', 'macos')])
    .toEqual([['⌥', '⌘', 'N'], ['Alt', 'Ctrl', 'N'], ['⌘', '↑']])
})
