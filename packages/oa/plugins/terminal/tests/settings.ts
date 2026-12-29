import { installStyle, popupStyle, theme } from '@openatelier/frontend-ui-base'
import { terminalDefaults, type TerminalSettings } from '@openatelier/contracts-backend'
import { mountTerminalSettings } from '../src/client/views/settings/index.ts'

declare global {
  interface Window {
    settings: TerminalSettings
    mountSettings(saved?: Partial<TerminalSettings>): { dispose(): void }
  }
}

window.mountSettings = (saved) => {
  const remove = installStyle(theme + popupStyle)
  document.body.style.cssText = 'padding:24px 32px 40px;background:var(--oa-alias-bg-layer-1);color:var(--oa-alias-label-primary)'
  const title = document.createElement('h1')
  title.style.cssText = 'margin:0 0 32px;font:600 24px/32px var(--oa-font-family-text);letter-spacing:-.025em'
  title.textContent = '终端'
  const host = document.createElement('div')
  document.body.prepend(title, host)
  window.settings = { ...terminalDefaults, ...saved }
  const page = mountTerminalSettings(host, {
    settings: window.settings, fonts: ['Monaco', 'Menlo', 'PT Mono'],
    defaultShell: 'zsh', shells: ['/bin/zsh', '/bin/bash', '/bin/sh'],
    save(settings) { window.settings = settings },
  })
  return { dispose() { page.dispose(); remove() } }
}
