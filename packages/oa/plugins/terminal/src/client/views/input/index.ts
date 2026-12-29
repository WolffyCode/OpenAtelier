import { WebLinksAddon } from '@xterm/addon-web-links'
import type { Terminal } from '@xterm/xterm'
import type { TerminalScreen } from '../screen/index.ts'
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

function keyboard(terminal: Terminal, commands: InputCommands, copy: () => void) {
  const shortcuts = new Map<string, () => void>([
    ['KeyC', copy], ['KeyK', () => commands.clear()], ['KeyF', () => commands.find()],
    ['Equal', () => changeSize(1)], ['Minus', () => changeSize(-1)], ['Digit0', () => commands.setFontSize(null)],
  ])
  function changeSize(delta: number) {
    const size = commands.fontSize() + delta
    if (size >= 8 && size <= 32) commands.setFontSize(size)
  }
  return (event: KeyboardEvent) => {
    if (event.metaKey && event.shiftKey) return false
    if (event.type !== 'keydown' || event.isComposing || event.ctrlKey || event.altKey) return true
    if (!event.metaKey) {
      if (!event.shiftKey || event.key !== 'Enter') return true
      event.preventDefault()
      terminal.input('\n', true)
      return false
    }
    // Let the browser deliver Command-V as a paste event, including its clipboard payload.
    const run = shortcuts.get(event.code)
    if (!run) return true
    event.preventDefault()
    run()
    return false
  }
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
  const { terminal, element } = view
  const lifetime = new AbortController()
  const { signal } = lifetime
  const ime = observeImeCommits(terminal, element)
  const bytes = terminal.onBinary(data => commands.onBytes(data))
  terminal.options.macOptionIsMeta = true
  const links = new WebLinksAddon(openLink)
  terminal.loadAddon(links)
  terminal.options.linkHandler = { activate: openLink }
  function copy() {
    const text = terminal.getSelection()
    if (text) void navigator.clipboard.writeText(text).catch(() => commands.notify('没有复制成功'))
  }
  const finishSelection = () => { if (commands.copyOnSelect()) copy() }
  terminal.element!.addEventListener('mousedown', (event) => {
    if (event.button === 0) window.addEventListener('mouseup', finishSelection, { once: true, signal })
  }, { capture: true, signal })
  terminal.attachCustomKeyEventHandler(keyboard(terminal, commands, copy))
  element.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    event.preventDefault()
    event.stopPropagation()
    void paste(terminal, text, commands, signal).catch(() => commands.notify('没有粘贴成功'))
  }, { capture: true, signal })
  return {
    dispose() {
      lifetime.abort()
      ime.dispose()
      bytes.dispose()
      links.dispose()
      terminal.options.linkHandler = null
      terminal.attachCustomKeyEventHandler(() => true)
    },
  }
}
