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

  // The context menu also stores arbitrary selected output in the textarea. Never use its value as input.
  let preedit = ''
  function commit(text: string) {
    preedit = ''
    textarea.value = ''
    if (text) terminal.input(text, true)
  }

  root.addEventListener('compositionupdate', (event) => { preedit = event.data }, { capture: true, signal })
  root.addEventListener('compositionend', (event) => {
    event.stopPropagation()
    helper._isComposing = false
    overlay.classList.remove('active')
    // Hiding a tab can end composition with empty data. Explicit cancellation first clears preedit.
    commit(event.data || preedit)
  }, { capture: true, signal })
  root.addEventListener('beforeinput', (event) => {
    // A tab can be removed during input capture. The committed text is already available before insertion.
    if (!event.defaultPrevented && !event.isComposing && event.inputType === 'insertText' && event.data) commit(event.data)
  }, { capture: true, signal })
  root.addEventListener('input', (event) => {
    if (event.isComposing || event.inputType !== 'insertText') return
    event.stopPropagation()
    textarea.value = ''
  }, { capture: true, signal })
  root.addEventListener('blur', (event) => {
    if (helper._isComposing && document.activeElement === textarea) {
      // A window focus change can leave the candidate active. Do not clear the textarea under it.
      event.stopPropagation()
      return
    }
    commit(preedit)
  }, { capture: true, signal })

  return (event: KeyboardEvent) => {
    if (event.type === 'keyup') return true
    if (event.isComposing || event.keyCode === 229 || event.key === 'Dead') return false
    if (event.ctrlKey || event.metaKey) return true
    return event.type !== 'keypress' && event.key.length !== 1
  }
}
