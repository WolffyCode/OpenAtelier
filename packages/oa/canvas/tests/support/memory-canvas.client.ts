/**
 * A canvas model over an in-memory Host that echoes every write like the follow stream does. It imports no test
 * framework, so the real-browser fixture builds on it as well as the unit tests.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import { CanvasModel, type CanvasModelOptions, type Viewport } from '../../src/client/canvas-model.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { CanvasRecords } from '../../src/client/records.ts'
import { TypeRegistry } from '../../src/client/registry.ts'
import { HOME_CAMERA, type AreaSize, type Camera } from '../../src/layout/world.ts'
import { committedChanges } from '../../src/records.ts'
import type { CanvasChange, CanvasId, CanvasSnapshot, CardRecord, StoredChange } from '../../src/types.ts'

/** The canvas every in-memory model shows. */
export const CANVAS_ID = brandString<CanvasId>('canvas-1')
/** The run of the in-memory Host. */
const MEMORY_EPOCH = 'memory'
/** The local Host. */
export const LOCAL_HOST = brandString<HostId>('host-local')

/** Options of one in-memory canvas. */
export interface MemoryCanvasOptions {
  readonly snapshot?: CanvasSnapshot
  readonly createViews?: readonly string[]
  readonly area?: AreaSize
  readonly notifyUnsupported: () => void
  readonly decidePlacement?: CanvasModelOptions['decidePlacement']
}

/**
 * Build a model whose writes land in a fake Host and come back as echoes.
 * @param options - starting records, create views and the unsupported-kind notice.
 * @returns the model and the pieces tests inspect; `external` commits a change as if another window wrote it.
 */
export function memoryCanvas(options: MemoryCanvasOptions) {
  const sent: CanvasChange[][] = []
  const failures: Error[] = []
  const stored = new Map<string, CardRecord>((options.snapshot?.cards ?? []).map(card => [card.id, card]))
  let seq = 0
  // A commit the Host makes on its own or for another window reaches this window's records the same way as its own.
  const commit = (change: StoredChange): void => {
    if (change.type === 'card') stored.set(change.value.id, change.value)
    if (change.type === 'delete' && change.table === 'cards') stored.delete(change.id)
    records.confirm(change, { epoch: MEMORY_EPOCH, seq: ++seq })
  }
  const records: CanvasRecords = new CanvasRecords(async (changes) => {
    const failure = failures.shift()
    if (failure !== undefined) throw failure
    const committed = committedChanges(changes, id => stored.get(id))
    sent.push([...changes])
    await Promise.resolve()
    for (const change of committed) commit(change)
    return { epoch: MEMORY_EPOCH, seq }
  })
  records.replace(options.snapshot ?? { canvases: [], cards: [], components: [] }, { epoch: MEMORY_EPOCH, seq })
  const registry = new TypeRegistry()
  const camera = new ValueSource<Camera>(HOME_CAMERA)
  const area = new ValueSource<AreaSize>(options.area ?? { width: 1000, height: 800 })
  const viewport: Viewport = { camera, area }
  const createViews = new Set(options.createViews ?? [])
  let next = 0
  const model = new CanvasModel({
    records,
    canvasId: CANVAS_ID,
    registry,
    localHost: LOCAL_HOST,
    viewport,
    hasCreateView: implementation => createViews.has(implementation),
    notifyUnsupported: options.notifyUnsupported,
    newId: () => `id-${String(++next)}`,
    now: () => 1000,
    ...options.decidePlacement === undefined ? {} : { decidePlacement: options.decidePlacement },
  })
  return { model, records, registry, camera, area, sent, failures, external: commit }
}
