/**
 * The plugins that come with the application, which nobody can install or remove. They are listed by hand: a package of
 * the application is not by itself something a user knows.
 * @module
 */
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'

/** What names a system plugin in the copy. */
export const SYSTEM_PLUGIN_KEYS = [
  'canvas', 'chat', 'chatTree', 'editor', 'files', 'terminal', 'notices', 'search', 'filePicker', 'settings', 'market',
] as const
/** One of {@link SYSTEM_PLUGIN_KEYS}. */
export type SystemPluginKey = typeof SYSTEM_PLUGIN_KEYS[number]

/** A plugin that comes with the application. */
export interface SystemPlugin {
  readonly key: SystemPluginKey
  /** Its folder in the application's repository, which is also the last part of its package name. */
  readonly folder: string
  /** The page of the settings it is set on. */
  readonly page?: string
}

const TERMINAL_PAGE = 'terminal'

/** In the order they are listed. */
export const SYSTEM_PLUGINS: readonly SystemPlugin[] = [
  { key: 'canvas', folder: 'canvas', page: SETTINGS_PAGES.canvases },
  { key: 'chat', folder: 'component-chat', page: SETTINGS_PAGES.chat },
  { key: 'chatTree', folder: 'component-chat-tree' },
  { key: 'editor', folder: 'component-editor' },
  { key: 'files', folder: 'component-files', page: SETTINGS_PAGES.files },
  { key: 'terminal', folder: 'component-terminal', page: TERMINAL_PAGE },
  { key: 'notices', folder: 'notices', page: SETTINGS_PAGES.notices },
  { key: 'search', folder: 'search' },
  { key: 'filePicker', folder: 'file-picker' },
  { key: 'settings', folder: 'settings', page: SETTINGS_PAGES.general },
  { key: 'market', folder: 'plugin-market', page: SETTINGS_PAGES.uiPluginsMarket },
]

/** @param plugin - a system plugin. @returns its package name, under which it gives its icon. */
export function packageOf({ folder }: SystemPlugin): string {
  return `@openatelier/${folder}`
}

/** @param plugin - a system plugin. @returns the page of its source code. */
export function sourceOf({ folder }: SystemPlugin): string {
  return `https://github.com/WolffyCode/OpenAtelier/tree/release/packages/oa/${folder}`
}
