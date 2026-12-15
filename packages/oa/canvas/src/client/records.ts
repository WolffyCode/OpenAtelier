/**
 * The browser's copy of the canvas records. It shows a window's own writes at once, before the Host confirms them,
 * so the open queue (0310 §6.2) decides synchronously on what this window has already done. A write stays pending on
 * its record until the follow stream echoes it; a foreign change in between is kept as the confirmed value and shows
 * once the pending writes are echoed or fail.
 * @module
 */
import type { CanvasChange, CanvasRecord, CanvasSnapshot, CanvasTable, CardRecord, ComponentRecord } from '../types.ts'

/** What one record key holds: a record, or nothing after a delete. */
type Slot<T> = T | undefined

/** One pending write on a key, with the write call it belongs to. */
interface PendingWrite<T> {
  readonly value: Slot<T>
  readonly batch: number
  /** The Host applied it; only its echo is still on the way. */
  settled: boolean
}

/** The records a window shows, by id. */
export interface CanvasRecordsView {
  readonly canvases: ReadonlyMap<string, CanvasRecord>
  readonly cards: ReadonlyMap<string, CardRecord>
  readonly components: ReadonlyMap<string, ComponentRecord>
}

/** Sends one ordered write to the Host; rejects when it was not applied. */
export type SendChanges = (changes: readonly CanvasChange[]) => Promise<void>

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner
    return Object.fromEntries(Object.entries(inner).toSorted(([left], [right]) => left.localeCompare(right)))
  })
}

/** One table: confirmed records plus this window's pending writes. */
class TableMirror<T extends { readonly id: string }> {
  private readonly confirmed = new Map<string, T>()
  private readonly pending = new Map<string, PendingWrite<T>[]>()
  private view: Map<string, T> | undefined

  replace(records: readonly T[]): void {
    this.confirmed.clear()
    for (const record of records) this.confirmed.set(record.id, record)
    // The baseline already holds every write that had settled before it was read.
    for (const [key, writes] of this.pending) {
      const unsettled = writes.filter(write => !write.settled)
      if (unsettled.length === 0) this.pending.delete(key)
      else this.pending.set(key, unsettled)
    }
    this.view = undefined
  }

  confirm(key: string, value: Slot<T>): void {
    if (value === undefined) this.confirmed.delete(key)
    else this.confirmed.set(key, value)
    const writes = this.pending.get(key)
    if (writes !== undefined) {
      const text = canonical(value)
      const echoed = writes.findIndex(write => canonical(write.value) === text)
      if (echoed >= 0) this.dropWrites(key, writes.slice(echoed + 1))
    }
    this.view = undefined
  }

  write(key: string, value: Slot<T>, batch: number): void {
    const writes = this.pending.get(key) ?? []
    writes.push({ value, batch, settled: false })
    this.pending.set(key, writes)
    this.view = undefined
  }

  settle(batch: number): void {
    for (const writes of this.pending.values()) {
      for (const write of writes) {
        if (write.batch === batch) write.settled = true
      }
    }
  }

  revert(batch: number): void {
    for (const [key, writes] of this.pending) this.dropWrites(key, writes.filter(write => write.batch !== batch))
    this.view = undefined
  }

  current(): ReadonlyMap<string, T> {
    if (this.view !== undefined) return this.view
    const view = new Map(this.confirmed)
    for (const [key, writes] of this.pending) {
      const latest = writes.at(-1)?.value
      if (latest === undefined) view.delete(key)
      else view.set(key, latest)
    }
    this.view = view
    return view
  }

  private dropWrites(key: string, remaining: PendingWrite<T>[]): void {
    if (remaining.length === 0) this.pending.delete(key)
    else this.pending.set(key, remaining)
  }
}

/** The three tables, published as one immutable view per change. */
export class CanvasRecords {
  private readonly canvases = new TableMirror<CanvasRecord>()
  private readonly cards = new TableMirror<CardRecord>()
  private readonly components = new TableMirror<ComponentRecord>()
  private readonly listeners = new Set<() => void>()
  private snapshot: CanvasRecordsView = { canvases: new Map(), cards: new Map(), components: new Map() }
  private nextBatch = 0
  // Writes leave one at a time, so the Host applies them in the order this window made them.
  private sending: Promise<void> = Promise.resolve()

  /** @param send - delivers one ordered write to the Host. */
  constructor(private readonly send: SendChanges) {}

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
   */
  replace(snapshot: CanvasSnapshot): void {
    this.canvases.replace(snapshot.canvases)
    this.cards.replace(snapshot.cards)
    this.components.replace(snapshot.components)
    this.publish()
  }

  /**
   * Apply one change the Host committed.
   * @param change - the committed change.
   */
  confirm(change: CanvasChange): void {
    this.apply(change, (table, key, value) => { table.confirm(key, value) })
    this.publish()
  }

  /**
   * Show changes at once and send them as one ordered write. A failed write reverts them.
   * @param changes - the changes, in the order they must become durable.
   * @returns settles when the Host applied them; rejects with the Host's error.
   */
  write(changes: readonly CanvasChange[]): Promise<void> {
    const batch = this.nextBatch++
    for (const change of changes) this.apply(change, (table, key, value) => { table.write(key, value, batch) })
    this.publish()
    const sent = this.sending.then(() => this.send(changes))
    this.sending = sent.catch(() => undefined)
    return sent.then(
      () => { this.forEachTable((table) => { table.settle(batch) }) },
      (error: unknown) => {
        this.forEachTable((table) => { table.revert(batch) })
        this.publish()
        throw error
      },
    )
  }

  private apply(
    change: CanvasChange,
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
