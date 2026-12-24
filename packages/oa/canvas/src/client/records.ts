/**
 * The browser's copy of the canvas records. It shows a window's own writes at once, before the Host confirms them,
 * so the open queue (0310 §6.2) decides synchronously on what this window has already done. A write stays shown on
 * its record until a baseline or commit of the Host covers it: the Host acknowledges each write with its revision, and
 * every frame of the follow stream carries one, so the order of acknowledgements, baselines and commits cannot leave a
 * stale write hiding newer values from other windows.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { OA_CANVAS_HOST_UNREACHABLE, OA_CANVAS_OUTBOX_FULL } from '../error-codes.ts'
import { CANVAS_DEFAULTS_ID, cardPatchOf, committedChanges, isCoveredBy, type StoredRecords } from '../records.ts'
import type {
  CanvasChange, CanvasDefaults, CanvasRecord, CanvasRevision, CanvasSnapshot, CanvasTable,
  CardRecord, ComponentRecord, StoredChange, WriteTicket,
} from '../types.ts'

/** What one record key holds: a record, or nothing after a delete. */
type Slot<T> = T | undefined

/** One pending write on a key, with the write call it belongs to. */
interface PendingWrite<T> {
  readonly value: Slot<T>
  readonly batch: number
  /** The revision the Host acknowledged the write with; unset until then. */
  revision?: CanvasRevision
}

/** The records a window shows, by id. */
export interface CanvasRecordsView {
  readonly canvases: ReadonlyMap<string, CanvasRecord>
  readonly cards: ReadonlyMap<string, CardRecord>
  readonly components: ReadonlyMap<string, ComponentRecord>
  /** The defaults the user set; undefined while they are what the software comes with. */
  readonly defaults: CanvasDefaults | undefined
}

class TableMirror<T extends { readonly id: string }> {
  private readonly confirmed = new Map<string, T>()
  private readonly pending = new Map<string, PendingWrite<T>[]>()
  private view: Map<string, T> | undefined
  /** The view last handed out; kept across changes so a record that comes back unchanged keeps its object. */
  private shown: ReadonlyMap<string, T> = new Map()

  replace(records: readonly T[]): void {
    this.confirmed.clear()
    for (const record of records) this.confirmed.set(record.id, record)
    this.view = undefined
  }

  confirm(key: string, value: Slot<T>): void {
    if (value === undefined) this.confirmed.delete(key)
    else this.confirmed.set(key, value)
    this.view = undefined
  }

  write(key: string, value: Slot<T>, batch: number): void {
    const writes = this.pending.get(key) ?? []
    writes.push({ value, batch })
    this.pending.set(key, writes)
    this.view = undefined
  }

  acknowledge(batch: number, revision: CanvasRevision): void {
    for (const writes of this.pending.values()) {
      for (const write of writes) {
        if (write.batch === batch) write.revision = revision
      }
    }
  }

  /** Drop the writes the Host's newest baseline or commit already holds. */
  dropCovered(seen: CanvasRevision, isEndedRun: (epoch: string) => boolean): void {
    this.keepWrites(write => write.revision === undefined || !isCoveredBy(write.revision, seen, isEndedRun))
  }

  revert(batch: number): void {
    this.keepWrites(write => write.batch !== batch)
  }

  current(): ReadonlyMap<string, T> {
    if (this.view !== undefined) return this.view
    const view = new Map(this.confirmed)
    for (const [key, writes] of this.pending) {
      const latest = writes.at(-1)?.value
      if (latest === undefined) view.delete(key)
      else view.set(key, latest)
    }
    // The Host sends back every record a write touched, as new objects with the same values as the ones this window
    // already shows. Taken as they come, each looked changed: a tab's body read its target as a new one, started over
    // and rebuilt its input, and the keys typed meanwhile were lost (tester, 0313 K1 merge and K12 new session).
    for (const [key, record] of view) {
      const before = this.shown.get(key)
      if (before !== undefined && before !== record && deepEqualJson(before, record)) view.set(key, before)
    }
    this.view = view
    this.shown = view
    return view
  }

  private keepWrites(keep: (write: PendingWrite<T>) => boolean): void {
    for (const [key, writes] of [...this.pending]) {
      const remaining = writes.filter(keep)
      if (remaining.length === 0) this.pending.delete(key)
      else this.pending.set(key, remaining)
    }
    this.view = undefined
  }
}

/**
 * How a window's writes reach the Host: each is numbered when it is first sent, and keeps its number when it is sent
 * again, so the Host takes a copy of a write it already applied as that write (host/ordered-writes.ts).
 */
export interface WriteChannel {
  /** @returns the number of a write sent for the first time, after every write numbered before. */
  ticket(): WriteTicket
  /**
   * Send one write under its number.
   * @returns the revision the Host applied it at; rejects with a `HarnessError` coded
   * {@link OA_CANVAS_HOST_UNREACHABLE} when the request or its answer did not get through, and with the Host's
   * refusal otherwise.
   */
  send(changes: readonly CanvasChange[], ticket: WriteTicket): Promise<CanvasRevision>
  /** The write under this number had its answer, applied or refused: the Host no longer holds later ones for it. */
  answered(ticket: WriteTicket): void
}

/** A write waiting for the Host as it is kept: its number once it was sent, and its changes. */
export interface WaitingWriteRecord {
  readonly ticket?: WriteTicket
  readonly changes: readonly CanvasChange[]
}

/** Where the waiting writes are kept so a reload or a closed window loses none (write-outbox.ts). */
export interface WaitingWritesStore {
  save(writes: readonly WaitingWriteRecord[]): void
}

/** What becomes of the writes that waited for the Host, for the window to tell the user (S6 提示条). */
export interface WaitingWritesReport {
  /** The Host refused a write that waited, once it was sent; called before it reverts, while the window shows it. */
  refused(changes: readonly CanvasChange[]): void
  /** The waiting writes went out: what was refused on the way can be told now, once. */
  sent(): void
  /** A write found the waiting writes at their limit; it reverted at once. */
  full(): void
}

/** How a window's writes wait while the Host cannot be reached. */
export interface WaitingWrites {
  readonly store: WaitingWritesStore
  readonly report: WaitingWritesReport
  /** How many writes may wait; one more reverts at once. */
  readonly limit: number
  /**
   * Run this again after a while: a write that could not get through tries again even when no frame from the Host
   * comes to say it is back (its answer was lost while the stream stayed up).
   */
  readonly retryLater: (run: () => void) => void
}

/** One write waiting for the Host, in the order it was made. */
interface WaitingWrite {
  readonly batch: number
  readonly changes: readonly CanvasChange[]
  /** Its number from its first send; none before it was sent. The Host may have applied it under this number. */
  ticket: WriteTicket | undefined
  /** The caller's promise; none for a write read back from the device. */
  readonly settle: PromiseWithResolvers<void> | undefined
}

function isUnreachable(error: unknown): boolean {
  return error instanceof HarnessError && error.code === OA_CANVAS_HOST_UNREACHABLE
}

export class CanvasRecords {
  private readonly canvases = new TableMirror<CanvasRecord>()
  private readonly cards = new TableMirror<CardRecord>()
  private readonly components = new TableMirror<ComponentRecord>()
  private readonly defaults = new TableMirror<CanvasDefaults>()
  private groupedTabs: {
    readonly view: ReadonlyMap<string, ComponentRecord>
    readonly byCard: ReadonlyMap<string, readonly ComponentRecord[]>
  } | undefined
  private readonly listeners = new Set<() => void>()
  private snapshot: CanvasRecordsView = { canvases: new Map(), cards: new Map(), components: new Map(), defaults: undefined }
  private nextBatch = 0
  private seen: CanvasRevision | undefined
  /** Host runs this window heard of, through a baseline, a commit or an acknowledgement. */
  private readonly knownRuns = new Set<string>()
  /** Host runs a baseline of a later run replaced; their acknowledged writes are durable and read back. */
  private readonly endedRuns = new Set<string>()
  private readonly isEndedRun = (epoch: string): boolean => this.endedRuns.has(epoch)
  /** The writes that could not reach the Host, in order; while any wait, later writes wait behind them (S16 三). */
  private readonly waiting: WaitingWrite[] = []
  private isSendingWaiting = false
  private isRetryScheduled = false

  /**
   * @param channel - numbers this window's writes and delivers them to the Host.
   * @param now - the time a card this window closes shows as closed at, until the Host's own time comes back.
   * @param waitingWrites - where writes that cannot reach the Host wait, and who is told what becomes of them.
   */
  constructor(private readonly channel: WriteChannel, private readonly now: () => number, private readonly waitingWrites: WaitingWrites) {}

  /** Read the current view; the same object until something changes. */
  readonly getSnapshot = (): CanvasRecordsView => this.snapshot

  /**
   * Listen for changes.
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Replace the confirmed records with a baseline from the Host.
   * @param snapshot - every record.
   * @param revision - where in the Host's commit order the baseline was read.
   */
  replace(snapshot: CanvasSnapshot, revision: CanvasRevision): void {
    this.canvases.replace(snapshot.canvases)
    this.cards.replace(snapshot.cards)
    this.components.replace(snapshot.components)
    this.defaults.replace(snapshot.defaults === undefined ? [] : [snapshot.defaults])
    this.see(revision)
    // The waiting writes are still shown over the baseline (they have no revision yet), and go out now.
    this.publish()
    this.sendWaiting()
  }

  /**
   * Apply one change the Host committed.
   * @param change - the committed change, a whole record or a delete.
   * @param revision - the commit's place in the Host's commit order.
   */
  confirm(change: StoredChange, revision: CanvasRevision): void {
    this.apply(change, (table, key, value) => { table.confirm(key, value) })
    this.see(revision)
    this.publish()
    // A frame from the Host says it can be reached again.
    this.sendWaiting()
  }

  /**
   * Show writes read back from the device, which a window that is gone could not send (write-outbox.ts), and send
   * them after the ones waiting here. Shown before anything is drawn from the records, so no card goes and comes back.
   * One the view refuses now is dropped with a log line.
   * @param writes - the writes, in the order they were made.
   */
  restore(writes: readonly WaitingWriteRecord[]): void {
    for (const { ticket, changes } of writes) {
      const shown = this.show(changes)
      if (shown instanceof Error) {
        console.error('canvas: dropped a waiting write read back from the device: the records refuse it now', shown)
        continue
      }
      // A write that was sent keeps its number, so the Host takes it as a copy if it applied it before.
      this.waiting.push({ ...shown, ticket, settle: undefined })
    }
    this.saveWaiting()
    this.sendWaiting()
  }

  /**
   * Show changes at once and send them as one ordered write. A whole card this window already shows goes as the
   * fields it changed, so another window's changes to its other fields stay. What the window shows is what the Host's
   * own settlement makes of the write against this window's view; the Host settles it again against what is stored
   * and its commits replace the guess. A write this window's view already refuses is not sent; a refused write reverts.
   * A write that cannot reach the Host stays shown and waits, with every later one behind it, until a frame from the
   * Host says it is back (S16 三: a grid card works while the Host is away).
   * @param changes - the changes, in the order they must become durable.
   * @returns settles when the Host applied them; rejects with the refusal.
   */
  write(changes: readonly CanvasChange[]): Promise<void> {
    const shown = this.show(changes)
    if (shown instanceof Error) return Promise.reject(shown)
    // Behind writes still waiting for the Host it waits too, so the Host gets this window's writes in order.
    if (this.waiting.length > 0) return this.wait(shown)
    // Sent at once, so a page closing just after a write does not take it along; the Host puts this window's writes
    // back in order (host/ordered-writes.ts).
    const ticket = this.channel.ticket()
    return this.channel.send(shown.changes, ticket).then(
      (revision) => {
        this.channel.answered(ticket)
        this.acknowledged(shown.batch, revision)
      },
      (error: unknown) => {
        // Not answered: the Host may have applied it, and holds the later writes for this number until it comes again.
        if (isUnreachable(error)) {
          const waited = this.wait({ ...shown, ticket })
          this.retryLater()
          return waited
        }
        this.channel.answered(ticket)
        this.revertBatch(shown.batch)
        throw error
      },
    )
  }

  /** Show one write at once, settled against the view, and give what is sent for it; an error when the view refuses it. */
  private show(changes: readonly CanvasChange[]): { readonly batch: number; readonly changes: readonly CanvasChange[] } | Error {
    const batch = this.nextBatch++
    const sending: CanvasChange[] = []
    try {
      const steps: CanvasChange[] = []
      for (const [index, change] of changes.entries()) {
        const sent = this.asSent(change)
        sending.push(sent)
        steps.push(sent)
        // A restored write can find its neighbour gone. Keep creation and initial placement in one settlement.
        const next = changes[index + 1]
        if (sent.type === 'component' && next?.type === 'move-tab' && next.id === sent.value.id) continue
        for (const settled of committedChanges(steps, this.shownRecords(), this.now())) {
          this.apply(settled, (table, key, value) => { table.write(key, value, batch) })
        }
        steps.length = 0
      }
    } catch (error) {
      this.revertBatch(batch)
      if (error instanceof Error) return error
      return /* plain-error: Wraps a thrown non-Error value, which only a defect throws. */ new Error(String(error))
    }
    this.publish()
    return { batch, changes: sending }
  }

  /** Keep a write that could not reach the Host until it can, in the order it was made; past the limit it reverts. */
  private wait(write: { readonly batch: number; readonly changes: readonly CanvasChange[]; readonly ticket?: WriteTicket }): Promise<void> {
    if (this.waiting.length >= this.waitingWrites.limit) {
      this.revertBatch(write.batch)
      this.waitingWrites.report.full()
      return Promise.reject(new HarnessError(
        `canvas: ${String(this.waitingWrites.limit)} writes already wait for the Host; this one reverted`, OA_CANVAS_OUTBOX_FULL,
      ))
    }
    const settle = Promise.withResolvers<void>()
    const at = this.waiting.findIndex(waiting => waiting.batch > write.batch)
    this.waiting.splice(at === -1 ? this.waiting.length : at, 0, { ...write, ticket: write.ticket, settle })
    this.saveWaiting()
    return settle.promise
  }

  /** Send the waiting writes one after another, while the Host takes them; refused ones revert and are told once. */
  private sendWaiting(): void {
    if (this.isSendingWaiting || this.waiting.length === 0) return
    this.isSendingWaiting = true
    void this.sendWaitingInOrder().finally(() => { this.isSendingWaiting = false })
  }

  private async sendWaitingInOrder(): Promise<void> {
    let isAnyRefused = false
    try {
      for (let next = this.waiting[0]; next !== undefined; next = this.waiting[0]) {
        // Numbered once, and kept with its number before it goes, so a reload sends it again under the same one.
        if (next.ticket === undefined) {
          next.ticket = this.channel.ticket()
          this.saveWaiting()
        }
        const { ticket } = next
        try {
          const revision = await this.channel.send(next.changes, ticket)
          this.channel.answered(ticket)
          this.acknowledged(next.batch, revision)
          this.waiting.shift()
          this.saveWaiting()
          next.settle?.resolve()
        } catch (error) {
          // Still away: the next frame from the Host, or the retry, tries again under the same number.
          if (isUnreachable(error)) {
            this.retryLater()
            return
          }
          this.channel.answered(ticket)
          this.waiting.shift()
          this.saveWaiting()
          this.waitingWrites.report.refused(next.changes)
          isAnyRefused = true
          this.revertBatch(next.batch)
          next.settle?.reject(error)
        }
      }
    } finally {
      if (isAnyRefused) this.waitingWrites.report.sent()
    }
  }

  private retryLater(): void {
    if (this.isRetryScheduled) return
    this.isRetryScheduled = true
    this.waitingWrites.retryLater(() => {
      this.isRetryScheduled = false
      this.sendWaiting()
    })
  }

  private acknowledged(batch: number, revision: CanvasRevision): void {
    this.knownRuns.add(revision.epoch)
    this.forEachTable((table) => { table.acknowledge(batch, revision) })
    // An acknowledgement that arrives after the baseline or commit holding the write lets it go now.
    const seen = this.seen
    if (seen === undefined) return
    this.forEachTable((table) => { table.dropCovered(seen, this.isEndedRun) })
    this.publish()
  }

  private revertBatch(batch: number): void {
    this.forEachTable((table) => { table.revert(batch) })
    this.publish()
  }

  private saveWaiting(): void {
    this.waitingWrites.store.save(this.waiting.map(({ ticket, changes }) => (ticket === undefined ? { changes } : { ticket, changes })))
  }

  private asSent(change: CanvasChange): CanvasChange {
    if (change.type !== 'card') return change
    const shown = this.cards.current().get(change.value.id)
    return shown === undefined ? change : { type: 'card-patch', id: change.value.id, fields: cardPatchOf(shown, change.value) }
  }

  /** A write settles change by change. Only a change to the component view invalidates the card index. */
  private tabsByCard(view: ReadonlyMap<string, ComponentRecord>): ReadonlyMap<string, readonly ComponentRecord[]> {
    if (this.groupedTabs?.view !== view) {
      this.groupedTabs = { view, byCard: Map.groupBy(view.values(), component => component.cardId) }
    }
    return this.groupedTabs.byCard
  }

  private shownRecords(): StoredRecords {
    const canvases = this.canvases.current()
    const cards = this.cards.current()
    const components = this.components.current()
    return {
      canvas: id => canvases.get(id),
      canvases: () => [...canvases.values()],
      card: id => cards.get(id),
      component: id => components.get(id),
      componentsOf: cardId => this.tabsByCard(components).get(cardId) ?? [],
      defaults: () => this.defaults.current().get(CANVAS_DEFAULTS_ID),
    }
  }

  private see(revision: CanvasRevision): void {
    // A run's first frame is its baseline, read after every run this window heard of before; even a run whose own
    // baseline never reached this window (it only acknowledged a write) is over once a later one shows up.
    if (this.seen !== undefined && this.seen.epoch !== revision.epoch) {
      for (const run of this.knownRuns) if (run !== revision.epoch) this.endedRuns.add(run)
    }
    this.knownRuns.add(revision.epoch)
    this.seen = revision
    this.forEachTable((table) => { table.dropCovered(revision, this.isEndedRun) })
  }

  private apply(
    change: StoredChange,
    put: <T extends { readonly id: string }>(table: TableMirror<T>, key: string, value: Slot<T>) => void,
  ): void {
    switch (change.type) {
      case 'canvas':
        put(this.canvases, change.value.id, change.value)
        return
      case 'card':
        put(this.cards, change.value.id, change.value)
        return
      case 'component':
        put(this.components, change.value.id, change.value)
        return
      case 'defaults':
        put(this.defaults, change.value.id, change.value)
        return
      case 'delete':
        put(this.tableOf(change.table), change.id, undefined)
    }
  }

  private tableOf(table: CanvasTable): TableMirror<{ readonly id: string }> {
    switch (table) {
      case 'canvases': return this.canvases
      case 'cards': return this.cards
      case 'components': return this.components
      case 'defaults': return this.defaults
    }
  }

  private forEachTable(run: (table: TableMirror<{ readonly id: string }>) => void): void {
    run(this.canvases)
    run(this.cards)
    run(this.components)
    run(this.defaults)
  }

  private publish(): void {
    this.snapshot = {
      canvases: this.canvases.current(), cards: this.cards.current(), components: this.components.current(),
      defaults: this.defaults.current().get(CANVAS_DEFAULTS_ID),
    }
    for (const listener of this.listeners) listener()
  }
}
