/**
 * The shown canvas's color for what is drawn in it outside the canvas's own stage: the line around the focused card and
 * its edge (主人 12-21; the interface's accent is a fixed blue, theme-tokens.ts). The canvas gives the shell its color
 * through `ctx.accentColor`; the shell writes it as one variable on the element the theme's tokens are on, so a new color
 * is one property write: no theme change goes out and nothing re-renders.
 * @module
 */
import { DEFAULT_PROJECT_COLOR, projectColorVar, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { AccentColorService, AccentColorSource } from '../contract.ts'

/** The variable the shown canvas's color is written to. */
export const CANVAS_TONE_TOKEN = '--oa-canvas-tone'

/**
 * Write a canvas color on an element.
 * @param element - the element the theme's tokens are on: a token there reads the color only from it or above.
 * @param color - the canvas color.
 */
export function writeCanvasTone(element: HTMLElement, color: ProjectColorName): void {
  element.style.setProperty(CANVAS_TONE_TOKEN, projectColorVar(color))
}

/** Provides `ctx.accentColor`: the newest source's color is shown, the default canvas color before any. */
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

  /** Stop following and take the color off the element. */
  dispose(): void {
    this.releaseSource?.()
    this.element.style.removeProperty(CANVAS_TONE_TOKEN)
    this.shown = undefined
  }

  private show(color: ProjectColorName): void {
    if (color === this.shown) return
    this.shown = color
    writeCanvasTone(this.element, color)
  }
}
