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
import { CARD_GAP, type Camera } from '../../layout/world.ts'
import type { ComponentId } from '../../types.ts'
import { cardFlightRole } from '../camera-controller.ts'
import type { DrawnCard } from '../canvas-model.ts'
import type { DetachedTab } from '../stage.ts'
import type { CardContext } from './CardContent.tsx'
import { CardFrame, TabLabel, tabIdOf } from './CardFrame.tsx'
import { LinkLines } from './LinkLines.tsx'
import { LinkPanelLayer, LinkPickLayer } from './LinkPanel.tsx'
import type { StageInjected } from './CanvasStage.tsx'
import { maximizedStyle, placementStyle, screenPlacement } from './screen-placement.ts'
import css from './Canvas.module.css'
import { useObserved } from './use-observed.ts'

/**
 * A card redraws only when what it is given changes: a card coming into or leaving the drawn ring (C11) redraws the layer,
 * not every card in it.
 */
const MemoCardFrame = memo(CardFrame)

/** What the stage hands its card layer. */
export type CardLayerProps = Pick<
  InjectFace<StageInjected>, 'useDrawn' | 'useFocused' | 'useCamera' | 'useMaximized' | 'useArea' | 'useGuides'
> & {
  readonly context: CardContext
  readonly menus: ContextMenuBindings
  /** The world the cards are drawn in; the stage moves it with the camera. */
  readonly world: RefObject<HTMLDivElement | null>
}

/** A maximized card and its shade stay above every card the records raise (CSS z-index limit). */
const MAXIMIZED_Z = 2147483646
const SHADE_Z = MAXIMIZED_Z - 1

/** Where the merge chip sits from the pointer (演示页 05-手势.js showMergePreview). */
const MERGE_CHIP_OFFSET = { x: 14, y: 12 }

/**
 * The chip a moved card turns into while a release merges it into another card (spec 4-09). It follows the pointer
 * outside React, as the world follows the camera.
 * @param props - the moved card and the card context.
 * @returns the chip.
 */
function MergeChip({ card, tabId, context }: {
  readonly card: DrawnCard
  /** The one tab dragged out of `card`; undefined when the whole card is moved. */
  readonly tabId: ComponentId | undefined
  readonly context: CardContext
}) {
  const chip = useRef<HTMLDivElement>(null)
  const { stage, t } = context
  useLayoutEffect(() => {
    const element = chip.current
    /* v8 ignore next -- the effect runs after the chip mounted */
    if (element === null) return undefined
    const place = (): void => {
      const pointer = stage.mergePointer.getSnapshot()
      element.style.left = `${String(pointer.x + MERGE_CHIP_OFFSET.x)}px`
      element.style.top = `${String(pointer.y + MERGE_CHIP_OFFSET.y)}px`
    }
    place()
    return stage.mergePointer.subscribe(place)
  }, [stage])
  const shown = card.tabs.find(tab => tabIdOf(tab) === (tabId ?? card.selected))
  return <div ref={chip} className={css.mergeChip} data-oa-merge-chip=''>
    {shown !== undefined && <TabLabel tab={shown} context={context} />}
    <em>{t('merge.release')}</em>
  </div>
}

/**
 * A tab dragged off its card, drawn where the card it becomes lands on release: as large as its card, with the tab's
 * title in its header (卡片设计稿 动画二). It lies in the world, so it pans and zooms with the cards. It is drawn above
 * every card, as the card it becomes will be, so it is not hidden under the card it leaves.
 * @param props - the card the tab comes from, the dragged tab, its stacking order and the card context.
 * @returns the card it becomes.
 */
function DetachedTabCard({ card, detached, zIndex, context }: {
  readonly card: DrawnCard
  readonly detached: DetachedTab
  readonly zIndex: number
  readonly context: CardContext
}) {
  const tab = card.tabs.find(candidate => tabIdOf(candidate) === detached.tabId)
  const { x, y, w, h } = detached.rect
  return <div className={css.detachedTab} data-oa-detached-tab='' style={{ left: x, top: y, width: w, height: h, zIndex }}>
    <div className={css.head}>{tab !== undefined && <TabLabel tab={tab} context={context} />}</div>
  </div>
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
  const detachedFrom = cards.find(card => card.record.id === detachedTab?.cardId)
  const aboveEveryCard = Math.max(0, ...cards.map(card => card.record.z)) + 1
  const isMaximizedDrawn = cards.some(card => card.record.id === maximizedId)
  const maximizedView = isMaximizedDrawn ? maximizedCamera : undefined
  const maximized = maximizedView === undefined ? undefined : maximizedStyle(maximizedView, area, MAXIMIZED_Z)
  const shade = maximizedView === undefined
    ? undefined
    : screenPlacement(maximizedView, { x: 0, y: 0, w: area.width, h: area.height }, SHADE_Z)
  return <>
    {shade !== undefined && <div className={css.shade} data-oa-shade='' style={placementStyle(shade)} />}
    {cards.map(card => <MemoCardFrame
      key={card.record.id}
      card={card}
      isFocused={card.record.id === focusedCard}
      maximized={card.record.id === maximizedId ? maximized : undefined}
      flight={cardFlightRole(flight, card.record.id)}
      menus={menus}
      context={context}
    />)}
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
export function CardOverlays({ context, useDrawn, useCamera, useGuides }: CardLayerProps) {
  const { stage } = context
  const guides = useGuides(drawn => drawn)
  // The guides follow the camera in React only while there are any: a move that scrolls at an edge redraws them.
  const guideCamera = useCamera(camera => guides.length === 0 ? undefined : camera)
  const boundsHits = useObserved(stage.boundsHits)
  const boundsCamera = useCamera(camera => boundsHits.length === 0 ? undefined : camera)
  const mergePreview = useObserved(stage.mergePreview)
  const cards = useDrawn(drawn => drawn)
  const mergeSource = cards.find(card => card.record.id === mergePreview?.sourceId)
  return <>
    {guideCamera !== undefined && <div className={css.guides} data-oa-guides=''>
      {guides.map(guide => <GuideMark key={guideKey(guide)} guide={guide} camera={guideCamera} />)}
    </div>}
    {boundsCamera !== undefined && boundsHits.map(hit => <span
      key={hit.side}
      className={css.boundsEdge}
      data-oa-bounds-edge={hit.side}
      style={boundsEdgeStyle(hit, boundsCamera)}
    />)}
    {mergeSource !== undefined && <MergeChip card={mergeSource} tabId={mergePreview?.tabId} context={context} />}
    <LinkLines context={context} />
    <LinkPanelLayer context={context} />
    <LinkPickLayer context={context} />
  </>
}
