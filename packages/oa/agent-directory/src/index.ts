/**
 * Host registration and lifetime of the OpenAtelier agent directory.
 * @module @openatelier/agent-directory
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-workspace'
import type { Directory, HostSource, EmbeddedClaim, ProviderRegistry } from '@openatelier/agent-contracts/host'
import { desktopIdentity, desktopPaths } from '@openatelier/identity'
import { Catalog, Conversations, Index } from './remote.ts'
import { DirectoryHost } from './directory.ts'
import { IndexStore } from './index-store.ts'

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
}

/** Directory wait policy in milliseconds. */
export const Config: z<Config> = z.object({ timeoutMs: z.natural().min(1).default(10_000) })

/**
 * Install the public services and Host registration ports on the injected local Host.
 * @param ctx Deployment context.
 * @param config Directory wait policy.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const owner = ctx.oaHostSource.local()
  const root = process.env.OA_DATA_ROOT
  if (!owner.isLocal || !root) throw new Error('Local Host identity and OA_DATA_ROOT are required')
  const paths = desktopPaths(desktopIdentity(), root, root)
  const store = await IndexStore.open(paths.root, owner.id)
  const host = new DirectoryHost(store, config.timeoutMs, (error) => { ctx.logger.warn('Session subscription failed', error) })
  ctx.effect(() => () => host.close())
  ctx.effect(() => ctx.workspaceRegistry.activities.register(host.operations))
  const catalog = new Catalog(ctx, host)
  const index = new Index(ctx, host)
  const conversation = new Conversations(ctx, host)
  ctx.provide('oaProviderRegistry', host)
  ctx.provide('oaEmbeddedClaim', host)
  ctx.provide(name, { catalog, index, conversation, registry: host, claim: host })
}
