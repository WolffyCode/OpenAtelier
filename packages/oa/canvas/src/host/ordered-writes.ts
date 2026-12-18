/**
 * The order the Host applies a window's writes in. A window sends each write as soon as it shows it, so a write is
 * never left in a closing page; each is its own request, and two requests can reach the Host in either order. A write
 * applied before the one sent ahead of it would be stored wrong without any error, so each window's writes go in by
 * their number. A write that never comes (its page closed while it was on its way) holds the later ones only so long.
 *
 * A write that comes after the later ones went in without it is stale: applying it then would put older changes over
 * newer ones, so it is refused and its window reverts it to what is stored. Only a second copy of a write that went in
 * is a duplicate, and it gets that write's own outcome.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { z } from 'zod'
import { OA_CANVAS_WRITE_TICKET_REFUSED } from '../error-codes.ts'
import type { WriteTicket } from '../types.ts'

/** How long a missing write holds the later writes of its window before they go on without it. */
export const MISSING_WRITE_PATIENCE_MS = 2000

/**
 * How far ahead of the next number of its window a write may be. A window has only so many writes without an answer
 * at once (each is answered, refused or given up on within seconds, and the ones kept while the Host is away are
 * capped), so a number further ahead is not one a window sends; it would make the Host hold that many places open.
 */
export const WRITES_AHEAD_LIMIT = 1000

/** Longest writer id; a window's id is a UUID. */
const WRITER_ID_MAX_LENGTH = 128

/** A ticket as it may come from a window: whole numbers counting from 1, and only earlier writes answered. */
export const writeTicketSchema = z.object({
  writer: z.string().min(1).max(WRITER_ID_MAX_LENGTH),
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  answeredThrough: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).refine(ticket => ticket.answeredThrough < ticket.seq, { message: 'answeredThrough must be below seq' })

/** Start a timer; the returned function cancels it. */
export type StartTimer = (ms: number, run: () => void) => () => void

/**
 * How a write went: it ran, with what it returned; it is a second copy of one that went in, with that one's outcome;
 * or it is stale, past its turn, and ran nothing.
 */
export type Admitted<T> =
  | { readonly kind: 'ran'; readonly value: T }
  | { readonly kind: 'duplicate'; readonly original: Promise<T> | undefined }
  | { readonly kind: 'stale' }

/** A write that came before its turn. */
interface EarlyWrite<T> {
  /** Its outcome, settled once it runs or is let go. */
  readonly admitted: Promise<Admitted<T>>
  /** Start it: its turn has come. */
  readonly start: () => void
  /** Let it go without running: its turn has passed. */
  readonly drop: () => void
}

/** Numbers from `from` up to, not including, `to`. */
interface NumberRange {
  readonly from: number
  readonly to: number
}

/** One window's writes. */
interface WriterLine<T> {
  /** The number that goes in next. */
  next: number
  /** The first number this Host run saw of the window; a lower one went to an earlier run, or nowhere. */
  readonly first: number
  /** Later writes that came early, waiting for their turn. */
  readonly early: Map<number, EarlyWrite<T>>
  /** Numbers passed without their write going in, skipped or answered before they came: one range for each pass, in order. */
  readonly passed: NumberRange[]
  /** What the writes that went in returned, while their window may still be waiting for it. */
  readonly outcomes: Map<number, Promise<T>>
  cancelPatience: (() => void) | undefined
}

const startTimeout: StartTimer = (ms, run) => {
  const timer = setTimeout(run, ms)
  return () => { clearTimeout(timer) }
}

/** Lets each window's writes in by their numbers. */
export class OrderedWrites<T> {
  private readonly lines = new Map<string, WriterLine<T>>()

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
   * @returns how it went.
   * @throws HarnessError OA_CANVAS_WRITE_TICKET_REFUSED when the ticket is malformed or its number is further than
   *   {@link WRITES_AHEAD_LIMIT} ahead of its window's; the write is not let in and its window's line is left as it was.
   */
  admit(ticket: WriteTicket, start: () => Promise<T>): Promise<Admitted<T>> {
    this.checkTicket(ticket)
    const line = this.lineOf(ticket)
    const { seq } = ticket
    const waiting = line.early.get(seq)
    // A copy of a write still waiting goes the way that write goes.
    if (waiting !== undefined) return waiting.admitted
    if (seq < line.next) return Promise.resolve(this.pastTurn(line, seq))
    const admitted = Promise.withResolvers<Admitted<T>>()
    line.early.set(seq, {
      admitted: admitted.promise,
      start: () => {
        const outcome = start()
        line.outcomes.set(seq, outcome)
        outcome.then((value) => { admitted.resolve({ kind: 'ran', value }) }, admitted.reject)
      },
      drop: () => { admitted.resolve({ kind: 'stale' }) },
    })
    this.letIn(line)
    return admitted.promise
  }

  /** Refuse a ticket no window sends, before it touches a line. */
  private checkTicket(ticket: WriteTicket): void {
    const parsed = writeTicketSchema.safeParse(ticket)
    if (!parsed.success) {
      throw new HarnessError('canvas: a write came with a malformed ticket: ' + parsed.error.message, OA_CANVAS_WRITE_TICKET_REFUSED)
    }
    // A window the Host has not seen starts its line just past what it had answered.
    const next = this.lines.get(ticket.writer)?.next ?? ticket.answeredThrough + 1
    const isTooFarAhead = ticket.seq - next > WRITES_AHEAD_LIMIT
    if (isTooFarAhead) {
      throw new HarnessError(`canvas: write ${ticket.seq} is more than ${WRITES_AHEAD_LIMIT} ahead of its window's next write ${next}`,
        OA_CANVAS_WRITE_TICKET_REFUSED)
    }
  }

  /** A write whose turn has passed: a copy of one that went in, or one that never did. */
  private pastTurn(line: WriterLine<T>, seq: number): Admitted<T> {
    const isPassed = line.passed.some(range => seq >= range.from && seq < range.to)
    const isNeverApplied = seq < line.first || isPassed
    if (isNeverApplied) return { kind: 'stale' }
    return { kind: 'duplicate', original: line.outcomes.get(seq) }
  }

  private lineOf(ticket: WriteTicket): WriterLine<T> {
    // A write the window had its answer for is not waited for: its line starts past it, even on a Host that never
    // saw the window before (restarted while the window stayed open).
    const firstOutstanding = ticket.answeredThrough + 1
    const known = this.lines.get(ticket.writer)
    if (known === undefined) {
      const line: WriterLine<T> = {
        next: firstOutstanding, first: firstOutstanding, early: new Map(), passed: [], outcomes: new Map(),
        cancelPatience: undefined,
      }
      this.lines.set(ticket.writer, line)
      return line
    }
    // The window has its answers up to here: it no longer waits for those outcomes.
    for (const seq of known.outcomes.keys()) {
      if (seq < firstOutstanding) known.outcomes.delete(seq)
    }
    if (firstOutstanding > known.next) this.passUpTo(known, firstOutstanding)
    return known
  }

  /** Move a line's next number on without the writes before it; one of them that comes or waits later is stale. */
  private passUpTo(line: WriterLine<T>, next: number): void {
    // Passes only move forward from `next`, so a pass that starts where the last one ended extends it.
    const last = line.passed.at(-1)
    if (last?.to === line.next) line.passed[line.passed.length - 1] = { from: last.from, to: next }
    else line.passed.push({ from: line.next, to: next })
    for (const [seq, waiting] of line.early) {
      if (seq >= next) continue
      line.early.delete(seq)
      waiting.drop()
    }
    line.next = next
  }

  /** Start every write whose turn has come, and wait for a missing one only while later ones wait. */
  private letIn(line: WriterLine<T>): void {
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

  /** The missing writes have had their time: the earliest that came goes in without them. */
  private skipMissing(line: WriterLine<T>): void {
    line.cancelPatience = undefined
    this.passUpTo(line, Math.min(...line.early.keys()))
    this.letIn(line)
  }
}
