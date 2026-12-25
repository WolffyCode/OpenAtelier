/**
 * The built-in pages, as data: the panel draws whatever is registered and knows none of them by name.
 * @module
 */
import { SETTINGS_PAGES, type SettingsPage, type SettingsSubPage, type SettingsTopPage } from '../contract.ts'
import type { SettingsLocaleKey } from './locales.ts'

type Named<Page extends SettingsPage> = Omit<Page, 'label' | 'order'> & { readonly name: SettingsLocaleKey }

const PAGES: readonly (Named<SettingsTopPage> | Named<SettingsSubPage>)[] = [
  { id: SETTINGS_PAGES.general, group: 'system', look: { icon: 'lucide/settings' }, name: 'page.general' },
  { id: SETTINGS_PAGES.notices, group: 'system', look: { icon: 'toolwindows/notifications' }, name: 'page.notices' },
  { id: SETTINGS_PAGES.canvases, group: 'system', look: { icon: 'canvas-default' }, name: 'page.canvases' },
  { id: SETTINGS_PAGES.appearance, group: 'system', look: { icon: 'lucide/contrast' }, name: 'page.appearance' },
  { id: SETTINGS_PAGES.shortcuts, group: 'system', look: { icon: 'lucide/keyboard' }, name: 'page.shortcuts' },
  { id: SETTINGS_PAGES.uiPlugins, group: 'system', look: { icon: 'lucide/puzzle' }, name: 'page.uiPlugins', opensFirstChild: true },
  { id: SETTINGS_PAGES.uiPluginsInstalled, parent: SETTINGS_PAGES.uiPlugins, isTab: true, name: 'page.installed' },
  { id: SETTINGS_PAGES.uiPluginsMarket, parent: SETTINGS_PAGES.uiPlugins, isTab: true, name: 'page.market' },
  { id: SETTINGS_PAGES.about, group: 'system', look: { icon: 'lucide/info' }, name: 'page.about' },
  { id: SETTINGS_PAGES.chat, group: 'components', look: { plugin: '@openatelier/component-chat' }, name: 'page.chat' },
  { id: SETTINGS_PAGES.files, group: 'components', look: { plugin: '@openatelier/component-files' }, name: 'page.files' },
  { id: SETTINGS_PAGES.terminal, group: 'components', look: { plugin: '@openatelier/component-terminal' }, name: 'page.terminal' },
  { id: SETTINGS_PAGES.hostOverview, group: 'host', look: { icon: 'lucide/activity' }, name: 'page.hostOverview' },
  { id: SETTINGS_PAGES.models, group: 'host', look: { icon: 'lucide/cpu' }, name: 'page.models' },
  { id: SETTINGS_PAGES.agentMarket, group: 'host', look: { icon: 'lucide/bot' }, name: 'page.agentMarket' },
  { id: SETTINGS_PAGES.agentMarketInstalled, parent: SETTINGS_PAGES.agentMarket, isUnlisted: true, isTab: true, name: 'page.installed' },
  { id: SETTINGS_PAGES.agentRoles, group: 'host', look: { icon: 'lucide/user' }, name: 'page.agentRoles' },
  { id: SETTINGS_PAGES.agentPresets, group: 'host', look: { icon: 'lucide/sliders-horizontal' }, name: 'page.agentPresets' },
  { id: SETTINGS_PAGES.usage, group: 'host', look: { icon: 'lucide/chart-column' }, name: 'page.usage' },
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
