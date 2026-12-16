import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

/** Maximum wait for a conversation renderer to answer. */
export interface Config {
  /** Milliseconds to wait for all providers before offering a retry. */
  contentResolveTimeoutMs: Volatile<number>
}

/** Browser-synced content resolution deadline. */
export const Config = z.object({
  contentResolveTimeoutMs: z.natural().default(3000).volatile(),
})

/**
 * Project the renderer deadline to the browser through the Loader.
 * @param _ctx - Host plugin scope.
 * @param _config - browser-owned configuration.
 */
export function apply(_ctx: Context, _config: Config): void {}
