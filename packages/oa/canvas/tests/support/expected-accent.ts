/** Browser probes for accent-dependent styles in both the card fixture and the whole window. */
import type { Page } from 'playwright'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { accentFamilyOf } from '../../../shell/src/client/accent-family.ts'
import { projectColorValue } from '../../../shell/src/client/theme-tokens.ts'

/** Get Chromium's serialization of the planned colors independently of the window's theme variables.
 * @param page - the assembled window or card fixture.
 * @param color - the chosen or previewed canvas color.
 * @returns the computed colors and outlines.
 */
export async function expectedAccent(page: Page, color: ProjectColorName) {
  const family = accentFamilyOf(projectColorValue(color))
  return page.evaluate(({ tone, fill, words }) => {
    const probe = document.createElement('div')
    document.body.append(probe)
    const background = (value: string) => {
      probe.style.backgroundColor = value
      return getComputedStyle(probe).backgroundColor
    }
    const shadow = (value: string) => {
      probe.style.boxShadow = value
      return getComputedStyle(probe).boxShadow
    }
    const mix = (percent: number, ground = 'transparent') => `color-mix(in srgb, ${tone} ${percent}%, ${ground})`
    const expected = {
      fill: background(fill),
      words: background(words),
      ring: background(mix(88)),
      glow: background(mix(42)),
      tab: background(mix(21, '#191a1c')),
      stroke: shadow(`inset 0 0 0 1px ${mix(48, '#191a1c')}`),
      focus: shadow(`inset 0 0 0 1px ${tone}, 0 0 0 3px ${mix(25)}`),
    }
    probe.remove()
    return expected
  }, family)
}
