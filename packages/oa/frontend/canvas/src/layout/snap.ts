/**
 * Snapping a moved or resized card to the cards in sight (spec 4-06, 4-07, 演示页 05-手势.js snapMove): left to left,
 * right to right, and edge to edge with the 12-pixel gap; each axis snaps to its nearest candidate within 8 screen
 * pixels, and every candidate at that same distance draws its guide. A resize snaps only the sides it moves.
 * @module
 */
import { CARD_GAP, type Extent, type WorldRect } from './world.ts'

/** How near, in screen pixels, an edge has to come before it snaps. */
export const SNAP_PX = 8

/** A guide drawn while a card snaps, in world coordinates. */
export type SnapGuide =
  /** A vertical line where two left or two right edges meet. */
  | { readonly kind: 'vertical'; readonly x: number; readonly y1: number; readonly y2: number }
  /** A horizontal line where two top or two bottom edges meet. */
  | { readonly kind: 'horizontal'; readonly y: number; readonly x1: number; readonly x2: number }
  /** The 12-pixel gap between two cards side by side, starting at `x`. */
  | { readonly kind: 'gap-across'; readonly x: number; readonly y: number }
  /** The 12-pixel gap between two cards one above the other, starting at `y`. */
  | { readonly kind: 'gap-down'; readonly x: number; readonly y: number }

/** Shifts closer than this, in world pixels, count as the same distance. */
const SAME_DISTANCE = 0.5

/** Where a guide label sits along the shared span, from its start (演示页 places the gap mark 40 in). */
const GAP_MARK_INSET = 40

/** One place an edge of the moved card can snap to. */
interface Candidate {
  /** Where the edge would sit, in world coordinates. */
  readonly at: number
  /** Whether the moved card's near edge (left, top) or far edge (right, bottom) snaps there. */
  readonly edge: 'near' | 'far'
  readonly other: WorldRect
  readonly isGap: boolean
}

/** A candidate that won its axis, with how far the card moves to meet it. */
interface Hit extends Candidate {
  readonly shift: number
}

function candidatesAlong(others: readonly WorldRect[], start: (rect: WorldRect) => number, size: (rect: WorldRect) => number): Candidate[] {
  return others.flatMap(other => [
    { at: start(other), edge: 'near', other, isGap: false },
    { at: start(other) + size(other), edge: 'far', other, isGap: false },
    { at: start(other) + size(other) + CARD_GAP, edge: 'near', other, isGap: true },
    { at: start(other) - CARD_GAP, edge: 'far', other, isGap: true },
  ] as const)
}

function shiftTo(candidate: Candidate, start: number, size: number): number {
  const edge = candidate.edge === 'near' ? start : start + size
  return candidate.at - edge
}

/** The candidates the card meets on one axis, all at the nearest distance within the threshold. */
function hitsOn(candidates: readonly Candidate[], start: number, size: number, threshold: number): readonly Hit[] {
  const hits = candidates.map(candidate => ({ ...candidate, shift: shiftTo(candidate, start, size) }))
    .filter(hit => Math.abs(hit.shift) <= threshold)
  const nearest = Math.min(...hits.map(hit => Math.abs(hit.shift)))
  const best = hits.find(hit => Math.abs(hit.shift) === nearest)
  if (best === undefined) return []
  // Several edges at that very distance (a gap to one card and a line with another) each draw their guide.
  return hits.filter(hit => Math.abs(hit.shift - best.shift) < SAME_DISTANCE)
}

/**
 * Snap a moved card.
 * @param moved - where the drag puts the card, in world coordinates.
 * @param others - the other cards in sight.
 * @param zoom - the camera's zoom, which turns the screen threshold into world units.
 * @returns the snapped rectangle and its guides.
 */
export function snapMove(moved: WorldRect, others: readonly WorldRect[], zoom: number): { rect: WorldRect; guides: SnapGuide[] } {
  const threshold = SNAP_PX / zoom
  const across = hitsOn(candidatesAlong(others, rect => rect.x, rect => rect.w), moved.x, moved.w, threshold)
  const down = hitsOn(candidatesAlong(others, rect => rect.y, rect => rect.h), moved.y, moved.h, threshold)
  const rect = { ...moved, x: moved.x + (across[0]?.shift ?? 0), y: moved.y + (down[0]?.shift ?? 0) }
  return { rect, guides: guidesOf(across, down, rect) }
}

/** Which side of each axis a resize moves: the near side (left, top), the far side (right, bottom), or neither. */
export interface ResizedSides {
  readonly across: 'near' | 'far' | undefined
  readonly down: 'near' | 'far' | undefined
}

/**
 * The hits of the one side a resize moves on an axis. Only candidates for that side count (a left side meets left
 * sides and the gap after a right side), and none that would make the card smaller than it may be.
 */
function sideHits(
  candidates: readonly Candidate[], side: 'near' | 'far' | undefined, start: number, size: number, least: number, threshold: number,
): readonly Hit[] {
  if (side === undefined) return []
  const end = start + size
  const sizeAt = (at: number): number => side === 'near' ? end - at : at - start
  const allowed = candidates.filter(candidate => candidate.edge === side && sizeAt(candidate.at) >= least)
  return hitsOn(allowed, start, size, threshold)
}

/**
 * Snap a resized card: only the sides the drag moves go to the edges of the cards in sight (spec 4-07).
 * @param resized - where the drag puts the card, already no smaller than `least`.
 * @param sides - the sides the drag moves.
 * @param least - the least size the card may have.
 * @param others - the other cards in sight.
 * @param zoom - the camera's zoom, which turns the screen threshold into world units.
 * @returns the snapped rectangle and its guides.
 */
export function snapResize(
  resized: WorldRect, sides: ResizedSides, least: Extent, others: readonly WorldRect[], zoom: number,
): { rect: WorldRect; guides: SnapGuide[] } {
  const threshold = SNAP_PX / zoom
  const acrossCandidates = candidatesAlong(others, rect => rect.x, rect => rect.w)
  const downCandidates = candidatesAlong(others, rect => rect.y, rect => rect.h)
  const across = sideHits(acrossCandidates, sides.across, resized.x, resized.w, least.w, threshold)
  const down = sideHits(downCandidates, sides.down, resized.y, resized.h, least.h, threshold)
  const shiftX = across[0]?.shift ?? 0
  const shiftY = down[0]?.shift ?? 0
  const rect = {
    x: sides.across === 'near' ? resized.x + shiftX : resized.x,
    y: sides.down === 'near' ? resized.y + shiftY : resized.y,
    w: sides.across === 'near' ? resized.w - shiftX : resized.w + shiftX,
    h: sides.down === 'near' ? resized.h - shiftY : resized.h + shiftY,
  }
  return { rect, guides: guidesOf(across, down, rect) }
}

/** The guides of the hits on both axes, for a card that ends up at `rect`. */
function guidesOf(across: readonly Hit[], down: readonly Hit[], rect: WorldRect): SnapGuide[] {
  const guides: SnapGuide[] = []
  for (const hit of across) {
    const { other } = hit
    if (hit.isGap) {
      const gapStart = hit.edge === 'near' ? other.x + other.w : rect.x + rect.w
      guides.push({ kind: 'gap-across', x: gapStart, y: Math.max(rect.y, other.y) + GAP_MARK_INSET })
    } else {
      guides.push({ kind: 'vertical', x: hit.at, y1: Math.min(rect.y, other.y), y2: Math.max(rect.y + rect.h, other.y + other.h) })
    }
  }
  for (const hit of down) {
    const { other } = hit
    if (hit.isGap) {
      const gapStart = hit.edge === 'near' ? other.y + other.h : rect.y + rect.h
      guides.push({ kind: 'gap-down', x: Math.max(rect.x, other.x) + GAP_MARK_INSET, y: gapStart })
    } else {
      guides.push({ kind: 'horizontal', y: hit.at, x1: Math.min(rect.x, other.x), x2: Math.max(rect.x + rect.w, other.x + other.w) })
    }
  }
  return guides
}
