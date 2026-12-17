/**
 * Hiding all the bars (S11 1.4 第 8 条, ⇧⌘\): the side and bottom bars and the top row's buttons go, the window
 * buttons and the canvas button stay. While hidden, one edge's bar can peek out over the cards. Whether the bars are
 * hidden is kept on the device, like the layout; which edge peeks is not.
 * @module
 */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { BarEdge } from '../contract.ts'
import {
  BOTTOM_BAR_PX, EMPTY_ROW, SIDE_BAR_PX, TOP_ROW_PX, hasButtons, type BarLayout, type DeviceStorage,
} from './bar-layout.ts'

/** The shell's command that hides and shows all the bars. */
export const TOGGLE_BARS_COMMAND = 'openatelier.shell.bars.toggle-hidden' as ShortcutCommandId
/** The command's icon (S8), in the search panel's commands. */
export const TOGGLE_BARS_ICON: IconName = 'general/hide'

/** Whether the bars are hidden, and which edge's bar peeks out while they are. */
export interface BarVisibility {
  readonly isHidden: boolean
  /** The edge whose bar shows over the cards; always undefined while the bars are not hidden. */
  readonly peeking: BarEdge | undefined
}

/** How near a window edge the pointer counts as resting on that edge's hidden bar; the top row counts whole. */
const PEEK_REACH_PX = 6

/** A point in window pixels. */
type Point = { readonly x: number; readonly y: number }
/** The window's size. */
type Size = { readonly width: number; readonly height: number }

/**
 * The buttons as shown: all of them while the bars show; while hidden, only the peeking bar's.
 * @param layout - the buttons as placed.
 * @param visibility - whether the bars are hidden and which one peeks.
 * @returns the layout to draw.
 */
export function shownLayout(layout: BarLayout, visibility: BarVisibility): BarLayout {
  if (!visibility.isHidden) return layout
  const rowOf = (edge: BarEdge) => visibility.peeking === edge ? layout[edge] : EMPTY_ROW
  return { top: rowOf('top'), left: rowOf('left'), right: rowOf('right'), bottom: rowOf('bottom') }
}

/**
 * The hidden bar the pointer rests on: anywhere in the top row, or within a few pixels of a side or the bottom; only
 * an edge with buttons placed on it, since an empty one has nothing to peek.
 * @param point - the pointer.
 * @param size - the window.
 * @param layout - the buttons as placed.
 * @returns the edge, or undefined.
 */
export function peekEdgeAt(point: Point, size: Size, layout: BarLayout): BarEdge | undefined {
  const hasBar = (edge: BarEdge) => hasButtons(layout[edge])
  if (point.y <= TOP_ROW_PX) return hasBar('top') ? 'top' : undefined
  if (point.x <= PEEK_REACH_PX && hasBar('left')) return 'left'
  if (point.x >= size.width - PEEK_REACH_PX && hasBar('right')) return 'right'
  if (point.y >= size.height - PEEK_REACH_PX && hasBar('bottom')) return 'bottom'
  return undefined
}

/**
 * @param edge - the peeking bar.
 * @param point - the pointer.
 * @param size - the window.
 * @returns whether the pointer is on that bar, which keeps it out.
 */
export function isOverBar(edge: BarEdge, point: Point, size: Size): boolean {
  if (edge === 'top') return point.y <= TOP_ROW_PX
  if (edge === 'bottom') return point.y >= size.height - BOTTOM_BAR_PX
  const isBelowTopRow = point.y > TOP_ROW_PX
  if (edge === 'left') return isBelowTopRow && point.x <= SIDE_BAR_PX
  return isBelowTopRow && point.x >= size.width - SIDE_BAR_PX
}

/** Where 「藏起所有栏」 is kept on this device. */
const STORAGE_KEY = 'openatelier.shell.bars-hidden'
/** What is stored while the bars are hidden; nothing is stored while they show. */
const HIDDEN_VALUE = 'hidden'

const SHOWN: BarVisibility = { isHidden: false, peeking: undefined }
const HIDDEN: BarVisibility = { isHidden: true, peeking: undefined }

/** Whether the bars are hidden on this client; the shell is its only writer. */
export class BarVisibilityStore implements HostObservable<BarVisibility> {
  private visibility: BarVisibility
  private readonly listeners = new Set<() => void>()

  /** @param storage - the device's storage. */
  constructor(private readonly storage: DeviceStorage) {
    this.visibility = this.read() ? HIDDEN : SHOWN
  }

  getSnapshot = (): BarVisibility => this.visibility

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Hide all the bars, or show them again. */
  toggleHidden(): void {
    const isHidden = !this.visibility.isHidden
    this.keep(isHidden)
    this.publish(isHidden ? HIDDEN : SHOWN)
  }

  /**
   * Let one edge's bar peek out; nothing while the bars show.
   * @param edge - the edge the pointer rested on.
   */
  peek(edge: BarEdge): void {
    if (!this.visibility.isHidden || this.visibility.peeking === edge) return
    this.publish({ isHidden: true, peeking: edge })
  }

  /**
   * Put a peeking bar away again.
   * @param edge - the edge it peeks from; a different edge leaves the one that peeks alone.
   */
  unpeek(edge: BarEdge): void {
    if (this.visibility.peeking !== edge) return
    this.publish(HIDDEN)
  }

  private read(): boolean {
    try {
      return this.storage.getItem(STORAGE_KEY) === HIDDEN_VALUE
    } catch (error) {
      // Storage off: the bars show, as they do on a new device.
      console.warn('oa-shell: cannot read whether the bars are hidden', error)
      return false
    }
  }

  private keep(isHidden: boolean): void {
    try {
      if (isHidden) this.storage.setItem(STORAGE_KEY, HIDDEN_VALUE)
      else this.storage.removeItem(STORAGE_KEY)
    } catch (error) {
      // The device refused: the bars still hide or show in this window; it just is not remembered.
      console.warn('oa-shell: cannot keep whether the bars are hidden', error)
    }
  }

  private publish(visibility: BarVisibility): void {
    this.visibility = visibility
    for (const listener of this.listeners) listener()
  }
}
