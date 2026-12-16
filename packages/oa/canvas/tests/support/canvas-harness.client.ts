/** Unit-test access to the in-memory canvas, with the unsupported-kind notice recorded. */
import { vi, type Mock } from 'vitest'
import type { AreaSize } from '../../src/layout/world.ts'
import type { CanvasSnapshot } from '../../src/types.ts'
import { memoryCanvas, type MemoryCanvasOptions } from './memory-canvas.client.ts'

export { CANVAS_ID, LOCAL_HOST } from './memory-canvas.client.ts'

/** Options of one harness. */
export interface HarnessOptions {
  readonly snapshot?: CanvasSnapshot
  readonly createViews?: readonly string[]
  readonly startingViews?: readonly string[]
  readonly area?: AreaSize
  readonly decidePlacement?: MemoryCanvasOptions['decidePlacement']
}

/**
 * A model whose writes land in a fake Host and come back as echoes.
 * @param options - starting records and create views.
 * @returns the model and the pieces tests inspect.
 */
export function canvasHarness(options: HarnessOptions = {}) {
  const notifyUnsupported: Mock<() => void> = vi.fn()
  return { ...memoryCanvas({ ...options, notifyUnsupported }), notifyUnsupported }
}

/** Let queued steps, writes and echoes run. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 10; round++) await Promise.resolve()
}
