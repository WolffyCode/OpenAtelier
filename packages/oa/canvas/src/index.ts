/**
 * Host half of the canvas: the `openatelier_canvas` domain and the `canvasStore` Remote the browser half mounts
 * itself (like Forge). Windows follow the whole store (baseline, then every committed change) and send ordered writes.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Domain, DomainChanged, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { canvasDomain } from './host/domain.ts'
import { ChangeFollower } from './host/follower.ts'
import { repairChanges } from './host/repair.ts'
import { canvasRecordSchema, cardRecordSchema, componentRecordSchema } from './records.ts'
import type {
  CanvasChange, CanvasFollowFrame, CanvasId, CanvasRecord, CanvasSnapshot, CanvasTable, CardRecord, ComponentRecord,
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
}

function changeOf(event: DomainChanged): CanvasChange {
  const table = event.table as CanvasTable
  if (event.operation === 'deleted') return { type: 'delete', table, id: event.key }
  switch (table) {
    case 'canvases': return { type: 'canvas', value: event.value as CanvasRecord }
    case 'cards': return { type: 'card', value: event.value as CardRecord }
    case 'components': return { type: 'component', value: event.value as ComponentRecord }
  }
}

/** Serve the canvas records: one domain, repaired once at open, followed by every window. */
export default class CanvasStore extends TypertRemoteService {
  static inject = ['storageDomain']

  private tables: CanvasTables | undefined
  private readonly followers = new Set<ChangeFollower<CanvasChange>>()
  // Writes and canvas creation run one at a time, so two windows starting together create one first canvas.
  private serial: Promise<unknown> = Promise.resolve()

  /** @param ctx - Host plugin context with the domain storage service. */
  constructor(ctx: Context) {
    super(ctx, 'canvasStore')
    ctx.on('domain/changed', (event) => {
      if (event.domain !== canvasDomain.name) return
      const change = changeOf(event)
      for (const follower of this.followers) follower.push(change)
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
    const follower = new ChangeFollower<CanvasChange>()
    this.followers.add(follower)
    try {
      yield { type: 'baseline', value: this.snapshotOf(tables) }
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
      follower.close()
    }
  }

  /**
   * Apply changes durably, in order; each record is checked against its table's schema first.
   * @param changes - the ordered changes of one step.
   */
  @Remote
  async write(changes: readonly CanvasChange[]): Promise<void> {
    const tables = this.requireTables()
    await this.exclusive(() => this.applyAll(tables, changes.map(checkedChange)))
  }

  /**
   * The first open canvas, created with the given name and color when there is none.
   * @param name - name of a canvas created now.
   * @param color - color of a canvas created now.
   * @returns the canvas id.
   */
  @Remote
  async ensureCanvas(name: string, color: string): Promise<CanvasId> {
    const tables = this.requireTables()
    return this.exclusive(async () => {
      const existing = [...tables.canvases.entries()].map(([, canvas]) => canvas)
        .filter(canvas => canvas.status === 'open')
        .toSorted((left, right) => left.order - right.order)[0]
      if (existing !== undefined) return existing.id
      const canvas = canvasRecordSchema.parse({ id: randomUUID(), name, color, order: 0, status: 'open' })
      await tables.canvases.put(canvas.id, canvas)
      return brandString<CanvasId>(canvas.id)
    })
  }

  private requireTables(): CanvasTables {
    if (this.tables === undefined) throw new Error('canvas: the store is not open')
    return this.tables
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.serial.then(run)
    this.serial = result.catch(() => undefined)
    return result
  }

  private snapshotOf(tables: CanvasTables): CanvasSnapshot {
    return {
      canvases: [...tables.canvases.entries()].map(([, value]) => value),
      cards: [...tables.cards.entries()].map(([, value]) => value),
      components: [...tables.components.entries()].map(([, value]) => value),
    }
  }

  private async applyAll(tables: CanvasTables, changes: readonly CanvasChange[]): Promise<void> {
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
        case 'delete':
          await tables[change.table].delete(change.id)
          break
      }
    }
  }
}

/** Re-check one incoming change: the Remote codec checks shapes, the schemas check finite numbers and sizes. */
function checkedChange(change: CanvasChange): CanvasChange {
  switch (change.type) {
    case 'canvas': return { type: 'canvas', value: canvasRecordSchema.parse(change.value) }
    case 'card': return { type: 'card', value: cardRecordSchema.parse(change.value) }
    case 'component': return { type: 'component', value: componentRecordSchema.parse(change.value) }
    case 'delete': return change
  }
}
