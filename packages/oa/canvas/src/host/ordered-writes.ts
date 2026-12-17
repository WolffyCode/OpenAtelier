/**
 * The order the Host applies a window's writes in. A window sends each write as soon as it shows it, so a write is
 * never left in a closing page; each is its own request, and two requests can reach the Host in either order. A write
 * applied before the one sent ahead of it would be stored wrong without any error, so each window's writes go in by
 * their number. A write that never comes (its page closed while it was on its way) holds the later ones only so long.
 * @module
 */
import type { WriteTicket } from '../types.ts'

/** How long a missing write holds the later writes of its window before they go on without it. */
export const MISSING_WRITE_PATIENCE_MS = 2000

/** Start a timer; the returned function cancels it. */
export type StartTimer = (ms: number, run: () => void) => () => void

/** A write that went in, with what it returned; or a second copy of one already in, which runs nothing. */
export type Admitted<T> = { readonly kind: 'ran'; readonly value: T } | { readonly kind: 'duplicate' }

/** A write that came before its turn. */
interface EarlyWrite {
  /** Start it: its turn has come. */
  readonly start: () => void
  /** Let it go without running: its window already had an answer for it. */
  readonly drop: () => void
}

/** One window's writes: the number that goes in next and the later ones that came early. */
interface WriterLine {
  next: number
  readonly early: Map<number, EarlyWrite>
  cancelPatience: (() => void) | undefined
}

const startTimeout: StartTimer = (ms, run) => {
  const timer = setTimeout(run, ms)
  return () => { clearTimeout(timer) }
}

/** Lets each window's writes in by their numbers. */
export class OrderedWrites {
  private readonly lines = new Map<string, WriterLine>()

  /**
   * @param startTimer - the clock the patience runs on.
   * @param patienceMs - how long a missing write holds the later ones.
   */
  constructor(private readonly startTimer: StartTimer = startTimeout, private readonly patienceMs = MISSING_WRITE_PATIENCE_MS) {}

  /**
   * Let a write in when its turn comes: at once when every earlier write of its window is in or answered, otherwise
   * once they are, or once the patience for a missing one runs out.
   * @param ticket - the write's place among its window's writes.
   * @param start - starts the write; called at most once, in the window's order.
   * @returns what the write returned, or that it is a second copy of a write already let in.
   */
  admit<T>(ticket: WriteTicket, start: () => Promise<T>): Promise<Admitted<T>> {
    const line = this.lineOf(ticket)
    const isDuplicate = ticket.seq < line.next || line.early.has(ticket.seq)
    if (isDuplicate) return Promise.resolve({ kind: 'duplicate' })
    const admitted = Promise.withResolvers<Admitted<T>>()
    line.early.set(ticket.seq, {
      start: () => { start().then((value) => { admitted.resolve({ kind: 'ran', value }) }, admitted.reject) },
      drop: () => { admitted.resolve({ kind: 'duplicate' }) },
    })
    this.letIn(line)
    return admitted.promise
  }

  private lineOf(ticket: WriteTicket): WriterLine {
    // A write the window had its answer for is not coming again: its line starts past it, even on a Host that never
    // saw the window before (restarted while the window stayed open).
    const firstOutstanding = ticket.answeredThrough + 1
    const known = this.lines.get(ticket.writer)
    if (known === undefined) {
      const line: WriterLine = { next: firstOutstanding, early: new Map(), cancelPatience: undefined }
      this.lines.set(ticket.writer, line)
      return line
    }
    if (firstOutstanding <= known.next) return known
    known.next = firstOutstanding
    // Writes waiting below the new start were answered already (their window gave up on them): they run nothing.
    for (const [seq, waiting] of known.early) {
      if (seq >= firstOutstanding) continue
      known.early.delete(seq)
      waiting.drop()
    }
    return known
  }

  /** Start every write whose turn has come, and wait for a missing one only while later ones wait. */
  private letIn(line: WriterLine): void {
    const before = line.next
    let due = line.early.get(line.next)
    while (due !== undefined) {
      line.early.delete(line.next)
      line.next += 1
      due.start()
      due = line.early.get(line.next)
    }
    const hasMoved = line.next !== before
    if (hasMoved || line.early.size === 0) {
      line.cancelPatience?.()
      line.cancelPatience = undefined
    }
    const isWaitingForMissing = line.early.size > 0 && line.cancelPatience === undefined
    if (isWaitingForMissing) line.cancelPatience = this.startTimer(this.patienceMs, () => { this.skipMissing(line) })
  }

  /** The missing write has had its time: the earliest that came goes in without it. */
  private skipMissing(line: WriterLine): void {
    line.cancelPatience = undefined
    line.next = Math.min(...line.early.keys())
    this.letIn(line)
  }
}
