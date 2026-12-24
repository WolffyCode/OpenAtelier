/** A plugin as the pages draw it, in the interface language: from the Host's list, or one that comes with the application. @module */
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import { drawnIcon, iconNamed } from '@openatelier/ui-brand/client/icons'
import { PALETTE_NAMES } from '@openatelier/ui-brand/client/palette'
import { PLAIN_PLUGIN_ICON, type PluginIcon, type PluginIcons } from '@openatelier/ui-brand/client/plugin-icons'
import type { DeclaredIcon, InstalledPlugin, MarketPlugin, PluginCategory, PluginOrigin } from '../types.ts'
import type { MarketLocaleKey } from './locales.ts'
import { packageOf, sourceOf, type SystemPlugin } from './system-plugins.ts'

/** One version, in the interface language. */
export interface ShownRelease {
  readonly version: string
  readonly publishedAt?: string
  readonly notes: readonly string[]
}

/** What the pages draw of a plugin. */
export interface ShownPlugin {
  readonly id: string
  readonly title: string
  readonly about: string
  readonly icon: PluginIcon
  readonly category: PluginCategory | 'system'
  /** Undefined for one that comes with the application. */
  readonly origin?: PluginOrigin
  readonly author?: string
  readonly publishedAt?: string
  readonly source?: string
  readonly downloads?: { readonly total: number; readonly countedAt: string }
  readonly preview?: string
  readonly offered?: { readonly version: string; readonly size: number }
  readonly needsApp?: string
  readonly isDesktopOnly: boolean
  /** Newest first; none for one that comes with the application. */
  readonly releases: readonly ShownRelease[]
  readonly adds: readonly string[]
  readonly abilities?: readonly string[]
  readonly listName?: string
  readonly installed?: Omit<InstalledPlugin, 'keeps'> & { readonly keeps?: string }
  /** Its page of the settings, while it may have one. */
  readonly page?: string
}

/** What turns the Host's plugins into drawn ones. */
export interface Wording {
  readonly resolve: (text: LocalizedText) => string
  readonly t: (key: MarketLocaleKey) => string
  readonly icons: PluginIcons
}

/** Who makes what comes with the application. */
const OUR_NAME = 'WolffyCode'

/**
 * The icon a plugin declares, safe to draw.
 * @param icon - as its manifest gives it; undefined for none.
 * @returns the icon; the plain one in place of what is missing or unknown.
 */
export function iconOf(icon: DeclaredIcon | undefined): PluginIcon {
  if (icon === undefined) return PLAIN_PLUGIN_ICON
  const { glyph } = icon
  return {
    glyph: typeof glyph === 'string' ? iconNamed(glyph) : drawnIcon(glyph.paths, glyph.isFilled),
    color: PALETTE_NAMES.find(name => name === icon.color) ?? PLAIN_PLUGIN_ICON.color,
  }
}

/**
 * A plugin of the Host's list.
 * @param plugin - the plugin.
 * @param wording - the interface language and the icons.
 * @returns it as it is drawn.
 */
export function shownPlugin(plugin: MarketPlugin, { resolve, icons }: Wording): ShownPlugin {
  const { title, description, icon, releases, adds, abilities, installed, ...facts } = plugin
  return {
    ...facts, title: resolve(title), about: resolve(description),
    // An installed one has given its icon to everybody.
    icon: installed === undefined ? iconOf(icon) : icons.of(plugin.id),
    releases: releases.map(({ notes, ...release }) => ({ ...release, notes: notes.map(resolve) })),
    adds: adds.map(resolve),
    ...abilities === undefined ? {} : { abilities: abilities.map(resolve) },
    ...installed === undefined ? {} : installedPart(installed, resolve),
  }
}

function installedPart({ keeps, ...installed }: InstalledPlugin, resolve: Wording['resolve']): Pick<ShownPlugin, 'installed' | 'page'> {
  return {
    installed: { ...installed, ...keeps === undefined ? {} : { keeps: resolve(keeps) } },
    ...installed.settingsPage === undefined ? {} : { page: installed.settingsPage },
  }
}

/**
 * A plugin that comes with the application.
 * @param plugin - the plugin.
 * @param wording - the interface language and the icons.
 * @returns it as it is drawn.
 */
export function shownSystemPlugin(plugin: SystemPlugin, { t, icons }: Wording): ShownPlugin {
  const id = packageOf(plugin)
  return {
    id, title: t(`system.${plugin.key}`), about: t(`system.${plugin.key}.about`), icon: icons.of(id), category: 'system',
    author: OUR_NAME, source: sourceOf(plugin), isDesktopOnly: false, releases: [], adds: t(`system.${plugin.key}.adds`).split('\n'),
    ...plugin.page === undefined ? {} : { page: plugin.page },
  }
}
