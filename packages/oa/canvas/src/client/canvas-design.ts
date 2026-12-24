/**
 * What each canvas looks like around its cards: its mode, and where the icons on its bars are (S11 1.4 第 6、8 条). The
 * user's default stands beside the canvases as one more thing to design: a new canvas takes its mode, and every canvas
 * without bars of its own has its bars, now and after they change. The rules are here; what is written goes to the
 * records.
 * @module
 */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { BarArrangement, BarLayout } from '@openatelier/shell/client/contract'
import type { CanvasMode } from '../extent.ts'
import { openCanvasesInOrder } from '../records.ts'
import type { CanvasChange, CanvasId, CanvasRecord } from '../types.ts'
import type { CanvasRecords } from './records.ts'

/** The default, where a canvas could stand; no canvas has this id, they are random. */
export const DEFAULT_DESIGN = 'default'
/** What is designed: a canvas, or the default. */
export type DesignTarget = CanvasId | typeof DEFAULT_DESIGN

/** A change of the design, and what takes it back. */
export interface DesignEdit {
  readonly changes: readonly CanvasChange[]
  readonly undo: readonly CanvasChange[]
}

/** Which mode and bars each canvas and the default have, and the writes that change them. */
export class CanvasDesigns {
  /**
   * @param records - the canvases and the defaults.
   * @param systemLayout - the bars the software comes with.
   */
  constructor(private readonly records: Pick<CanvasRecords, 'getSnapshot'>, private readonly systemLayout: BarLayout) {}

  /**
   * @param target - a canvas or the default.
   * @returns its mode.
   */
  modeOf(target: DesignTarget): CanvasMode {
    if (target === DEFAULT_DESIGN) return this.defaults()?.mode ?? 'free'
    return this.canvas(target)?.extent?.mode ?? 'free'
  }

  /**
   * @param target - a canvas or the default.
   * @returns where the icons on its bars are.
   */
  layoutOf(target: DesignTarget): BarLayout {
    const own = target === DEFAULT_DESIGN ? undefined : this.canvas(target)?.barLayout
    return own ?? this.defaults()?.barLayout ?? this.systemLayout
  }

  /**
   * @param target - a canvas or the default, whose bars are never hidden.
   * @returns its bars as the shell draws them.
   */
  arrangementOf(target: DesignTarget): BarArrangement {
    const isHidden = target !== DEFAULT_DESIGN && this.canvas(target)?.barsHidden === true
    return { layout: this.layoutOf(target), isHidden }
  }

  /**
   * @param target - a canvas or the default.
   * @returns whether the user arranged its bars: a canvas not following the default, or the default itself.
   */
  hasOwnBars(target: DesignTarget): boolean {
    const own = target === DEFAULT_DESIGN ? this.defaults() : this.canvas(target)
    return own?.barLayout !== undefined
  }

  /** @returns how many open canvases follow the default's bars. */
  followerCount(): number {
    return openCanvasesInOrder(this.records.getSnapshot().canvases.values()).filter(canvas => canvas.barLayout === undefined).length
  }

  /**
   * Put the icons somewhere else. Put back as the default has them, a canvas follows the default again; put back as the
   * software comes, the default holds none of its own.
   * @param target - a canvas or the default.
   * @param layout - where they go.
   * @returns the writes.
   */
  layoutChanges(target: DesignTarget, layout: BarLayout): readonly CanvasChange[] {
    if (target === DEFAULT_DESIGN) {
      return [{ type: 'defaults-patch', fields: { barLayout: isSameLayout(layout, this.systemLayout) ? null : layout } }]
    }
    const isDefault = isSameLayout(layout, this.layoutOf(DEFAULT_DESIGN))
    return [{ type: 'canvas-patch', id: target, fields: { barLayout: isDefault ? null : layout } }]
  }

  /**
   * @param id - a canvas.
   * @param isHidden - whether its bars are hidden.
   * @returns the writes.
   */
  hiddenChanges(id: CanvasId, isHidden: boolean): readonly CanvasChange[] {
    return [{ type: 'canvas-patch', id, fields: { barsHidden: isHidden ? true : null } }]
  }

  /**
   * @param mode - the mode new canvases take from now on; the canvases there are keep theirs.
   * @returns the writes.
   */
  defaultModeChanges(mode: CanvasMode): readonly CanvasChange[] {
    return [{ type: 'defaults-patch', fields: { mode: mode === 'free' ? null : mode } }]
  }

  /**
   * Have a canvas follow the default's bars again.
   * @param id - the canvas.
   * @returns the writes.
   */
  followDefault(id: CanvasId): readonly CanvasChange[] {
    return [{ type: 'canvas-patch', id, fields: { barLayout: null } }]
  }

  /**
   * Make a canvas's mode and bars the default, which it follows from then on, in one write.
   * @param id - the canvas.
   * @returns the edit.
   */
  makeDefault(id: CanvasId): DesignEdit {
    const mode = this.modeOf(id)
    const own = this.canvas(id)?.barLayout
    const modeChanges = this.defaultModeChanges(mode)
    if (own === undefined) return { changes: modeChanges, undo: this.defaultsAsNow() }
    return {
      changes: [...modeChanges, ...this.layoutChanges(DEFAULT_DESIGN, own), ...this.followDefault(id)],
      undo: [...this.defaultsAsNow(), { type: 'canvas-patch', id, fields: { barLayout: own } }],
    }
  }

  /**
   * Have a canvas follow the default's bars again, as {@link followDefault}, with the way back.
   * @param id - the canvas.
   * @returns the edit.
   */
  restoreCanvas(id: CanvasId): DesignEdit {
    return { changes: this.followDefault(id), undo: [{ type: 'canvas-patch', id, fields: { barLayout: this.canvas(id)?.barLayout ?? null } }] }
  }

  /** @returns the edit that puts the default back as the software comes. */
  restoreDefault(): DesignEdit {
    return { changes: [{ type: 'defaults-patch', fields: { mode: null, barLayout: null } }], undo: this.defaultsAsNow() }
  }

  private defaultsAsNow(): readonly CanvasChange[] {
    const defaults = this.defaults()
    return [{ type: 'defaults-patch', fields: { mode: defaults?.mode ?? null, barLayout: defaults?.barLayout ?? null } }]
  }

  private defaults() {
    return this.records.getSnapshot().defaults
  }

  private canvas(id: CanvasId): CanvasRecord | undefined {
    return this.records.getSnapshot().canvases.get(id)
  }
}

function isSameLayout(left: BarLayout, right: BarLayout): boolean {
  return deepEqualJson(left, right)
}
