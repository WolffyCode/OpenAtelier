/**
 * A canvas's color square (S13 一): the canvas color as a diagonal gradient, the default canvas icon in white on it. The
 * one drawing of it for the canvas button, the canvas menu, the naming card and the「去哪一张」chooser.
 * @module
 */
import type { CSSProperties } from 'react'
import { Icon } from './icons.tsx'
import { projectColorVar, type ProjectColorName } from './palette.ts'

/** Where it is drawn: a chooser's group head (16), the canvas button (20), the naming card (22), a canvas menu row (24). */
export type CanvasSquareSize = 'chip' | 'button' | 'naming' | 'row'

/** Side, corner radius and icon size of each size, in px (S13 一、二, S11 2.10 稿子 .chg .cvsq). */
const SQUARE_SIZES: Readonly<Record<CanvasSquareSize, { readonly side: number; readonly radius: number; readonly icon: number }>> = {
  chip: { side: 16, radius: 4, icon: 10 },
  button: { side: 20, radius: 5, icon: 13 },
  naming: { side: 22, radius: 6, icon: 13 },
  row: { side: 24, radius: 6, icon: 14 },
}

/** The naming card's square follows the color pointed at (S13 五), fading into it. */
const NAMING_FADE = 'background 220ms ease-out'
/** The lighter end of the gradient: the color 85%, the rest the white the icon is drawn in. */
const GRADIENT_LIGHT_SHARE = '85%'

/**
 * @param props - the canvas's color name and where the square is drawn.
 * @returns the square, hidden from assistive technology: the canvas's name says which canvas it is.
 */
export function CanvasSquare({ color, size }: { readonly color: ProjectColorName; readonly size: CanvasSquareSize }) {
  const { side, radius, icon } = SQUARE_SIZES[size]
  const canvasColor = projectColorVar(color)
  const style: CSSProperties & { cornerShape: 'round' } = {
    display: 'grid',
    flex: 'none',
    placeItems: 'center',
    width: side,
    height: side,
    borderRadius: radius,
    cornerShape: 'round',
    color: 'var(--dsw-alias-label-on-color)',
    background: `linear-gradient(135deg, color-mix(in srgb, ${canvasColor} ${GRADIENT_LIGHT_SHARE}, var(--dsw-alias-label-on-color)), ${canvasColor})`,
    ...size === 'naming' ? { transition: NAMING_FADE } : {},
  }
  return <span style={style} data-oa-canvas-square={size} aria-hidden='true'><Icon name='canvas-default' size={icon} /></span>
}
