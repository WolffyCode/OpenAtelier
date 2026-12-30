import { points } from '@openatelier/contracts-plugin'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { mountLater } from '@openatelier/frontend-ui-base'
import { settingsManifest } from '../../manifest.ts'

export { settingsCore, type SettingsCoreHost } from './core.ts'

/** A user plugin can draw the panel instead. */
export const settingsPlugin: Builtin = {
  manifest: settingsManifest,
  activate(context) {
    context.view(points.settingsView, ({ root, settings }) => {
      if (!settings) throw new Error('Missing settings')
      return mountLater(root, async () => {
        const { mountPanel } = await import('../views/panel/SettingsPanel.tsx')
        return place => mountPanel(place, settings)
      }, settings.failed)
    })
  },
}
