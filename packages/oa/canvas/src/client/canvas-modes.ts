/**
 * The canvas modes (S14): a canvas's range, from the mode and range its record keeps and the card area the window has
 * now, and switching it. Switching to a bounded mode goes back to 100% around the middle, takes its range from what is
 * in sight and moves in the cards outside it, asking first when there are any; back to the unlimited canvas nothing is
 * asked and no card moves. A canvas the window does not show is switched as if it were shown where it was left.
 * @module
 */
import { createElement } from 'react'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { strongValues, type BarInsets, type ConfirmAnchor, type ConfirmRequest, type ConfirmService } from '@openatelier/shell/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { baseFor, cameraInExtent, extentOf, type CanvasExtent, type CanvasMode } from '../extent.ts'
import { cardAreaOf } from '../layout/card-area.ts'
import { zoomAroundCenter } from '../layout/camera.ts'
import type { FitMove } from '../layout/placement.ts'
import { ACTUAL_SIZE, HOME_CAMERA, viewportOf, type AreaInsets, type AreaSize, type Camera, type WorldRect } from '../layout/world.ts'
import type { CanvasChange, CanvasId, CanvasRecord, CanvasView, CardId, ScreenRect, StoredExtent } from '../types.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasModeChoice, CanvasModeQuestionPlace } from '../canvases-contract.ts'
import type { RangedCanvas } from './canvas-model.ts'
import { leftCameraOf } from './camera-store.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { derived } from './observable.ts'
import type { CanvasRecords } from './records.ts'
import { ModeSketches } from './ui/ModeSketch.tsx'

/** The mode's icon before the question's title (S14 三: 标题 14px). */
const TITLE_ICON_PX = 14
/** The confirmation is a little wider than the shell's default (S14 三). */
const CONFIRM_WIDTH_PX = 420
/** Before the chip is drawn, the top row's right end. */
const ZOOM_CHIP_FALLBACK: ConfirmAnchor = { x: 0, y: 6, width: 0, height: 28 }
/** The four modes in the order the zoom menu lists them (S14 三, 图 01). */
export const CANVAS_MODES = ['free', 'right', 'down', 'fixed'] as const satisfies readonly CanvasMode[]
/** The words of each mode. */
export const MODE_NAMES = {
  free: 'mode.free', right: 'mode.right', down: 'mode.down', fixed: 'mode.fixed',
} as const satisfies Record<CanvasMode, CanvasLocaleKey>
/** Each mode's icon (S14: drawn by the card designer). */
export const MODE_ICONS = {
  free: 'canvas-infinite', right: 'canvas-grow-right', down: 'canvas-grow-down', fixed: 'canvas-fixed',
} as const satisfies Record<CanvasMode, IconName>
/** How far a bounded canvas reaches, the faint words after its name in the zoom menu (S14 三). */
export const MODE_REACHES = {
  right: 'mode.reachRight', down: 'mode.reachDown', fixed: 'mode.reachFixed',
} as const satisfies Record<Exclude<CanvasMode, 'free'>, CanvasLocaleKey>
/** What each mode does, in a few words, where a mode is picked outside the zoom menu (S12 图 07). */
export const MODE_DESCRIPTIONS = {
  free: 'mode.describeFree', right: 'mode.describeRight', down: 'mode.describeDown', fixed: 'mode.reachFixed',
} as const satisfies Record<CanvasMode, CanvasLocaleKey>
/** What switching to a bounded mode does, in a sentence (S14 三). */
const MODE_SUMMARIES = {
  right: 'mode.askRight', down: 'mode.askDown', fixed: 'mode.askFixed',
} as const satisfies Record<Exclude<CanvasMode, 'free'>, CanvasLocaleKey>
/**
 * Which cards are outside, how many, and how they are moved in (S14 图 08、09): to the nearest edge, then the way it
 * grows. A template: the count and the names are filled in strong.
 */
const MODE_MOVES = {
  right: 'mode.askMovesRight', down: 'mode.askMovesDown', fixed: 'mode.askMovesFixed',
} as const satisfies Record<Exclude<CanvasMode, 'free'>, CanvasLocaleKey>

/** Where the range is read from: the records, the canvas shown, the canvas area and the bars over it. */
export interface CanvasRangeSources {
  readonly records: CanvasRecords
  readonly canvas: HostObservable<CanvasId>
  readonly area: HostObservable<AreaSize>
  /** The bars (`ctx.barInsets`): the card area ends where they cut cards. */
  readonly insets: HostObservable<{ readonly clip: AreaInsets }>
  /** What the bars a canvas has would take of this window, for a canvas it does not show. */
  readonly insetsOn: (canvas: CanvasRecord) => BarInsets
}

/** The range of the canvas shown, and the card area it is laid on. */
export class CanvasRange {
  readonly extent: HostObservable<CanvasExtent>

  /** @param sources - the records, the canvas shown, the canvas area and the bars. */
  constructor(private readonly sources: CanvasRangeSources) {
    const { records, canvas, area, insets } = sources
    this.extent = derived([records, canvas, area, insets], () => {
      const stored = records.getSnapshot().canvases.get(canvas.getSnapshot())?.extent
      return extentOf(stored, this.cardArea())
    }, sameExtent)
  }

  /** @returns the card area on the screen, relative to the canvas area (S14 二). */
  cardArea(): ScreenRect {
    return cardAreaOf(this.sources.area.getSnapshot(), this.sources.insets.getSnapshot().clip)
  }

  /**
   * The card area this window would give a canvas, less that canvas's own bars.
   * @param canvas - a canvas, shown or not.
   * @returns the card area, relative to the canvas area.
   */
  cardAreaOn(canvas: CanvasRecord): ScreenRect {
    if (canvas.id === this.sources.canvas.getSnapshot()) return this.cardArea()
    return cardAreaOf(this.sources.area.getSnapshot(), this.sources.insetsOn(canvas).clip)
  }
}

function sameBounds(left: CanvasExtent['bounds'] | undefined, right: CanvasExtent['bounds'] | undefined): boolean {
  return left?.left === right?.left && left?.top === right?.top && left?.right === right?.right && left?.bottom === right?.bottom
}

function sameExtent(left: CanvasExtent, right: CanvasExtent): boolean {
  return left.mode === right.mode && sameBounds(left.bounds, right.bounds) && sameBounds(left.base, right.base)
}

/**
 * The range a new, empty canvas starts in: what a window whose bars cut cards there sees of it first.
 * @param mode - the mode it starts in.
 * @param area - the canvas area.
 * @param insets - what its bars take.
 * @returns the range to store; undefined for the unlimited canvas.
 */
export function startingExtent(mode: CanvasMode, area: AreaSize, insets: BarInsets): StoredExtent | undefined {
  if (mode === 'free') return undefined
  return { mode, base: baseFor(mode, HOME_CAMERA, cardAreaOf(area, insets.clip), []) }
}

/** A card on a canvas: where it is. */
type CanvasCard = WorldRect & { readonly id: CardId }

/** What switching reads and writes besides the range. */
export interface CanvasModesOptions {
  readonly range: CanvasRange
  readonly records: CanvasRecords
  readonly canvas: HostObservable<CanvasId>
  readonly camera: CameraController
  /** The cards on a canvas, pinned ones left out: a growing range reaches back to them. */
  readonly cards: (canvas: RangedCanvas) => readonly CanvasCard[]
  readonly planFitInto: (canvas: RangedCanvas, bounds: CanvasExtent['bounds']) => FitMove<CardId>[]
  /** The card writes that keep the cards where they are drawn when the range they are scaled from goes (C8b). */
  readonly drawnPlaceChanges: (canvas: RangedCanvas) => CanvasChange[]
  readonly moveCards: (canvasId: CanvasId, moves: readonly FitMove<CardId>[]) => Promise<void>
  readonly cardNameOf: (cardId: CardId) => string | undefined
  readonly confirm: ConfirmService
  /** What the zoom chip is drawn as now, from the shell; the question from the zoom menu grows from it. */
  readonly zoomChip: () => HTMLElement | undefined
  readonly t: Translate<CanvasLocaleKey>
}

/** Switching a canvas between the four modes (S14 三). */
export class CanvasModes {
  /** The mode of the canvas shown. */
  readonly mode: HostObservable<CanvasMode>
  /** The four modes as they are chosen from, the one shown marked. */
  readonly choices: HostObservable<readonly CanvasModeChoice[]>

  /** @param options - the range, the records, the camera, the cards and the question. */
  constructor(private readonly options: CanvasModesOptions) {
    const { extent } = options.range
    this.mode = derived([extent], () => extent.getSnapshot().mode)
    this.choices = derived([this.mode], () => CANVAS_MODES.map(mode => this.choiceOf(mode)))
  }

  private choiceOf(mode: CanvasMode): CanvasModeChoice {
    const { t } = this.options
    return {
      mode,
      name: t(MODE_NAMES[mode]),
      icon: MODE_ICONS[mode],
      description: t(MODE_DESCRIPTIONS[mode]),
      isCurrent: mode === this.mode.getSnapshot(),
    }
  }

  /**
   * Switch a canvas to a mode. To a bounded one its camera goes back to 100% around the middle and the range is taken
   * from what is in sight; cards outside it are moved in, once the user said yes. Back to the unlimited canvas no card
   * moves. What the window shows stays as it is while another canvas is switched.
   * @param canvasId - the canvas, shown or not.
   * @param mode - the mode.
   * @param from - where the question grows from; under the zoom chip when not given.
   * @param ask - who asks it; the window's one confirmation when not given.
   * @returns whether the canvas is in the mode now: false when the user said no or the canvas is gone.
   */
  async setMode(
    canvasId: CanvasId, mode: CanvasMode, from?: CanvasModeQuestionPlace, ask: ConfirmService['ask'] = question => this.options.confirm.ask(question),
  ): Promise<boolean> {
    const { records, camera, range } = this.options
    const record = records.getSnapshot().canvases.get(canvasId)
    if (record?.status !== 'open') return false
    if ((record.extent?.mode ?? 'free') === mode) return true
    const cardArea = range.cardAreaOn(record)
    const canvas: RangedCanvas = { canvasId, extent: extentOf(record.extent, cardArea) }
    if (mode === 'free') {
      await records.write([...this.options.drawnPlaceChanges(canvas), { type: 'canvas-patch', id: canvasId, fields: { extent: null } }])
      return true
    }
    const area = camera.area.getSnapshot()
    const isShown = canvasId === this.options.canvas.getSnapshot()
    const atActualSize = zoomAroundCenter(isShown ? camera.camera.getSnapshot() : leftCameraOf(record), area, ACTUAL_SIZE)
    const stored = { mode, base: baseFor(mode, atActualSize, cardArea, this.options.cards(canvas)) }
    const extent = extentOf(stored, cardArea)
    const moves = this.options.planFitInto(canvas, extent.bounds)
    const sketch = { window: viewportOf(atActualSize, area), bounds: extent.bounds, cards: this.options.cards(canvas) }
    const place = from ?? { anchor: zoomChipBox(this.options.zoomChip()), align: 'end' }
    if (moves.length > 0 && !(await ask(this.questionOf(mode, record.name, moves, sketch, place)))) return false
    const start = cameraInExtent(atActualSize, extent, cardArea)
    if (isShown) camera.jumpTo(start)
    // Both show at once and go to the Host in this order; the moves do not wait for the range to be written, which
    // while the Host is away would leave the cards outside it (S16 一).
    const rangeWritten = records.write([
      ...this.options.drawnPlaceChanges(canvas),
      { type: 'canvas-patch', id: canvasId, fields: { extent: stored, ...isShown ? {} : { view: viewAt(record, start) } } },
    ])
    const movesWritten = moves.length > 0 ? this.options.moveCards(canvasId, moves) : rangeWritten
    await Promise.all([rangeWritten, movesWritten])
    return true
  }

  /** The question before cards are moved in (S14 三, 图 08): a sketch of now and after, what the mode is, and the cards moved. */
  private questionOf(
    mode: Exclude<CanvasMode, 'free'>, canvasName: string, moves: readonly FitMove<CardId>[], sketch: SwitchSketch,
    place: CanvasModeQuestionPlace,
  ): ConfirmRequest {
    const { t, cardNameOf } = this.options
    const modeName = t(MODE_NAMES[mode])
    const { cards } = sketch
    const movedIds = new Set(moves.map(move => move.id))
    const movedNames = moves
      .map(move => t('mode.cardName', { name: cardNameOf(move.id) ?? '' }))
      .join(t('mode.cardNameSeparator'))
    const movedCount = moves.length === 1 ? t('canvasMenu.oneCard') : t('canvasMenu.cards', { count: String(moves.length) })
    const figure = createElement(ModeSketches, {
      window: sketch.window,
      range: sketch.bounds,
      staying: cards.filter(card => !movedIds.has(card.id)),
      moves: moves.flatMap((move) => {
        const from = cards.find(card => card.id === move.id)
        return from === undefined ? [] : [{ from, to: move.rect }]
      }),
      nowLabel: t('mode.sketchNow'),
      afterLabel: t('mode.sketchAfter'),
    })
    return {
      title: t('mode.askTitle', { mode: modeName }),
      titleIcon: createElement(Icon, { name: MODE_ICONS[mode], size: TITLE_ICON_PX }),
      figure,
      body: [
        [{ text: t(MODE_SUMMARIES[mode]) }],
        strongValues(t(MODE_MOVES[mode]), { count: movedCount, names: movedNames }),
      ],
      note: t('mode.askNote', { name: canvasName }),
      confirmLabel: t('mode.confirm', { mode: modeName }),
      danger: false,
      anchor: place.anchor,
      align: place.align,
      width: CONFIRM_WIDTH_PX,
    }
  }
}

/** Where a canvas the window does not show is left: its camera there, the card that had the focus kept. */
function viewAt(record: CanvasRecord, { x, y, zoom }: Camera): CanvasView {
  const focusCardId = record.view?.focusCardId
  return { camera: { x, y, zoom }, ...focusCardId === undefined ? {} : { focusCardId } }
}

/** What the sketch in the question draws: the cards, the window at 100% and the new range. */
interface SwitchSketch {
  readonly cards: readonly CanvasCard[]
  readonly window: WorldRect
  readonly bounds: CanvasExtent['bounds']
}

/** The zoom chip's box on its bar (S14 三: the question grows from under it). */
function zoomChipBox(element: HTMLElement | undefined): ConfirmAnchor {
  const chip = element?.getBoundingClientRect()
  if (chip === undefined) return { ...ZOOM_CHIP_FALLBACK, x: window.innerWidth }
  return { x: chip.left, y: chip.top, width: chip.width, height: chip.height }
}
