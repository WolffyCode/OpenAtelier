/**
 * The icon of each plugin. A plugin says once how it looks, a drawing and a color; whatever shows the plugin, such as its
 * cards, the empty card's list, the bars and the settings, asks here by the plugin's package name.
 * @module @openatelier/ui-brand/client/plugin-icons
 */
import type { CSSProperties } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon, iconNamed, type IconName } from './icons.tsx'
import { paletteVar, type PaletteName } from './palette.ts'
import css from './PluginIcons.module.css'

/** How a plugin looks. */
export interface PluginIcon {
  readonly glyph: IconName
  readonly color: PaletteName
}

/** What a plugin gives that says nothing about its looks. */
export const PLAIN_PLUGIN_ICON: PluginIcon = { glyph: 'lucide/puzzle', color: 'graphite' }

/** A second icon was given for one plugin. */
export const OA_PLUGIN_ICON_EXISTS = 'OA_PLUGIN_ICON_EXISTS'

/** `ctx.pluginIcons`. */
export interface PluginIcons {
  /**
   * Say how a plugin looks.
   * @param pluginId - its package name; one that has an icon already throws `OA_PLUGIN_ICON_EXISTS`.
   * @param icon - its icon.
   * @returns take it away again.
   */
  register(pluginId: string, icon: PluginIcon): () => void
  /**
   * How a plugin looks.
   * @param pluginId - its package name.
   * @returns its icon; {@link PLAIN_PLUGIN_ICON} for one that gave none. The same object until it changes.
   */
  of(pluginId: string): PluginIcon
  /**
   * Whether a plugin gave an icon.
   * @param pluginId - its package name.
   * @returns whether it did.
   */
  has(pluginId: string): boolean
  /** Changes with every icon that comes or goes. */
  readonly revision: HostObservable<number>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The icons of the plugins, provided by `@openatelier/ui-brand`. */
    pluginIcons: PluginIcons
  }
}

/** The service name of {@link PluginIcons}. */
export const PLUGIN_ICONS_SERVICE = 'pluginIcons'

/** The icons given so far. */
export class PluginIconRegistry implements PluginIcons {
  private readonly icons = new Map<string, PluginIcon>()
  private readonly listeners = new Set<() => void>()
  private count = 0
  readonly revision: HostObservable<number> = {
    getSnapshot: () => this.count,
    subscribe: (listener) => {
      this.listeners.add(listener)
      return () => { this.listeners.delete(listener) }
    },
  }

  register(pluginId: string, { glyph, color }: PluginIcon): () => void {
    if (this.icons.has(pluginId)) throw new HarnessError(`${pluginId} has an icon already`, OA_PLUGIN_ICON_EXISTS)
    // A plugin made for another version may name a drawing this one lacks.
    const icon: PluginIcon = { glyph: iconNamed(glyph), color }
    this.icons.set(pluginId, icon)
    this.changed()
    return () => {
      if (this.icons.get(pluginId) !== icon) return
      this.icons.delete(pluginId)
      this.changed()
    }
  }

  of(pluginId: string): PluginIcon {
    return this.icons.get(pluginId) ?? PLAIN_PLUGIN_ICON
  }

  has(pluginId: string): boolean {
    return this.icons.has(pluginId)
  }

  private changed(): void {
    this.count += 1
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * Say how a plugin looks, for as long as it is loaded.
 * @param ctx - the plugin's browser context; it need not wait for the service.
 * @param pluginId - its package name.
 * @param icon - its icon.
 */
export function declarePluginIcon(ctx: Context, pluginId: string, icon: PluginIcon): void {
  ctx.inject([PLUGIN_ICONS_SERVICE], (scope) => {
    scope.effect(() => scope.pluginIcons.register(pluginId, icon), `${pluginId}: icon`)
  })
}

/** The class of a dark square an icon stands in; its size, corners and place are the user's of the class. */
export const PLUGIN_TILE_CLASS = css.tile

/** The variable {@link PLUGIN_TILE_CLASS} takes its color from. */
const PLUGIN_COLOR_VARIABLE = '--oa-plugin-color'

/**
 * Give what is drawn below an element a plugin's color.
 * @param icon - the plugin's icon.
 * @returns the element's style.
 */
export function pluginColorStyle({ color }: Pick<PluginIcon, 'color'>): CSSProperties {
  const variable: Readonly<Record<string, string>> = { [PLUGIN_COLOR_VARIABLE]: paletteVar(color) }
  return variable
}

/** The corners of a tile, as a part of its side. */
const TILE_CORNER = 0.27
/** The drawing takes half of the side. It is enlarged from its own size, lines included, so every icon has the same weight. */
const TILE_GLYPH = 0.5
const GLYPH_SIZE = 24

/**
 * A plugin's icon in its dark square.
 * @param props - the icon, the side of the square in px and a class for its place.
 * @returns the tile.
 */
export function PluginTile({ icon, size, className = '' }: { readonly icon: PluginIcon; readonly size: number; readonly className?: string | undefined }) {
  const scale: Readonly<Record<string, number>> = { '--oa-plugin-glyph-scale': size * TILE_GLYPH / GLYPH_SIZE }
  const borderRadius = Math.round(size * TILE_CORNER)
  const style: CSSProperties = { ...pluginColorStyle(icon), ...scale, width: size, height: size, borderRadius }
  return <span className={`${css.tile} ${className}`} style={style} data-oa-plugin-tile="">
    <Icon name={icon.glyph} size={GLYPH_SIZE} className={css.glyph} />
  </span>
}
