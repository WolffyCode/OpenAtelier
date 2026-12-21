/**
 * Command-line agents in the private Paseo daemon, each registered with the agent directory as one provider.
 * @module @openatelier/agent-directory-paseo
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import z from '@deepseek-ai/schemastery'
import type { createHostClient } from '@getpaseo/client/node'
import type { AgentProvider, InstanceId, ProviderRegistry } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import { PaseoAccount } from './account.ts'
import { type PaseoAgent, providerKey } from './agent.ts'
import { CallNotes } from './call-notes.ts'
import { PaseoCatalog } from './catalog.ts'
import type { PaseoClient } from './client.ts'
import { PaseoInteractions } from './interactions.ts'
import { PaseoSessions } from './sessions.ts'
import { PaseoTimeline, type TimelineLimits } from './timeline.ts'

export type { AccountLogin, PaseoAgent, PaseoSupplier, PermissionRequest, QuestionAnswer, SearchScope } from './agent.ts'

/** Cordis plugin name, and the service agent modules register with. */
export const name = 'oaPaseoAgents'
/** The runtime owns the daemon; the directory takes the registrations. */
export const inject = ['oaPaseoRuntime', 'oaProviderRegistry']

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

/** What a provider is built from, so tests can build it without Cordis. */
export interface ProviderOptions extends TimelineLimits {
  readonly answerTimeoutMs: number
}

/** Takes one agent at a time, so each agent module is loaded and turned off on its own. */
export interface PaseoAgents {
  /** @returns Ends the registration. */
  register(agent: PaseoAgent): () => void
}

interface Host {
  oaPaseoRuntime: Runtime<ReturnType<typeof createHostClient>>
  oaProviderRegistry: ProviderRegistry
  provide(key: typeof name, service: PaseoAgents): void
}

/** One agent as the Paseo provider of one installation: its catalog, Sessions, conversation and answers share the
 * runtime and one account read.
 * @param agent The agent served.
 * @param runtime Shared private daemon.
 * @param options Conversation sizes and waits.
 * @param report Host warning for a check that failed on a live connection.
 * @returns The agent as one directory provider of this installation.
 */
export function agentProvider(
  agent: PaseoAgent, runtime: Runtime<PaseoClient>, options: ProviderOptions, report: (error: unknown) => void,
): AgentProvider {
  const instance = brandString<InstanceId>(runtime.installationId)
  const account = new PaseoAccount(runtime, agent, report)
  const catalog = new PaseoCatalog(runtime, agent, account, report)
  const sessions = new PaseoSessions(runtime, instance, agent, account)
  const notes = new CallNotes(agent)
  const timeline = new PaseoTimeline(runtime, instance, agent, options, notes)
  const interactions = new PaseoInteractions(runtime, instance, agent, options.answerTimeoutMs, notes, report)
  return {
    key: providerKey(agent),
    instance,
    agentIds: [agent.id],
    presentation: 'public',
    channel: {
      follow: (native, from, signal) => timeline.follow(native, from, signal),
      send: (native, input, id, signal) => sessions.send(native, input, id, signal),
      reconcile: (native, id, signal) => sessions.reconcile(native, id, signal),
      earlier: (native, before, signal) => timeline.earlier(native, before, signal),
      search: (native, input, signal) => timeline.search(native, input, signal),
      respond: (native, request, answer, signal) => interactions.respond(native, request, answer, signal),
      cancel: (native, signal) => interactions.cancel(native, signal),
    },
    catalog: (query, signal) => catalog.follow(query, signal),
    refresh: (query, signal) => catalog.refresh(query, signal),
    sessions: signal => sessions.follow(signal),
    ...(agent.inspectDirectory ? { inspectDirectory: agent.inspectDirectory.bind(agent) } : {}),
    create: (request, signal) => sessions.create(request, signal),
    mutate: (native, change, signal) => interactions.mutate(native, change, signal),
  }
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
  ctx.provide(name, {
    register: agent => ctx.oaProviderRegistry.register(agentProvider(agent, ctx.oaPaseoRuntime, config, report)),
  })
}
