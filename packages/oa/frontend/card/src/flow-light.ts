/**
 * The picture of the light that goes round a card's edge (StatusFlow in CardStatus.tsx, Canvas.module.css .statusFlow).
 *
 * The light is a conic gradient in a square as wide as the card is wide and high together. Drawn by the stylesheet, that
 * square is painted at its full size, and a large card's alone took a fifth of the memory the compositor has for the
 * whole window: while the card was resized the old and the new square did not fit side by side, and every card was left
 * out of the frame (0323). A conic gradient is the same at every size, so it is painted once in a small picture that the
 * compositor stretches and turns.
 * @module
 */

/** The picture's side: its texels are finer round the middle than the gradient's steps on any card. */
const PICTURE_SIZE = 512
/** Colors laid between two stops: the canvas mixes in sRGB, the stylesheet's gradients in Oklab. */
const STEPS_BETWEEN_STOPS = 12
/** The canvas counts a gradient's angle from three o'clock, the stylesheet from twelve. */
const QUARTER_TURN_DEG = 90
/** Where the round starts, clockwise from twelve: a line standing still has its bright half over the card's top. */
const ROUND_STARTS_AT_DEG = 75

/** The custom properties the stylesheet gives the light's colors in, tail to head. */
const SHADE_PROPERTIES = ['--oa-flow-tail', '--oa-flow-middle', '--oa-flow-body', '--oa-flow-head'] as const
/** The property whose change says the light has another color: every shade comes from the same one. */
export const FLOW_COLOR_PROPERTY = SHADE_PROPERTIES[3]

/** A color at a share of the round, 0 to 1. */
interface Stop {
  readonly at: number
  readonly color: string
}

function stopsOf([tail, middle, body, head]: readonly string[]): readonly Stop[] {
  return [
    { at: 0.5, color: 'transparent' },
    { at: 0.64, color: tail ?? '' },
    { at: 0.78, color: middle ?? '' },
    { at: 0.88, color: body ?? '' },
    { at: 0.95, color: head ?? '' },
    { at: 1, color: 'transparent' },
  ]
}

function paint(shades: readonly string[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = PICTURE_SIZE
  canvas.height = PICTURE_SIZE
  const context = canvas.getContext('2d')
  if (context === null) {
    throw /* plain-error: Chromium always gives so small a canvas a context. */ new Error('canvas: no 2D context for the light on a card')
  }
  const middle = PICTURE_SIZE / 2
  const startAngle = (ROUND_STARTS_AT_DEG - QUARTER_TURN_DEG) * Math.PI / 180
  const gradient = context.createConicGradient(startAngle, middle, middle)
  gradient.addColorStop(0, 'transparent')
  const stops = stopsOf(shades)
  for (const [index, stop] of stops.entries()) {
    gradient.addColorStop(stop.at, stop.color)
    const next = stops[index + 1]
    if (next === undefined) break
    for (let step = 1; step < STEPS_BETWEEN_STOPS; step += 1) {
      const share = step / STEPS_BETWEEN_STOPS
      const mixed = `color-mix(in oklab, ${next.color} ${String(share * 100)}%, ${stop.color})`
      gradient.addColorStop(stop.at + (next.at - stop.at) * share, mixed)
    }
  }
  context.fillStyle = gradient
  context.fillRect(0, 0, PICTURE_SIZE, PICTURE_SIZE)
  return canvas
}

/**
 * The picture of the light in the colors an element's style gives it. Cards with the same colors share one.
 * @param element - the element the stylesheet sets the light's colors on.
 * @returns the cached raster for this canvas; undefined where no stylesheet applies.
 */
export function flowLightOf(element: Element, picturesByShades: Map<string, HTMLCanvasElement>): HTMLCanvasElement | undefined {
  const style = getComputedStyle(element)
  const shades = SHADE_PROPERTIES.map(property => style.getPropertyValue(property).trim())
  if (shades.includes('')) return undefined
  const key = shades.join('|')
  const known = picturesByShades.get(key)
  if (known !== undefined) return known
  const picture = paint(shades)
  picturesByShades.set(key, picture)
  return picture
}
