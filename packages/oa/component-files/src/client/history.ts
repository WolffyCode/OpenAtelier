/**
 * What a tree tab did and can take back (目录树规格 3.7). A step is what one command did, as changes that can each be
 * turned around; taking a step back turns its changes around from the last to the first, and that is itself a step that
 * can be done again.
 * @module
 */
import type { ItemMark, TreePlace } from '../types.ts'

/** One thing that happened to one item, with which item it left. */
export type Change =
  | { readonly type: 'moved'; readonly from: TreePlace; readonly to: TreePlace; readonly mark: ItemMark }
  /** Made, copied, or put back from the trash; `isNew` when it was made. */
  | { readonly type: 'added'; readonly at: TreePlace; readonly mark: ItemMark; readonly isNew?: boolean }
  | { readonly type: 'trashed'; readonly at: TreePlace; readonly receipt: string; readonly isNew?: boolean }

/** What one command did. */
export interface Step {
  /** What it says it did. */
  readonly label: string
  /** In the order they happened. */
  readonly changes: readonly Change[]
}

/** Steps kept; the earliest goes beyond that. */
const STEPS_KEPT = 50

/** The steps of one tab. Nothing of it outlasts the tab. */
export class History {
  private readonly done: Step[] = []
  private readonly undone: Step[] = []

  /** The step that would be taken back. */
  get lastDone(): Step | undefined {
    return this.done.at(-1)
  }

  /** The step that would be done again. */
  get lastUndone(): Step | undefined {
    return this.undone.at(-1)
  }

  /** @param step - what was done now; steps taken back before cannot be done again after it. */
  did(step: Step): void {
    if (step.changes.length === 0) return
    this.undone.length = 0
    this.keep(this.done, step)
  }

  /**
   * Take the last step out to turn it around.
   * @param way - back, or forward again.
   * @returns the step; undefined when there is none.
   */
  take(way: 'undo' | 'redo'): Step | undefined {
    return (way === 'undo' ? this.done : this.undone).pop()
  }

  /**
   * Keep a step that was turned around, for the other way.
   * @param way - the way it was taken out for.
   * @param step - what turning it around did.
   */
  turned(way: 'undo' | 'redo', step: Step): void {
    if (step.changes.length > 0) this.keep(way === 'undo' ? this.undone : this.done, step)
  }

  private keep(steps: Step[], step: Step): void {
    steps.push(step)
    if (steps.length > STEPS_KEPT) steps.shift()
  }
}
