import { terminalFontSize } from '@openatelier/contracts-backend'
import { WebLinksAddon } from '@xterm/addon-web-links'
import type { Terminal } from '@xterm/xterm'
import type { TerminalScreen } from '../screen/index.ts'
import { optionSequence } from './option.ts'
import { observeImeCommits } from './ime.ts'

interface InputCommands {
  onBytes(bytes: string): void
  fontSize(): number
  setFontSize(size: number | null): void
  copyOnSelect(): boolean
  clear(): void
  find(): void
  confirmPaste(): Promise<boolean>
  notify(message: string): void
}

function openLink(event: MouseEvent, url: string) {
  if (event.metaKey) window.open(url, '_blank', 'noopener,noreferrer')
}

function bindCommands(root: HTMLElement, commands: InputCommands, signal: AbortSignal) {
  const shortcuts = new Map<string, () => void>([
    ['KeyK', () => commands.clear()], ['KeyF', () => commands.find()],
    ['Equal', () => changeSize(1)], ['Minus', () => changeSize(-1)], ['Digit0', () => commands.setFontSize(null)],
  ])
  function changeSize(delta: number) {
    const size = commands.fontSize() + delta
    if (size >= terminalFontSize.min && size <= terminalFontSize.max) commands.setFontSize(size)
  }
  root.addEventListener('keydown', (event) => {
    if (!event.metaKey || event.altKey || event.shiftKey || event.ctrlKey || event.isComposing) return
    const run = shortcuts.get(event.code)
    if (!run) return
    event.preventDefault()
    event.stopPropagation()
    run()
  }, { capture: true, signal })
}

function keyboard(terminal: Terminal, copy: () => void) {
  return (event: KeyboardEvent) => {
    if (event.metaKey && event.shiftKey) return false
    if (event.type !== 'keydown' || event.isComposing) return true
    if (event.altKey && !event.metaKey) {
      const sequence = optionSequence(event)
      if (!sequence) return true
      event.preventDefault()
      terminal.input(sequence, true)
      return false
    }
    if (event.ctrlKey || event.altKey) return true
    if (!event.metaKey) {
      if (!event.shiftKey || event.key !== 'Enter') return true
      event.preventDefault()
      terminal.input('\n', true)
      return false
    }
    // Let the browser deliver Command-V as a paste event, including its clipboard payload.
    if (event.code !== 'KeyC') return true
    event.preventDefault()
    copy()
    return false
  }
}

function bindSelection(terminal: Terminal, copy: () => void, signal: AbortSignal) {
  const root = terminal.element!
  let press: MouseEvent | undefined
  let dragged = false
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    const reporting = terminal.modes.mouseTrackingMode !== 'none'
    // Option bypasses reporting on macOS. Leave its normal rectangular selection behavior unchanged otherwise.
    terminal.options.macOptionClickForcesSelection = reporting && event.altKey
    press = reporting && !event.altKey ? undefined : event
    dragged = false
  }, { capture: true, signal })
  document.addEventListener('mousemove', (event) => {
    if (press && event.buttons & 1 && (press.clientX !== event.clientX || press.clientY !== event.clientY)) dragged = true
  }, { capture: true, signal })
  document.addEventListener('mouseup', (event) => {
    if (event.button !== 0 || !press) return
    const selected = dragged || press.detail === 2 || press.detail === 3
    press = undefined
    if (selected && terminal.hasSelection()) copy()
  }, { capture: true, signal })
  window.addEventListener('blur', () => { press = undefined }, { signal })
}

async function paste(terminal: Terminal, text: string, commands: InputCommands, signal: AbortSignal) {
  if (new TextEncoder().encode(text).length > 8 * 1024 * 1024) {
    commands.notify('内容太大，没有粘贴')
    return
  }
  // A pasted escape must not terminate the bracketed region before the actual end of the paste.
  const content = text.replace(/[\p{Cc}--[\t\r\n]]/gv, '')
  if (!content) return
  if (!terminal.modes.bracketedPasteMode && /[\r\n]/.test(content) && !await commands.confirmPaste()) return
  if (!signal.aborted) terminal.paste(content)
}

/**
 * @param view - The mounted terminal, including its normal text channel.
 * @param commands - Tab actions. Forward bytes synchronously on the same queue as text.
 * @returns Subscriptions owned by the surface.
 */
export function attachInput(view: TerminalScreen, commands: InputCommands) {
  const { terminal } = view
  const element = terminal.element!
  const lifetime = new AbortController()
  const { signal } = lifetime
  const ime = observeImeCommits(terminal, signal)
  const bytes = terminal.onBinary(data => commands.onBytes(data))
  const links = new WebLinksAddon(openLink)
  terminal.loadAddon(links)
  terminal.options.linkHandler = { activate: openLink }
  function copy() {
    const text = terminal.getSelection()
    if (text) void navigator.clipboard.writeText(text).catch(() => commands.notify('没有复制成功'))
  }
  bindSelection(terminal, () => { if (commands.copyOnSelect()) copy() }, signal)
  bindCommands(view.element, commands, signal)
  const handleKey = keyboard(terminal, copy)
  terminal.attachCustomKeyEventHandler(event => ime(event) && handleKey(event))
  element.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    event.preventDefault()
    event.stopPropagation()
    void paste(terminal, text, commands, signal).catch(() => commands.notify('没有粘贴成功'))
  }, { capture: true, signal })
  return {
    dispose() {
      terminal.blur()
      lifetime.abort()
      bytes.dispose()
      links.dispose()
      terminal.options.linkHandler = null
      terminal.attachCustomKeyEventHandler(() => true)
    },
  }
}
