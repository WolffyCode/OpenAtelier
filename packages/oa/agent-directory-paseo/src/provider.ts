/** One command-line agent of the private daemon as one provider of the agent directory. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, InstanceId, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import { type PaseoAgent, providerKey } from './agent.ts'
import { AgentLine } from './agent-line.ts'
import { CallNotes } from './call-notes.ts'
import { PaseoCatalog, usable } from './catalog.ts'
import type { PaseoClient } from './client.ts'
import { PaseoCommands } from './commands.ts'
import { PaseoHistory } from './history.ts'
import { PaseoInteractions } from './interactions.ts'
import { PaseoLaunches } from './launches.ts'
import { PaseoOptions } from './options.ts'
import { PaseoQueue } from './queue.ts'
import { type DeliveryClaims, PaseoSessions } from './sessions.ts'
import { PaseoTasks } from './tasks.ts'
import { PaseoTimeline, type TimelineLimits } from './timeline.ts'
import { ownProviderOf } from './suppliers.ts'
import { searchForge } from './forge.ts'
import { upload } from './upload.ts'
import { ProviderFailure } from './failure.ts'
import { valueOf, withLease } from './leases.ts'
import { PaseoUsage } from './usage.ts'

/** What a provider is built from, so tests can build it without Cordis. */
export interface ProviderOptions extends TimelineLimits {
  readonly profiles?: AgentProvider['profiles']
  readonly answerTimeoutMs: number
  /** What the plugins and servers of a Session stand for. */
  readonly resources: ResourceSource
  /** Ends once the agent is served no more. Until then the daemon is kept told of its connections; never when absent. */
  readonly lifetime?: AbortSignal
  /** What the providers of one daemon have in common; one of its own when absent. */
  readonly traffic?: Traffic
}

/** What goes on with the agents of one daemon. A Session can move from one provider to another, which has to see both. */
export interface Traffic {
  readonly line: AgentLine
  readonly claims: DeliveryClaims
  readonly agents: Set<PaseoAgent>
}

/** @returns The traffic of a daemon nothing goes on with yet. */
export function newTraffic(): Traffic {
  return { line: new AgentLine(), claims: new Map(), agents: new Set() }
}

/** One agent as the Paseo provider of one installation: its catalog, Sessions, conversation and answers share the
 * runtime.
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
  const catalog = new PaseoCatalog(runtime, agent, report)
  const { line, claims, agents } = options.traffic ?? newTraffic()
  agents.add(agent)
  options.lifetime?.addEventListener('abort', () => { agents.delete(agent) }, { once: true })
  const launches = new PaseoLaunches(agent, options.resources, runtime, report, agents)
  if (options.lifetime !== undefined) void launches.follow(options.lifetime)
  const settings = new PaseoOptions(runtime, instance, agent, launches, line)
  const commands = new PaseoCommands(runtime, agent, usable(agent), launches)
  const notes = new CallNotes(agent)
  const sessions = new PaseoSessions(runtime, instance, agent, settings, { launches, report, claims, agents })
  const queue = new PaseoQueue(runtime, instance, agent, agents)
  const history = new PaseoHistory(runtime, agent)
  const usage = new PaseoUsage(runtime, instance, agent)
  const tasks = new PaseoTasks(runtime, instance, agent, options)
  const timeline = new PaseoTimeline(runtime, instance, agent, {
    limits: options, options: settings, commands, notes, launches, tasks, queue, report,
  })
  const interactions = new PaseoInteractions(runtime, instance, agent, {
    answerTimeoutMs: options.answerTimeoutMs, notes, options: settings, report,
  })
  return {
    ...(options.profiles && { profiles: options.profiles }),
    profileAccounts: () => [undefined, ...agent.suppliers].map(supplier => ({
      agentId: agent.id, provider: ownProviderOf(agent, supplier),
    })),
    key: providerKey(agent),
    instance,
    agentIds: [agent.id],
    pluginParts: agent.pluginParts,
    channel: {
      follow: (native, from, signal) => timeline.follow(native, from, signal),
      send: (native, input, id, signal) => sessions.send(native, input, id, signal),
      moveHere: (native, input, move, id, signal) => sessions.moveHere(native, input, move, id, signal),
      reconcile: (native, id, signal) => sessions.reconcile(native, id, signal),
      fork: (native, request, signal) => history.fork(native.id, request, signal),
      workspaceFiles: (native, signal) => timeline.workspaceFiles(native, signal),
      earlier: (native, before, signal) => timeline.earlier(native, before, signal),
      search: (native, input, signal) => timeline.search(native, input, signal),
      respond: (native, request, answer, signal) => interactions.respond(native, request, answer, signal),
      cancel: (native, signal) => interactions.cancel(native, signal),
      applyProfile: (native, ref, signal) => settings.applyProfile(native, ref, signal),
      configure: (native, change, signal) => settings.configure(native, change, signal),
      withdraw: (native, id, signal) => queue.withdraw(native, id, signal),
      promote: (native, id, how, signal) => queue.promote(native, id, how, signal),
      followTask: (native, task, _from, signal) => tasks.follow(native, task, signal),
      stopTask: (native, task, signal) => tasks.stop(native, task, signal),
      archiveTasks: (native, taskIds, signal) => tasks.archive(native, taskIds, signal),
      ...(agent.rewinds ? { rewind: (native, input, signal) => sessions.rewind(native, input, signal) } : {}),
      ...(agent.takesDirectories ? { addDirectory: (native, path, signal) => settings.addDirectory(native, path, signal) } : {}),
    },
    catalog: (query, signal) => catalog.follow(query, signal),
    refresh: (query, signal) => catalog.refresh(query, signal),
    searchForge: (cwd, text, signal) => withLease(runtime, signal, async guard => (
      (await guard.run(client => searchForge(client, cwd, text))).take()
    ), ({ outcome }) => valueOf(outcome)),
    upload: (file, signal) => withLease(runtime, signal, async (guard) => {
      const result = await guard.run((client) => {
        if (!client.uploadFile) throw new ProviderFailure('unsupported', 'No file upload service')
        return upload({ uploadFile: client.uploadFile.bind(client) }, file)
      })
      return result.take()
    }, ({ outcome }) => valueOf(outcome)),
    options: (query, signal) => settings.draft(query, signal),
    commands: (query, signal) => commands.draft(query, signal),
    ...(agent.importsSessions ? { importable: (query, signal) => history.importable(query, signal) } : {}),
    ...(agent.reportsLimits ? { limits: (query, signal) => history.limits(query, signal) } : {}),
    ...(agent.callsOf ? { calls: (source, mark, signal) => usage.calls(source, mark, signal) } : {}),
    sessions: signal => sessions.follow(signal),
    create: (request, signal) => sessions.create(request, signal),
    mutate: (native, change, signal) => interactions.mutate(native, change, signal),
  }
}
