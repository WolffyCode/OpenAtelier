/** Unit-test access to the in-memory canvas, with the unsupported-kind notice recorded. */
import { vi, type Mock } from 'vitest'
import type { AreaInsets, AreaSize } from '../../src/layout/world.ts'
import type { CanvasExtent } from '../../src/extent.ts'
import type { WaitingWrites } from '../../src/client/records.ts'
import type { CanvasSnapshot } from '../../src/types.ts'
import { memoryCanvas, type MemoryCanvasOptions } from './memory-canvas.client.ts'

export { CANVAS_ID, LOCAL_HOST } from './memory-canvas.client.ts'

/** Options of one harness. */
export interface HarnessOptions {
  readonly snapshot?: CanvasSnapshot
  readonly startingViews?: readonly string[]
  readonly area?: AreaSize
  /** The shell's bars over the canvas (ctx.barInsets); none when not given. */
  readonly insets?: AreaInsets
  /** Where the bars cut cards (`ctx.barInsets` `clip`); the top row's alone when not given. */
  readonly clip?: AreaInsets
  /** The canvas range; the unlimited canvas when not given. */
  readonly extent?: CanvasExtent
  /** The window's link to each host; every host connected when not given. */
  readonly linkOf?: MemoryCanvasOptions['linkOf']
  /** Where writes wait when a send cannot reach the Host; nowhere when not given. */
  readonly waiting?: WaitingWrites
}

/**
 * A model whose writes land in a fake Host and come back as echoes.
 * @param options - starting records and starting views.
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
