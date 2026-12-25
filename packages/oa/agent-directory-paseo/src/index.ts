/**
 * Command-line agents in the private Paseo daemon, each registered with the agent directory as one provider.
 * @module @openatelier/agent-directory-paseo
 */
import z from '@deepseek-ai/schemastery'
import type { createHostClient } from '@getpaseo/client/node'
import type { DelegationLaunch, ProviderRegistry, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent } from './agent.ts'
import { OwnAccountSchema, PlaceSchema } from './connections.ts'
import { agentProvider, newTraffic } from './provider.ts'

export { configured, connectionFields, Connections, isOnThisMachine, expandedPath, misconfigured, variablesOf } from './connections.ts'
export { commandLine, signInLine } from './suppliers.ts'
export { officialSupplier } from './standing.ts'
export { askCommand, type Question } from './bounded-command.ts'
export { findCommand, LaunchSchema, ownCommand, type SupplierLaunch } from './own-command.ts'
export { type CallFormat, compressedSuffix, isMissing, type LineFinding, readCalls } from './call-log.ts'
export { pickedFields } from './picked-fields.ts'
export type {
  Configured, ConnectionConfig, ConnectionModel, ConnectionsConfig, ConnectionStrength, ConnectionVariable,
  ConnectionWay, KeyStore, OwnAccountConfig, PlaceConfig, OwnModelConfig,
} from './connections.ts'
export type {
  AccountLogin, AgentMode, AppCommand, CommandCheck, KeptSession,
  LastingApproval, OwnAccount, OwnModel, PaseoAgent, PaseoSupplier, PermissionRequest, QuestionAnswer,
  RequestedCommand, SearchScope, SessionRecords, TurnFailure, Widening,
} from './agent.ts'

/** The schema fields of a {@link ConnectionsConfig}; each connection is checked on its own when it is read. */
export const connectionsFields = {
  suppliers: z.array(z.any()).default([]).volatile(),
  official: OwnAccountSchema.default({}).volatile(),
  defaultSupplier: z.string().volatile(),
  place: PlaceSchema.default({}).volatile(),
}

/** Cordis plugin name, and the service agent modules register with. */
export const name = 'oaPaseoAgents'
/** The runtime owns the daemon; the directory takes the registrations. */
export const inject = ['oaPaseoRuntime', 'oaProviderRegistry', 'oaSessionResources', 'oaAgentDelegation']

/** Conversation sizes and waits, set by the deployment. */
export interface Config {
  /** Rows of the newest whole turns a reader starts from. Defaults to 200. */
  windowRows: number
  /** Live changes a reader may fall behind by before it gets a fresh window. Defaults to 1000. */
  backlogLimit: number
  /** Milliseconds to wait for the daemon to confirm an answer. Defaults to 15000. */
  answerTimeoutMs: number
}

/** Conversation sizes and waits. */
export const Config: z<Config> = z.object({
  windowRows: z.natural().min(1).default(200),
  backlogLimit: z.natural().min(1).default(1000),
  answerTimeoutMs: z.natural().min(1).default(15_000),
})

/** Takes one agent at a time, so each agent module is loaded and turned off on its own. */
export interface PaseoAgents {
  /** @returns Ends the registration. */
  register(agent: PaseoAgent): () => void
}

interface Host {
  oaPaseoRuntime: Runtime<ReturnType<typeof createHostClient>>
  oaProviderRegistry: ProviderRegistry
  oaSessionResources: ResourceSource
  oaAgentDelegation: DelegationLaunch
  provide(key: typeof name, service: PaseoAgents): void
}

/** @param ctx Host plugin context.
 * @param config Conversation sizes and waits.
 */
export function apply(ctx: Host, config: Config): void {
  const report = (error: unknown) => {
    // Like the runtime: a failed check has no caller to reject, and the catalog already shows it.
    process.emitWarning(error instanceof Error ? error : /* plain-error: Wraps a thrown non-Error value. */ new Error(
      'Agent check failure', { cause: error },
    ))
  }
  // The registry is there only in the Host that holds the write lock of the data directory.
  ctx.oaPaseoRuntime.claim()
  const { windowRows, backlogLimit, answerTimeoutMs } = config
  const options = {
    windowRows, backlogLimit, answerTimeoutMs,
    resources: ctx.oaSessionResources, delegation: ctx.oaAgentDelegation, traffic: newTraffic(),
  }
  ctx.provide(name, {
    register: (agent) => {
      const place = () => {
        // One that runs only on connections has its command named by each of them, and the daemon never gets to know it.
        if (agent.hasOwnAccount !== false) ctx.oaPaseoRuntime.placeCommand(agent.provider, agent.place?.command)
      }
      place()
      const stop = agent.followSuppliers?.(place)
      const release = ctx.oaProviderRegistry.register(agentProvider(agent, ctx.oaPaseoRuntime, options, report))
      return () => {
        stop?.()
        release()
      }
    },
  })
}
