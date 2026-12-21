/**
 * The cards in the world (C1, C5, C11 grow here): every drawn card, the shade under a maximized one, a tab being dragged
 * out, and over the world the snap guides and the merge chip. The stage around it routes the pointer and moves the
 * camera; this layer only draws the cards.
 * @module
 */
import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContextMenuBindings } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { BoundsHit } from '../../layout/placement.ts'
import type { SnapGuide } from '../../layout/snap.ts'
import { CARD_HEAD_CLASS, CARD_TAB_CLASS, SHOWN_CARD_TAB_CLASS, V1_METRICS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { CARD_GAP, type Camera } from '../../layout/world.ts'
import type { CardId, ComponentId } from '../../types.ts'
import { cardFlightRole } from '../camera-controller.ts'
import type { DrawnCard } from '../canvas-model.ts'
import type { DetachedTab, MoveGhost } from '../stage.ts'
import type { CardContext } from './CardContent.tsx'
import { CardFrame, TabLabel, tabIdOf } from './CardFrame.tsx'
import {
  cardElementIn, DRAG_EASE, DRAG_MS, growChipInto, isMotionReduced, landChip, MERGE_CHIP, openTabCard, screenBoxOf,
  showContentPicture, shrinkIntoChip, tabElementIn, tabWidthOf,
} from './drag-motion.ts'
import { LinkLines } from './LinkLines.tsx'
import { OpenChoiceLayer } from './OpenChoice.tsx'
import { LinkPanelLayer, LinkPickLayer } from './LinkPanel.tsx'
import type { StageInjected } from './CanvasStage.tsx'
import { maximizedStyle } from './screen-placement.ts'
import css from './Canvas.module.css'
import { useObserved } from './use-observed.ts'

/**
 * A card redraws only when what it is given changes: a card coming into or leaving the drawn ring (C11) redraws the layer,
 * not every card in it.
 */
const MemoCardFrame = memo(CardFrame)

/** What the stage hands its card layer. */
export type CardLayerProps = Pick<
  InjectFace<StageInjected>, 'useDrawn' | 'useFocused' | 'useCamera' | 'useMaximized' | 'useArea' | 'useGuides' | 'useCanvasLabel'
> & {
  readonly context: CardContext
  readonly menus: ContextMenuBindings
  /** The world the cards are drawn in; the stage moves it with the camera. */
  readonly world: RefObject<HTMLDivElement | null>
  /** The layer under the cards, on the canvas: what is drawn there shows between the cards and goes under them. */
  readonly underCards: HTMLElement | null
  /** The layer over the cards, cut under the bars with them: what is drawn there shows on the cards and takes no input. */
  readonly overCards: HTMLElement | null
}

/** A maximized card stays above every card the records raise (CSS z-index limit). */
const MAXIMIZED_Z = 2147483646

/**
 * The chip a moved card turns into while a release merges it into another card (卡片实现规格 11.1, 11.2 待并): 196 by 36
 * on the screen at any zoom, grabbed 28 from its left and halfway down, showing the card's first tab and how many more
 * come with it. The card shrinks into it as it shows; when it goes it lands in the header merged into, or grows back
 * into the card. It follows the pointer outside React, as the world follows the camera.
 * @param props - the moved card, the tab dragged out of it if only one is, where that tab was drawn, and the context.
 * @returns the chip.
 */
function MergeChip({ card, tabId, targetId, context }: {
  readonly card: DrawnCard
  /** The one tab dragged out of `card`; undefined when the whole card is moved. */
  readonly tabId: ComponentId | undefined
  readonly targetId: CardId
  readonly context: CardContext
}) {
  const chip = useRef<HTMLDivElement>(null)
  const { stage } = context
  useLayoutEffect(() => {
    const element = chip.current
    /* v8 ignore next -- the effect runs after the chip mounted */
    if (element === null) return undefined
    const place = (): void => {
      const pointer = stage.mergePointer.getSnapshot()
      element.style.translate = `${String(pointer.x - MERGE_CHIP.grabX)}px ${String(pointer.y - MERGE_CHIP.height / 2)}px`
    }
    place()
    // A moved card is still drawn (faded out) where it is; a dragged-out tab's card has just gone, and said where it was.
    const sourceOf = (): Element | undefined => (tabId === undefined ? cardElementIn(element.ownerDocument, card.record.id) : undefined)
    const source = sourceOf()
    const from = source === undefined ? stage.lastDetachedBox : screenBoxOf(source)
    if (from !== undefined) shrinkIntoChip(element, from)
    const release = stage.mergePointer.subscribe(place)
    return () => {
      release()
      const landing = stage.takeLanding()
      if (landing?.targetId === targetId && landing.landsAt !== undefined) {
        landChip(element, landing.landsAt)
        return
      }
      // Off the header, or the move was cancelled: the chip grows back into the card where it is drawn now.
      const back = sourceOf()
      const into = back === undefined ? stage.lastDetachedBox : screenBoxOf(back)
      if (into !== undefined) growChipInto(element, into, DRAG_MS.shrink)
    }
  }, [stage, card.record.id, tabId, targetId])
  const tabs = tabId === undefined ? card.tabs : card.tabs.filter(tab => tabIdOf(tab) === tabId)
  const [first] = tabs
  const more = tabs.length - 1
  return <div ref={chip} className={css.mergeChip} data-oa-merge-chip='' style={{ width: MERGE_CHIP.width, height: MERGE_CHIP.height }}>
    {first !== undefined && <TabLabel tab={first} context={context} />}
    {more > 0 && <span className={css.mergeChipCount} data-oa-merge-chip-count=''>{`+${String(more)}`}</span>}
  </div>
}

/**
 * A tab dragged off its card, drawn where the card it becomes lands on release: as large as its card, with the tab's
 * title in its header and a still picture of the tab's content under it (卡片设计稿 动画二). It opens from a chip the
 * tab's width as it shows, the picture fading in, and says where it was when it goes, for the chip it may turn into.
 * It lies in the world, so it pans and zooms with the cards. It is drawn above every card, as the card it becomes will
 * be, so it is not hidden under the card it leaves.
 * @param props - the card the tab comes from, the dragged tab, its stacking order and the card context.
 * @returns the card it becomes.
 */
function DetachedTabCard({ card, detached, zIndex, context }: {
  readonly card: DrawnCard
  readonly detached: DetachedTab
  readonly zIndex: number
  readonly context: CardContext
}) {
  const element = useRef<HTMLDivElement>(null)
  // Its children are the picture, put there once; React draws none, so the redraw on each pointer move leaves it be.
  const pictureHolder = useRef<HTMLDivElement>(null)
  const { stage } = context
  const tab = card.tabs.find(candidate => tabIdOf(candidate) === detached.tabId)
  useLayoutEffect(() => {
    const drawn = element.current
    const holder = pictureHolder.current
    /* v8 ignore next -- the effect runs after the card mounted */
    if (drawn === null || holder === null) return undefined
    const sourceCard = cardElementIn(drawn.ownerDocument, detached.cardId)
    const source = sourceCard === undefined ? undefined : tabElementIn(sourceCard, detached.tabId)
    const tabWidth = source === undefined ? 0 : tabWidthOf(source)
    // The card the tab leaves still shows it (the press selected it); at a zoom that draws no body, there is no picture.
    const body = sourceCard?.querySelector<HTMLElement>('[data-oa-card-body]')
    if (body !== null && body !== undefined) showContentPicture(holder, body)
    openTabCard(drawn, { width: tabWidth + DETACHED_CHIP_EXTRA, height: DETACHED_CHIP_HEIGHT })
    return () => { stage.lastDetachedBox = screenBoxOf(drawn) }
  }, [stage, detached.cardId, detached.tabId])
  const { x, y, w, h } = detached.rect
  return <div ref={element} className={css.detachedTab} data-oa-detached-tab='' data-focused='' style={{ translate: `${String(x)}px ${String(y)}px`, width: w, height: h, zIndex }}>
    <div className={`${css.head} ${V1_METRICS_CLASS} ${CARD_HEAD_CLASS}`}>
      {tab !== undefined && <span className={`${css.titleTab} ${CARD_TAB_CLASS} ${SHOWN_CARD_TAB_CLASS}`}><TabLabel tab={tab} context={context} /></span>}
    </div>
    <div ref={pictureHolder} className={css.detachedBody} />
  </div>
}

/** The chip a dragged-out tab opens from: the tab's width and 12 more, a header high (卡片实现规格 11.3 脱出). */
const DETACHED_CHIP_EXTRA = 12
const DETACHED_CHIP_HEIGHT = 36

/**
 * The dashed ghost at the place a moved card left (卡片实现规格 11.1): it goes at once when the card is dropped, and
 * fades when the card merged into another.
 * @param props - the ghost and the stage.
 * @returns the ghost.
 */
function MoveGhostMark({ ghost, context }: { readonly ghost: MoveGhost; readonly context: CardContext }) {
  const element = useRef<HTMLDivElement>(null)
  const { stage } = context
  useLayoutEffect(() => {
    const drawn = element.current
    /* v8 ignore next -- the effect runs after the ghost mounted */
    if (drawn === null || !ghost.isFading) return
    const clear = (): void => { if (stage.moveGhost.getSnapshot() === ghost) stage.moveGhost.set(undefined) }
    if (isMotionReduced(drawn.ownerDocument.defaultView)) {
      clear()
      return
    }
    drawn.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DRAG_MS.ghost, easing: DRAG_EASE, fill: 'forwards' }).onfinish = clear
  }, [stage, ghost])
  const { x, y, w, h } = ghost.rect
  return <div ref={element} className={css.ghost} data-oa-move-ghost='' style={{ left: x, top: y, width: w, height: h }} />
}

function guideKey(guide: SnapGuide): string {
  return Object.values(guide).join(':')
}

/** Where a snap guide sits on screen, from its world coordinates. */
function guideStyle(guide: SnapGuide, camera: Camera): CSSProperties {
  const toX = (x: number): number => (x - camera.x) * camera.zoom
  const toY = (y: number): number => (y - camera.y) * camera.zoom
  const gap = CARD_GAP * camera.zoom
  switch (guide.kind) {
    case 'vertical':
      return { left: toX(guide.x), top: toY(guide.y1), height: (guide.y2 - guide.y1) * camera.zoom }
    case 'horizontal':
      return { top: toY(guide.y), left: toX(guide.x1), width: (guide.x2 - guide.x1) * camera.zoom }
    case 'gap-across':
      return { left: toX(guide.x), top: toY(guide.y), width: gap }
    case 'gap-down':
      return { top: toY(guide.y), left: toX(guide.x), height: gap }
  }
}

/** The light's thickness, centred on the range's edge (S14 五, 图 11). */
const BOUNDS_EDGE_PX = 4

function boundsEdgeStyle(hit: BoundsHit, camera: Camera): CSSProperties {
  const isUpright = hit.side === 'left' || hit.side === 'right'
  const edge = (hit.at - (isUpright ? camera.x : camera.y)) * camera.zoom - BOUNDS_EDGE_PX / 2
  const start = (hit.from - (isUpright ? camera.y : camera.x)) * camera.zoom
  const length = (hit.to - hit.from) * camera.zoom
  if (isUpright) return { left: edge, top: start, height: length }
  return { top: edge, left: start, width: length }
}

/** One snap guide on screen (演示页 05-手势.js drawGuides, S1 G7): a teal line, or the 12-pixel gap with its number. */
function GuideMark({ guide, camera }: { readonly guide: SnapGuide; readonly camera: Camera }) {
  const isGap = guide.kind === 'gap-across' || guide.kind === 'gap-down'
  return <span className={css.guide} data-guide={guide.kind} style={guideStyle(guide, camera)}>{isGap && <b>{CARD_GAP}</b>}</span>
}

/**
 * The cards in the world.
 * @param props - the stage's hooks, the card context, the menus and the world element.
 * @returns the shade, the cards and a tab being dragged out.
 */
export function CardLayer({ context, menus, world, useDrawn, useFocused, useCamera, useMaximized, useArea }: CardLayerProps) {
  const { stage } = context
  // Cards stack by their z-index; the DOM keeps one stable order, because moving a card's node when it is raised on
  // pointerdown or focus makes the browser drop that press's click (a first click on a lower card's × or + was lost).
  // Only the cards near the viewport, and the ones the window works with, are drawn (C11): what a card shows comes from
  // the models, so one far out of sight is destroyed and comes back as it was.
  const mounted = useObserved(stage.mounted)
  const cards = useDrawn(drawn => drawn)
    .filter(card => mounted.has(card.record.id))
    .toSorted((left, right) => left.record.id.localeCompare(right.record.id))
  const focusedCard = useFocused(focus => focus?.cardId)
  const maximizedId = useMaximized(cardId => cardId)
  // The camera stays put while a card is maximized, so only then does the layer follow it in React.
  const maximizedCamera = useCamera(camera => maximizedId === undefined ? undefined : camera)
  const area = useArea(size => size)
  const tier = useObserved(stage.camera.tier)
  const flight = useObserved(stage.camera.flight)
  // Below 50% cards only show (spec 1-07): what was half typed in one stops taking keys.
  useEffect(() => {
    const layer = world.current
    const active = layer?.ownerDocument.activeElement
    if (tier !== 'normal' && active instanceof HTMLElement && layer?.contains(active) === true) active.blur()
  }, [tier, world])
  // The canvas moving its focus to another component (a card opened for the user, a click on another card) takes the
  // keyboard out of the card it was in at once. The body in the other card takes the keyboard only once it has
  // mounted; a key typed meanwhile must not land in the card left behind (tester T-O8: typed right after a release).
  // A component that only changed cards (its card merged into another, its tab dragged out) keeps the keyboard where
  // it is: its old body and its new one edit the same draft, so a key typed before the new body mounts is the
  // component's own and shows in its new card (owner 2026-12-17: a merge loses no key).
  useEffect(() => {
    const layer = world.current
    /* v8 ignore next -- the effect runs after the world mounted */
    if (layer === null) return undefined
    const { focused } = stage.model
    let previousComponentId = focused.getSnapshot()?.componentId
    return focused.subscribe(() => {
      const focus = focused.getSnapshot()
      const hasComponentChanged = focus?.componentId !== previousComponentId
      previousComponentId = focus?.componentId
      const active = layer.ownerDocument.activeElement
      if (focus === undefined || !hasComponentChanged || !(active instanceof HTMLElement) || !layer.contains(active)) return
      const activeCardId = active.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
      const isInOtherCard = activeCardId !== undefined && activeCardId !== focus.cardId
      if (isInOtherCard) active.blur()
    })
  }, [stage, world])
  const detachedTab = useObserved(stage.detachedTab)
  const ghost = useObserved(stage.moveGhost)
  const detachedFrom = cards.find(card => card.record.id === detachedTab?.cardId)
  const aboveEveryCard = Math.max(0, ...cards.map(card => card.record.z)) + 1
  const isMaximizedDrawn = cards.some(card => card.record.id === maximizedId)
  const maximizedView = isMaximizedDrawn ? maximizedCamera : undefined
  const maximized = maximizedView === undefined ? undefined : maximizedStyle(maximizedView, area, MAXIMIZED_Z)
  // What comes and goes while a card is dragged or maximized is drawn after the cards: a node inserted before them
  // restyles every card after it, chats and all, under the stylesheets' sibling rules (+, ~) that Chrome can only
  // follow to every later sibling (0313 第六单: 3094 elements on the first move of a drag between two 20-turn chats).
  return <>
    {cards.map(card => <MemoCardFrame
      key={card.record.id}
      card={card}
      isFocused={card.record.id === focusedCard}
      maximized={card.record.id === maximizedId ? maximized : undefined}
      flight={cardFlightRole(flight, card.record.id)}
      menus={menus}
      context={context}
    />)}
    {ghost !== undefined && <MoveGhostMark ghost={ghost} context={context} />}
    {detachedTab !== undefined && detachedFrom !== undefined
      && <DetachedTabCard card={detachedFrom} detached={detachedTab} zIndex={aboveEveryCard} context={context} />}
  </>
}

/**
 * What is drawn over the world: the snap guides, the range's lit edge and the merge chip of a card move, the linkage
 * lines, panel and picking.
 * @param props - the stage's hooks and the card context.
 * @returns the guides and the chip, while there are any.
 */
export function CardOverlays({ context, underCards, overCards, useDrawn, useCamera, useGuides, useCanvasLabel }: CardLayerProps) {
  const { stage } = context
  const guides = useGuides(drawn => drawn)
  // The guides follow the camera in React only while there are any: a move that scrolls at an edge redraws them.
  const guideCamera = useCamera(camera => guides.length === 0 ? undefined : camera)
  const cardHits = useObserved(stage.boundsHits)
  const keyPanHits = useObserved(stage.keyPanEdges)
  // A card stopped at an edge and the arrow keys' move stopped at one light the same way (S14 五).
  const boundsHits = [...cardHits, ...keyPanHits]
  const boundsCamera = useCamera(camera => boundsHits.length === 0 ? undefined : camera)
  const mergePreview = useObserved(stage.mergePreview)
  const cards = useDrawn(drawn => drawn)
  const mergeSource = cards.find(card => card.record.id === mergePreview?.sourceId)
  // The guides, the lit edges and the chip come and go while a card is dragged. They go into a holder that is always
  // there and holds nothing else: inserted in front of the stage's other parts, they would restyle all of those after
  // them, the world's cards and their chats too, under the sibling rules (+, ~) Chrome can only follow to every later
  // sibling (0313 第六单: 3098 elements when the chip showed). The holder draws no box, so they stack as before.
  return <>
    <div className={css.transient}>
      {guideCamera !== undefined && <div className={css.guides} data-oa-guides=''>
        {guides.map(guide => <GuideMark key={guideKey(guide)} guide={guide} camera={guideCamera} />)}
      </div>}
      {boundsCamera !== undefined && boundsHits.map((hit, index) => <span
        key={`${hit.side}-${index}`}
        className={css.boundsEdge}
        data-oa-bounds-edge={hit.side}
        style={boundsEdgeStyle(hit, boundsCamera)}
      />)}
      {mergeSource !== undefined && mergePreview !== undefined
        && <MergeChip card={mergeSource} tabId={mergePreview.tabId} targetId={mergePreview.targetId} context={context} />}
    </div>
    <LinkLines context={context} underCards={underCards} overCards={overCards} />
    <LinkPanelLayer context={context} />
    <LinkPickLayer context={context} />
    <OpenChoiceLayer context={context} useCanvasLabel={useCanvasLabel} />
  </>
}
