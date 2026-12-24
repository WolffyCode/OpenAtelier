/**
 * How long the bars and their buttons are, for folding what does not fit into the 「⋯」 (S11 1.9). The window's own bars
 * are measured where they are drawn (Bars.tsx); the bar editor folds bars drawn nowhere, by the same buttons' lengths
 * and the room the window would give them.
 * @module
 */
import type { BarEdge, BarLayout, BarRow } from '../contract.ts'
import { BAR_BUTTON_IDS } from '../contract.ts'
import type { BarButtons } from './bar-buttons.ts'
import { BAR_GAP_PX, BOTTOM_BAR_PX, CROSS_BAR_END_PX, PLAIN_BUTTON_PX, TOP_ROW_PX } from './bar-grid.ts'
import { hasButtons } from './bar-layout.ts'
import { foldedButtons } from './bar-overflow.ts'

/** The empty stretch the top row always keeps for dragging the window, however narrow it gets (S11 1.9, S15). */
const DRAG_ROOM_PX = 120
/** The divider after the canvas button: 1 wide with 2 on either side (Bars.module.css .divider), between two gaps. */
const DIVIDER_PX = 5 + 2 * BAR_GAP_PX
/** The zoom chip across, until it is measured. */
const ZOOM_CHIP_PX = 48

/** @returns whether a bar runs across the window. */
export function isCrossBar(edge: BarEdge): boolean {
  return edge === 'top' || edge === 'bottom'
}

/** The size of a window. */
export interface WindowSize {
  readonly width: number
  readonly height: number
}

/** The lengths the bars were last drawn with. */
export class BarMeasures {
  private readonly lengths = new Map<string, number>()
  private canvasButton = 0

  /**
   * Keep how long a button is along a bar: on a side bar a whole step of the grid at least, however low it is drawn.
   * @param edge - the bar.
   * @param id - the button.
   * @param length - its length.
   */
  keep(edge: BarEdge, id: string, length: number): void {
    if (isCrossBar(edge)) this.lengths.set(`cross ${id}`, length)
    else this.lengths.set(`side ${id}`, Math.max(length, PLAIN_BUTTON_PX))
  }

  /** @param width - how wide the canvas button at the start of the top row is. */
  keepCanvasButton(width: number): void {
    this.canvasButton = width
  }

  /**
   * Which buttons of a bar fold.
   * @param edge - the bar.
   * @param row - its buttons as placed.
   * @param room - the length they may take.
   * @param buttons - what the buttons say of themselves.
   * @returns what folds, in folding order.
   */
  foldedOn(edge: BarEdge, row: BarRow, room: number, buttons: BarButtons): readonly string[] {
    const isTop = edge === 'top'
    return foldedButtons({
      buttons, row, room,
      lengths: new Map([...row.start, ...row.end].map(id => [id, this.lengthOf(edge, id)])),
      kept: isTop ? DRAG_ROOM_PX : 0,
      gap: BAR_GAP_PX,
      startLead: isTop ? DIVIDER_PX : 0,
    })
  }

  /**
   * Which buttons would fold on bars the window does not draw.
   * @param layout - the bars, with registered buttons only.
   * @param size - the window.
   * @param topRowStart - where its top row starts, past the window buttons.
   * @param buttons - what the buttons say of themselves.
   * @returns what folds on each edge, in folding order.
   */
  foldedIn(layout: BarLayout, size: WindowSize, topRowStart: number, buttons: BarButtons): Readonly<Record<BarEdge, readonly string[]>> {
    // Without a bottom bar a side bar goes on into the corner, a gap short of the window's bottom.
    const sideRoom = size.height - TOP_ROW_PX - (hasButtons(layout.bottom) ? BOTTOM_BAR_PX : BAR_GAP_PX)
    return {
      top: this.foldedOn('top', layout.top, size.width - topRowStart - CROSS_BAR_END_PX - this.canvasButton, buttons),
      left: this.foldedOn('left', layout.left, sideRoom, buttons),
      right: this.foldedOn('right', layout.right, sideRoom, buttons),
      bottom: this.foldedOn('bottom', layout.bottom, size.width - 2 * CROSS_BAR_END_PX, buttons),
    }
  }

  private lengthOf(edge: BarEdge, id: string): number {
    const measured = this.lengths.get(`${isCrossBar(edge) ? 'cross' : 'side'} ${id}`)
    if (measured !== undefined) return measured
    return id === BAR_BUTTON_IDS.zoom && isCrossBar(edge) ? ZOOM_CHIP_PX : PLAIN_BUTTON_PX
  }
}
