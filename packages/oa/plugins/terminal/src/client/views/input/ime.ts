import type { Terminal } from '@xterm/xterm'

/**
 * Leave preedit rendering with xterm, but submit all inserted text synchronously from the browser.
 * @param terminal - Mounted emulator whose textarea receives committed text.
 * @param signal - Lifetime of this input binding.
 * @returns Whether the key should reach xterm's control-key handler.
 */
export function observeImeCommits(terminal: Terminal, signal: AbortSignal) {
  const textarea = terminal.textarea!
  const root = terminal.element!
  const overlay = root.querySelector<HTMLElement>('.composition-view')!
  // xterm 6.0.0 CompositionHelper.compositionend also queues a textarea diff. End only the preview,
  // otherwise that delayed diff can include the next committed punctuation or even the next word.
  const helper = (terminal as Terminal & { _core: { _compositionHelper: { _isComposing: boolean } } })._core._compositionHelper

  function commit(text: string) {
    textarea.value = ''
    if (text) terminal.input(text, true)
  }

  root.addEventListener('compositionend', (event) => {
    event.stopPropagation()
    helper._isComposing = false
    overlay.classList.remove('active')
    // Hiding a tab can end composition with empty data but leave the accepted text in the textarea.
    commit(event.data || textarea.value)
  }, { capture: true, signal })
  root.addEventListener('input', (event) => {
    if (event.isComposing || event.inputType !== 'insertText') return
    event.stopPropagation()
    commit(event.data ?? textarea.value)
  }, { capture: true, signal })
  root.addEventListener('blur', (event) => {
    if (helper._isComposing && document.activeElement === textarea) {
      // A window focus change can leave the candidate active. Do not clear the textarea under it.
      event.stopPropagation()
      return
    }
    // A tab can be removed during capture, before the input event reaches this element.
    if (textarea.value) commit(textarea.value)
  }, { capture: true, signal })

  return (event: KeyboardEvent) => {
    if (event.type === 'keyup') return true
    if (event.isComposing || event.keyCode === 229 || event.key === 'Dead') return false
    if (event.ctrlKey || event.metaKey) return true
    return event.type !== 'keypress' && event.key.length !== 1
  }
}
