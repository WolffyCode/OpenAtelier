/**
 * The bars of the canvas a window shows (S11 1.4 第 6、8 条): each canvas keeps where its bar buttons are and whether
 * its bars are hidden in its own record on the Host, so two windows on one canvas share them and every change shows in
 * both. The shell only subscribes to this and sends what the user changes (`ctx.barArrangement`).
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarArrangement, BarArrangementSource, BarLayout } from '@openatelier/shell/client/contract'
import type { CanvasId, CanvasRecord } from '../types.ts'
import { derived } from './observable.ts'
import type { CanvasRecords } from './records.ts'

/** A canvas without bars of its own: the system default, shown. */
const DEFAULT_ARRANGEMENT: BarArrangement = { layout: undefined, isHidden: false }

/**
 * @param canvas - a canvas, or none.
 * @returns its bars as the shell draws them.
 */
export function arrangementOf(canvas: CanvasRecord | undefined): BarArrangement {
  if (canvas === undefined) return DEFAULT_ARRANGEMENT
  return { layout: canvas.barLayout, isHidden: canvas.barsHidden === true }
}

/** Every write of a record brings new objects; the bars count as changed only when what they say did. */
function isSameArrangement(left: BarArrangement, right: BarArrangement): boolean {
  return left.isHidden === right.isHidden && JSON.stringify(left.layout) === JSON.stringify(right.layout)
}

/** The shown canvas's bars, read from its record and written back to it. */
export class CanvasBars implements BarArrangementSource {
  private readonly arrangement: HostObservable<BarArrangement>

  /**
   * @param records - the canvas records of this connection.
   * @param shown - the canvas this window shows.
   */
  constructor(private readonly records: CanvasRecords, readonly currentCanvas: HostObservable<CanvasId>) {
    this.arrangement = derived([records, currentCanvas], () => arrangementOf(this.shownCanvas()), isSameArrangement)
  }

  getSnapshot = (): BarArrangement => this.arrangement.getSnapshot()

  subscribe = (listener: () => void): (() => void) => this.arrangement.subscribe(listener)

  setLayout(layout: BarLayout | undefined): void {
    this.patch({ barLayout: layout ?? null })
  }

  setHidden(isHidden: boolean): void {
    this.patch({ barsHidden: isHidden ? true : null })
  }

  private shownCanvas(): CanvasRecord | undefined {
    return this.records.getSnapshot().canvases.get(this.currentCanvas.getSnapshot())
  }

  private patch(fields: { readonly barLayout?: BarLayout | null; readonly barsHidden?: true | null }): void {
    const id = this.currentCanvas.getSnapshot()
    // The write shows at once; one the Host refuses is taken back by the records, and the bars with it.
    this.records.write([{ type: 'canvas-patch', id, fields }]).catch((error: unknown) => {
      console.error('canvas: the bars were not kept', error)
    })
  }
}
