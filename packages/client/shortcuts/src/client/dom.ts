/** Main-document keyboard adapter; local controls arbitrate before window bubbling. */
import { modalSelector, observeComposition } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ShortcutContext, ShortcutFixedInput } from './types.ts'
import type { ShortcutRegistry } from './registry.ts'
import { chordOf, type PressClaims } from './press-claims.ts'
import type { ShortcutPlatform, ShortcutRuntime } from '../protocol.ts'

/**
 * Detect the visiting device, never the server operating system.
 * @param document - product document, marked by Electron preload when present.
 * @param navigator - browser device identification.
 * @returns explicit runtime and platform for default resolution.
 */
export function detectEnvironment(document: Document, navigator: Navigator): {
  runtime: ShortcutRuntime
  platform: ShortcutPlatform
} {
  const desktop = document.documentElement.dataset.platform
  const device = desktop ?? navigator.platform
  return { runtime: desktop === undefined ? 'web' : 'desktop',
    platform: /darwin|mac|iphone|ipad/iu.test(device) ? 'macos' : /win/iu.test(device) ? 'windows' : 'linux' }
}

/**
 * Whether a press reaches the page only: on macOS Desktop a Command combination pressed while an input method composes is
 * sent to the page as keyCode 229 and skips before-input-event and the menu (`./press-claims.ts`), so native input never
 * dispatches it. Every other press is native input's.
 * @param event - the page's keydown.
 * @param shortcuts - the window's runtime and platform.
 * @returns whether the DOM adapter dispatches it.
 */
function reachesOnlyThePage(event: KeyboardEvent, shortcuts: Pick<ShortcutRegistry, 'runtime' | 'platform'>): boolean {
  const isMacDesktop = shortcuts.runtime === 'desktop' && shortcuts.platform === 'macos'
  // oxlint-disable-next-line typescript/no-deprecated -- Chromium marks the composing press with keyCode 229 (VKEY_PROCESSKEY).
  const isComposingPress = event.isComposing && event.keyCode === 229
  return isMacDesktop && isComposingPress && event.metaKey
}

/**
 * Install document composition tracking, modal-cache invalidation, and dispatch after local handlers.
 * @param window - input window owned by the client plugin.
 * @param shortcuts - command registry for this window.
 * @param fixed - optional fixed-sequence consumer after local controls.
 * @param native - given when native input owns configurable bindings: DOM delivery then feeds fixed actions, and dispatches
 * only a press native input never sees, sharing each press with it so one press runs once.
 * @returns disposer releasing every listener, the modal observer, and cached nodes.
 */
export function installKeyboard(window: Window, shortcuts: Pick<ShortcutRegistry, 'dispatch' | 'runtime' | 'platform'>,
  fixed?: (input: ShortcutFixedInput) => void, native?: PressClaims): () => void {
  const document = window.document
  const composition = observeComposition(document)
  let pending = false
  let pendingTimer: number | undefined
  const reset = (): void => { fixed?.({ type: 'reset' }) }
  let deadKey = false
  let dialogs: NodeListOf<HTMLElement> | undefined
  const blur = (): void => { deadKey = false; reset(); native?.release() }
  const containsModal = (node: Node): boolean => node instanceof Element
    && (node.matches(modalSelector) || node.querySelector(modalSelector) !== null)
  const changedModals = (records: MutationRecord[]): void => {
    if (records.length > 0) dialogs = undefined
    if (records.some(record => record.type === 'attributes'
      ? record.attributeName === 'data-menu-popup' || record.oldValue === 'dialog' || record.oldValue === 'true' || containsModal(record.target)
      : [...record.addedNodes, ...record.removedNodes].some(containsModal))) reset()
  }
  const observer = new MutationObserver(changedModals)
  observer.observe(document.documentElement, { childList: true, subtree: true,
    attributes: true, attributeFilter: ['role', 'aria-modal', 'data-menu-popup'], attributeOldValue: true })
  const contextOf = (event: KeyboardEvent): ShortcutContext => {
    const target = event.composedPath().find(value => value instanceof Element)
    const element = target instanceof Element ? target : document.activeElement
    const region = element?.closest('.xterm') ? 'terminal'
      : element?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ? 'editable' : 'page'
    // Local handlers can change modals before MutationObserver delivers its records.
    changedModals(observer.takeRecords())
    dialogs ??= document.querySelectorAll<HTMLElement>(modalSelector)
    const top = dialogs[dialogs.length - 1]
    return { region, modal: top === undefined ? null : top.dataset.shortcutModal ?? 'other', target: element }
  }
  const chordOfEvent = (event: KeyboardEvent): string => chordOf({ code: event.code, control: event.ctrlKey, alt: event.altKey,
    shift: event.shiftKey, meta: event.metaKey })
  // Before local handlers, as native input runs before the page: a composing editor must not keep the press from its command.
  const dispatchComposingPress = (event: KeyboardEvent): void => {
    if (native === undefined) return
    native.noteKey(chordOfEvent(event), false)
    if (!reachesOnlyThePage(event, shortcuts) || !native.take('dom', chordOfEvent(event), window.performance.now())) return
    const gesture = { code: event.code, control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey,
      repeat: event.repeat, composing: false, defaultPrevented: false }
    shortcuts.dispatch(gesture, contextOf(event), () => { event.preventDefault() })
  }
  const keyup = (event: KeyboardEvent): void => { native?.noteKey(chordOfEvent(event), true) }
  const capture = (event: KeyboardEvent): void => {
    dispatchComposingPress(event)
    if (pending) reset()
    window.clearTimeout(pendingTimer)
    changedModals(observer.takeRecords())
    pending = true
    // Native event listeners can yield a microtask checkpoint before bubbling.
    pendingTimer = window.setTimeout(() => {
      pending = false
      pendingTimer = undefined
      reset()
    }, 0)
  }
  const keydown = (event: KeyboardEvent): void => {
    window.clearTimeout(pendingTimer)
    pendingTimer = undefined
    pending = false
    const context = contextOf(event)
    const guarded = composition.guards(event) || deadKey
      || event.getModifierState('AltGraph')
    const isDead = event.key === 'Dead'
    // macOS can report Option+Command+N as Dead outside input-method composition.
    const commandDeadKey = isDead && shortcuts.runtime === 'web' && shortcuts.platform === 'macos'
      && event.code === 'KeyN' && event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey
    deadKey = isDead
    const gesture = { code: event.code, control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey,
      meta: event.metaKey, repeat: event.repeat, composing: guarded || isDead, defaultPrevented: event.defaultPrevented }
    const consume = (): void => {
      event.preventDefault()
      if (commandDeadKey) deadKey = false
    }
    fixed?.({ type: 'keydown', gesture, context, consume })
    if (native !== undefined) return
    shortcuts.dispatch({ ...gesture, composing: guarded || (isDead && !commandDeadKey),
      defaultPrevented: event.defaultPrevented }, context, consume)
  }
  document.addEventListener('compositionstart', reset, true)
  document.addEventListener('compositionend', reset, true)
  document.addEventListener('focusin', reset, true)
  document.addEventListener('pointerdown', reset, true)
  window.addEventListener('keydown', capture, true)
  window.addEventListener('keydown', keydown)
  window.addEventListener('keyup', keyup, true)
  window.addEventListener('blur', blur)
  return () => {
    pending = false
    window.clearTimeout(pendingTimer)
    observer.disconnect()
    dialogs = undefined
    composition.dispose()
    document.removeEventListener('compositionstart', reset, true)
    document.removeEventListener('compositionend', reset, true)
    document.removeEventListener('focusin', reset, true)
    document.removeEventListener('pointerdown', reset, true)
    window.removeEventListener('keydown', capture, true)
    window.removeEventListener('keydown', keydown)
    window.removeEventListener('keyup', keyup, true)
    window.removeEventListener('blur', blur)
  }
}
