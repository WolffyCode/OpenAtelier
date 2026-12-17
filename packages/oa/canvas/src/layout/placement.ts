/**
 * Where a card goes when the canvas places it: never over another card, always one gap away, and only inside the
 * canvas range (S14 画布模式规格 七). Only a card the user drags can overlap; on a range of one screen with no room
 * left, a placed card goes over the cards at its usual place. Ported from OpenAtelier 1.x
 * `client-core/src/layout/placement.ts` (1.20.1-alpha).
 * @module
 */
import type { CanvasBounds } from '../extent.ts'
import { CARD_GAP, CARD_HEAD_HEIGHT, rectsOverlap, type Extent, type Point, type WorldRect } from './world.ts'

/** How far from a right-click point a free spot may be before the card simply goes at the point. */
const NEAR_REACH_PX = 300
const BOTH_SIDES = 2

function grownBy(rect: WorldRect, margin: number): WorldRect {
  return { x: rect.x - margin, y: rect.y - margin, w: rect.w + margin * BOTH_SIDES, h: rect.h + margin * BOTH_SIDES }
}

function blockersOf(rect: WorldRect, others: readonly WorldRect[]): WorldRect[] {
  const padded = grownBy(rect, CARD_GAP)
  return others.filter(other => rectsOverlap(padded, other))
}

/** One axis of a rectangle pushed between two edges; when it is longer than the space, its start stays on the first. */
function clampedStart(start: number, length: number, low: number | undefined, high: number | undefined): number {
  const belowHigh = high === undefined ? start : Math.min(start, high - length)
  return low === undefined ? belowHigh : Math.max(belowHigh, low)
}

/**
 * A rectangle pushed inside the range, its size kept; one wider or taller than the range keeps its left or top edge on
 * the range's.
 * @param rect - the rectangle.
 * @param bounds - the canvas range.
 * @returns the rectangle inside the range.
 */
export function clampIntoBounds(rect: WorldRect, bounds: CanvasBounds): WorldRect {
  return {
    ...rect,
    x: clampedStart(rect.x, rect.w, bounds.left, bounds.right),
    y: clampedStart(rect.y, rect.h, bounds.top, bounds.bottom),
  }
}

/**
 * A resized rectangle stopped at the range: a side the drag takes past the range's edge stays on that edge, the
 * opposite side where it is (S14 五, 图 11).
 * @param rect - where the drag puts it.
 * @param bounds - the canvas range.
 * @returns the rectangle inside the range.
 */
export function clampResizeIntoBounds(rect: WorldRect, bounds: CanvasBounds): WorldRect {
  const left = bounds.left === undefined ? rect.x : Math.max(rect.x, bounds.left)
  const top = bounds.top === undefined ? rect.y : Math.max(rect.y, bounds.top)
  const right = bounds.right === undefined ? rect.x + rect.w : Math.min(rect.x + rect.w, bounds.right)
  const bottom = bounds.bottom === undefined ? rect.y + rect.h : Math.min(rect.y + rect.h, bounds.bottom)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** A side of the range a moved or resized card was stopped at, and the stretch of it the card lies along. */
export interface BoundsHit {
  readonly side: 'left' | 'top' | 'right' | 'bottom'
  /** The edge's world coordinate: x for left and right, y for top and bottom. */
  readonly at: number
  /** Where the card lies along the edge, in world coordinates. */
  readonly from: number
  readonly to: number
}

/**
 * The sides of the range a drag was stopped at: where the drag wanted the card past an edge and it was kept on it.
 * @param wanted - where the drag would put the card.
 * @param kept - where the range let it go.
 * @param bounds - the canvas range.
 * @returns one hit for each side it was stopped at, none while it is inside.
 */
export function boundsHitsOf(wanted: WorldRect, kept: WorldRect, bounds: CanvasBounds): BoundsHit[] {
  const across = { from: kept.y, to: kept.y + kept.h }
  const down = { from: kept.x, to: kept.x + kept.w }
  const hits: BoundsHit[] = []
  if (bounds.left !== undefined && wanted.x < bounds.left) hits.push({ side: 'left', at: bounds.left, ...across })
  if (bounds.right !== undefined && wanted.x + wanted.w > bounds.right) hits.push({ side: 'right', at: bounds.right, ...across })
  if (bounds.top !== undefined && wanted.y < bounds.top) hits.push({ side: 'top', at: bounds.top, ...down })
  if (bounds.bottom !== undefined && wanted.y + wanted.h > bounds.bottom) hits.push({ side: 'bottom', at: bounds.bottom, ...down })
  return hits
}

/**
 * Whether a rectangle lies inside the range.
 * @param rect - the rectangle.
 * @param bounds - the canvas range.
 * @returns true when no side of it is past the range's.
 */
export function isInsideBounds(rect: WorldRect, bounds: CanvasBounds): boolean {
  const isPastLeft = bounds.left !== undefined && rect.x < bounds.left
  const isPastRight = bounds.right !== undefined && rect.x + rect.w > bounds.right
  const isPastTop = bounds.top !== undefined && rect.y < bounds.top
  const isPastBottom = bounds.bottom !== undefined && rect.y + rect.h > bounds.bottom
  return !isPastLeft && !isPastRight && !isPastTop && !isPastBottom
}

/**
 * Whether a spot is free: it overlaps nothing and keeps one gap from every card.
 * @param rect - the spot.
 * @param others - the cards already there.
 * @returns true when free.
 */
export function isClearSpot(rect: WorldRect, others: readonly WorldRect[]): boolean {
  return blockersOf(rect, others).length === 0
}

/**
 * Slide rightwards from `start` until the spot is free, jumping past the blocking cards each time, so cards placed in
 * a row line up.
 * @param start - the first spot tried.
 * @param others - the cards already there.
 * @returns the first free spot to the right.
 */
export function slideRightToClear(start: WorldRect, others: readonly WorldRect[]): WorldRect {
  let candidate = start
  let blockers = blockersOf(candidate, others)
  while (blockers.length > 0) {
    candidate = { ...candidate, x: Math.max(...blockers.map(blocker => blocker.x + blocker.w)) + CARD_GAP }
    blockers = blockersOf(candidate, others)
  }
  return candidate
}

/**
 * Slide downwards from `start` until the spot is free, jumping past the blocking cards each time: how a card moved
 * into a range that grows down finds room (S14 三).
 * @param start - the first spot tried.
 * @param others - the cards already there.
 * @returns the first free spot below.
 */
export function slideDownToClear(start: WorldRect, others: readonly WorldRect[]): WorldRect {
  let candidate = start
  let blockers = blockersOf(candidate, others)
  while (blockers.length > 0) {
    candidate = { ...candidate, y: Math.max(...blockers.map(blocker => blocker.y + blocker.h)) + CARD_GAP }
    blockers = blockersOf(candidate, others)
  }
  return candidate
}

/**
 * Slide leftwards from `start` until the spot is free, jumping past the blocking cards each time: one of the four ways
 * a card taken off a stack looks for room (S10 三).
 * @param start - the first spot tried.
 * @param others - the cards already there.
 * @returns the first free spot to the left.
 */
export function slideLeftToClear(start: WorldRect, others: readonly WorldRect[]): WorldRect {
  let candidate = start
  let blockers = blockersOf(candidate, others)
  while (blockers.length > 0) {
    candidate = { ...candidate, x: Math.min(...blockers.map(blocker => blocker.x)) - CARD_GAP - candidate.w }
    blockers = blockersOf(candidate, others)
  }
  return candidate
}

/**
 * Slide upwards from `start` until the spot is free, jumping past the blocking cards each time: one of the four ways
 * a card taken off a stack looks for room (S10 三).
 * @param start - the first spot tried.
 * @param others - the cards already there.
 * @returns the first free spot above.
 */
export function slideUpToClear(start: WorldRect, others: readonly WorldRect[]): WorldRect {
  let candidate = start
  let blockers = blockersOf(candidate, others)
  while (blockers.length > 0) {
    candidate = { ...candidate, y: Math.min(...blockers.map(blocker => blocker.y)) - CARD_GAP - candidate.h }
    blockers = blockersOf(candidate, others)
  }
  return candidate
}

/** Candidate left or top edges from `origin` on: the origin and one gap past every card, ascending. */
function candidateEdges(origin: number, others: readonly WorldRect[], axis: 'x' | 'y'): number[] {
  const edges = others.map(other => axis === 'x' ? other.x + other.w + CARD_GAP : other.y + other.h + CARD_GAP)
  return [...new Set([origin, ...edges])].filter(edge => edge >= origin).toSorted((first, second) => first - second)
}

function isInside(rect: WorldRect, area: WorldRect): boolean {
  const isWithinX = rect.x >= area.x && rect.x + rect.w <= area.x + area.w
  return isWithinX && rect.y >= area.y && rect.y + rect.h <= area.y + area.h
}

/** A free spot inside an area, top to bottom and left to right; undefined when none fits. */
function firstFreeIn(size: Extent, area: WorldRect, others: readonly WorldRect[]): WorldRect | undefined {
  for (const y of candidateEdges(area.y, others, 'y')) {
    for (const x of candidateEdges(area.x, others, 'x')) {
      const rect = { x, y, ...size }
      if (isInside(rect, area) && isClearSpot(rect, others)) return rect
    }
  }
  return undefined
}

/** The range as an area, when it is bounded on every side (固定一屏). */
function closedAreaOf(bounds: CanvasBounds): WorldRect | undefined {
  const { left, top, right, bottom } = bounds
  if (left === undefined || top === undefined || right === undefined || bottom === undefined) return undefined
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** Rows below `row` in a range that grows down, from the range's left edge: the first free spot (S14 七). */
function nextRowsBelow(row: WorldRect, others: readonly WorldRect[], bounds: CanvasBounds): WorldRect {
  const left = bounds.left ?? row.x
  for (const y of candidateEdges(row.y, others, 'y').filter(edge => edge > row.y)) {
    for (const x of candidateEdges(left, others, 'x')) {
      const rect = { ...row, x, y }
      if (isInsideBounds(rect, bounds) && isClearSpot(rect, others)) return rect
    }
  }
  // Below every card there is always room in a range that grows down.
  const lowest = Math.max(row.y, ...others.map(other => other.y + other.h + CARD_GAP))
  return { ...row, x: left, y: lowest }
}

/**
 * The first free spot from `start`, the way cards line up (K10, S14 七): rightwards in its row; where the range ends
 * the row and the canvas grows down, row by row below it from the range's left edge; in a range of one screen, the
 * first free spot in it; when none is free, at `start` pushed inside the range, over the cards there.
 * @param start - the usual place.
 * @param others - the cards already there.
 * @param bounds - the canvas range.
 * @returns the card's rectangle.
 */
export function findSpotFrom(start: WorldRect, others: readonly WorldRect[], bounds: CanvasBounds): WorldRect {
  const row = { ...start, y: clampedStart(start.y, start.h, bounds.top, bounds.bottom) }
  const slid = slideRightToClear(row, others)
  if (isInsideBounds(slid, bounds)) return slid
  if (bounds.bottom === undefined) return nextRowsBelow(row, others, bounds)
  const area = closedAreaOf(bounds)
  const free = area === undefined ? undefined : firstFreeIn({ w: start.w, h: start.h }, area, others)
  return free ?? clampIntoBounds(start, bounds)
}

/**
 * To the right of a source card, top edges aligned, one gap away; further right while blocked (spec 4-01), and on
 * inside the range as {@link findSpotFrom} goes on.
 * @param size - the new card's size.
 * @param source - the card it opens from.
 * @param others - the cards already there.
 * @param bounds - the canvas range.
 * @returns the new card's rectangle.
 */
export function placeBeside(size: Extent, source: WorldRect, others: readonly WorldRect[], bounds: CanvasBounds): WorldRect {
  return findSpotFrom({ x: source.x + source.w + CARD_GAP, y: source.y, ...size }, others, bounds)
}

/** The part of `area` inside the range. */
function areaWithin(area: WorldRect, bounds: CanvasBounds): WorldRect {
  const left = Math.max(area.x, bounds.left ?? area.x)
  const top = Math.max(area.y, bounds.top ?? area.y)
  const right = Math.min(area.x + area.w, bounds.right ?? area.x + area.w)
  const bottom = Math.min(area.y + area.h, bounds.bottom ?? area.y + area.h)
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
}

/**
 * A free spot inside the viewport and the range, top to bottom and left to right, one gap from the viewport's edges;
 * when none fits, from the top-left of that area on as {@link findSpotFrom} goes.
 * @param size - the new card's size.
 * @param viewport - the visible world rectangle.
 * @param others - the cards already there.
 * @param bounds - the canvas range.
 * @returns the new card's rectangle.
 */
export function placeInView(size: Extent, viewport: WorldRect, others: readonly WorldRect[], bounds: CanvasBounds): WorldRect {
  const area = areaWithin(grownBy(viewport, -CARD_GAP), bounds)
  return firstFreeIn(size, area, others) ?? findSpotFrom({ x: area.x, y: area.y, ...size }, others, bounds)
}

function distanceBetween(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

/**
 * In the middle of the view, over any card there: where search opens a card when no card has the focus (S12 一, 5.1);
 * pushed inside the range.
 * @param size - the new card's size.
 * @param viewport - the visible world rectangle.
 * @param bounds - the canvas range.
 * @returns the new card's rectangle.
 */
export function placeInViewCentre(size: Extent, viewport: WorldRect, bounds: CanvasBounds): WorldRect {
  return clampIntoBounds({ x: viewport.x + (viewport.w - size.w) / 2, y: viewport.y + (viewport.h - size.h) / 2, ...size }, bounds)
}

/**
 * A card put down where the user points, as if held by its header: the header's centre on the point, over any card
 * there (卡片实现规格 D1, S10 §4); where that leaves the range, the whole card is pushed inside it.
 * @param size - the new card's size.
 * @param pointer - the world point.
 * @param bounds - the canvas range.
 * @returns the new card's rectangle.
 */
export function placeHeadAt(size: Extent, pointer: Point, bounds: CanvasBounds): WorldRect {
  return clampIntoBounds({ x: pointer.x - size.w / 2, y: pointer.y - CARD_HEAD_HEIGHT / 2, ...size }, bounds)
}

/**
 * Top-left at a given point, pushed inside the range; when taken, the nearest free spot in the range within 300
 * pixels; when none, at the point anyway (overlapping, as the user chose the spot).
 * @param size - the new card's size.
 * @param at - the world point clicked.
 * @param others - the cards already there.
 * @param bounds - the canvas range.
 * @returns the new card's rectangle.
 */
export function placeNear(size: Extent, at: Point, others: readonly WorldRect[], bounds: CanvasBounds): WorldRect {
  const atPoint = clampIntoBounds({ x: at.x, y: at.y, ...size }, bounds)
  if (isClearSpot(atPoint, others)) return atPoint
  const xs = [atPoint.x, ...others.flatMap(other => [other.x + other.w + CARD_GAP, other.x - size.w - CARD_GAP])]
  const ys = [atPoint.y, ...others.flatMap(other => [other.y + other.h + CARD_GAP, other.y - size.h - CARD_GAP])]
  const [nearest] = xs
    .flatMap(x => ys.map(y => ({ x, y, ...size })))
    .filter(rect => distanceBetween(rect, atPoint) <= NEAR_REACH_PX && isInsideBounds(rect, bounds) && isClearSpot(rect, others))
    .toSorted((first, second) => distanceBetween(first, atPoint) - distanceBetween(second, atPoint))
  return nearest ?? atPoint
}

/** Where a card outside a new range goes, and whether it lies over cards there (固定一屏 with no room left). */
export interface FitMove<Id extends string> {
  readonly id: Id
  readonly rect: WorldRect
  /** It goes over the cards at its place, so it is drawn on top of them. */
  readonly isOnTop: boolean
}

/**
 * Where the cards outside a new range go when the canvas changes to it (S14 三, 图 09): each first to the nearest edge;
 * where that lays it on another card, on the way the range grows (right, else down) to the first free spot; in a range
 * of one screen, the first free spot in it, and with none, at the edge over the cards there. Cards already inside stay.
 * @param cards - the canvas's open cards.
 * @param bounds - the new range.
 * @returns the moves, none when every card is inside.
 */
export function planFitInto<Id extends string>(
  cards: readonly { readonly id: Id; readonly rect: WorldRect }[], bounds: CanvasBounds,
): FitMove<Id>[] {
  const placed = cards.filter(card => isInsideBounds(card.rect, bounds)).map(card => card.rect)
  const outside = cards
    .filter(card => !isInsideBounds(card.rect, bounds))
    .toSorted((first, second) => first.rect.y - second.rect.y || first.rect.x - second.rect.x)
  const moves: FitMove<Id>[] = []
  for (const card of outside) {
    const move = fitMoveOf(card.id, clampIntoBounds(card.rect, bounds), placed, bounds)
    placed.push(move.rect)
    moves.push(move)
  }
  return moves
}

function fitMoveOf<Id extends string>(id: Id, atEdge: WorldRect, placed: readonly WorldRect[], bounds: CanvasBounds): FitMove<Id> {
  if (isClearSpot(atEdge, placed)) return { id, rect: atEdge, isOnTop: false }
  if (bounds.right === undefined) return { id, rect: slideRightToClear(atEdge, placed), isOnTop: false }
  if (bounds.bottom === undefined) return { id, rect: slideDownToClear(atEdge, placed), isOnTop: false }
  const area = closedAreaOf(bounds)
  const free = area === undefined ? undefined : firstFreeIn({ w: atEdge.w, h: atEdge.h }, area, placed)
  if (free !== undefined) return { id, rect: free, isOnTop: false }
  return { id, rect: atEdge, isOnTop: true }
}
