import { visibleShareOf } from './camera.ts'
import type { AreaInsets, AreaSize, Camera, WorldRect } from './world.ts'
type CardId = string
type CanvasMarkLevel = 'info' | 'action'
type CanvasMark = { level: CanvasMarkLevel; word: string }
const SEEN_SHARE = 0.5
/** A lone dot's middle is this far in from the bar's inner edge (稿子 edgeDots: 8 px dot, 7 in). */
export const DOT_INSET_PX = 7
/** A dot with a count is 18 across, so its middle is this far in. */
export const COUNT_DOT_INSET_PX = 11
/** Dots this close or closer along one edge become one with a count. */
export const MERGE_DISTANCE_PX = 28

/** Higher first: something waiting for the user is above something to read (琥珀 over 紫). */
const LEVEL_RANK: Readonly<Record<CanvasMarkLevel, number>> = { action: 2, info: 1 }

/** An edge of the canvas. */
export type EdgeSide = 'top' | 'right' | 'bottom' | 'left'

/** A card that may get a dot: where it is drawn, and its mark. */
export interface MarkedCard {
  readonly id: CardId
  readonly rect: WorldRect
  readonly mark: CanvasMark
}

/** One dot: one card off screen, or several whose dots came 28 or less apart. */
export interface EdgeDot {
  /** Its cards, the one whose mark it shows first. */
  readonly cards: readonly CardId[]
  /** The highest mark among its cards. */
  readonly mark: CanvasMark
  readonly side: EdgeSide
  /** Its middle, in pixels of the canvas area. */
  readonly x: number
  readonly y: number
}
/** A dot before dots close together are merged: its card and where on which edge. */
interface PlacedDot {
  readonly card: MarkedCard
  readonly side: EdgeSide
  readonly x: number
  readonly y: number
}

/**
 * Where a card's dot goes: on the edge the line from the screen's middle to the card's middle leaves by.
 * @param card - the card.
 * @param camera - the camera.
 * @param frame - the part of the canvas area inside the bars, in pixels.
 * @returns the dot.
 */
function placeDot(card: MarkedCard, camera: Camera, frame: WorldRect): PlacedDot {
  const middleX = frame.x + frame.w / 2
  const middleY = frame.y + frame.h / 2
  const towardX = (card.rect.x + card.rect.w / 2 - camera.x) * camera.zoom - middleX
  const towardY = (card.rect.y + card.rect.h / 2 - camera.y) * camera.zoom - middleY
  const reachX = Math.max(0, frame.w / 2 - DOT_INSET_PX)
  const reachY = Math.max(0, frame.h / 2 - DOT_INSET_PX)
  const stepsToSides = towardX === 0 ? Infinity : reachX / Math.abs(towardX)
  const stepsToTopOrBottom = towardY === 0 ? Infinity : reachY / Math.abs(towardY)
  const isSideways = stepsToSides <= stepsToTopOrBottom
  const steps = Math.min(stepsToSides, stepsToTopOrBottom)
  const x = middleX + towardX * steps
  const y = middleY + towardY * steps
  if (isSideways) return { card, side: towardX > 0 ? 'right' : 'left', x, y }
  return { card, side: towardY > 0 ? 'bottom' : 'top', x, y }
}

/**
 * @param side - an edge.
 * @param dot - a dot on it.
 * @returns how far along that edge the dot is.
 */
function alongEdge(side: EdgeSide, dot: { readonly x: number; readonly y: number }): number {
  return side === 'left' || side === 'right' ? dot.y : dot.x
}

/**
 * One dot for dots close together on one edge: at their middle, a little further in to fit its count.
 * @param first - the first dot of the run.
 * @param rest - the others, in order along the edge.
 * @param frame - the part of the canvas area inside the bars.
 * @returns the dot.
 */
function mergedDot(first: PlacedDot, rest: readonly PlacedDot[], frame: WorldRect): EdgeDot {
  const run = [first, ...rest]
  const { side } = first
  let shown = first
  for (const dot of rest) {
    if (LEVEL_RANK[dot.card.mark.level] > LEVEL_RANK[shown.card.mark.level]) shown = dot
  }
  const cards = [shown.card.id, ...run.filter(dot => dot !== shown).map(dot => dot.card.id)]
  const along = run.reduce((total, dot) => total + alongEdge(side, dot), 0) / run.length
  const inset = run.length > 1 ? COUNT_DOT_INSET_PX : DOT_INSET_PX
  const across = {
    left: frame.x + inset,
    right: frame.x + frame.w - inset,
    top: frame.y + inset,
    bottom: frame.y + frame.h - inset,
  }[side]
  const isSideways = side === 'left' || side === 'right'
  return { cards, mark: shown.card.mark, side, x: isSideways ? across : along, y: isSideways ? along : across }
}

/**
 * The dots at the edges.
 * @param cards - the cards with a mark, the mark shown first at the same level first.
 * @param camera - the camera.
 * @param area - the canvas area.
 * @param insets - the bars around it.
 * @returns the dots; none for a card with more than half of it in sight.
 */
export function edgeDotsOf(cards: readonly MarkedCard[], camera: Camera, area: AreaSize, insets: AreaInsets): readonly EdgeDot[] {
  const frame = {
    x: insets.left,
    y: insets.top,
    w: area.width - insets.left - insets.right,
    h: area.height - insets.top - insets.bottom,
  }
  const placed = cards
    .filter(card => visibleShareOf(camera, card.rect, area) < SEEN_SHARE)
    .map(card => placeDot(card, camera, frame))
  const dots: EdgeDot[] = []
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const onSide = placed.filter(dot => dot.side === side).toSorted((left, right) => alongEdge(side, left) - alongEdge(side, right))
    let first: PlacedDot | undefined
    let rest: PlacedDot[] = []
    for (const dot of onSide) {
      const last = rest.at(-1) ?? first
      const isClose = last !== undefined && alongEdge(side, dot) - alongEdge(side, last) <= MERGE_DISTANCE_PX
      if (first === undefined || !isClose) {
        if (first !== undefined) dots.push(mergedDot(first, rest, frame))
        first = dot
        rest = []
        continue
      }
      rest.push(dot)
    }
    if (first !== undefined) dots.push(mergedDot(first, rest, frame))
  }
  return dots
}
