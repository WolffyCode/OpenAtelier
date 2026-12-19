// @vitest-environment jsdom
/**
 * On macOS Desktop a Command combination pressed while an input method composes reaches the page only (keyCode 229): the DOM
 * adapter dispatches it, every other press stays native input's, and one press runs once whichever adapter sees it first.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { installKeyboard } from '../src/client/dom.ts'
import { installNativeKeyboard } from '../src/client/native.ts'
import { PressClaims } from '../src/client/press-claims.ts'
import { ShortcutRegistry } from '../src/client/registry.ts'
import type { DesktopShortcutInput, ShortcutCommandId, ShortcutPlatform } from '../src/protocol.ts'

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  document.body.replaceChildren()
})

const W_KEY = { 'desktop:macos': { code: 'KeyW', modifiers: ['primary'] }, 'desktop:windows': { code: 'KeyW', modifiers: ['primary'] },
  'desktop:linux': { code: 'KeyW', modifiers: ['primary'] } } as const

function mount(platform: ShortcutPlatform = 'macos') {
  const registry = new ShortcutRegistry('desktop', platform)
  const close = vi.fn()
  disposers.push(registry.register({ id: 'page.close' as ShortcutCommandId, label: () => 'Close', aliases: [], defaults: W_KEY,
    regions: ['page', 'editable'], modals: [], resolve: () => ({ status: 'handled', run: close }) }))
  const presses = new PressClaims()
  let deliver: (input: DesktopShortcutInput) => void = () => {}
  disposers.push(installNativeKeyboard(window, { subscribe: (listener) => { deliver = listener; return () => {} }, closeWindow: vi.fn() },
    registry, () => registry.config.getSnapshot(), undefined, presses))
  disposers.push(installKeyboard(window, registry, undefined, presses))
  // A composing editor that keeps its keys to itself, as an editor does while an input method composes.
  const editor = document.createElement('div')
  editor.contentEditable = 'true'
  editor.addEventListener('keydown', (event) => { event.stopPropagation() })
  document.body.append(editor)
  editor.focus()
  const native = () => deliver({ kind: 'keyboard', frameName: '', revision: registry.config.getSnapshot().revision, code: 'KeyW',
    control: platform !== 'macos', alt: false, shift: false, meta: platform === 'macos', repeat: false })
  return { editor, close, native }
}

/** The keydown Chromium gives the page for a press made while composing: VKEY_PROCESSKEY, isComposing (v6 on the Mac mini). */
function key(target: EventTarget, type: 'keydown' | 'keyup', init: KeyboardEventInit & { keyCode?: number }) {
  const { keyCode, ...rest } = init
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, code: 'KeyW', key: 'w', ...rest })
  Object.defineProperty(event, 'keyCode', { value: keyCode ?? 87 })
  target.dispatchEvent(event)
  return event
}
const composingW = { metaKey: true, isComposing: true, keyCode: 229 }

it('runs a Command press made while composing once from the page, before the editor, and consumes it', () => {
  const { editor, close } = mount()
  const event = key(editor, 'keydown', composingW)
  expect(close).toHaveBeenCalledOnce()
  expect(event.defaultPrevented).toBe(true)
})

it('leaves every press native input sees to native input', () => {
  const { editor, close } = mount()
  // After the composition ends (Esc, a committed word, sent): before-input-event takes it, the page sees no W.
  key(editor, 'keydown', { metaKey: true })
  key(editor, 'keydown', { metaKey: true, isComposing: true })
  key(editor, 'keydown', { metaKey: true, keyCode: 229 })
  // Composing without Command is typing, not a command.
  key(editor, 'keydown', { isComposing: true, keyCode: 229 })
  expect(close).not.toHaveBeenCalled()
})

it('dispatches nothing from the page on Windows, where native input owns every press', () => {
  const { editor, close } = mount('windows')
  key(editor, 'keydown', { ...composingW, metaKey: false, ctrlKey: true })
  expect(close).not.toHaveBeenCalled()
})

it('runs one press once when Chromium sends it on to native input as well, whichever comes first', () => {
  const { editor, close, native } = mount()
  key(editor, 'keydown', composingW)
  native()
  expect(close).toHaveBeenCalledOnce()
  native()
  expect(close).toHaveBeenCalledTimes(2)
  native()
  key(editor, 'keydown', composingW)
  expect(close).toHaveBeenCalledTimes(3)
})

it('runs the next press again once this one is released or another key comes between', () => {
  const { editor, close, native } = mount()
  key(editor, 'keydown', composingW)
  key(editor, 'keyup', composingW)
  native()
  expect(close).toHaveBeenCalledTimes(2)
  key(editor, 'keydown', { code: 'KeyA', key: 'a', isComposing: true, keyCode: 229 })
  key(editor, 'keydown', composingW)
  expect(close).toHaveBeenCalledTimes(3)
})
