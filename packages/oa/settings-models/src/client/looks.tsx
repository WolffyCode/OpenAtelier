/**
 * The pictures, colors and names of CLIs and their providers, for every page that shows one.
 * @module @openatelier/settings-models/client/looks
 */
import type { CSSProperties, ReactNode } from 'react'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar, type PaletteName } from '@openatelier/ui-brand/client/palette'
import type { CliSettings, ProviderSettings } from '../types.ts'
import { MODELS_LOCALE } from './locales.ts'
import css from './Looks.module.css'

const CLI_COLORS: Readonly<Record<string, PaletteName>> = { deepseek: 'sky', claude: 'apricot', codex: 'paper', reclaude: 'orchid' }
const COLORS: readonly PaletteName[] = ['sky', 'lime', 'apricot', 'orchid', 'sky-light', 'lime-deep', 'apricot-light', 'graphite']
/** Each size a picture comes in, in pixels, with its corner and what stands in it. */
const SIZES = {
  48: { corner: 13, mark: 24, letter: 17 }, 42: { corner: 12, mark: 21, letter: 16 }, 40: { corner: 11, mark: 20, letter: 17 },
  38: { corner: 11, mark: 20, letter: 16 }, 28: { corner: 8, mark: 15, letter: 13 },
  34: { corner: 10, mark: 17, letter: 14 }, 30: { corner: 9, mark: 16, letter: 13 },
  26: { corner: 8, mark: 14, letter: 12 }, 20: { corner: 6, mark: 12, letter: 11 },
} as const

/** The width of a picture in pixels. */
export type TileSize = keyof typeof SIZES

/** @param cli - a CLI. @returns its color. */
export function cliColor({ icon = '' }: Pick<CliSettings, 'icon'>): PaletteName {
  return CLI_COLORS[icon] ?? 'graphite'
}

/** @param color - a color. @returns the style that gives it to what is drawn below, as `--models-color`. */
export function colorStyle(color: PaletteName): CSSProperties {
  return { '--models-color': paletteVar(color) } as CSSProperties
}

/** @param name - a name. @returns a color that goes with it. */
export function nameColor(name: string): PaletteName {
  const sum = Array.from(name, letter => letter.codePointAt(0) ?? 0).reduce((total, code) => total + code, 0)
  return COLORS[sum % COLORS.length] ?? 'graphite'
}

/** Draw the ground of a picture, with a mark or a letter on it. */
export function Tile({ color, size, children }: {
  readonly color: PaletteName
  readonly size: TileSize
  /** Draws what stands on it, given how large that is. */
  readonly children: (mark: number) => ReactNode
}) {
  const { corner, mark, letter } = SIZES[size]
  const measures = {
    '--tile-size': `${String(size)}px`, '--tile-corner': `${String(corner)}px`, '--tile-letter': `${String(letter)}px`,
  } as CSSProperties
  return <span className={css.tile} style={{ ...colorStyle(color), ...measures }}>{children(mark)}</span>
}

/** Draw the picture of a CLI. */
export function CliTile({ cli, size = 48 }: { readonly cli: Pick<CliSettings, 'icon'>; readonly size?: TileSize }) {
  return <Tile color={cliColor(cli)} size={size}>{mark => <CliMark cliId={cli.icon} size={mark} />}</Tile>
}

/** What tells a provider's picture. */
export type PicturedProvider = Pick<ProviderSettings, 'isFixed' | 'way' | 'name'>

/**
 * Draw the picture of a provider: its CLI's for the one it comes with and for an organization, a terminal for a command, else its
 * first letter.
 */
export function ProviderTile({ cli, provider, size = 40 }: {
  readonly cli: Pick<CliSettings, 'icon'>
  readonly provider: PicturedProvider
  readonly size?: TileSize
}) {
  if (provider.isFixed || provider.way === 'organization') return <CliTile cli={cli} size={size} />
  if (provider.way === 'command') return <Tile color={cliColor(cli)} size={size}>{mark => <Icon name="lucide/terminal" size={mark} />}</Tile>
  const letter = /[\p{L}\p{N}]/u.exec(provider.name)?.[0].toUpperCase() ?? '?'
  return <Tile color={nameColor(provider.name)} size={size}>{() => letter}</Tile>
}

/**
 * Name a provider the way the settings do.
 * @param locale - `ctx.locale`, once this plugin is there; read again when the language changes.
 * @param provider - the provider.
 * @returns its name, or what the CLI's own account is called.
 */
export function providerNameIn(locale: Pick<LocaleRuntime, 'bind'>, { way, name }: Pick<ProviderSettings, 'way' | 'name'>): string {
  return way === 'own' ? locale.bind(MODELS_LOCALE)('own.name') : name
}
