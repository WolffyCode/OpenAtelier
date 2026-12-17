/**
 * Keep what the boot screen draws on the next start (S16 二): after the bars are drawn, each bar button's width and
 * icon as drawn, the two other icons the boot screen needs, and the window's language. The boot screen has no React, so it
 * gets the drawn markup; the icon table stays the one source.
 * @module
 */
import { useEffect, useRef } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { BOOT_GLYPHS, keepBootSnapshot, readBootSnapshot, type BootButton, type BootGlyph } from '../boot/snapshot.ts'
import { BAR_EDGES, type BarLayout } from './bar-layout.ts'
import { UNIT_ATTRIBUTE } from './Bars.tsx'

/** Attribute on the hidden copy of each glyph, valued with its name in the snapshot. */
const GLYPH_ATTRIBUTE = 'data-oa-boot-glyph'
/** The canvas button's square draws its icon at this size (CanvasMenu.tsx ColorSquare), as the boot screen does. */
const CANVAS_GLYPH_PX = 13

/** What the shell keeps the snapshot from. */
export interface BootLookSource {
  /** Where the buttons are, so buttons no longer on any bar are not kept. */
  readonly layout: BarLayout
  /** The language the window speaks now; the frame draws again when it changes. */
  readonly languageOf: () => string
  /** The device's storage. */
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>
}

/** @returns whether a name is one of the boot screen's glyphs. */
function isBootGlyph(name: string): name is BootGlyph {
  return Object.hasOwn(BOOT_GLYPHS, name)
}

/**
 * @param layout - where the buttons are.
 * @returns every button id on a bar.
 */
function placedIds(layout: BarLayout): ReadonlySet<string> {
  return new Set(BAR_EDGES.flatMap(edge => [...layout[edge].start, ...layout[edge].end]))
}

/**
 * Keep the snapshot after every drawing of the frame; it is written only when it changed. A button not drawn now
 * (folded into 「⋯」) keeps the icon it had when it last was.
 * @param props - the layout, the window's language and the storage.
 * @returns hidden copies of the glyphs the bars do not draw.
 */
export function BootLookKeeper({ layout, languageOf, storage }: BootLookSource) {
  const glyphs = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const frame = glyphs.current?.parentElement
    if (frame === null || frame === undefined) return
    // As XML, so the markup names the SVG namespace the boot screen parses it in; HTML's serialization leaves it out.
    const serializer = new XMLSerializer()
    const kept = readBootSnapshot(storage)
    const placed = placedIds(layout)
    const drawn = new Map<string, BootButton>()
    for (const unit of frame.querySelectorAll(`[${UNIT_ATTRIBUTE}]`)) {
      const id = unit.getAttribute(UNIT_ATTRIBUTE)
      // The unit has no box of its own (display: contents): the button's is its first child's.
      const width = Math.round(unit.firstElementChild?.getBoundingClientRect().width ?? 0)
      const icon = unit.querySelector('svg')
      if (id === null) continue
      drawn.set(id, icon === null ? { width } : { width, icon: serializer.serializeToString(icon) })
    }
    const buttons = Object.fromEntries(
      [...Object.entries(kept?.buttons ?? {}), ...drawn].filter(([id]) => placed.has(id)),
    )
    const keptGlyphs: Partial<Record<BootGlyph, string>> = {}
    for (const copy of glyphs.current?.querySelectorAll(`[${GLYPH_ATTRIBUTE}]`) ?? []) {
      const name = copy.getAttribute(GLYPH_ATTRIBUTE)
      const icon = copy.querySelector('svg')
      if (name !== null && isBootGlyph(name) && icon !== null) keptGlyphs[name] = serializer.serializeToString(icon)
    }
    keepBootSnapshot(storage, { language: languageOf(), buttons, glyphs: keptGlyphs })
  })
  return <span ref={glyphs} hidden aria-hidden='true'>
    <span {...{ [GLYPH_ATTRIBUTE]: 'canvas' }}><Icon name={BOOT_GLYPHS.canvas} size={CANVAS_GLYPH_PX} /></span>
    <span {...{ [GLYPH_ATTRIBUTE]: 'warning' }}><Icon name={BOOT_GLYPHS.warning} /></span>
  </span>
}
