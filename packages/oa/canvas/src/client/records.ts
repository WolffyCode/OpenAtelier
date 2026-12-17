/**
 * The browser's copy of the canvas records. It shows a window's own writes at once, before the Host confirms them,
 * so the open queue (0310 §6.2) decides synchronously on what this window has already done. A write stays shown on
 * its record until a baseline or commit of the Host covers it: the Host acknowledges each write with its revision, and
 * every frame of the follow stream carries one, so the order of acknowledgements, baselines and commits cannot leave a
 * stale write hiding newer values from other windows.
 * @module
 */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { cardPatchOf, committedChanges, isCoveredBy, type StoredRecords } from '../records.ts'
import type {
  CanvasChange, CanvasRecord, CanvasRevision, CanvasSnapshot, CanvasTable, CardRecord, ComponentRecord, StoredChange,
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

/** Sends one ordered write to the Host; resolves with the revision the Host applied it at. */
export type SendChanges = (changes: readonly CanvasChange[]) => Promise<CanvasRevision>

export class CanvasRecords {
  private readonly canvases = new TableMirror<CanvasRecord>()
  private readonly cards = new TableMirror<CardRecord>()
  private readonly components = new TableMirror<ComponentRecord>()
  private readonly listeners = new Set<() => void>()
  private snapshot: CanvasRecordsView = { canvases: new Map(), cards: new Map(), components: new Map() }
  private nextBatch = 0
  private seen: CanvasRevision | undefined
  /** Host runs this window heard of, through a baseline, a commit or an acknowledgement. */
  private readonly knownRuns = new Set<string>()
  /** Host runs a baseline of a later run replaced; their acknowledged writes are durable and read back. */
  private readonly endedRuns = new Set<string>()
  private readonly isEndedRun = (epoch: string): boolean => this.endedRuns.has(epoch)
  // Writes leave one at a time, so the Host applies them in the order this window made them.
  private sending: Promise<void> = Promise.resolve()

  /**
   * @param send - delivers one ordered write to the Host.
   * @param now - the time a card this window closes shows as closed at, until the Host's own time comes back.
   */
  constructor(private readonly send: SendChanges, private readonly now: () => number) {}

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
    this.see(revision)
    this.publish()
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
  }

  /**
   * Show changes at once and send them as one ordered write. A whole card this window already shows goes as the
   * fields it changed, so another window's changes to its other fields stay. What the window shows is what the Host's
   * own settlement makes of the write against this window's view; the Host settles it again against what is stored
   * and its commits replace the guess. A write this window's view already refuses is not sent; a refused write reverts.
   * @param changes - the changes, in the order they must become durable.
   * @returns settles when the Host applied them; rejects with the refusal.
   */
  write(changes: readonly CanvasChange[]): Promise<void> {
    const batch = this.nextBatch++
    const sending: CanvasChange[] = []
    try {
      for (const change of changes) {
        const sent = this.asSent(change)
        sending.push(sent)
        // Settled one by one against the view, which already shows the earlier changes of this write.
        for (const shown of committedChanges([sent], this.shownRecords(), this.now())) {
          this.apply(shown, (table, key, value) => { table.write(key, value, batch) })
        }
      }
    } catch (error) {
      this.forEachTable((table) => { table.revert(batch) })
      this.publish()
      if (error instanceof Error) return Promise.reject(error)
      return Promise.reject(/* plain-error: Wraps a thrown non-Error value, which only a defect throws. */ new Error(String(error)))
    }
    this.publish()
    const sent = this.sending.then(() => this.send(sending))
    this.sending = sent.then(() => undefined, () => undefined)
    return sent.then(
      (revision) => {
        this.knownRuns.add(revision.epoch)
        this.forEachTable((table) => { table.acknowledge(batch, revision) })
        // An acknowledgement that arrives after the baseline or commit holding the write lets it go now.
        const seen = this.seen
        if (seen === undefined) return
        this.forEachTable((table) => { table.dropCovered(seen, this.isEndedRun) })
        this.publish()
      },
      (error: unknown) => {
        this.forEachTable((table) => { table.revert(batch) })
        this.publish()
        throw error
      },
    )
  }

  private asSent(change: CanvasChange): CanvasChange {
    if (change.type !== 'card') return change
    const shown = this.cards.current().get(change.value.id)
    return shown === undefined ? change : { type: 'card-patch', id: change.value.id, fields: cardPatchOf(shown, change.value) }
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
      componentsOf: cardId => [...components.values()].filter(component => component.cardId === cardId),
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
      case 'delete':
        put(this.tableOf(change.table), change.id, undefined)
    }
  }

  private tableOf(table: CanvasTable): TableMirror<{ readonly id: string }> {
    switch (table) {
      case 'canvases': return this.canvases
      case 'cards': return this.cards
      case 'components': return this.components
    }
  }

  private forEachTable(run: (table: TableMirror<{ readonly id: string }>) => void): void {
    run(this.canvases)
    run(this.cards)
    run(this.components)
  }

  private publish(): void {
    this.snapshot = { canvases: this.canvases.current(), cards: this.cards.current(), components: this.components.current() }
    for (const listener of this.listeners) listener()
  }
}
