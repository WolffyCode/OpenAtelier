import { element } from '@openatelier/frontend-ui-base'
import { solarizedDark } from '../colors.ts'
import { TerminalScreen } from '../screen/index.ts'
import { measure } from '../screen/metrics.ts'

const prompt = '\x1b[32m➜  \x1b[1;36macme-api\x1b[0m'
const lines = [
  prompt + ' \x1b[34mgit:(\x1b[31mfeat/session-ttl\x1b[34m)\x1b[0m npm test',
  '\x1b[32m✔ 刚登录的会话有效 \x1b[90m(0.41ms)\x1b[0m',
  '\x1b[32m✔ 超过时限就失效 \x1b[90m(0.06ms)\x1b[0m',
  prompt,
]

function applicationColors(host: HTMLElement) {
  const style = getComputedStyle(host)
  const color = (name: string) => style.getPropertyValue('--oa-' + name).trim()
  const foreground = color('alias-label-primary')
  const background = color('alias-bg-base')
  const ansi = Object.fromEntries(Object.keys(solarizedDark).slice(6).map((key) => {
    const name = key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())
    return [key, color('ansi-' + name)]
  }))
  return { ...ansi, foreground, background, cursor: foreground, cursorAccent: background,
    selectionForeground: background, selectionBackground: foreground }
}

/** A read-only sample uses the same renderer and metrics as a session without attaching a shell. */
export function mountPreview(parent: HTMLElement) {
  const host = element('div', 'oa-terminal-preview')
  host.setAttribute('aria-hidden', 'true')
  host.inert = true
  parent.append(host)
  const view = new TerminalScreen(host, { gpu: true, onSize() {}, onText() {} })
  view.terminal.options.disableStdin = true
  function font(family: string, size: number) {
    const cell = measure(family, size)
    host.style.height = (cell.height * lines.length + 28) + 'px'
    view.setFont(family, size)
  }
  function palette(application: boolean) {
    const colors = application ? applicationColors(host) : solarizedDark
    host.style.backgroundColor = colors.background
    view.setTheme(colors)
  }
  function contrast(enabled: boolean) {
    view.terminal.options.minimumContrastRatio = enabled ? 3 : 1
  }
  void view.screen(80, lines.length, '\x1b[?25l' + lines.join('\r\n'))
  return { font, palette, contrast, dispose: () => view.dispose() }
}
