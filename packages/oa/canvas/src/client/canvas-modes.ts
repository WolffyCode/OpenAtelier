/**
 * The canvas modes of the canvas shown (S14): its range, from the mode and range its record keeps and the card area
 * the window has now, and switching it. Switching to a bounded mode goes back to 100% around the middle, takes its
 * range from what is in sight and moves in the cards outside it, asking first when there are any; back to the
 * unlimited canvas nothing is asked and no card moves.
 * @module
 */
import { createElement } from 'react'
import type { HostObservable, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { strongValues, type ConfirmAnchor, type ConfirmService } from '@openatelier/shell/client/contract'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { baseFor, cameraInExtent, extentOf, type CanvasExtent, type CanvasMode } from '../extent.ts'
import { cardAreaOf } from '../layout/card-area.ts'
import { zoomAroundCenter } from '../layout/camera.ts'
import type { FitMove } from '../layout/placement.ts'
import { ACTUAL_SIZE, viewportOf, type AreaInsets, type AreaSize, type WorldRect } from '../layout/world.ts'
import type { CanvasChange, CanvasId, CardId, ScreenRect } from '../types.ts'
import type { CameraController } from './camera-controller.ts'
import type { CanvasModeChoice, CanvasModeQuestionPlace } from '../canvases-contract.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { derived } from './observable.ts'
import type { CanvasRecords } from './records.ts'
import { ModeSketches } from './ui/ModeSketch.tsx'

/** The mode's icon before the question's title (S14 三: 标题 14px). */
const TITLE_ICON_PX = 14
/** The confirmation is a little wider than the shell's default (S14 三). */
const CONFIRM_WIDTH_PX = 420
/** Where the zoom chip is, which the question grows from (S14 三: under the chip, its right edge on the chip's). */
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
const MODE_DESCRIPTIONS = {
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
  readonly insets: HostObservable<AreaInsets>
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
    return cardAreaOf(this.sources.area.getSnapshot(), this.sources.insets.getSnapshot())
  }
}

function sameBounds(left: CanvasExtent['bounds'] | undefined, right: CanvasExtent['bounds'] | undefined): boolean {
  return left?.left === right?.left && left?.top === right?.top && left?.right === right?.right && left?.bottom === right?.bottom
}

function sameExtent(left: CanvasExtent, right: CanvasExtent): boolean {
  return left.mode === right.mode && sameBounds(left.bounds, right.bounds) && sameBounds(left.base, right.base)
}

/** A card on the canvas: where it is. */
type CanvasCard = WorldRect & { readonly id: CardId }

/** What switching reads and writes besides the range. */
export interface CanvasModesOptions {
  readonly range: CanvasRange
  readonly records: CanvasRecords
  readonly canvas: HostObservable<CanvasId>
  readonly camera: CameraController
  /** The cards on the canvas shown, pinned ones left out: a growing range reaches back to them. */
  readonly cards: () => readonly CanvasCard[]
  readonly planFitInto: (bounds: CanvasExtent['bounds']) => FitMove<CardId>[]
  /** The card writes that keep the cards where they are drawn when the range they are scaled from goes (C8b). */
  readonly drawnPlaceChanges: () => CanvasChange[]
  readonly moveCards: (moves: readonly FitMove<CardId>[]) => Promise<void>
  readonly cardNameOf: (cardId: CardId) => string | undefined
  readonly confirm: ConfirmService
  /** What the zoom chip is drawn as now, from the shell; the question from the zoom menu grows from it. */
  readonly zoomChip: () => HTMLElement | undefined
  readonly t: Translate<CanvasLocaleKey>
}

/** Switching the canvas shown between the four modes (S14 三). */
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
   * Switch the canvas shown to a mode. To a bounded one the camera goes back to 100% around the middle and the range
   * is taken from what is in sight; cards outside it are moved in, once the user said yes. Back to the unlimited
   * canvas no card moves.
   * @param mode - the mode.
   */
  async setMode(mode: CanvasMode, from?: CanvasModeQuestionPlace): Promise<void> {
    const { records, canvas, camera, range } = this.options
    const canvasId = canvas.getSnapshot()
    const record = records.getSnapshot().canvases.get(canvasId)
    if (record === undefined || (record.extent?.mode ?? 'free') === mode) return
    if (mode === 'free') {
      await records.write([...this.options.drawnPlaceChanges(), { type: 'canvas-patch', id: canvasId, fields: { extent: null } }])
      return
    }
    const cardArea = range.cardArea()
    const atActualSize = zoomAroundCenter(camera.camera.getSnapshot(), camera.area.getSnapshot(), ACTUAL_SIZE)
    const stored = { mode, base: baseFor(mode, atActualSize, cardArea, this.options.cards()) }
    const extent = extentOf(stored, cardArea)
    const moves = this.options.planFitInto(extent.bounds)
    const sketch = { window: viewportOf(atActualSize, camera.area.getSnapshot()), bounds: extent.bounds }
    const place = from ?? { anchor: zoomChipBox(this.options.zoomChip()), align: 'end' }
    if (moves.length > 0 && !(await this.ask(mode, record.name, moves, sketch, place))) return
    camera.jumpTo(cameraInExtent(atActualSize, extent, cardArea))
    // Both show at once and go to the Host in this order; the moves do not wait for the range to be written, which
    // while the Host is away would leave the cards outside it (S16 一).
    const rangeWritten = records.write([...this.options.drawnPlaceChanges(), { type: 'canvas-patch', id: canvasId, fields: { extent: stored } }])
    const movesWritten = moves.length > 0 ? this.options.moveCards(moves) : rangeWritten
    await Promise.all([rangeWritten, movesWritten])
  }

  /** Ask before moving cards in (S14 三, 图 08): a sketch of now and after, what the mode is, and the cards moved. */
  private ask(
    mode: Exclude<CanvasMode, 'free'>, canvasName: string, moves: readonly FitMove<CardId>[], sketch: SwitchSketch,
    place: CanvasModeQuestionPlace,
  ): Promise<boolean> {
    const { t, confirm, cardNameOf } = this.options
    const modeName = t(MODE_NAMES[mode])
    const cards = this.options.cards()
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
    return confirm.ask({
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
    })
  }
}

/** What the sketch in the question draws besides the cards: the window at 100% and the new range. */
interface SwitchSketch {
  readonly window: WorldRect
  readonly bounds: CanvasExtent['bounds']
}

/** The zoom chip's box on its bar (S14 三: the question grows from under it). */
function zoomChipBox(element: HTMLElement | undefined): ConfirmAnchor {
  const chip = element?.getBoundingClientRect()
  if (chip === undefined) return { ...ZOOM_CHIP_FALLBACK, x: window.innerWidth }
  return { x: chip.left, y: chip.top, width: chip.width, height: chip.height }
}
