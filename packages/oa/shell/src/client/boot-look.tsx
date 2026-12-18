/**
 * Keep what the boot screen draws on the next start (S16 二): after the bars are drawn, the shown canvas's bars (where
 * the buttons are, whether hidden), each bar button's width and icon as drawn, the two other icons the boot screen
 * needs, and the window's language. The boot screen has no React, so it
 * gets the drawn markup; the icon table stays the one source.
 * @module
 */
import { useEffect, useRef } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { BOOT_GLYPHS, keepBootSnapshot, readBootSnapshot, type BootButton, type BootGlyph } from '../boot/snapshot.ts'
import type { BarLayout } from '../contract.ts'
import { BAR_EDGES, idsOn } from './bar-layout.ts'
import { UNIT_ATTRIBUTE, drawnCanvasButtonWidth, unitBox, watchBarSizes } from './Bars.tsx'

/** Attribute on the hidden copy of each glyph, valued with its name in the snapshot. */
const GLYPH_ATTRIBUTE = 'data-oa-boot-glyph'
/** The canvas button's square draws its icon at this size (CanvasMenu.tsx ColorSquare), as the boot screen does. */
const CANVAS_GLYPH_PX = 13
/** Widths are kept to a hundredth of a pixel: a whole pixel per button adds up along a bar, finer only rewrites it. */
const WIDTH_STEPS_PER_PX = 100
/**
 * A change of size alone (the zoom chip's percentage, a canvas renamed) is kept once the bars have stood this long, and
 * at once when the window goes away: the next start draws what was there at the end, not every step on the way
 * (审查: 11 minutes of zooming wrote the whole snapshot 275 times, 1.87MB).
 */
export const BOOT_LOOK_SETTLE_MS = 1000

/** What the shell keeps the snapshot from. */
export interface BootLookSource {
  /** Where the shown canvas's buttons are: kept, and buttons no longer on any of its bars are not. */
  readonly layout: BarLayout
  /** Whether the shown canvas's bars are hidden. */
  readonly isHidden: boolean
  /** The language the window speaks now; the frame draws again when it changes. */
  readonly languageOf: () => string
  /** The device's storage. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>
}

/** @returns whether a name is one of the boot screen's glyphs. */
function isBootGlyph(name: string): name is BootGlyph {
  return Object.hasOwn(BOOT_GLYPHS, name)
}

/** @returns a drawn width as kept. */
function keptWidth(width: number): number {
  return Math.round(width * WIDTH_STEPS_PER_PX) / WIDTH_STEPS_PER_PX
}

/**
 * @param layout - where the buttons are.
 * @returns every button id on a bar.
 */
function placedIds(layout: BarLayout): ReadonlySet<string> {
  return new Set(BAR_EDGES.flatMap(edge => idsOn(layout[edge])))
}

/**
 * Keep the snapshot when what the boot screen draws from changes: at once for the bars' layout, their being hidden and
 * the language; for a bar's buttons drawn at another size (the zoom chip's percentage, the canvas renamed), once they
 * stand still for {@link BOOT_LOOK_SETTLE_MS}, and at once as the window goes away. It is written only when it changed,
 * and never before the web fonts are in: the bars are first drawn in the fallback font, narrower, and a window closed
 * then would leave the next boot screen's parts narrower than the shell's (过目单 156). A button not drawn now (folded
 * into 「⋯」) keeps the icon and width it had when it last was, the canvas button its width while its placeholder
 * stands in.
 * @param props - the shown canvas's bars, the window's language and the storage.
 * @returns hidden copies of the glyphs the bars do not draw.
 */
export function BootLookKeeper({ layout, isHidden, languageOf, storage }: BootLookSource) {
  const glyphs = useRef<HTMLSpanElement>(null)
  const language = languageOf()
  useEffect(() => {
    const frame = glyphs.current?.parentElement
    if (frame === null || frame === undefined) return
    const keep = () => {
      // As XML, so the markup names the SVG namespace the boot screen parses it in; HTML's serialization leaves it out.
      const serializer = new XMLSerializer()
      const kept = readBootSnapshot(storage)
      const placed = placedIds(layout)
      const drawn = new Map<string, BootButton>()
      for (const unit of frame.querySelectorAll(`[${UNIT_ATTRIBUTE}]`)) {
        const id = unit.getAttribute(UNIT_ATTRIBUTE)
        if (id === null) continue
        const width = keptWidth(unitBox(unit).width)
        const icon = unit.querySelector('svg')
        drawn.set(id, icon === null ? { width } : { width, icon: serializer.serializeToString(icon) })
      }
      const buttons = Object.fromEntries(
        [...Object.entries(kept?.buttons ?? {}), ...drawn].filter(([id]) => placed.has(id)),
      )
      const drawnCanvasWidth = drawnCanvasButtonWidth(frame)
      const canvasWidth = drawnCanvasWidth === undefined ? kept?.canvasWidth : keptWidth(drawnCanvasWidth)
      const keptGlyphs: Partial<Record<BootGlyph, string>> = {}
      for (const copy of glyphs.current?.querySelectorAll(`[${GLYPH_ATTRIBUTE}]`) ?? []) {
        const name = copy.getAttribute(GLYPH_ATTRIBUTE)
        const icon = copy.querySelector('svg')
        if (name !== null && isBootGlyph(name) && icon !== null) keptGlyphs[name] = serializer.serializeToString(icon)
      }
      keepBootSnapshot(storage, {
        language, buttons, glyphs: keptGlyphs, layout,
        ...canvasWidth === undefined ? {} : { canvasWidth },
        ...isHidden ? { isHidden: true as const } : {},
      })
    }
    let isGone = false
    let stopWatching: (() => void) | undefined
    let settling: ReturnType<typeof setTimeout> | undefined
    const keepOnceSettled = () => {
      if (settling !== undefined) clearTimeout(settling)
      settling = setTimeout(() => {
        settling = undefined
        keep()
      }, BOOT_LOOK_SETTLE_MS)
    }
    const keepBeforeLeaving = () => {
      if (settling === undefined) return
      clearTimeout(settling)
      settling = undefined
      keep()
    }
    window.addEventListener('pagehide', keepBeforeLeaving)
    document.fonts.ready.then(() => {
      if (isGone) return
      keep()
      stopWatching = watchBarSizes(frame, keepOnceSettled)
    }).catch((error: unknown) => { console.error('shell: the boot look was not kept', error) })
    return () => {
      isGone = true
      stopWatching?.()
      window.removeEventListener('pagehide', keepBeforeLeaving)
      if (settling !== undefined) clearTimeout(settling)
    }
  }, [layout, isHidden, language, storage])
  return <span ref={glyphs} hidden aria-hidden='true'>
    <span {...{ [GLYPH_ATTRIBUTE]: 'canvas' }}><Icon name={BOOT_GLYPHS.canvas} size={CANVAS_GLYPH_PX} /></span>
    <span {...{ [GLYPH_ATTRIBUTE]: 'warning' }}><Icon name={BOOT_GLYPHS.warning} /></span>
  </span>
}
