/**
 * The palette (G1, S8 种类色, 卡片实现规格 3.1): ten named hues that kinds, link lines and grid tiles take their color
 * from. The shell's theme gives each name its value as the CSS variable {@link paletteToken} names; a component names
 * its color here and draws it through {@link paletteVar}, so no package keeps a color of its own.
 * @module
 */

/** Every name of the palette, in S8's order: sky, lime and apricot with their light and deep shades, orchid, paper, graphite. */
export const PALETTE_NAMES = [
  'sky', 'sky-light', 'lime', 'lime-light', 'lime-deep', 'orchid', 'apricot', 'apricot-light', 'paper', 'graphite',
] as const

/** A name of the palette. */
export type PaletteName = typeof PALETTE_NAMES[number]

/** A name outside the palette draws in graphite (卡片实现规格 3.1). */
const FALLBACK: PaletteName = 'graphite'

/**
 * The CSS variable that holds a hue.
 * @param name - the hue.
 * @returns the variable's name.
 */
export function paletteToken(name: PaletteName): `--oa-hue-${PaletteName}` {
  return `--oa-hue-${name}`
}

/**
 * The CSS value that draws in a hue.
 * @param name - the hue; one outside the palette, as a plugin may give, draws in graphite.
 * @returns `var(--oa-hue-…)`.
 */
export function paletteVar(name: string): string {
  const known = PALETTE_NAMES.find(candidate => candidate === name) ?? FALLBACK
  return `var(${paletteToken(known)})`
}
