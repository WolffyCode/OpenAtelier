/**
 * Snapping a moved card to the cards in sight (spec 4-06, 演示页 05-手势.js snapMove): left to left, right to right,
 * and edge to edge with the 12-pixel gap; each axis snaps to its nearest candidate within 8 screen pixels, and every
 * candidate at that same distance draws its guide.
 * @module
 */
import { CARD_GAP, type WorldRect } from './world.ts'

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
  const x = moved.x + (across[0]?.shift ?? 0)
  const y = moved.y + (down[0]?.shift ?? 0)
  const guides: SnapGuide[] = []
  for (const hit of across) {
    const { other } = hit
    if (hit.isGap) {
      const gapStart = hit.edge === 'near' ? other.x + other.w : x + moved.w
      guides.push({ kind: 'gap-across', x: gapStart, y: Math.max(y, other.y) + GAP_MARK_INSET })
    } else {
      guides.push({ kind: 'vertical', x: hit.at, y1: Math.min(y, other.y), y2: Math.max(y + moved.h, other.y + other.h) })
    }
  }
  for (const hit of down) {
    const { other } = hit
    if (hit.isGap) {
      const gapStart = hit.edge === 'near' ? other.y + other.h : y + moved.h
      guides.push({ kind: 'gap-down', x: Math.max(x, other.x) + GAP_MARK_INSET, y: gapStart })
    } else {
      guides.push({ kind: 'horizontal', y: hit.at, x1: Math.min(x, other.x), x2: Math.max(x + moved.w, other.x + other.w) })
    }
  }
  return { rect: { ...moved, x, y }, guides }
}
