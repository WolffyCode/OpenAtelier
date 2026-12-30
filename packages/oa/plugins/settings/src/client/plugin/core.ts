import type { PluginManagement } from '@openatelier/contracts-backend'
import { aboutPage, points, type DesktopUpdateControls } from '@openatelier/contracts-plugin'
import type { Builtin, FoldedRows } from '@openatelier/frontend-plugin-kernel'
import { mountLater } from '@openatelier/frontend-ui-base'
import { settingsCoreManifest } from '../../manifest.ts'
import { Repairs } from '../model/repairs.ts'
import { UpdateModel } from '../model/desktop-update/update-model.ts'
import { text } from '../model/desktop-update/locales.ts'
import { SoftwareUpdate } from '../model/update.ts'
import { openSettings } from '../views/layer.ts'

export interface SettingsCoreHost {
  management: PluginManagement
  updates?: DesktopUpdateControls | undefined
  /** Store what is unsaved and stop the application. Resolves when this page is about to go, and rejects if it stays. */
  quit(): Promise<void>
  /** Store what is unsaved and load the page anew. Rejects if the page stays. */
  reload(): Promise<void>
  /** The folded rows, kept with what the window showed last. */
  folded: FoldedRows
}

/**
 * Opens the settings, and holds what must work whatever happens to their panel: the about page, quitting, and starting
 * again a plugin that failed.
 *
 * The management channel is an exception to the rule that a built-in plugin gets nothing a user plugin cannot have. Who
 * can manage plugins can grant itself every permission, so a user plugin never gets it. Only this one and the plugin
 * that manages plugins receive it, from the page that puts the application together. Do not hand it to a third.
 */
export function settingsCore({ management, quit, reload, folded, updates }: SettingsCoreHost): Builtin {
  return {
    public: true,
    manifest: settingsCoreManifest,
    activate(context) {
      const { api, surfaces } = context
      if (!surfaces) throw new Error('Missing surfaces')
      const update = new SoftwareUpdate(api)
      const model = new UpdateModel(updates, update)
      const about = { api, quit, reload, update, updates: model }
      context.onDispose(model.follow())
      context.mark(aboutPage, (show) => {
        function mark() { show(model.waiting ? { title: text('mark') } : undefined) }
        mark()
        return model.subscribe(mark)
      })
      context.view(aboutPage, ({ root, page }) => {
        if (!page) throw new Error('Missing settings page')
        return mountLater(root, async () => {
          const { mountAboutPages } = await import('../views/about/AboutPages.tsx')
          return place => mountAboutPages(place, about, page)
        }, page.failed)
      })
      context.action(points.openSettings, ({ input }) => {
        const repairs = new Repairs(management)
        void repairs.follow()
        const signal = openSettings({ api, quit, reload, folded, surfaces, repairs }, typeof input === 'string' ? input : undefined)
        signal.addEventListener('abort', () => repairs.dispose(), { once: true })
      })
      // A returning connection brings a catalogue. A subscription that ended with the old one starts over.
      context.onDispose(surfaces.subscribe(() => update.resume()))
    },
  }
}
