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

/** The hues things are told apart by when nobody gave them one. */
const NAME_COLORS: readonly PaletteName[] = ['sky', 'lime', 'apricot', 'orchid', 'sky-light', 'lime-deep', 'apricot-light', 'graphite']

/**
 * The hue of something nobody gave one.
 * @param name - what the user knows it by.
 * @returns the hue, always the same for the same name.
 */
export function nameColor(name: string): PaletteName {
  const sum = Array.from(name, letter => letter.codePointAt(0) ?? 0).reduce((total, code) => total + code, 0)
  return NAME_COLORS[sum % NAME_COLORS.length] ?? FALLBACK
}

/**
 * The letter that stands for something without a picture.
 * @param name - what the user knows it by.
 * @returns its first letter or digit.
 */
export function initialOf(name: string): string {
  return /[\p{L}\p{N}]/u.exec(name)?.[0].toUpperCase() ?? '?'
}

/**
 * The canvas colors (S13 四.2, 令牌.css --project-color-1～9): openIdea's nine project colors, in the order a new canvas
 * takes the next unused one. A canvas keeps the name; the shell's theme gives each its value.
 */
export const PROJECT_COLOR_NAMES = ['purple', 'blue', 'teal', 'green', 'orange', 'rose', 'gold', 'lake', 'olive'] as const

/** A canvas color's name. */
export type ProjectColorName = typeof PROJECT_COLOR_NAMES[number]

/** A new canvas, and a name outside the set, take purple (令牌.css --project). */
export const DEFAULT_PROJECT_COLOR: ProjectColorName = 'purple'

/** Each name's number in 令牌.css, whose order is openIdea's and not the order a new canvas takes them in. */
const PROJECT_COLOR_NUMBERS: Readonly<Record<ProjectColorName, number>> = {
  orange: 1, gold: 2, olive: 3, lake: 4, blue: 5, rose: 6, purple: 7, teal: 8, green: 9,
}

/**
 * The canvas color a stored name stands for; a record from before the names, or a bad one, reads as the default.
 * @param name - a stored name, which may be anything.
 * @returns the name when it is one of the canvas colors, else the default.
 */
export function projectColorOf(name: string): ProjectColorName {
  return PROJECT_COLOR_NAMES.find(candidate => candidate === name) ?? DEFAULT_PROJECT_COLOR
}

/**
 * The CSS variable that holds a canvas color.
 * @param name - the color.
 * @returns the variable's name.
 */
export function projectColorToken(name: ProjectColorName): `--oa-project-color-${number}` {
  return `--oa-project-color-${PROJECT_COLOR_NUMBERS[name]}`
}

/**
 * The CSS value that draws in a canvas color.
 * @param name - the canvas color name.
 * @returns `var(--oa-project-color-…)`.
 */
export function projectColorVar(name: ProjectColorName): string {
  return `var(${projectColorToken(name)})`
}
