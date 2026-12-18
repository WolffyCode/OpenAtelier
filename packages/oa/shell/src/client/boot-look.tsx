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
import { BAR_EDGES } from './bar-layout.ts'
import { UNIT_ATTRIBUTE, drawnCanvasButtonWidth, unitBox, watchBarSizes } from './Bars.tsx'

/** Attribute on the hidden copy of each glyph, valued with its name in the snapshot. */
const GLYPH_ATTRIBUTE = 'data-oa-boot-glyph'
/** The canvas button's square draws its icon at this size (CanvasMenu.tsx ColorSquare), as the boot screen does. */
const CANVAS_GLYPH_PX = 13
/** Widths are kept to a hundredth of a pixel: a whole pixel per button adds up along a bar, finer only rewrites it. */
const WIDTH_STEPS_PER_PX = 100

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
  return new Set(BAR_EDGES.flatMap(edge => [...layout[edge].start, ...layout[edge].end]))
}

/**
 * Keep the snapshot after every drawing of the frame and whenever a bar's buttons are drawn at another size (the canvas
 * renamed); it is written only when it changed, and never before the web fonts are in: the bars are first drawn in the
 * fallback font, narrower, and a window closed then would leave the next boot screen's parts narrower than the shell's
 * (过目单 156). A button not drawn now (folded into 「⋯」) keeps the icon and width it
 * had when it last was, the canvas button its width while its placeholder stands in.
 * @param props - the shown canvas's bars, the window's language and the storage.
 * @returns hidden copies of the glyphs the bars do not draw.
 */
export function BootLookKeeper({ layout, isHidden, languageOf, storage }: BootLookSource) {
  const glyphs = useRef<HTMLSpanElement>(null)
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
        language: languageOf(), buttons, glyphs: keptGlyphs, layout,
        ...canvasWidth === undefined ? {} : { canvasWidth },
        ...isHidden ? { isHidden: true as const } : {},
      })
    }
    let isGone = false
    let stopWatching: (() => void) | undefined
    document.fonts.ready.then(() => {
      if (isGone) return
      keep()
      stopWatching = watchBarSizes(frame, keep)
    }).catch((error: unknown) => { console.error('shell: the boot look was not kept', error) })
    return () => {
      isGone = true
      stopWatching?.()
    }
  })
  return <span ref={glyphs} hidden aria-hidden='true'>
    <span {...{ [GLYPH_ATTRIBUTE]: 'canvas' }}><Icon name={BOOT_GLYPHS.canvas} size={CANVAS_GLYPH_PX} /></span>
    <span {...{ [GLYPH_ATTRIBUTE]: 'warning' }}><Icon name={BOOT_GLYPHS.warning} /></span>
  </span>
}
