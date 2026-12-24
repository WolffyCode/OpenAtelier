/**
 * How long the bars and their buttons are, for folding what does not fit into the 「⋯」 (S11 1.9). The window's own bars
 * are measured where they are drawn (Bars.tsx); the bar editor folds bars drawn nowhere, by the same buttons' lengths
 * and the room the window would give them.
 * @module
 */
import type { BarEdge, BarLayout, BarRow } from '../contract.ts'
import { BAR_BUTTON_IDS } from '../contract.ts'
import type { BarButtons } from './bar-buttons.ts'
import { BOTTOM_BAR_PX, hasButtons, PLAIN_BUTTON_PX, TOP_ROW_PX } from './bar-layout.ts'
import { foldedButtons } from './bar-overflow.ts'

/** The empty stretch the top row always keeps for dragging the window, however narrow it gets (S11 1.9, S15). */
const DRAG_ROOM_PX = 120
/** The divider after the canvas button: 1 wide with 6 on either side (Bars.module.css .divider). */
const DIVIDER_PX = 13
/** The space between two buttons on a top or bottom bar, and on a side bar (Bars.module.css .segment). */
const CROSS_GAP_PX = 2
const SIDE_GAP_PX = 4
/** What a bar leaves at the ends (Bars.module.css .topRow, .bar): the window's right, both sides, above and below. */
const TOP_ROW_END_PX = 8
const BOTTOM_BAR_ENDS_PX = 16
const SIDE_BAR_ENDS_PX = 12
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
   * Keep how long a button is along a bar.
   * @param edge - the bar.
   * @param id - the button.
   * @param length - its length.
   */
  keep(edge: BarEdge, id: string, length: number): void {
    this.lengths.set(`${isCrossBar(edge) ? 'cross' : 'side'} ${id}`, length)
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
      gap: isCrossBar(edge) ? CROSS_GAP_PX : SIDE_GAP_PX,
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
    const sideRoom = size.height - TOP_ROW_PX - (hasButtons(layout.bottom) ? BOTTOM_BAR_PX : 0) - SIDE_BAR_ENDS_PX
    return {
      top: this.foldedOn('top', layout.top, size.width - topRowStart - TOP_ROW_END_PX - this.canvasButton, buttons),
      left: this.foldedOn('left', layout.left, sideRoom, buttons),
      right: this.foldedOn('right', layout.right, sideRoom, buttons),
      bottom: this.foldedOn('bottom', layout.bottom, size.width - BOTTOM_BAR_ENDS_PX, buttons),
    }
  }

  private lengthOf(edge: BarEdge, id: string): number {
    const measured = this.lengths.get(`${isCrossBar(edge) ? 'cross' : 'side'} ${id}`)
    if (measured !== undefined) return measured
    return id === BAR_BUTTON_IDS.zoom && isCrossBar(edge) ? ZOOM_CHIP_PX : PLAIN_BUTTON_PX
  }
}
