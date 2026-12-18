/**
 * The one line rolling out of the bell (S11 2.5): which notices roll, which of them share a line, and when an `info`
 * line goes back into the bell. The model offers each notice as it arrives and drops the ones that are read or gone;
 * what the line looks like is the bell's.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { NoticeKey, NoticeLevel } from '../contract.ts'

/** Notices arriving this soon after a line came out join it (「n 条新通知」) instead of rolling one by one. */
export const ROLL_BATCH_MS = 1500
/** An `info` notice from a source that rolled this recently only goes into the center. */
export const SOURCE_QUIET_MS = 10_000
/** An `info` line goes back into the bell this long after it last changed, the pointer resting on it aside. */
export const INFO_ROLL_MS = 5000

/** A notice as it arrives, with what decides whether it rolls. */
export interface RollOffer {
  readonly key: NoticeKey
  readonly level: NoticeLevel
  /** Its group: a Session, or a card. */
  readonly source: string
  /** Read on arrival: a card of its Session is being looked at. */
  readonly isRead: boolean
  readonly isDoNotDisturb: boolean
}

/** The line rolling out now: the notices on it, oldest first, and whether one of them needs the user. */
export interface RolledLine {
  readonly keys: readonly NoticeKey[]
  readonly level: 'action' | 'info'
}

interface LineEntry {
  readonly key: NoticeKey
  readonly level: 'action' | 'info'
}

/** The rolling line and its timing. */
export class RollingLine {
  private readonly current = new ValueSource<RolledLine | undefined>(undefined)
  private entries: readonly LineEntry[] = []
  private openedAt = 0
  private readonly lastRolledAt = new Map<string, number>()
  private isHeld = false
  private retractTimer: ReturnType<typeof setTimeout> | undefined
  /** How long the `info` line still has, counted from `countingSince`. */
  private remainingMs = INFO_ROLL_MS
  private countingSince = 0

  /** The line rolling out now. */
  readonly line: HostObservable<RolledLine | undefined> = this.current

  /**
   * A notice arrived: roll it, or let it only go into the center.
   * @param offer - the notice.
   */
  offer(offer: RollOffer): void {
    if (offer.level === 'quiet' || offer.isRead) return
    if (offer.isDoNotDisturb && offer.level !== 'action') return
    const now = Date.now()
    const rolledLast = this.lastRolledAt.get(offer.source)
    // Only news is held back: an approval right after a reply from the same Session still has to be seen (S11 2.3).
    const isSourceQuiet = offer.level === 'info' && rolledLast !== undefined && now - rolledLast < SOURCE_QUIET_MS
    if (isSourceQuiet) return
    const entry: LineEntry = { key: offer.key, level: offer.level }
    const isInBatch = this.entries.length > 0 && now - this.openedAt < ROLL_BATCH_MS
    const isAmberShowing = this.current.getSnapshot()?.level === 'action'
    if (isInBatch || isAmberShowing) {
      // An amber line waits for the user, so later news does not push it away; a later request joins it.
      if (!isInBatch && offer.level === 'info') return
      this.entries = [...this.entries.filter(kept => kept.key !== offer.key), entry]
    } else {
      this.entries = [entry]
      this.openedAt = now
    }
    this.lastRolledAt.set(offer.source, now)
    this.publish()
    this.restartCount()
  }

  /**
   * Take off the line the notices that should no longer be on it: read, resolved or gone.
   * @param isStillRolling - whether a notice stays on the line.
   */
  prune(isStillRolling: (key: NoticeKey) => boolean): void {
    const kept = this.entries.filter(entry => isStillRolling(entry.key))
    if (kept.length === this.entries.length) return
    const wasAmber = this.current.getSnapshot()?.level === 'action'
    this.entries = kept
    this.publish()
    // The requests on an amber line were dealt with: the news left on it goes back into the bell like any.
    if (wasAmber && this.current.getSnapshot()?.level === 'info') this.restartCount()
  }

  /** @param isHeld - the pointer rests on the line: its time stands still. */
  hold(isHeld: boolean): void {
    if (this.isHeld === isHeld) return
    this.isHeld = isHeld
    if (isHeld) {
      this.remainingMs -= Date.now() - this.countingSince
      this.stopTimer()
      return
    }
    this.startTimer()
  }

  /** Put the line away. */
  dismiss(): void {
    this.entries = []
    this.publish()
  }

  /** Stop the timer for good. */
  dispose(): void {
    this.stopTimer()
  }

  private publish(): void {
    if (this.entries.length === 0) {
      this.stopTimer()
      this.current.set(undefined)
      return
    }
    const level = this.entries.some(entry => entry.level === 'action') ? 'action' : 'info'
    this.current.set({ keys: this.entries.map(entry => entry.key), level })
  }

  private restartCount(): void {
    this.remainingMs = INFO_ROLL_MS
    this.stopTimer()
    if (!this.isHeld) this.startTimer()
  }

  private startTimer(): void {
    this.stopTimer()
    if (this.current.getSnapshot()?.level !== 'info') return
    this.countingSince = Date.now()
    this.retractTimer = setTimeout(() => { this.dismiss() }, Math.max(0, this.remainingMs))
  }

  private stopTimer(): void {
    if (this.retractTimer === undefined) return
    clearTimeout(this.retractTimer)
    this.retractTimer = undefined
  }
}
