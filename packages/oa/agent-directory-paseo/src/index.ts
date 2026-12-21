/**
 * Claude Code in the private Paseo daemon, registered with the agent directory as one provider.
 * @module @openatelier/agent-directory-paseo
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { createHostClient } from '@getpaseo/client/node'
import type { AgentProvider, InstanceId, ProviderRegistry } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import { ClaudeAccount } from './account.ts'
import { ClaudeCatalog, claudeCodeId } from './catalog.ts'
import type { PaseoClient } from './client.ts'
import { inspectDirectory } from './directory-report.ts'
import { ProviderFailure } from './failure.ts'
import { ClaudeInteractions } from './interactions.ts'
import { ClaudeSessions, paseoProvider } from './sessions.ts'
import { ClaudeTimeline, type TimelineLimits } from './timeline.ts'

/** Cordis plugin name. */
export const name = 'oaAgentDirectoryPaseo'
/** The runtime owns the daemon; the directory takes the registration. */
export const inject = ['oaPaseoRuntime', 'oaProviderRegistry']

const defaultWindowRows = 200
const defaultBacklogLimit = 1000
const defaultAnswerTimeoutMs = 15_000

/** Conversation sizes and waits, set by the deployment. */
export interface Config {
  /** Rows of the newest whole turns a reader starts from. Defaults to 200. */
  windowRows?: number
  /** Live changes a reader may fall behind by before it gets a fresh window. Defaults to 1000. */
  backlogLimit?: number
  /** Milliseconds to wait for the daemon to confirm an answer. Defaults to 15000. */
  answerTimeoutMs?: number
  /** Claude Code's own directory, when the runtime sets `CLAUDE_CONFIG_DIR` for it. Its state file is in the home directory otherwise. */
  claudeConfigDirectory?: string
}

/** What the provider is built from, so tests can build it without Cordis. */
export interface ProviderOptions extends TimelineLimits {
  readonly answerTimeoutMs: number
  readonly claudeConfigDirectory: string
}

interface Host {
  oaPaseoRuntime: Runtime<ReturnType<typeof createHostClient>>
  oaProviderRegistry: ProviderRegistry
  effect(register: () => () => void): void
}

/** Claude Code as the Paseo provider of one installation: its catalog, Sessions, conversation and answers share the
 * runtime and one account read.
 * @param runtime Shared private daemon.
 * @param options Conversation sizes and waits.
 * @param report Host warning for a check that failed on a live connection.
 * @returns Claude Code as one directory provider of this installation.
 */
export function claudeProvider(runtime: Runtime<PaseoClient>, options: ProviderOptions, report: (error: unknown) => void): AgentProvider {
  const instance = brandString<InstanceId>(runtime.installationId)
  const account = new ClaudeAccount(runtime, report)
  const catalog = new ClaudeCatalog(runtime, account, report)
  const sessions = new ClaudeSessions(runtime, instance, account)
  const timeline = new ClaudeTimeline(runtime, instance, options)
  const interactions = new ClaudeInteractions(runtime, instance, options.answerTimeoutMs, report)
  return {
    key: paseoProvider,
    instance,
    agentIds: [claudeCodeId],
    presentation: 'public',
    channel: {
      follow: (native, from, signal) => timeline.follow(native, from, signal),
      send: (native, input, id, signal) => sessions.send(native, input, id, signal),
      earlier: (native, before, signal) => timeline.earlier(native, before, signal),
      search: (native, input, signal) => timeline.search(native, input, signal),
      respond: (native, request, answer, signal) => interactions.respond(native, request, answer, signal),
      cancel: (native, signal) => interactions.cancel(native, signal),
    },
    catalog: (query, signal) => catalog.follow(query, signal),
    refresh: (query, signal) => catalog.refresh(query, signal),
    sessions: signal => sessions.follow(signal),
    inspectDirectory: cwd => inspectDirectory(cwd, join(options.claudeConfigDirectory, '.claude.json')),
    create: (request, signal) => sessions.create(request, signal),
    // Renaming, archiving and marking read are not verified for Claude yet, so no Session offers them (§5.2).
    mutate: () => Promise.reject(new ProviderFailure('unsupported', 'Claude Code Sessions cannot be changed here yet')),
  }
}

/** @param ctx Host plugin context.
 * @param config Conversation sizes and waits.
 */
export function apply(ctx: Host, config: Config): void {
  const provider = claudeProvider(ctx.oaPaseoRuntime, {
    windowRows: config.windowRows ?? defaultWindowRows,
    backlogLimit: config.backlogLimit ?? defaultBacklogLimit,
    answerTimeoutMs: config.answerTimeoutMs ?? defaultAnswerTimeoutMs,
    claudeConfigDirectory: config.claudeConfigDirectory ?? homedir(),
  }, (error) => {
    // Like the runtime: a failed check has no caller to reject, and the catalog already shows it.
    process.emitWarning(error instanceof Error ? error : /* plain-error: Wraps a thrown non-Error value. */ new Error(
      'Claude Code check failure', { cause: error },
    ))
  })
  ctx.effect(() => ctx.oaProviderRegistry.register(provider))
}
