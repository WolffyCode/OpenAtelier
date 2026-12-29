/** Adapted from packages/oa/component-terminal/src/client/view/terminal-ime.ts at 42559876 (MIT). */
import type { IDisposable, Terminal } from '@xterm/xterm'

/** The key code xterm.js reports for every key of a composition-aware input method. */
const COMPOSITION_KEY_CODE = 229

/**
 * Deliver text a composition-aware input method commits but the emulator never sends.
 *
 * Such an input method reports every key as keyCode 229 and inserts the character afterwards, so
 * xterm.js leaves the commit to a deferred helper-textarea diff; when that diff runs before the
 * text lands, nothing is delivered (xtermjs/xterm.js#5835). Only a commit that follows such a key is
 * considered, and it is delivered only when the emulator sent nothing carrying its text since that
 * key, so text the emulator sends itself is never repeated. Composing text stays with the emulator.
 * @param terminal - opened emulator whose commits this observes.
 * @param container - element above the emulator's textarea, so this runs before its own listeners.
 * @returns listener and data-event disposers; blur commits preedit before the textarea is removed.
 */
export function observeImeCommits(terminal: Terminal, container: HTMLElement): IDisposable {
  const textarea = terminal.textarea!
  let compositionStart: number | undefined
  const start = () => { compositionStart = textarea.value.length }
  // xterm clears the textarea synchronously on blur, before its deferred compositionend diff can run.
  const blur = () => {
    if (compositionStart === undefined) return
    const text = textarea.value.slice(compositionStart)
    compositionStart = undefined
    if (text) terminal.input(text, true)
  }
  let disposed = false
  let forwarding = false
  let sent = 0
  let pending = 0
  /** Delivery count when the current keystroke reported a composition key, if it did. */
  let typed: number | undefined
  /** Data the emulator sent while a commit was undecided, by delivery order. */
  const delivered: { at: number; data: string }[] = []
  const data = terminal.onData((payload) => {
    if (compositionStart !== undefined && payload === textarea.value.slice(compositionStart)) compositionStart = undefined
    if (forwarding) return
    sent += 1
    if (pending > 0) delivered.push({ at: sent, data: payload })
  })
  // The marker covers one keystroke: from its keydown until its keyup.
  const keydown = (event: KeyboardEvent): void => {
    typed = event.keyCode === COMPOSITION_KEY_CODE ? sent : undefined
  }
  const keyup = (): void => { typed = undefined }
  const commit = (event: InputEvent): void => {
    const mark = typed
    const text = event.data
    if (mark === undefined || event.isComposing || event.inputType !== 'insertText' || text === null || text === '') return
    pending += 1
    setTimeout(() => {
      pending -= 1
      const handled = delivered.some(entry => entry.at > mark && entry.data.includes(text))
      if (pending === 0) delivered.length = 0
      if (disposed || handled) return
      forwarding = true
      try { terminal.input(text, true) } finally { forwarding = false }
    }, 0)
  }
  textarea.addEventListener('compositionstart', start)
  container.addEventListener('blur', blur, { capture: true })
  container.addEventListener('keydown', keydown, { capture: true })
  container.addEventListener('keyup', keyup, { capture: true })
  container.addEventListener('input', commit, { capture: true })
  return {
    dispose: () => {
      terminal.blur()
      disposed = true
      textarea.removeEventListener('compositionstart', start)
      container.removeEventListener('blur', blur, { capture: true })
      container.removeEventListener('keydown', keydown, { capture: true })
      container.removeEventListener('keyup', keyup, { capture: true })
      container.removeEventListener('input', commit, { capture: true })
      data.dispose()
    },
  }
}
