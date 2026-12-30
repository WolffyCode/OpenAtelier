import type { PluginRecord } from '@openatelier/contracts-plugin'
import type { ViewFailure } from '@openatelier/frontend-plugin-kernel'
import { element as el, icon } from '@openatelier/frontend-ui-base'
import { mountQuit, type QuitHost } from './quit.ts'
import { mountFailedPanel, mountRepair, type RepairHost, type ReloadHost } from './repair.ts'

interface Failures {
  /** The official plugins that did not start. */
  readonly broken: readonly PluginRecord[]
  /** Those that run and whose panel is not here. */
  readonly undrawn: readonly { readonly record: PluginRecord; readonly reason: ViewFailure }[]
}

/**
 * What the settings show without a panel. It needs no other plugin, so the application can always be repaired and quit.
 * @param again - Try the panel once more that started but could not be drawn.
 */
export function mountRescue(root: HTMLElement, { broken, undrawn }: Failures, host: QuitHost & RepairHost & ReloadHost,
  { close, again }: { close(): void; again(): void }) {
  const back = el('button', 'oa-settings-back', icon('lucide/arrow-left', 16), el('span', '', '回到画布'))
  back.type = 'button'
  back.setAttribute('aria-label', '回到画布')
  back.onclick = close
  const content = el('div', 'oa-settings-rescueContent')
  const panel = el('div', 'oa-settings-rescue', back, el('h2', 'oa-settings-title', '设置'), content)
  panel.dataset.oaRescue = ''
  const parts = [
    ...broken.map(item => mountRepair(content, item, host)),
    ...undrawn.map(({ record, reason }) => mountFailedPanel(content, record.manifest.name, reason, host, again)),
    mountQuit(content, host),
  ]
  root.append(panel)
  return {
    dispose() {
      for (const part of parts) part.dispose()
      panel.remove()
    },
  }
}
