/** Adapted from packages/oa/component-terminal/src/client/view/terminal-ime.ts at 42559876 (MIT). */
import type { Terminal } from '@xterm/xterm'

/**
 * Keep preedit with xterm, but own direct IME insertions from keydown to keyup. Its deferred textarea diff
 * cannot order an insertText event against the next Return, a second identical key, or tab disposal.
 * @param terminal - The mounted emulator, not its surrounding view or search field.
 * @param signal - Lifetime of the input binding.
 * @returns Key handler deciding which physical keys xterm should process itself.
 */
export function observeImeCommits(terminal: Terminal, signal: AbortSignal) {
  const textarea = terminal.textarea!
  const root = terminal.element!
  let direct: number | undefined
  let start: number | undefined
  let composing = false
  const sent = terminal.onData((text) => {
    if (start !== undefined && !composing && text === textarea.value.slice(start)) start = undefined
  })
  signal.addEventListener('abort', () => sent.dispose(), { once: true })
  textarea.addEventListener('compositionstart', () => {
    composing = true
    start = textarea.value.length
  }, { signal })
  textarea.addEventListener('compositionend', () => {
    composing = false
    direct = undefined
  }, { signal })
  root.addEventListener('blur', (event) => {
    const from = start ?? direct
    direct = undefined
    if (from === undefined) return
    // When the window loses focus the same field can keep the composition. Don't let xterm erase it.
    if (composing && document.activeElement === textarea) {
      event.stopPropagation()
      return
    }
    const text = textarea.value.slice(from)
    start = undefined
    if (text) terminal.input(text, true)
  }, { capture: true, signal })
  root.addEventListener('input', (event) => {
    if (direct === undefined || event.isComposing || event.inputType !== 'insertText' || !event.data) return
    direct = undefined
    event.stopPropagation()
    terminal.input(event.data, true)
  }, { capture: true, signal })
  return (event: KeyboardEvent) => {
    if (event.type === 'keydown') direct = event.keyCode === 229 ? textarea.value.length : undefined
    if (event.type === 'keyup') direct = undefined
    return direct === undefined
  }
}
