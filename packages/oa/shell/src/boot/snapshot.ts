/**
 * What the shell leaves on this device for the boot screen, which draws before any plugin runs (S16 二): the language
 * the window last spoke, the bars of the canvas it last showed and the icons it last drew. The icon table is React,
 * which the boot screen does not have, so it draws the markup the shell kept. The shell is the only writer; the boot
 * screen reads it, and the shell draws its bars from it until the canvas gives the shown canvas's own.
 * @module
 */
import type { BarArrangement, BarLayout } from '../contract.ts'
import { layoutOf } from '../client/bar-layout.ts'

/** Where the snapshot is kept on this device. */
const STORAGE_KEY = 'openatelier.shell.boot-snapshot'

/** The icons the boot screen draws besides the bar buttons': the canvas button's square and the failed page's sign. */
export const BOOT_GLYPHS = { canvas: 'canvas-default', warning: 'status/warning' } as const

/** One of {@link BOOT_GLYPHS}. */
export type BootGlyph = keyof typeof BOOT_GLYPHS

/** One bar button as last drawn: its width, and its icon as SVG markup when it drew one (the zoom chip is text). */
export interface BootButton {
  readonly width: number
  readonly icon?: string
}

/** The snapshot as kept. */
export interface BootSnapshot {
  /** The language the window last spoke, a locale id. */
  readonly language: string
  /** Each bar button as last drawn, by the button's registration id. */
  readonly buttons: Readonly<Record<string, BootButton>>
  /** How wide the canvas button was last drawn, the canvas's name in it; undefined before it ever was. */
  readonly canvasWidth?: number
  /** The other icons, as SVG markup. */
  readonly glyphs: Readonly<Partial<Record<BootGlyph, string>>>
  /** Where the buttons were on the canvas last shown, as drawn; undefined before any canvas was. */
  readonly layout?: BarLayout
  /** Whether that canvas's bars were hidden. */
  readonly isHidden?: true
}

/** @returns whether a value is a record of strings. */
function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.values(value).every(entry => typeof entry === 'string')
}

/** @returns whether a value is a kept bar button. */
function isBootButton(value: unknown): value is BootButton {
  if (typeof value !== 'object' || value === null) return false
  const { width, icon } = value as Record<string, unknown>
  return typeof width === 'number' && (icon === undefined || typeof icon === 'string')
}

/** @returns whether a value is a record of kept bar buttons. */
function isButtonRecord(value: unknown): value is Record<string, BootButton> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.values(value).every(isBootButton)
}

/**
 * @param value - what was stored.
 * @returns the snapshot it holds, or undefined when it is not one.
 */
function snapshotOf(value: unknown): BootSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { language, buttons, canvasWidth, glyphs, layout, isHidden } = value as Record<string, unknown>
  const hasCanvasWidth = typeof canvasWidth === 'number'
  const isCanvasWidthValid = canvasWidth === undefined || hasCanvasWidth
  const keptLayout = layoutOf(layout)
  const isLayoutValid = layout === undefined || keptLayout !== undefined
  const isHiddenValid = isHidden === undefined || isHidden === true
  const isSnapshot = typeof language === 'string' && isButtonRecord(buttons) && isCanvasWidthValid && isStringRecord(glyphs)
    && isLayoutValid && isHiddenValid
  if (!isSnapshot) return undefined
  return {
    language, buttons, glyphs,
    ...hasCanvasWidth ? { canvasWidth } : {},
    ...keptLayout === undefined ? {} : { layout: keptLayout },
    ...isHidden === true ? { isHidden } : {},
  }
}

/**
 * The bars the window boots with: the shown canvas's as last kept, the system default before any was.
 * @param storage - the device's storage.
 * @returns the arrangement.
 */
export function bootedArrangement(storage: Pick<Storage, 'getItem'>): BarArrangement {
  const snapshot = readBootSnapshot(storage)
  return { layout: snapshot?.layout, isHidden: snapshot?.isHidden === true }
}

/**
 * Read the snapshot. Anything that does not read as one counts as none: the boot screen then draws grey blocks.
 * @param storage - the device's storage.
 * @returns the snapshot; undefined when none is kept, it is not one, or the storage refuses.
 */
export function readBootSnapshot(storage: Pick<Storage, 'getItem'>): BootSnapshot | undefined {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    return raw === null ? undefined : snapshotOf(JSON.parse(raw))
  } catch (error) {
    // Storage off, or the stored text is not JSON: the boot screen draws as on a first start.
    console.warn('oa-shell: cannot read the boot snapshot', error)
    return undefined
  }
}

/**
 * Keep the snapshot, writing only when it changed.
 * @param storage - the device's storage.
 * @param snapshot - what to keep.
 */
export function keepBootSnapshot(storage: Pick<Storage, 'getItem' | 'setItem'>, snapshot: BootSnapshot): void {
  const text = JSON.stringify(snapshot)
  try {
    if (storage.getItem(STORAGE_KEY) === text) return
    storage.setItem(STORAGE_KEY, text)
  } catch (error) {
    // The device refused: the next start draws the bar buttons as grey blocks, nothing else is lost.
    console.warn('oa-shell: cannot keep the boot snapshot', error)
  }
}
