import { installStyle, menu, popupStyle, theme } from '@openatelier/frontend-ui-base'
import { mountTerminalSettings, terminalDefaults, type TerminalSettings } from '../src/client/views/settings/index.ts'

declare global {
  interface Window {
    settings: TerminalSettings
    settingsChanges: (keyof TerminalSettings)[]
    mountSettings(root?: HTMLElement): { dispose(): void }
  }
}

window.mountSettings = (root) => {
  const remove = installStyle(theme + popupStyle)
  const host = root ?? document.body.appendChild(document.createElement('div'))
  if (!root) {
    document.body.style.cssText = 'padding:24px 32px 40px;background:var(--oa-alias-bg-layer-1);color:var(--oa-alias-label-primary)'
    const title = document.createElement('h1')
    title.style.cssText = 'margin:0 0 32px;font:600 24px/32px var(--oa-font-family-text);letter-spacing:-.025em'
    title.textContent = '终端'
    document.body.prepend(title)
  }
  window.settings = { ...terminalDefaults }
  window.settingsChanges = []
  const running = ['acme-api', 'npm run dev', 'zsh']
  let close: (() => void) | undefined
  const page = mountTerminalSettings(host, {
    settings: window.settings, fonts: ['Monaco', 'Menlo', 'Courier New'],
    defaultShell: 'zsh', shells: ['/bin/zsh', '/bin/bash', '/bin/sh'], running: running.length,
    update(key, value) { window.settings[key] = value; window.settingsChanges.push(key) },
    showRunning(trigger) {
      const rect = trigger.getBoundingClientRect()
      close = menu({ x: rect.left, y: rect.bottom, items: running.map(label => ({ label, disabled: true })) })
    },
  })
  return { dispose() { close?.(); page.dispose(); remove() } }
}
