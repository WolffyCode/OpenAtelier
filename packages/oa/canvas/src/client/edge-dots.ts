/**
 * The dots at the canvas's edges for cards off screen that have something (S11 2.6): plugins say which cards have what
 * (`registerEdgeMarks`), and this says where each dot goes. A dot shows only while less than half of its card is in
 * sight; it sits on the edge the line from the middle of the screen to the card's middle leaves by, just inside the
 * bars; dots 28 or less apart on one edge become one with a count. The canvas does not know what the marks are about.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasMark, CanvasMarkLevel } from '../canvases-contract.ts'
import { visibleShareOf } from '../layout/camera.ts'
import type { AreaInsets, AreaSize, Camera, WorldRect } from '../layout/world.ts'
import type { CardId, CardRecord } from '../types.ts'
import { SEEN_SHARE } from './card-view.ts'
import { derived, ValueSource } from './observable.ts'

/** A lone dot's middle is this far in from the bar's inner edge (稿子 edgeDots: 8 px dot, 7 in). */
export const DOT_INSET_PX = 7
/** A dot with a count is 18 across, so its middle is this far in. */
export const COUNT_DOT_INSET_PX = 11
/** Dots this close or closer along one edge become one with a count. */
export const MERGE_DISTANCE_PX = 28

/** The marks one plugin gives, per card of the canvas shown. */
export type EdgeMarkSource = HostObservable<ReadonlyMap<CardId, CanvasMark>>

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

/** The marks of every source, one per card. */
export class EdgeMarks {
  private readonly sources = new ValueSource<readonly { readonly source: EdgeMarkSource }[]>([])
  /** Bumps when a registered source changes. */
  private readonly revision = new ValueSource(0)
  /** Per card, the mark of the highest level; at the same level the source registered first. */
  readonly merged: HostObservable<ReadonlyMap<CardId, CanvasMark>>

  constructor() {
    this.merged = derived([this.sources, this.revision], () => this.merge())
  }

  /**
   * Add a source of marks.
   * @param source - the marks it gives now and later.
   * @returns take them away again.
   */
  register(source: EdgeMarkSource): () => void {
    const entry = { source }
    const stop = source.subscribe(() => { this.revision.set(this.revision.getSnapshot() + 1) })
    this.sources.set([...this.sources.getSnapshot(), entry])
    return () => {
      stop()
      this.sources.set(this.sources.getSnapshot().filter(registered => registered !== entry))
    }
  }

  private merge(): ReadonlyMap<CardId, CanvasMark> {
    const marks = new Map<CardId, CanvasMark>()
    for (const { source } of this.sources.getSnapshot()) {
      for (const [cardId, mark] of source.getSnapshot()) {
        const kept = marks.get(cardId)
        if (kept === undefined || LEVEL_RANK[mark.level] > LEVEL_RANK[kept.level]) marks.set(cardId, mark)
      }
    }
    return marks
  }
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

/** What the dots are worked out from. */
export interface EdgeDotSources {
  readonly marks: HostObservable<ReadonlyMap<CardId, CanvasMark>>
  /** The open cards of the canvas shown, where they are drawn. */
  readonly drawn: HostObservable<readonly { readonly record: Pick<CardRecord, 'id' | 'pinned'>; readonly rect: WorldRect }[]>
  readonly camera: HostObservable<Camera>
  readonly area: HostObservable<AreaSize>
  readonly insets: HostObservable<AreaInsets>
  readonly maximized: HostObservable<CardId | undefined>
}

const NO_DOTS: readonly EdgeDot[] = []

/**
 * @param sources - the marks, the cards, the camera and the bars.
 * @returns the dots as they move with the camera; none while a card is maximized, as the canvas is not in sight then,
 * and none for a pinned card, which is always on the screen.
 */
export function edgeDots(sources: EdgeDotSources): HostObservable<readonly EdgeDot[]> {
  const { marks, drawn, camera, area, insets, maximized } = sources
  return derived([marks, drawn, camera, area, insets, maximized], () => {
    const marked = marks.getSnapshot()
    if (marked.size === 0 || maximized.getSnapshot() !== undefined) return NO_DOTS
    const cards = drawn.getSnapshot().flatMap((card): MarkedCard[] => {
      const mark = marked.get(card.record.id)
      if (mark === undefined || card.record.pinned !== undefined) return []
      return [{ id: card.record.id, rect: card.rect, mark }]
    })
    return edgeDotsOf(cards, camera.getSnapshot(), area.getSnapshot(), insets.getSnapshot())
  }, sameDots)
}

function sameDots(left: readonly EdgeDot[], right: readonly EdgeDot[]): boolean {
  if (left.length !== right.length) return false
  return left.every((dot, index) => {
    const other = right[index]
    return other !== undefined && dot.side === other.side && dot.x === other.x && dot.y === other.y
      && dot.mark.level === other.mark.level && dot.mark.word === other.mark.word
      && dot.cards.length === other.cards.length && dot.cards.every((cardId, at) => other.cards[at] === cardId)
  })
}
