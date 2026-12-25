/** One command-line agent of the private daemon as one provider of the agent directory. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, DelegationLaunch, InstanceId, ResourceSource } from '@openatelier/agent-contracts/host'
import type { Runtime } from '@openatelier/paseo-runtime'
import { PaseoAccount } from './account.ts'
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
import { type DeliveryClaims, PaseoSessions } from './sessions.ts'
import { PaseoTasks } from './tasks.ts'
import { PaseoTimeline, type TimelineLimits } from './timeline.ts'
import { PaseoUsage } from './usage.ts'

/** What a provider is built from, so tests can build it without Cordis. */
export interface ProviderOptions extends TimelineLimits {
  readonly answerTimeoutMs: number
  /** What the plugins and servers of a Session stand for. */
  readonly resources: ResourceSource
  readonly delegation?: DelegationLaunch
  /** What the providers of one daemon have in common; one of its own when absent. */
  readonly traffic?: Traffic
}

/** What goes on with the agents of one daemon. A Session can move from one provider to another, which has to see both. */
export interface Traffic {
  readonly line: AgentLine
  readonly claims: DeliveryClaims
}

/** @returns The traffic of a daemon nothing goes on with yet. */
export function newTraffic(): Traffic {
  return { line: new AgentLine(), claims: new Map() }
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
  const account = new PaseoAccount(runtime, agent, report)
  const catalog = new PaseoCatalog(runtime, agent, account, report)
  const launches = new PaseoLaunches(agent, options.resources, report, options.delegation)
  const { line, claims } = options.traffic ?? newTraffic()
  const settings = new PaseoOptions(runtime, instance, agent, launches, line)
  const commands = new PaseoCommands(runtime, agent, usable(agent), launches)
  const notes = new CallNotes(agent)
  const sessions = new PaseoSessions(runtime, instance, agent, settings, {
    launches, report, claims, recheck: (id) => { catalog.recheck(id) },
  })
  const history = new PaseoHistory(runtime, agent)
  const usage = new PaseoUsage(runtime, instance, agent)
  const tasks = new PaseoTasks(runtime, instance, agent, options)
  const timeline = new PaseoTimeline(runtime, instance, agent, {
    limits: options, options: settings, commands, notes, launches, tasks, report,
  })
  const interactions = new PaseoInteractions(runtime, instance, agent, {
    answerTimeoutMs: options.answerTimeoutMs, notes, options: settings, report,
    send: (native, input, id, signal) => sessions.send(native, input, id, signal),
  })
  return {
    key: providerKey(agent),
    instance,
    agentIds: [agent.id],
    presentation: 'public',
    pluginParts: agent.pluginParts,
    channel: {
      follow: (native, from, signal) => timeline.follow(native, from, signal),
      send: (native, input, id, signal) => sessions.send(native, input, id, signal),
      moveHere: (native, input, move, id, signal) => sessions.moveHere(native, input, move, id, signal),
      reconcile: (native, id, signal) => sessions.reconcile(native, id, signal),
      earlier: (native, before, signal) => timeline.earlier(native, before, signal),
      search: (native, input, signal) => timeline.search(native, input, signal),
      respond: (native, request, answer, signal) => interactions.respond(native, request, answer, signal),
      cancel: (native, signal) => interactions.cancel(native, signal),
      configure: (native, change, signal) => settings.configure(native, change, signal),
      joinsTurn: prompt => sessions.joinsTurn(prompt),
      followTask: (native, task, _from, signal) => tasks.follow(native, task, signal),
      stopTask: (native, task, signal) => tasks.stop(native, task, signal),
      archiveTask: (native, task, signal) => tasks.archive(native, task, signal),
      ...(agent.rewinds ? { rewind: (native, input, signal) => sessions.rewind(native, input, signal) } : {}),
      ...(agent.takesDirectories ? { addDirectory: (native, path, signal) => settings.addDirectory(native, path, signal) } : {}),
    },
    catalog: (query, signal) => catalog.follow(query, signal),
    refresh: (query, signal) => catalog.refresh(query, signal),
    options: (query, signal) => settings.draft(query, signal),
    commands: (query, signal) => commands.draft(query, signal),
    ...(agent.importsSessions ? { importable: (query, signal) => history.importable(query, signal) } : {}),
    ...(agent.reportsLimits ? { limits: (query, signal) => history.limits(query, signal) } : {}),
    ...(agent.callsOf ? { calls: (native, mark, signal) => usage.calls(native, mark, signal) } : {}),
    sessions: signal => sessions.follow(signal),
    recheck: () => { catalog.recheck() },
    create: (request, signal) => sessions.create(request, signal),
    mutate: (native, change, signal) => interactions.mutate(native, change, signal),
  }
}
