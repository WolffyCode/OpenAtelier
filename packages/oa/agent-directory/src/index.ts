/**
 * Host registration and lifetime of the OpenAtelier agent directory.
 * @module @openatelier/agent-directory
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-credentials'
import type { Directory, HostSource, EmbeddedClaim, ExtensionLibrary, ProviderRegistry, RoleLibrary, ResourceSource } from '@openatelier/agent-contracts/host'
import { isAbsolute, join } from 'node:path'
import { Catalog, Conversations, ExtensionService, Index, RoleService } from './remote.ts'
import { DirectoryHost } from './directory.ts'
import { EarlierTexts } from './earlier-texts.ts'
import { ExtensionStore } from './extension-store.ts'
import { Extensions } from './extensions.ts'
import { IndexStore, writerHandoffMs } from './index-store.ts'
import { PluginCopies, SkillCopies } from './plugin-copies.ts'
import { Roles } from './roles.ts'
import { type AgentConfig, type AgentStanding, Roster } from './roster.ts'

export type { AgentStanding } from './roster.ts'
export { trackTurn } from './queue.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaHostSource: HostSource
    oaAgentDirectory: Directory
    oaProviderRegistry: ProviderRegistry
    oaEmbeddedClaim: EmbeddedClaim
    oaSessionResources: ResourceSource
    oaExtensionLibrary: ExtensionLibrary
    oaRoleLibrary: RoleLibrary
  }
}

/** Cordis plugin name. */
export const name = 'oaAgentDirectory'
/** Host dependencies, supplied by the deployment. */
export const inject = ['oaHostSource', 'workspaceRegistry', 'typert', 'credentials']

/** The agents offered and how long to wait for them. */
export interface Config {
  /** Agents users can choose, in the order they are listed. An agent no provider registers is listed as not connected. */
  agents: AgentConfig[]
  /** The agents the user turned off or removed, by id. A change applies at once. */
  standings: Volatile<Record<string, AgentStanding>>
  /** Names of the connections the user removed, by agent and id, to go on naming them in earlier conversations. */
  formerSuppliers: Volatile<Record<string, Record<string, string>>>
  /** Time to wait for a provider snapshot or Session identity, in milliseconds. */
  timeoutMs: number
  /** Time to wait for the previous Host to release the index writer lock, in milliseconds. */
  writerWaitMs?: number
}

const Agent: z<AgentConfig> = z.object({
  id: z.string().required(),
  label: z.string().required(),
  icon: z.string(),
})

/** Agents of the deployment, and the directory's wait policy in milliseconds. */
export const Config = z.object({
  agents: z.array(Agent).default([]),
  standings: z.dict(z.union(['off', 'removed'] as const)).default({}).volatile(),
  formerSuppliers: z.dict(z.dict(z.string())).default({}).volatile(),
  timeoutMs: z.natural().min(1).default(10_000),
  writerWaitMs: z.natural().default(writerHandoffMs),
})

/**
 * Install the public services and Host registration ports on the injected local Host.
 * @param ctx Deployment context.
 * @param config Offered agents and wait policy.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const owner = ctx.oaHostSource.local()
  const root = process.env.OA_DATA_ROOT
  if (!owner.isLocal || !root || !isAbsolute(root)) throw /* plain-error: A deployment without identity fails at load. */ new Error(
    'Local Host identity and OA_DATA_ROOT are required',
  )
  const store = await IndexStore.open(root, owner.id, config.writerWaitMs)
  if (store.isRecovered) {
    ctx.logger.warn('The Session index was damaged. The one before its last change is in use, and the damaged one is kept beside it')
  }
  const extensionStore = await ExtensionStore.open(root)
  const copies = new PluginCopies(join(root, 'oa', 'plugins'))
  await copies.clean(extensionStore.state.plugins)
  const skillCopies = new SkillCopies(join(root, 'oa', 'skills'))
  await skillCopies.clean()
  const earlier = new EarlierTexts(join(root, 'oa', 'earlier'))
  const extensions = new Extensions(extensionStore, ctx.credentials, copies, skillCopies, earlier)
  const host = new DirectoryHost(store, new Roster(config.agents, {
    standings: () => config.standings.get(), formerSuppliers: () => config.formerSuppliers.get(),
  }), config.timeoutMs, (error) => {
    ctx.logger.warn('Agent provider operation failed', error)
  }, extensions)
  ctx.effect(() => {
    const remove = ctx.workspaceRegistry.activities.register(host.operations, name)
    return async () => {
      remove()
      await host.close()
      host.operations.whenDrained(() => { remove({ kind: 'stopped' }) })
    }
  })
  ctx.on('loader/volatile-update', () => { host.standingsChanged() })
  const catalog = new Catalog(ctx, host)
  const index = new Index(ctx, host)
  const conversation = new Conversations(ctx, host)
  const service = new ExtensionService(ctx, host)
  const roleLibrary = new Roles(extensionStore)
  const roles = new RoleService(ctx, host, roleLibrary)
  ctx.provide('oaSessionResources', extensions)
  ctx.provide('oaExtensionLibrary', extensions)
  ctx.provide('oaRoleLibrary', roleLibrary)
  ctx.provide('oaProviderRegistry', host)
  ctx.provide('oaEmbeddedClaim', host)
  ctx.provide(name, {
    delegation: host, usage: host, catalog, index, conversation, extensions: service, roles, registry: host, claim: host,
  })
}
