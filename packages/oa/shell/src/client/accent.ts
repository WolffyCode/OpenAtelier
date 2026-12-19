/**
 * The interface's accent follows the shown canvas's color (主人 12-19). The canvas gives the shell its color through
 * `ctx.accentColor`; the shell writes the accent family on the element the theme's tokens are on, and every token
 * that draws the accent reads those four variables, so a new color is four property writes: no theme change goes out,
 * nothing re-renders, no element is made again.
 * @module
 */
import { DEFAULT_PROJECT_COLOR, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { AccentColorService, AccentColorSource } from '../contract.ts'
import { accentFamilyOf, type AccentFamily } from './accent-family.ts'
import { projectColorValue } from './theme-tokens.ts'

/** The variable each color of the family is written to. */
export const ACCENT_TOKENS: Readonly<Record<keyof AccentFamily, string>> = {
  tone: '--oa-tone-primary',
  fill: '--oa-accent-fill',
  fillHover: '--oa-accent-fill-hover',
  words: '--oa-fg-on-accent',
}

/**
 * The accent family's variables for a canvas color.
 * @param color - the canvas color.
 * @returns variable name → `#rrggbb`.
 */
export function accentPropertiesOf(color: ProjectColorName): Readonly<Record<string, string>> {
  const family = accentFamilyOf(projectColorValue(color))
  return Object.fromEntries(Object.entries(ACCENT_TOKENS).map(([role, token]) => [token, family[role as keyof AccentFamily]]))
}

/**
 * Write a canvas color's accent family on an element.
 * @param element - the element the theme's tokens are on: a token there reads the family only from it or above.
 * @param color - the canvas color.
 */
export function writeAccent(element: HTMLElement, color: ProjectColorName): void {
  for (const [token, value] of Object.entries(accentPropertiesOf(color))) element.style.setProperty(token, value)
}

/** Provides `ctx.accentColor`: the newest source's color is the accent, the default canvas color before any. */
export class AccentPresenter implements AccentColorService {
  private releaseSource: (() => void) | undefined
  private shown: ProjectColorName | undefined

  /** @param element - the element the theme's tokens are on (the presenter writes them on body). */
  constructor(private readonly element: HTMLElement) {
    this.show(DEFAULT_PROJECT_COLOR)
  }

  provide(source: AccentColorSource): () => void {
    this.releaseSource?.()
    const follow = () => { this.show(source.getSnapshot() ?? DEFAULT_PROJECT_COLOR) }
    const stopFollowing = source.subscribe(follow)
    const release = () => {
      stopFollowing()
      this.releaseSource = undefined
    }
    this.releaseSource = release
    follow()
    return () => {
      // A newer source replaced it already: that one stays.
      if (this.releaseSource !== release) return
      release()
      this.show(DEFAULT_PROJECT_COLOR)
    }
  }

  /** Stop following and take the family off the element. */
  dispose(): void {
    this.releaseSource?.()
    for (const token of Object.values(ACCENT_TOKENS)) this.element.style.removeProperty(token)
    this.shown = undefined
  }

  private show(color: ProjectColorName): void {
    if (color === this.shown) return
    this.shown = color
    writeAccent(this.element, color)
  }
}
