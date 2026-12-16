/**
 * The canvas in the shell's stage: the world of cards under the camera, and the zoom chip. The camera moves the
 * world through its `transform` without re-rendering React.
 * @module
 */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SnapGuide } from '../../layout/snap.ts'
import { CARD_GAP, type AreaSize, type Camera } from '../../layout/world.ts'
import type { CanvasId, CardId, ComponentId } from '../../types.ts'
import type { FocusTarget } from '../../contract.ts'
import type { DrawnCard } from '../canvas-model.ts'
import type { DetachedTab, StageController } from '../stage.ts'
import type { GestureHint, GestureHints } from '../gesture-hints.ts'
import type { CardContext, CardSlots } from './CardContent.tsx'
import { CardFrame, TabLabel, tabIdOf } from './CardFrame.tsx'
import { placementStyle, screenPlacement } from './screen-placement.ts'
import css from './Canvas.module.css'
import cameraCss from './Camera.module.css'
import { followDrag } from './pointer-drag.ts'
import { useObserved } from './use-observed.ts'

/** What the canvas registration injects. */
export type StageInjected = {
  readonly hooks: {
    readonly drawn: HostObservable<readonly DrawnCard[]>
    readonly focused: HostObservable<FocusTarget | undefined>
    readonly camera: HostObservable<Camera>
    readonly maximized: HostObservable<CardId | undefined>
    readonly area: HostObservable<AreaSize>
    readonly guides: HostObservable<readonly SnapGuide[]>
    readonly canvas: HostObservable<CanvasId>
  }
  readonly stage: StageController
  readonly hints: GestureHints
}

type StageProps = CardSlots & PropsLocale<'oaCanvas'> & InjectFace<StageInjected> & Pick<PropsRuntime<'oa.shell.stage'>, 'useContextMenu'>

const PERCENT = 100
/** A hint stays this long (演示页 05-手势.js showHint). */
const HINT_SHOWN_MS = 2200
/** A plain press on the empty canvas that moves this far is a drag, and earns the drag hint (演示页 startBlankPress). */
const BLANK_DRAG_HINT_PX = 8
/** ⌘ as the hints write it. */
const COMMAND_KEY = '⌘'
/** How long a key, menu or reveal camera move glides (令牌.css --dur-slow), and its curve (--ease). */
const CAMERA_GLIDE_MS = 220
const CAMERA_GLIDE = `transform ${String(CAMERA_GLIDE_MS)}ms cubic-bezier(0.2, 0, 0, 1)`

function worldTransformOf(camera: Camera): string {
  return `translate(${String(-camera.x * camera.zoom)}px, ${String(-camera.y * camera.zoom)}px) scale(${String(camera.zoom)})`
}

/** World pixels between two dots of the canvas grid (令牌.css --canvas-dot, 整窗画布.html .canvas). */
const DOT_SPACING = 20

/** Move the canvas dot grid with the camera, so the dots stay put under the cards while panning and zooming. */
function placeDotGrid(element: HTMLElement, camera: Camera): void {
  element.style.setProperty('--oa-dot-spacing', `${String(DOT_SPACING * camera.zoom)}px`)
  element.style.setProperty('--oa-dot-x', `${String(-camera.x * camera.zoom)}px`)
  element.style.setProperty('--oa-dot-y', `${String(-camera.y * camera.zoom)}px`)
}

/** Where a maximized card sits in the canvas area (演示页 05-手势.js maxArea): clear of the island above it. */
const MAXIMIZED_INSET = { top: 52, side: 12, bottom: 12 }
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

/** One snap guide on screen (演示页 05-手势.js drawGuides): a pink line, or the 12-pixel gap with its number. */
function GuideMark({ guide, camera }: { readonly guide: SnapGuide; readonly camera: Camera }) {
  const isGap = guide.kind === 'gap-across' || guide.kind === 'gap-down'
  return <i className={css.guide} data-guide={guide.kind} style={guideStyle(guide, camera)}>{isGap && <b>{CARD_GAP}</b>}</i>
}

function elementOf(target: EventTarget | null): Element {
  /* v8 ignore next -- pointer and focus events inside the stage always come from an element */
  if (!(target instanceof Element)) throw new Error('canvas: an event came from outside an element')
  return target
}

function cardIdAt(element: Element): string | undefined {
  return element.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
}

function isOnEmptyCanvas(target: EventTarget | null, root: HTMLElement): boolean {
  if (target === root) return true
  return target instanceof Element && target.hasAttribute('data-oa-world')
}

/**
 * Whether ⌘ + left press here pans: anywhere on the canvas and the cards, card headers, titles, tabs and pinned cards
 * included (owner 2026-12-16: 按着 ⌘ 在哪起手都是平移), except the canvas's own controls. The card's own presses step
 * aside while ⌘ is held (CardFrame.tsx), so only a press without ⌘ moves a card.
 */
function isPanSurface(target: Element): boolean {
  return target.closest('[data-oa-canvas-control]') === null
}

/**
 * One hint: what just did nothing, and the ⌘ way to do it (演示页 05-手势.js HINTS).
 * @param props - the hint and the copy.
 * @returns the hint's words.
 */
function HintWords({ kind, t }: { readonly kind: GestureHint } & PropsLocale<'oaCanvas'>) {
  const separator = <span className={cameraCss.hintSeparator} />
  if (kind === 'wheel-blank') {
    return <>
      <span>{t('hint.wheelBlank')}</span>{separator}
      <kbd>{COMMAND_KEY}</kbd><span className={cameraCss.hintMuted}>{t('hint.panWith')}</span>
      <kbd>{COMMAND_KEY}</kbd><span className={cameraCss.hintMuted}>{t('hint.zoomWith')}</span>
    </>
  }
  return <>
    <span>{t('hint.dragBlank')}</span>{separator}
    <span className={cameraCss.hintMuted}>{t('hint.hold')}</span><kbd>{COMMAND_KEY}</kbd>
    <span className={cameraCss.hintMuted}>{t('hint.thenDrag')}</span>
  </>
}

/**
 * The canvas.
 * @param props - card slots, copy, the stage controller and its observables, and the context-menu hook.
 * @returns the stage.
 */
export function CanvasStage({
  renderSlot, t, stage, hints, useDrawn, useFocused, useCamera, useMaximized, useArea, useGuides, useCanvas, useContextMenu,
}: StageProps) {
  const root = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const menus = useContextMenu()
  // Cards stack by their z-index; the DOM keeps one stable order, because moving a card's node when it is raised on
  // pointerdown or focus makes the browser drop that press's click (a first click on a lower card's × or + was lost).
  const cards = useDrawn(drawn => drawn).toSorted((left, right) => left.record.id.localeCompare(right.record.id))
  const focusedCard = useFocused(focus => focus?.cardId)
  const percent = useCamera(camera => Math.round(camera.zoom * PERCENT))
  const maximizedId = useMaximized(cardId => cardId)
  // The camera stays put while a card is maximized, so only then does the stage follow it in React.
  const maximizedCamera = useCamera(camera => maximizedId === undefined ? undefined : camera)
  const area = useArea(size => size)
  const canvasId = useCanvas(id => id)
  const guides = useGuides(drawn => drawn)
  const tier = useObserved(stage.tier)
  // Below 50% cards only show (spec 1-07): what was half typed in one stops taking keys.
  useEffect(() => {
    const layer = world.current
    const active = layer?.ownerDocument.activeElement
    if (tier !== 'normal' && active instanceof HTMLElement && layer?.contains(active) === true) active.blur()
  }, [tier])
  // The canvas moving its focus to another component (a card opened for the user, a click on another card) takes the
  // keyboard out of the card it was in at once. The body in the other card takes the keyboard only once it has
  // mounted; a key typed meanwhile must not land in the card left behind (tester T-O8: typed right after a release).
  // A component that only changed cards (its card merged into another, its tab dragged out) keeps the keyboard where
  // it is: its old body and its new one edit the same draft, so a key typed before the new body mounts is the
  // component's own and shows in its new card (owner 2026-12-17: a merge loses no key).
  useEffect(() => {
    const element = root.current
    /* v8 ignore next -- the effect runs after the stage mounted */
    if (element === null) return undefined
    const { focused } = stage.model
    let previousComponentId = focused.getSnapshot()?.componentId
    return focused.subscribe(() => {
      const focus = focused.getSnapshot()
      const hasComponentChanged = focus?.componentId !== previousComponentId
      previousComponentId = focus?.componentId
      const active = element.ownerDocument.activeElement
      if (focus === undefined || !hasComponentChanged || !(active instanceof HTMLElement) || !element.contains(active)) return
      const activeCardId = cardIdAt(active)
      const isInOtherCard = activeCardId !== undefined && activeCardId !== focus.cardId
      if (isInOtherCard) active.blur()
    })
  }, [stage])
  const hint = useObserved(hints.shown)
  useEffect(() => {
    if (hint === undefined) return undefined
    const timer = setTimeout(() => { hints.hide() }, HINT_SHOWN_MS)
    return () => { clearTimeout(timer) }
  }, [hint, hints])
  const mergePreview = useObserved(stage.mergePreview)
  const mergeSource = cards.find(card => card.record.id === mergePreview?.sourceId)
  const detachedTab = useObserved(stage.detachedTab)
  const detachedFrom = cards.find(card => card.record.id === detachedTab?.cardId)
  const aboveEveryCard = Math.max(0, ...cards.map(card => card.record.z)) + 1
  // The guides follow the camera in React only while there are any: a move that scrolls at an edge redraws them.
  const guideCamera = useCamera(camera => guides.length === 0 ? undefined : camera)
  const isMaximizedDrawn = cards.some(card => card.record.id === maximizedId)
  const maximizedView = isMaximizedDrawn ? maximizedCamera : undefined
  const maximized = maximizedView === undefined ? undefined : screenPlacement(maximizedView, {
    x: MAXIMIZED_INSET.side,
    y: MAXIMIZED_INSET.top,
    w: area.width - 2 * MAXIMIZED_INSET.side,
    h: area.height - MAXIMIZED_INSET.top - MAXIMIZED_INSET.bottom,
  }, MAXIMIZED_Z)
  const shade = maximizedView === undefined
    ? undefined
    : screenPlacement(maximizedView, { x: 0, y: 0, w: area.width, h: area.height }, SHADE_Z)

  useEffect(() => {
    const element = root.current
    const layer = world.current
    /* v8 ignore next -- the effect runs after both elements mounted */
    if (element === null || layer === null) return undefined
    const { camera, area } = stage.viewport
    // A move that did not ask to glide (a pan, a ⌘ + wheel zoom) is drawn at once, even during an earlier glide.
    let glidesSeen = stage.glides.getSnapshot()
    const place = (): void => {
      const glides = stage.glides.getSnapshot()
      if (glides === glidesSeen) layer.style.transition = ''
      glidesSeen = glides
      const current = camera.getSnapshot()
      layer.style.transform = worldTransformOf(current)
      placeDotGrid(element, current)
    }
    place()
    const releaseCamera = camera.subscribe(place)
    // A key, menu or reveal move glides to the new camera instead of jumping (令牌.css --dur-slow, --ease).
    let glideTimer: ReturnType<typeof setTimeout> | undefined
    const releaseGlides = stage.glides.subscribe(() => {
      layer.style.transition = CAMERA_GLIDE
      clearTimeout(glideTimer)
      glideTimer = setTimeout(() => { layer.style.transition = '' }, CAMERA_GLIDE_MS)
    })
    const observer = new ResizeObserver(() => { area.set({ width: element.clientWidth, height: element.clientHeight }) })
    observer.observe(element)
    // ⌘ + wheel and pinch only zoom the canvas, wherever the pointer is. Card content may scroll itself from its own
    // wheel listener (DSH's draft input hands the wheel on to the conversation, view-binding.ts installDraftWheel),
    // which preventing the default does not stop, so the canvas takes the event in the capture phase before any card
    // content sees it. A plain wheel goes on to the content. Not passive, to keep it from zooming the page.
    const onWheel = (event: WheelEvent): void => {
      const isZoom = event.metaKey || event.ctrlKey
      if (!isZoom) {
        // A plain wheel on the empty canvas does nothing (spec 1-03); the browser must not scroll the page either.
        if (isOnEmptyCanvas(event.target, element)) {
          event.preventDefault()
          hints.offer('wheel-blank')
          return
        }
        // Below 50% a card only shows (spec 1-07): its content does not scroll, and the wheel does nothing else.
        if (stage.tier.getSnapshot() !== 'normal') {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const bounds = element.getBoundingClientRect()
      stage.wheelZoom(event, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
    }
    element.addEventListener('wheel', onWheel, { passive: false, capture: true })
    // While ⌘ is held the pointer is a hand everywhere on the canvas: a drag now pans (spec 1-01).
    const view = element.ownerDocument.defaultView
    const holdMeta = (isHeld: boolean): void => {
      if (isHeld) element.dataset.metaHeld = ''
      else delete element.dataset.metaHeld
    }
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Meta') holdMeta(true) }
    const onKeyUp = (event: KeyboardEvent): void => { if (event.key === 'Meta') holdMeta(false) }
    const onBlur = (): void => { holdMeta(false) }
    view?.addEventListener('keydown', onKeyDown)
    view?.addEventListener('keyup', onKeyUp)
    view?.addEventListener('blur', onBlur)
    return () => {
      releaseCamera()
      releaseGlides()
      clearTimeout(glideTimer)
      observer.disconnect()
      element.removeEventListener('wheel', onWheel, { capture: true })
      view?.removeEventListener('keydown', onKeyDown)
      view?.removeEventListener('keyup', onKeyUp)
      view?.removeEventListener('blur', onBlur)
    }
  }, [stage, hints])


  // ⌘ + left drag pans wherever it starts and whatever it crosses; releasing the button or ⌘ stops it. The press is the
  // pan's from the start, so the focused card stays what it was (owner 2026-12-17): the browser neither moves the
  // keyboard focus to the tab, button or editor under it nor starts a selection there, and once the pan has moved, the
  // click of the press reaches nothing (the card moves with the pointer, so the release is often on the same tab or
  // ×). A ⌘ press that never moves stays a ⌘ click (a link still opens) and focuses its card.
  const startPan = (event: ReactPointerEvent<HTMLDivElement>, cardId: string | undefined): void => {
    const element = event.currentTarget
    const view = element.ownerDocument.defaultView
    /* v8 ignore next -- an element that receives pointer events is in a document with a window */
    if (view === null) return
    let last = { dx: 0, dy: 0 }
    const claimPress = (press: MouseEvent): void => { press.preventDefault() }
    const swallowClick = (click: MouseEvent): void => {
      click.preventDefault()
      click.stopPropagation()
    }
    // The click comes right after the button's release, in the same task; it is gone by the next one.
    const releaseClickSoon = (): void => {
      view.setTimeout(() => { view.removeEventListener('click', swallowClick, { capture: true }) }, 0)
    }
    const onKeyUp = (key: KeyboardEvent): void => {
      if (key.key === 'Meta') stop()
    }
    view.addEventListener('mousedown', claimPress, { capture: true, once: true })
    const stop = followDrag(event, {
      move: (dx, dy, next) => {
        if (!next.metaKey) {
          stop()
          return
        }
        if (element.dataset.panning === undefined) {
          element.dataset.panning = ''
          // Letting ⌘ go stops the pan before the button is released, so the click is waited for until then.
          view.addEventListener('click', swallowClick, { capture: true })
          view.addEventListener('pointerup', releaseClickSoon, { capture: true, once: true })
          view.addEventListener('pointercancel', releaseClickSoon, { capture: true, once: true })
        }
        stage.panBy({ x: dx - last.dx, y: dy - last.dy })
        last = { dx, dy }
      },
      end: (hasMoved) => {
        view.removeEventListener('keyup', onKeyUp)
        view.removeEventListener('mousedown', claimPress, { capture: true })
        delete element.dataset.panning
        if (!hasMoved && cardId !== undefined) stage.focusCard(stage.cardIdOf(cardId), false)
      },
    })
    view.addEventListener('keyup', onKeyUp)
  }

  // A plain drag on the empty canvas neither pans nor selects (spec 1-04); once it is clearly a drag, it says why.
  const watchBlankDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const view = event.currentTarget.ownerDocument.defaultView
    /* v8 ignore next -- an element that receives pointer events is in a document with a window */
    if (view === null) return
    const start = { x: event.clientX, y: event.clientY }
    const stop = (): void => {
      view.removeEventListener('pointermove', move)
      view.removeEventListener('pointerup', stop)
      view.removeEventListener('pointercancel', stop)
    }
    const move = (next: PointerEvent): void => {
      if (Math.hypot(next.clientX - start.x, next.clientY - start.y) <= BLANK_DRAG_HINT_PX) return
      stop()
      hints.offer('drag-blank')
    }
    view.addEventListener('pointermove', move)
    view.addEventListener('pointerup', stop)
    view.addEventListener('pointercancel', stop)
  }

  // Focus follows the pointer and the keyboard into cards; the header's own click asks for the keyboard. The capture
  // phase sees every press first, so a pan also starts on card content that stops its own pointer events.
  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = elementOf(event.target)
    // The shade under a maximized card is not the empty canvas: a click there neither clears the focus nor pans.
    if (target.hasAttribute('data-oa-shade')) return
    const cardId = cardIdAt(target)
    const isPanStart = event.button === 0 && event.metaKey && !stage.isMaximized() && isPanSurface(target)
    if (isPanStart) {
      startPan(event, cardId)
      return
    }
    if (target.closest('[data-oa-canvas-control]') !== null) return
    if (cardId === undefined) {
      stage.clearFocus()
      if (event.button === 0 && !event.metaKey) watchBlankDrag(event)
      return
    }
    if (target.closest('[data-oa-card-head]') === null) stage.focusCard(stage.cardIdOf(cardId), false)
  }
  const onFocusCapture = (event: { readonly target: EventTarget }): void => {
    const cardId = cardIdAt(elementOf(event.target))
    if (cardId !== undefined) stage.focusCard(stage.cardIdOf(cardId), false)
  }
  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const element = root.current
    if (element === null || !isOnEmptyCanvas(event.target, element)) return
    event.preventDefault()
    const bounds = element.getBoundingClientRect()
    stage.openCanvasMenu({ x: event.clientX - bounds.left, y: event.clientY - bounds.top }, { x: event.clientX, y: event.clientY })
  }
  const context = { stage, t, renderSlot }

  return <div
    ref={root}
    className={css.stage}
    data-oa-canvas={canvasId}
    data-oa-tier={tier}
    onPointerDownCapture={onPointerDownCapture}
    onFocusCapture={onFocusCapture}
    onContextMenu={onContextMenu}
  >
    <div ref={world} className={css.world} data-oa-world=''>
      {shade !== undefined && <div className={css.shade} data-oa-shade='' style={placementStyle(shade)} />}
      {cards.map(card => <CardFrame
        key={card.record.id}
        card={card}
        isFocused={card.record.id === focusedCard}
        maximized={card.record.id === maximizedId ? maximized : undefined}
        menus={menus}
        context={context}
      />)}
      {detachedTab !== undefined && detachedFrom !== undefined
        && <DetachedTabCard card={detachedFrom} detached={detachedTab} zIndex={aboveEveryCard} context={context} />}
    </div>
    {guideCamera !== undefined && <div className={css.guides} data-oa-guides=''>
      {guides.map(guide => <GuideMark key={guideKey(guide)} guide={guide} camera={guideCamera} />)}
    </div>}
    {mergeSource !== undefined && <MergeChip card={mergeSource} tabId={mergePreview?.tabId} context={context} />}
    {hint !== undefined && <div key={hint.seq} className={cameraCss.hint} role='status' data-oa-hint={hint.kind}>
      <HintWords kind={hint.kind} t={t} />
    </div>}
    <div className={css.zoomChip} data-oa-canvas-control=''>
      <button
        type='button'
        className={css.zoomButton}
        aria-haspopup='menu'
        title={t('zoom.label', { percent })}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect()
          stage.openZoomMenu({ x: bounds.right, y: bounds.top })
        }}
      >
        <span>{percent}%</span>
        <span aria-hidden='true'>⌄</span>
      </button>
    </div>
  </div>
}
