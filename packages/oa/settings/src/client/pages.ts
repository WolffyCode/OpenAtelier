/**
 * The built-in pages, as data: the panel draws whatever is registered and knows none of them by name.
 * @module
 */
import { SETTINGS_PAGES, type SettingsPage, type SettingsSubPage, type SettingsTopPage } from '../contract.ts'
import type { SettingsLocaleKey } from './locales.ts'

type Named<Page extends SettingsPage> = Omit<Page, 'label' | 'order'> & { readonly name: SettingsLocaleKey }

const PAGES: readonly (Named<SettingsTopPage> | Named<SettingsSubPage>)[] = [
  { id: SETTINGS_PAGES.general, group: 'system', icon: 'lucide/settings', name: 'page.general' },
  { id: SETTINGS_PAGES.newCanvasMode, parent: SETTINGS_PAGES.general, name: 'page.newCanvasMode' },
  { id: SETTINGS_PAGES.reminders, parent: SETTINGS_PAGES.general, name: 'page.reminders' },
  { id: SETTINGS_PAGES.appearance, group: 'system', icon: 'lucide/contrast', name: 'page.appearance' },
  { id: SETTINGS_PAGES.fonts, parent: SETTINGS_PAGES.appearance, name: 'page.fonts' },
  { id: SETTINGS_PAGES.barIcons, parent: SETTINGS_PAGES.appearance, name: 'page.barIcons' },
  { id: SETTINGS_PAGES.shortcuts, group: 'system', icon: 'lucide/keyboard', name: 'page.shortcuts' },
  {
    id: SETTINGS_PAGES.uiPlugins, group: 'system', icon: 'lucide/puzzle', name: 'page.uiPlugins',
    scope: 'everywhere', opensFirstChild: true,
  },
  { id: SETTINGS_PAGES.uiPluginsInstalled, parent: SETTINGS_PAGES.uiPlugins, name: 'page.installed' },
  { id: SETTINGS_PAGES.uiPluginsMarket, parent: SETTINGS_PAGES.uiPlugins, name: 'page.market' },
  { id: SETTINGS_PAGES.about, group: 'system', icon: 'lucide/info', name: 'page.about' },
  { id: SETTINGS_PAGES.chat, group: 'components', icon: 'lucide/message-square', name: 'page.chat' },
  { id: SETTINGS_PAGES.files, group: 'components', icon: 'lucide/folder', name: 'page.files' },
  { id: SETTINGS_PAGES.chatCards, group: 'components', icon: 'lucide/grid-2x2-plus', name: 'page.chatCards' },
  { id: SETTINGS_PAGES.hostOverview, group: 'host', icon: 'lucide/activity', name: 'page.hostOverview' },
  { id: SETTINGS_PAGES.models, group: 'host', icon: 'lucide/cpu', name: 'page.models' },
  { id: SETTINGS_PAGES.agentPlugins, group: 'host', icon: 'lucide/bot', name: 'page.agentPlugins', opensFirstChild: true },
  { id: SETTINGS_PAGES.agentPluginsInstalled, parent: SETTINGS_PAGES.agentPlugins, name: 'page.installed' },
  { id: SETTINGS_PAGES.agentPluginsMarket, parent: SETTINGS_PAGES.agentPlugins, name: 'page.market' },
]

/**
 * The built-in pages in the order they are listed. They stand a step of ten apart, so a page of a plugin can be
 * listed between two of them.
 * @param translate - the settings' copy.
 * @returns the pages to register.
 */
export function builtInPages(translate: (key: SettingsLocaleKey) => string): readonly SettingsPage[] {
  return PAGES.map(({ name, ...page }, index) => ({ ...page, order: index * 10, label: () => translate(name) }))
}
