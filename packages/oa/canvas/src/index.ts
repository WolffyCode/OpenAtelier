/**
 * Host half of the canvas: the `openatelier_canvas` domain and the `canvasStore` Remote the browser half mounts
 * itself (like Forge). Windows follow the whole store (baseline, then every committed change) and send ordered writes.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Domain, DomainChanged, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { OA_CANVAS_STORE_UNAVAILABLE, OA_CANVAS_WRITE_STALE } from './error-codes.ts'
import { canvasDomain } from './host/domain.ts'
import { ChangeFollower } from './host/follower.ts'
import { OrderedWrites } from './host/ordered-writes.ts'
import { repairChanges } from './host/repair.ts'
import {
  CANVAS_DEFAULTS_ID, canvasDefaultsSchema, canvasRecordSchema, cardRecordSchema, committedChanges, componentRecordSchema,
  openCanvasesInOrder, type StoredRecords,
} from './records.ts'
import type {
  CanvasChange, CanvasDefaults, CanvasFollowFrame, CanvasId, CanvasRecord, CanvasRevision, CanvasSnapshot, CanvasTable, CardRecord,
  ComponentRecord, StoredChange, WriteTicket,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Canvas records of this Host; only the canvas plugin's browser half calls it. */
    canvasStore: CanvasStore
  }
}

/** The opened tables. */
interface CanvasTables {
  readonly canvases: KvTable<string, CanvasRecord>
  readonly cards: KvTable<string, CardRecord>
  readonly components: KvTable<string, ComponentRecord>
  readonly defaults: KvTable<string, CanvasDefaults>
}

function changeOf(event: DomainChanged): StoredChange {
  const table = event.table as CanvasTable
  if (event.operation === 'deleted') return { type: 'delete', table, id: event.key }
  switch (table) {
    case 'canvases': return { type: 'canvas', value: event.value as CanvasRecord }
    case 'cards': return { type: 'card', value: event.value as CardRecord }
    case 'components': return { type: 'component', value: event.value as ComponentRecord }
    case 'defaults': return { type: 'defaults', value: event.value as CanvasDefaults }
  }
}

/** Serve the canvas records: one domain, repaired once at open, followed by every window. */
export default class CanvasStore extends TypertRemoteService {
  static inject = ['storageDomain']

  private tables: CanvasTables | undefined
  private readonly followers = new Set<ChangeFollower<CanvasFollowFrame>>()
  // One run of this Host: a window that sees another epoch knows every write it had acknowledged is durable and read back.
  private readonly epoch = randomUUID()
  private seq = 0
  // Writes and canvas creation run one at a time, so two windows starting together create one first canvas.
  private serial: Promise<unknown> = Promise.resolve()
  private readonly orderedWrites = new OrderedWrites<CanvasRevision>()

  /** @param ctx - Host plugin context with the domain storage service. */
  constructor(ctx: Context) {
    super(ctx, 'canvasStore')
    ctx.on('domain/changed', (event) => {
      if (event.domain !== canvasDomain.name) return
      const frame: CanvasFollowFrame = { type: 'commit', change: changeOf(event), revision: { epoch: this.epoch, seq: ++this.seq } }
      for (const follower of this.followers) follower.push(frame)
    })
  }

  protected async [Service.init](): Promise<void> {
    const domain: Domain<typeof canvasDomain> = await this.ctx.storageDomain.open(canvasDomain)
    this.ctx.effect(() => () => domain.close(), 'canvas: domain')
    this.ctx.effect(() => () => {
      for (const follower of this.followers) follower.close()
      this.followers.clear()
    }, 'canvas: followers')
    const tables: CanvasTables = {
      canvases: domain.table('canvases'),
      cards: domain.table('cards'),
      components: domain.table('components'),
      defaults: domain.table('defaults'),
    }
    this.tables = tables
    await this.applyAll(tables, repairChanges(this.snapshotOf(tables)))
  }

  /**
   * Follow the store: the whole snapshot, then each committed change in write order.
   * @param signal - ends this follow.
   * @returns the frames.
   */
  @Remote({ mode: 'stream' })
  async *follow(signal: AbortSignal): AsyncIterable<CanvasFollowFrame> {
    signal.throwIfAborted()
    const tables = this.requireTables()
    const follower = new ChangeFollower<CanvasFollowFrame>()
    this.followers.add(follower)
    try {
      yield { type: 'baseline', value: this.snapshotOf(tables), revision: this.revision() }
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
      follower.close()
    }
  }

  /**
   * Apply changes durably, in order. Each (a new record, a card's changed fields, a new state, closing a tab or a
   * card) is settled against what is stored when the write's turn comes, and each record is checked against its
   * table's schema; a change that no longer fits refuses the whole write before anything lands.
   * A window's writes go in by their number, not by the order their requests arrive in (ordered-writes.ts); a second
   * copy of one already in changes nothing, and one that comes after later writes went in without it is refused. A
   * ticket no window sends (malformed, or numbered far past its window's writes) is refused before it is queued.
   * @param changes - the ordered changes of one step.
   * @param ticket - the write's place among the writes of the window sending it.
   * @returns the revision of the write's last commit.
   */
  @Remote
  async write(changes: readonly CanvasChange[], ticket: WriteTicket): Promise<CanvasRevision> {
    const tables = this.requireTables()
    const admitted = await this.orderedWrites.admit(ticket, () => this.exclusive(async () => {
      const committed = committedChanges(changes, storedRecordsOf(tables), Date.now()).map(checkedChange)
      await this.applyAll(tables, committed)
      return this.revision()
    }))
    switch (admitted.kind) {
      case 'ran':
        return admitted.value
      case 'duplicate':
        // A second copy gets the first one's outcome; one whose window already had it gets where the store is now.
        return admitted.original ?? this.exclusive(() => Promise.resolve(this.revision()))
      case 'stale':
        throw new HarnessError('canvas: a write came after its window\'s later writes went in without it', OA_CANVAS_WRITE_STALE)
    }
  }

  /**
   * The default canvas, created first in the list with the given name and color when there is none: on first start,
   * and over a store from before the default canvas, whose canvases stay ordinary ones.
   * @param name - name of a canvas created now.
   * @param color - color of a canvas created now.
   * @returns the canvas id.
   */
  @Remote
  async ensureCanvas(name: string, color: string): Promise<CanvasId> {
    const tables = this.requireTables()
    return this.exclusive(async () => {
      const canvases = [...tables.canvases.entries()].map(([, canvas]) => canvas)
      const existing = canvases.find(canvas => canvas.isDefault === true)
      if (existing !== undefined) return existing.id
      const first = openCanvasesInOrder(canvases)[0]
      const order = first === undefined ? 0 : first.order - 1
      const canvas = canvasRecordSchema.parse({ id: randomUUID(), name, color, order, isDefault: true, status: 'open' })
      await tables.canvases.put(canvas.id, canvas)
      return brandString<CanvasId>(canvas.id)
    })
  }

  private revision(): CanvasRevision {
    return { epoch: this.epoch, seq: this.seq }
  }

  private requireTables(): CanvasTables {
    if (this.tables === undefined) throw new HarnessError('canvas: the store is not open', OA_CANVAS_STORE_UNAVAILABLE)
    return this.tables
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.serial.then(run)
    this.serial = result.catch(() => undefined)
    return result
  }

  private snapshotOf(tables: CanvasTables): CanvasSnapshot {
    const defaults = tables.defaults.get(CANVAS_DEFAULTS_ID)
    return {
      canvases: [...tables.canvases.entries()].map(([, value]) => value),
      cards: [...tables.cards.entries()].map(([, value]) => value),
      components: [...tables.components.entries()].map(([, value]) => value),
      ...defaults === undefined ? {} : { defaults },
    }
  }

  private async applyAll(tables: CanvasTables, changes: readonly StoredChange[]): Promise<void> {
    for (const change of changes) {
      switch (change.type) {
        case 'canvas':
          await tables.canvases.put(change.value.id, change.value)
          break
        case 'card':
          await tables.cards.put(change.value.id, change.value)
          break
        case 'component':
          await tables.components.put(change.value.id, change.value)
          break
        case 'defaults':
          await tables.defaults.put(change.value.id, change.value)
          break
        case 'delete':
          await tables[change.table].delete(change.id)
          break
      }
    }
  }
}

function storedRecordsOf(tables: CanvasTables): StoredRecords {
  return {
    canvas: id => tables.canvases.get(id),
    canvases: () => [...tables.canvases.entries()].map(([, canvas]) => canvas),
    card: id => tables.cards.get(id),
    component: id => tables.components.get(id),
    componentsOf: cardId => [...tables.components.entries()]
      .map(([, component]) => component)
      .filter(component => component.cardId === cardId),
    defaults: () => tables.defaults.get(CANVAS_DEFAULTS_ID),
  }
}

/** Re-check one incoming change: the Remote codec checks shapes, the schemas check finite numbers and sizes. */
function checkedChange(change: StoredChange): StoredChange {
  switch (change.type) {
    case 'canvas': return { type: 'canvas', value: canvasRecordSchema.parse(change.value) }
    case 'card': return { type: 'card', value: cardRecordSchema.parse(change.value) }
    case 'component': return { type: 'component', value: componentRecordSchema.parse(change.value) }
    case 'defaults': return { type: 'defaults', value: canvasDefaultsSchema.parse(change.value) }
    case 'delete': return change
  }
}
