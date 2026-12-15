/** A canvas model over an in-memory Host that echoes every write like the follow stream does. */
import { vi, type Mock } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import { CanvasModel, type Viewport } from '../../src/client/canvas-model.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { CanvasRecords } from '../../src/client/records.ts'
import { TypeRegistry } from '../../src/client/registry.ts'
import { HOME_CAMERA, type AreaSize, type Camera } from '../../src/layout/world.ts'
import type { CanvasChange, CanvasId, CanvasSnapshot } from '../../src/types.ts'

/** The canvas every harness model shows. */
export const CANVAS_ID = brandString<CanvasId>('canvas-1')
/** The local Host. */
export const LOCAL_HOST = brandString<HostId>('host-local')

/** Options of one harness. */
export interface HarnessOptions {
  readonly snapshot?: CanvasSnapshot
  readonly createViews?: readonly string[]
  readonly area?: AreaSize
}

/**
 * A model whose writes land in a fake Host and come back as echoes.
 * @param options - starting records and create views.
 * @returns the model and the pieces tests inspect.
 */
export function canvasHarness(options: HarnessOptions = {}) {
  const sent: CanvasChange[][] = []
  const failures: Error[] = []
  const records: CanvasRecords = new CanvasRecords(async (changes) => {
    const failure = failures.shift()
    if (failure !== undefined) throw failure
    sent.push([...changes])
    await Promise.resolve()
    for (const change of changes) records.confirm(change)
  })
  records.replace(options.snapshot ?? { canvases: [], cards: [], components: [] })
  const registry = new TypeRegistry()
  const camera = new ValueSource<Camera>(HOME_CAMERA)
  const area = new ValueSource<AreaSize>(options.area ?? { width: 1000, height: 800 })
  const viewport: Viewport = { camera, area }
  const createViews = new Set(options.createViews ?? [])
  const notifyUnsupported: Mock<() => void> = vi.fn()
  let next = 0
  const model = new CanvasModel({
    records,
    canvasId: CANVAS_ID,
    registry,
    localHost: LOCAL_HOST,
    viewport,
    hasCreateView: implementation => createViews.has(implementation),
    notifyUnsupported,
    newId: () => `id-${String(++next)}`,
    now: () => 1000,
  })
  return { model, records, registry, camera, area, sent, failures, notifyUnsupported }
}

/** Let queued steps, writes and echoes run. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 10; round++) await Promise.resolve()
}
