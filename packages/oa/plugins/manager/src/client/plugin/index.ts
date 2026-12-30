import type { PluginManagement } from '@openatelier/contracts-backend'
import type { Builtin, PluginConnection, SettingsMark } from '@openatelier/frontend-plugin-kernel'
import { managerManifest, managerPage } from '../../manifest.ts'
import { issue, PluginSettings, visiblePlugins } from '../model/index.ts'
import { mountLater } from '@openatelier/frontend-ui-base'

export interface ManagerHost {
  management: PluginManagement
  connection: Pick<PluginConnection, 'subscribe'>
  /** Whether a plugin that is switched on failed in this window. */
  failed(id: string): boolean
  retry(id: string): void
  /** @returns How many cards show a tab of the plugin. */
  cards(id: string): number
}

/**
 * The page that lists, installs and switches plugins.
 *
 * The management channel is an exception to the rule that an official plugin gets nothing a user plugin cannot have. Who
 * can manage plugins can grant itself every permission, so a user plugin never gets it. Only this plugin and the core of
 * the settings receive it, from the page that puts the application together. Do not hand it to a third.
 */
export function managerPlugin({ management, connection, failed, retry, cards }: ManagerHost): Builtin {
  return {
    manifest: managerManifest,
    activate(context) {
      const model = new PluginSettings(management)
      void model.follow()
      context.onDispose(() => model.dispose())
      context.onDispose(connection.subscribe(online => model.setPageConnected(online)))
      context.mark(managerPage, (show) => {
        function count(): SettingsMark | undefined {
          const items = model.catalog ? visiblePlugins(model.catalog, 'installed') : []
          const errors = items.filter(item => issue(item) || (item.enabled && failed(item.manifest.id))).length
          if (errors) return { text: String(errors), title: errors + ' 个插件出错', tone: 'bad' }
        }
        show(count())
        return model.subscribe(() => show(count()))
      })
      context.view(managerPage, ({ root, page }) => {
        if (!page) throw new Error('Missing settings page')
        const settings = (id: string) => id === managerManifest.id ? undefined : page.pageOf(id)
        return mountLater(root, async () => {
          const { mount } = await import('../views/PluginsPage.tsx')
          return place => mount(place, page, { model, failed, retry, count: cards, settings })
        }, page.failed)
      })
    },
  }
}
