/**
 * Host registration and lifetime of the OpenAtelier agent directory.
 * @module @openatelier/agent-directory
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-workspace'
import type { Directory, HostSource, EmbeddedClaim, ProviderRegistry } from '@openatelier/agent-contracts/host'
import { isAbsolute } from 'node:path'
import { Catalog, Conversations, Index } from './remote.ts'
import { DirectoryHost } from './directory.ts'
import { IndexStore, writerHandoffMs } from './index-store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaHostSource: HostSource
    oaAgentDirectory: Directory
    oaProviderRegistry: ProviderRegistry
    oaEmbeddedClaim: EmbeddedClaim
  }
}

/** Cordis plugin name. */
export const name = 'oaAgentDirectory'
/** Host dependencies, supplied by the deployment. */
export const inject = ['oaHostSource', 'workspaceRegistry', 'typert']

/** Maximum wait for the first provider snapshot or an outstanding creation. */
export interface Config {
  /** Time to wait for a provider snapshot or Session identity, in milliseconds. */
  timeoutMs: number
  /** Time to wait for the previous Host to release the index writer lock, in milliseconds. */
  writerWaitMs?: number
}

/** Directory wait policy in milliseconds. */
export const Config: z<Config> = z.object({
  timeoutMs: z.natural().min(1).default(10_000),
  writerWaitMs: z.natural().default(writerHandoffMs),
})

/**
 * Install the public services and Host registration ports on the injected local Host.
 * @param ctx Deployment context.
 * @param config Directory wait policy.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const owner = ctx.oaHostSource.local()
  const root = process.env.OA_DATA_ROOT
  if (!owner.isLocal || !root || !isAbsolute(root)) throw new Error('Local Host identity and OA_DATA_ROOT are required')
  const store = await IndexStore.open(root, owner.id, config.writerWaitMs)
  const host = new DirectoryHost(store, config.timeoutMs, (error) => { ctx.logger.warn('Agent provider operation failed', error) })
  ctx.effect(() => {
    const remove = ctx.workspaceRegistry.activities.register(host.operations, name)
    return async () => {
      remove()
      await host.close()
      host.operations.whenDrained(() => { remove({ kind: 'stopped' }) })
    }
  })
  const catalog = new Catalog(ctx, host)
  const index = new Index(ctx, host)
  const conversation = new Conversations(ctx, host)
  ctx.provide('oaProviderRegistry', host)
  ctx.provide('oaEmbeddedClaim', host)
  ctx.provide(name, { catalog, index, conversation, registry: host, claim: host })
}
