import { TerminalSearch } from '../src/client/views/search/index.ts'
import { attachInput } from '../src/client/views/input/index.ts'

type Input = { type: 'text'; text: string } | { type: 'bytes'; bytes: string }

declare global {
  interface Window {
    detachInput(): void
    unmountInput(): void
    pendingPaste?: (approved: boolean) => void
    mountInput: typeof mountInput
    inputLog: ReturnType<typeof mountInput>
  }
}

function mountInput(gpu = true) {
  const log = {
    delegated: [] as string[], sent: [] as Input[], sizes: [] as number[][], raw: [] as string[],
    overrides: [] as (number | null)[], opened: [] as string[], copied: [] as string[],
    alerts: [] as string[], clear: 0, find: 0, prompts: 0, defer: false, accept: false, copyOnSelect: true,
  }
  // Keep even the headless browser away from the system clipboard and external sites.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { log.copied.push(text) } } })
  window.open = (url) => { log.opened.push(String(url)); return null }
  const view = new window.TerminalScreen(document.body, {
    gpu,
    onText: text => log.sent.push({ type: 'text', text }),
    onSize: (width, height) => log.sizes.push([width, height]),
  })
  window.screenView = view
  view.terminal.onBinary(bytes => log.raw.push(bytes))
  const search = new TerminalSearch(view)
  // Meta+arrows happen to be ignored inside xterm 6.0. Check routing as well as observable output.
  const attach = view.terminal.attachCustomKeyEventHandler.bind(view.terminal)
  view.terminal.attachCustomKeyEventHandler = handle => attach((event) => {
    const delegated = handle(event)
    if (delegated && event.type === 'keydown' && event.metaKey && event.shiftKey) log.delegated.push(event.code)
    return delegated
  })
  const input = attachInput(view, {
    onBytes: bytes => log.sent.push({ type: 'bytes', bytes }),
    clear: () => { log.clear++ }, find: () => { log.find++; search.open() },
    copyOnSelect: () => log.copyOnSelect,
    confirmPaste: async () => {
      log.prompts++
      if (!log.defer) return log.accept
      return new Promise<boolean>((resolve) => { window.pendingPaste = resolve })
    },
    notify: message => log.alerts.push(message),
    fontSize: () => view.terminal.options.fontSize!,
    setFontSize: (size) => {
      log.overrides.push(size)
      view.setFont('Monaco', size ?? 12)
    },
  })
  window.detachInput = () => input.dispose()
  window.unmountInput = () => { search.dispose(); input.dispose(); view.dispose() }
  view.terminal.focus()
  window.inputLog = log
  return log
}

window.mountInput = mountInput
