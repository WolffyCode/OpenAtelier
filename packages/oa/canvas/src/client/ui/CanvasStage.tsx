/**
 * The canvas in the shell's stage: the pointer routing, the wheel, the camera's transform of the world, offering the
 * gesture hints. The camera moves the world through its `transform` without re-rendering React; the cards in
 * it are `CardLayer.tsx`'s.
 * @module
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarVisibility } from '@openatelier/shell/client/contract'
import { projectColorVar, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { SnapGuide } from '../../layout/snap.ts'
import { CARD_HEAD_HEIGHT, ZOOM_MAX, type AreaSize, type Camera } from '../../layout/world.ts'
import type { CanvasId, CardId } from '../../types.ts'
import type { CanvasLabel } from './CanvasMenu.tsx'
import type { FocusTarget } from '../../contract.ts'
import type { DrawnCard } from '../canvas-model.ts'
import type { StageController } from '../stage.ts'
import type { GestureHints } from '../gesture-hints.ts'
import type { CardSlots, HeadKeys } from './CardContent.tsx'
import { worldLayerTransform } from '../../layout/camera.ts'
import { REDUCED_MOTION_FADE_MS } from '../../layout/camera-flight.ts'
import { CardLayer, CardOverlays } from './CardLayer.tsx'
import dropCss from './SessionPreview.module.css'
import css from './Canvas.module.css'
import { followDrag } from './pointer-drag.ts'
import { endsCanvasChord, holdsCanvasChord } from './canvas-chord.ts'
import { useObserved } from './use-observed.ts'
import { Minimap } from './Minimap.tsx'
import { EdgeDots } from './EdgeDots.tsx'
import type { EdgeDot } from '../edge-dots.ts'

function SessionPreview({ stage, label }: { stage: StageController; label: string }) {
  const box = useObserved(stage.sessionDrops.preview)
  if (!box) return null
  return <div className={dropCss.preview} data-session-preview="" aria-hidden="true"
    style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>{label}</div>
}

/** Where the open the pointer is on makes a new card (「在这里新开一张」). */
function LinkLanding({ stage, label }: { readonly stage: StageController; readonly label: string }) {
  const landing = useObserved(stage.model.links.preview, preview => preview?.landing)
  if (landing === undefined) return null
  return <div className={`${dropCss.preview} ${dropCss.landing}`} data-oa-link-landing='' aria-hidden='true'
    style={{ left: landing.x, top: landing.y, width: landing.w, height: landing.h }}>{label}</div>
}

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
    /** The shown canvas's color, for the window's glow; undefined before the list has it. */
    readonly canvasColor: HostObservable<ProjectColorName | undefined>
    /** The shown canvas's name and palette color, for the 「去哪一张」 chooser's group; undefined before the list has it. */
    readonly canvasLabel: HostObservable<CanvasLabel | undefined>
  }
  readonly stage: StageController
  /** The dots at the edges for cards off screen that have something (S11 2.6). */
  readonly edgeDots: HostObservable<readonly EdgeDot[]>
  readonly hints: GestureHints
  /** The keys of the header's commands as the user has them bound, for its tips. */
  readonly headKeys: HostObservable<HeadKeys>
  /** Whether the shell's bars are hidden and which one peeks out over the cards. */
  readonly barVisibility: HostObservable<BarVisibility>
}

type StageProps = CardSlots & PropsLocale<'oaCanvas'> & InjectFace<StageInjected> & Pick<PropsRuntime<'oa.shell.stage'>, 'useContextMenu'>

/** A plain press on the empty canvas that moves this far is a drag, and earns the drag hint (演示页 startBlankPress). */
const BLANK_DRAG_HINT_PX = 8
/** Switching canvases fades the new one's cards in; the camera does not fly (S13 三). */
const CANVAS_SWITCH_FADE_MS = 160
/** With reduced motion the canvas fades in from this after a jump (镜头过渡 演示页 startFlight). */
const REDUCED_MOTION_FROM_OPACITY = 0.4

/** World pixels between two dots of the canvas grid (令牌.css --canvas-dot, 整窗画布.html .canvas). */
const DOT_SPACING = 20
/** The grid reaches this far past each edge of the stage: one gap at the largest zoom, so a shift of up to a gap leaves
    no edge uncovered. */
const DOT_ROOM_PX = DOT_SPACING * ZOOM_MAX

/** Where a dot falls within a gap of the grid, from the camera's offset of the world on the screen. */
function phaseOf(offset: number, spacing: number): number {
  return ((offset % spacing) + spacing) % spacing
}

/**
 * Space and move the dot grid with the camera, so the dots stay put under the cards while panning and zooming. A move
 * only shifts the grid's layer, within one gap (it is drawn once); a zoom spaces it again.
 * @param dots - the grid's element.
 * @param camera - the camera.
 */
function placeDotGrid(dots: HTMLElement, camera: Camera): void {
  const spacing = DOT_SPACING * camera.zoom
  const size = `${String(spacing)}px ${String(spacing)}px`
  if (dots.style.backgroundSize !== size) dots.style.backgroundSize = size
  const shiftX = phaseOf(-camera.x * camera.zoom + DOT_ROOM_PX, spacing)
  const shiftY = phaseOf(-camera.y * camera.zoom + DOT_ROOM_PX, spacing)
  dots.style.transform = `translate(${String(shiftX)}px, ${String(shiftY)}px)`
}

function elementOf(target: EventTarget | null): Element {
  /* v8 ignore next -- pointer and focus events inside the stage always come from an element */
  if (!(target instanceof Element)) {
    throw /* plain-error: Pointer and focus events inside the stage always come from an element. */ new Error(
      'canvas: an event came from outside an element',
    )
  }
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
 * Whether a ⇧⌘ + left press here pans: anywhere on the canvas and the cards, card headers, titles, tabs and pinned cards
 * included (owner 2026-12-16: 在哪起手都是平移; 12-18: ⇧⌘), except the canvas's own controls. The card's own presses
 * step aside while ⇧⌘ is held (CardFrame.tsx), so only a press without it moves a card.
 */
function isPanSurface(target: Element): boolean {
  return target.closest('[data-oa-canvas-control]') === null
}

/**
 * The canvas.
 * @param props - card slots, copy, the stage controller and its observables, and the context-menu hook.
 * @returns the stage.
 */
export function CanvasStage({
  renderSlot, t, stage, edgeDots, hints, headKeys, barVisibility, useDrawn, useFocused, useCamera, useMaximized, useArea, useGuides,
  useCanvas, useCanvasColor, useCanvasLabel, useContextMenu,
}: StageProps) {
  const root = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const dots = useRef<HTMLDivElement>(null)
  // States, not refs: what draws under and over the cards (the linkage lines) waits for the layers to be there.
  const [underCards, setUnderCards] = useState<HTMLDivElement | null>(null)
  const [overCards, setOverCards] = useState<HTMLDivElement | null>(null)
  const menus = useContextMenu()
  const canvasId = useCanvas(id => id)
  const canvasColor = useCanvasColor(color => color)
  const isMaximized = useMaximized(cardId => cardId !== undefined)
  const tier = useObserved(stage.camera.tier)
  const shownCanvas = useRef(canvasId)
  useEffect(() => {
    // Not on the first drawing: only a switch fades; with reduced motion the canvas just changes (S13 三).
    if (shownCanvas.current === canvasId) return
    shownCanvas.current = canvasId
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!isReduced) world.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CANVAS_SWITCH_FADE_MS, easing: 'ease-out' })
  }, [canvasId])
  useEffect(() => {
    const element = root.current
    const layer = world.current
    const grid = dots.current
    /* v8 ignore next -- the effect runs after the elements mounted */
    if (element === null || layer === null || grid === null) return undefined
    const { camera, area } = stage.camera
    grid.style.inset = `${String(-DOT_ROOM_PX)}px`
    // Every camera move is drawn as it comes: flights set the camera frame by frame (S3), the hand's moves at once.
    const place = (): void => {
      const current = camera.getSnapshot()
      layer.style.transform = worldLayerTransform(current)
      placeDotGrid(grid, current)
    }
    place()
    const releaseCamera = camera.subscribe(place)
    // With reduced motion a move jumps, and the canvas fades in instead (S3 2.10).
    const releaseJumps = stage.camera.jumps.subscribe(() => {
      layer.animate([{ opacity: REDUCED_MOTION_FROM_OPACITY }, { opacity: 1 }], { duration: REDUCED_MOTION_FADE_MS })
    })
    const observer = new ResizeObserver(() => { area.set({ width: element.clientWidth, height: element.clientHeight }) })
    observer.observe(element)
    // ⇧⌘ + wheel and pinch only zoom the canvas, wherever the pointer is. Card content may scroll itself from its own
    // wheel listener (DSH's draft input hands the wheel on to the conversation, view-binding.ts installDraftWheel),
    // which preventing the default does not stop, so the canvas takes the event in the capture phase before any card
    // content sees it. A plain wheel goes on to the content. Not passive, to keep it from zooming the page.
    const onWheel = (event: WheelEvent): void => {
      // Any wheel stops a flight where it is (S3 2.9).
      stage.camera.cancelFlight()
      // A trackpad pinch comes as a wheel with ⌃ held. A ⌘ wheel without ⇧ is the content's, like a plain one.
      const isPinch = event.ctrlKey
      const isZoom = isPinch || holdsCanvasChord(event)
      if (!isZoom) {
        // A plain wheel on the empty canvas does nothing (spec 1-03); the browser must not scroll the page either.
        if (isOnEmptyCanvas(event.target, element)) {
          event.preventDefault()
          hints.offer('wheel-blank')
          return
        }
        // Below 50% a card only shows (spec 1-07): its content does not scroll, and the wheel does nothing else.
        if (stage.camera.tier.getSnapshot() !== 'normal') {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const bounds = element.getBoundingClientRect()
      stage.camera.wheelZoom(event, { x: event.clientX - bounds.left, y: event.clientY - bounds.top })
    }
    element.addEventListener('wheel', onWheel, { passive: false, capture: true })
    // While ⇧⌘ is held the pointer is a hand everywhere on the canvas: a drag now pans (spec 1-01).
    const view = element.ownerDocument.defaultView
    const holdChord = (isHeld: boolean): void => {
      if (isHeld) element.dataset.chordHeld = ''
      else delete element.dataset.chordHeld
    }
    // Pressing or letting go of either key says, through the event's modifiers, whether both are down now.
    const onChordKey = (event: KeyboardEvent): void => { if (endsCanvasChord(event)) holdChord(holdsCanvasChord(event)) }
    const onBlur = (): void => { holdChord(false) }
    // Any key stops a flight where it is (S3 2.9). In the capture phase, so a key that starts the next flight (⇧⌘2
    // again) stops this one before its command runs.
    const stopFlight = (): void => { stage.camera.cancelFlight() }
    view?.addEventListener('keydown', stopFlight, { capture: true })
    view?.addEventListener('keydown', onChordKey)
    view?.addEventListener('keyup', onChordKey)
    view?.addEventListener('blur', onBlur)
    return () => {
      releaseCamera()
      releaseJumps()
      observer.disconnect()
      element.removeEventListener('wheel', onWheel, { capture: true })
      view?.removeEventListener('keydown', stopFlight, { capture: true })
      view?.removeEventListener('keydown', onChordKey)
      view?.removeEventListener('keyup', onChordKey)
      view?.removeEventListener('blur', onBlur)
    }
  }, [stage, hints])


  // ⇧⌘ + left drag pans wherever it starts and whatever it crosses; releasing the button, ⇧ or ⌘ stops it. The press is the
  // pan's from the start, so the focused card stays what it was (owner 2026-12-17): the browser neither moves the
  // keyboard focus to the tab, button or editor under it nor starts a selection there, and once the pan has moved, the
  // click of the press reaches nothing (the card moves with the pointer, so the release is often on the same tab or
  // ×). A ⇧⌘ press that never moves stays a click for the card under it and focuses its card.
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
      if (endsCanvasChord(key)) stop()
    }
    view.addEventListener('mousedown', claimPress, { capture: true, once: true })
    const stop = followDrag(event, {
      move: (dx, dy, next) => {
        if (!holdsCanvasChord(next)) {
          stop()
          return
        }
        if (element.dataset.panning === undefined) {
          element.dataset.panning = ''
          stage.minimap.reportArranging(true)
          // Letting ⇧ or ⌘ go stops the pan before the button is released, so the click is waited for until then.
          view.addEventListener('click', swallowClick, { capture: true })
          view.addEventListener('pointerup', releaseClickSoon, { capture: true, once: true })
          view.addEventListener('pointercancel', releaseClickSoon, { capture: true, once: true })
        }
        stage.camera.panBy({ x: dx - last.dx, y: dy - last.dy })
        last = { dx, dy }
      },
      end: (hasMoved) => {
        view.removeEventListener('keyup', onKeyUp)
        view.removeEventListener('mousedown', claimPress, { capture: true })
        if (element.dataset.panning !== undefined) stage.minimap.reportArranging(false)
        delete element.dataset.panning
        if (!hasMoved && cardId !== undefined) stage.focusCard(stage.cardIdOf(cardId), false)
      },
    })
    view.addEventListener('keyup', onKeyUp)
  }

  // A drag without ⇧⌘ on the empty canvas neither pans nor selects (spec 1-04); once it is clearly a drag, it says why.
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
    const cardId = cardIdAt(target)
    const isPanStart = event.button === 0 && holdsCanvasChord(event) && !stage.isMaximized() && isPanSurface(target)
    if (isPanStart) {
      startPan(event, cardId)
      return
    }
    if (target.closest('[data-oa-canvas-control]') !== null) return
    if (cardId === undefined) {
      stage.clearFocus()
      // A drag on the empty canvas that is not a pan (no ⇧⌘, or only ⌘) does nothing and teaches ⇧⌘.
      if (event.button === 0) watchBlankDrag(event)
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
  // ⇧⌘D opens a card under the pointer while it is over the canvas area (S10 第四节).
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect()
    stage.trackPointer({ x: event.clientX - bounds.left, y: event.clientY - bounds.top })
  }
  const onPointerLeave = (): void => { stage.trackPointer(undefined) }
  // One object while what it holds stays: every card is drawn behind a memo, which a new context each render defeats.
  const context = useMemo(() => ({ stage, t, renderSlot, headKeys, barVisibility }), [stage, t, renderSlot, headKeys, barVisibility])
  const layer = {
    context, menus, world, underCards, overCards, useDrawn, useFocused, useCamera, useMaximized, useArea, useGuides, useCanvasLabel,
  }

  return <div
    ref={root}
    className={css.stage}
    data-oa-canvas={canvasId}
    data-oa-tier={tier}
    data-oa-maximized={isMaximized ? '' : undefined}
    style={{
      '--oa-head-height': `${String(CARD_HEAD_HEIGHT)}px`,
      '--oa-canvas-color': canvasColor === undefined ? undefined : projectColorVar(canvasColor),
    } as CSSProperties}
    onPointerDownCapture={onPointerDownCapture}
    onFocusCapture={onFocusCapture}
    onContextMenu={onContextMenu}
    onPointerMove={onPointerMove}
    onPointerLeave={onPointerLeave}
  >
    <div className={css.clipped} data-oa-clipped=''>
      <div ref={dots} className={css.dots} data-oa-dots='' aria-hidden='true' />
      <div ref={setUnderCards} className={css.underCards} data-oa-under-cards='' aria-hidden='true' />
      <div ref={world} className={css.world} data-oa-world=''>
        <CardLayer {...layer} />
        <SessionPreview stage={stage} label={t('drop.session')} />
        <LinkLanding stage={stage} label={t('link.landHere')} />
      </div>
      <div ref={setOverCards} className={css.overCards} data-oa-over-cards='' aria-hidden='true' />
    </div>
    <CardOverlays {...layer} />
    <EdgeDots dots={edgeDots} stage={stage} />
    <Minimap stage={stage} />
  </div>
}
