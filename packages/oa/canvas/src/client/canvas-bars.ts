/**
 * The bars of the canvas a window shows (S11 1.4 第 6、8 条), read from its record and written back to it
 * (canvas-design.ts), so two windows on one canvas share them and every change shows in both. The shell only subscribes
 * to this and sends what the user changes (`ctx.barArrangement`).
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarArrangement, BarArrangementSource, BarLayout } from '@openatelier/shell/client/contract'
import type { CanvasChange, CanvasId } from '../types.ts'
import type { CanvasDesigns } from './canvas-design.ts'
import { derived } from './observable.ts'
import type { CanvasRecords } from './records.ts'

/** Every write of a record brings new objects; the bars count as changed only when what they say did. */
function isSameArrangement(left: BarArrangement, right: BarArrangement): boolean {
  return left.isHidden === right.isHidden && JSON.stringify(left.layout) === JSON.stringify(right.layout)
}

/** The shown canvas's bars. */
export class CanvasBars implements BarArrangementSource {
  private readonly arrangement: HostObservable<BarArrangement>

  /**
   * @param records - the canvas records of this connection.
   * @param designs - which bars each canvas has.
   * @param currentCanvas - the canvas this window shows.
   * @param openDesign - opens where canvases are designed, while there is such a page.
   */
  constructor(
    private readonly records: CanvasRecords, private readonly designs: CanvasDesigns, readonly currentCanvas: HostObservable<CanvasId>,
    readonly openDesign: HostObservable<(() => void) | undefined>,
  ) {
    this.arrangement = derived([records, currentCanvas], () => designs.arrangementOf(currentCanvas.getSnapshot()), isSameArrangement)
  }

  getSnapshot = (): BarArrangement => this.arrangement.getSnapshot()

  subscribe = (listener: () => void): (() => void) => this.arrangement.subscribe(listener)

  setLayout(layout: BarLayout | undefined): void {
    const id = this.currentCanvas.getSnapshot()
    this.write(layout === undefined ? this.designs.followDefault(id) : this.designs.layoutChanges(id, layout))
  }

  setHidden(isHidden: boolean): void {
    this.write(this.designs.hiddenChanges(this.currentCanvas.getSnapshot(), isHidden))
  }

  private write(changes: readonly CanvasChange[]): void {
    // The write shows at once; one the Host refuses is taken back by the records, and the bars with it.
    this.records.write(changes).catch((error: unknown) => {
      console.error('canvas: the bars were not kept', error)
    })
  }
}
