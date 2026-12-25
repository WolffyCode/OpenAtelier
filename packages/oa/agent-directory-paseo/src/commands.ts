/** What an agent offers after `/`: the commands it reports, and those OpenAtelier carries out itself. */
import { randomUUID } from 'node:crypto'
import type { PluginId } from '@openatelier/agent-contracts/extensions'
import type { Capability, Command, CommandAction, CommandsQuery } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent, PaseoSupplier } from './agent.ts'
import type { PaseoClient as Client, SlashCommand } from './client.ts'
import { ProviderFailure } from './failure.ts'
import type { PaseoLaunches } from './launches.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { loadedProvider } from './loaded-provider.ts'

/** What the provider must be able to do for an action. Every Session can be renamed, and the interface has the others to itself. */
const needed: Partial<Record<CommandAction, Capability>> = {
  'new-session': 'create', rewind: 'rewind-conversation', fork: 'fork',
  model: 'configure', mode: 'configure', plan: 'configure', effort: 'configure', speed: 'configure',
  'add-directory': 'add-directory', tasks: 'follow-task',
}

/** @param agent The agent described.
 * @param reported Commands it reports.
 * @param offered What the provider can do.
 * @param plugins Commands the Session's plugins bring, reported or not.
 * @returns Every command the user can run, by name. One OpenAtelier has an action for is never sent as text, not even
 * while the action is missing.
 */
export function commandList(
  agent: PaseoAgent, reported: readonly SlashCommand[], offered: readonly Capability[], plugins: readonly Command[] = [],
): Command[] {
  const actions = agent.commands.filter((command) => {
    const capability = needed[command.action]
    return capability === undefined || offered.includes(capability)
  })
  const taken = new Set([...agent.hiddenCommands, ...agent.commands.flatMap(({ name, aliases }) => [name, ...aliases])])
  const own = reported.filter(({ name }) => !taken.has(name)).map(({ name, description, argumentHint, kind }): Command => ({
    name, aliases: [], description, ...(argumentHint === '' ? {} : { input: { hint: argumentHint } }),
    kind: kind ?? 'command', runner: 'agent',
  }))
  const listed = own.map((command): Command => {
    const { kind, pluginId } = plugins.find(({ name }) => name === command.name) ?? command
    return { ...command, kind, ...(pluginId === undefined ? {} : { pluginId }) }
  })
  const missing = plugins.filter(({ name }) => !own.some(command => command.name === name))
  return [...actions, ...listed, ...missing].sort((a, b) => a.name.localeCompare(b.name))
}

/** A question to a connection's command that several callers wait for. */
interface Asking {
  readers: number
  readonly leaving: AbortController
  readonly answer: Promise<readonly SlashCommand[]>
}

/** Asks one agent for its commands. */
export class PaseoCommands {
  /** What connections' commands are being asked, by connection and directory. */
  private readonly asking = new Map<string, Asking>()

  /** @param runtime Shared private daemon.
   * @param agent The agent served.
   * @param offered What the provider can do.
   * @param launches What a Session brings.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly agent: PaseoAgent,
    private readonly offered: readonly Capability[],
    private readonly launches: PaseoLaunches,
  ) {}

  /** Starts the agent in the directory for as long as it takes to answer.
   * @param query Host and directory of a Session not created yet.
   * @param signal Caller cancellation.
   * @returns The agent's commands there.
   */
  async draft(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]> {
    const { suppliers, hasOwnAccount } = this.agent
    // The command alone, without a connection, would run on an account nobody chose.
    const usable = hasOwnAccount === false ? suppliers.find(({ isUnlisted, fault }) => !isUnlisted && fault === undefined) : undefined
    const { cwd, pluginIds = [], supplierId = this.agent.defaultSupplierId ?? usable?.id } = query
    if (cwd === undefined) {
      throw new ProviderFailure('invalid', 'The commands depend on the directory')
    }
    const supplier = suppliers.find(({ id }) => id === supplierId)
    if (supplier?.commandsIn) {
      return this.ofCommand(supplier, { cwd, pluginIds }, signal)
    }
    if (hasOwnAccount === false) {
      throw new ProviderFailure('offline', 'The agent has no connection yet')
    }
    const { provider } = this.agent
    return withLease(this.runtime, signal, async (guard) => {
      const own = (await loadedProvider(guard, this.agent, cwd))?.models ?? []
      const others = this.agent.suppliers.flatMap(({ models }) => models)
      const model = (own.find(({ isDefault }) => isDefault) ?? own[0] ?? others[0])?.id
      if (model === undefined) {
        throw new ProviderFailure('offline', 'The agent has no model yet')
      }
      // Without a model the daemon answers with no commands at all (paseo 0.22.2 agent-manager listDraftCommands). Nothing
      // is sent to the model. It looks for an agent of this id first, and a draft has none.
      return this.ask(guard, { agentId: randomUUID(), draftConfig: { provider, cwd, model } }, pluginIds)
    }, ({ outcome }) => valueOf(outcome))
  }

  /** @param supplier A connection with a command of its own.
   * @param draft Directory of a Session not created yet, and the plugins it will carry.
   * @param signal Caller cancellation.
   * @returns The commands there.
   */
  private async ofCommand(
    supplier: PaseoSupplier, { cwd, pluginIds }: { readonly cwd: string; readonly pluginIds: readonly PluginId[] }, signal: AbortSignal,
  ): Promise<Command[]> {
    const refusal = supplier.refusalIn === undefined ? undefined : await supplier.refusalIn(cwd)
    if (refusal !== undefined) {
      throw new ProviderFailure('unsupported', 'The connection cannot be used in this directory', refusal)
    }
    let reported: readonly SlashCommand[]
    try {
      reported = await this.reportedIn(supplier, cwd, signal)
    } catch (error) {
      signal.throwIfAborted()
      const reason = error instanceof Error ? error.message : String(error)
      throw new ProviderFailure('offline', 'The connection did not list its commands', { cause: error, reason })
    }
    return commandList(this.agent, reported, this.offered, await this.launches.pluginCommands(pluginIds))
  }

  /** Asks a connection's command once for everyone who wants its commands in one directory at a time.
   * @param supplier A connection with a command of its own.
   * @param cwd The directory.
   * @param signal Caller cancellation. The command goes on for the others, and ends with the last of them.
   * @returns What it reports.
   */
  private async reportedIn(supplier: PaseoSupplier, cwd: string, signal: AbortSignal): Promise<readonly SlashCommand[]> {
    signal.throwIfAborted()
    const key = JSON.stringify([supplier.id, cwd])
    const leaving = new AbortController()
    const question = this.asking.get(key) ?? {
      readers: 0, leaving, answer: supplier.commandsIn?.(cwd, leaving.signal) ?? Promise.resolve([]),
    }
    this.asking.set(key, question)
    question.readers++
    const { promise: left, reject } = Promise.withResolvers<never>()
    const leave = () => { reject(signal.reason) }
    signal.addEventListener('abort', leave, { once: true })
    try {
      return await Promise.race([question.answer, left])
    } finally {
      signal.removeEventListener('abort', leave)
      question.readers--
      if (question.readers === 0) {
        this.asking.delete(key)
        question.leaving.abort()
      }
    }
  }

  /** @param guard The asking request.
   * @param options The agent asked, or a draft.
   * @param pluginIds Plugins of its Session.
   * @returns Its commands.
   */
  async ask(guard: Guard<Client>, options: Parameters<Client['listCommands']>[0], pluginIds: readonly PluginId[]): Promise<Command[]> {
    const { commands, error } = (await guard.run(client => client.listCommands(options))).take()
    if (error !== null) {
      throw new ProviderFailure('offline', error)
    }
    return commandList(this.agent, commands, this.offered, await this.launches.pluginCommands(pluginIds))
  }
}
