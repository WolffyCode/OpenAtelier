/** What can be changed about a Session: the mode, connection, model and thinking level every agent has, and the agent's own switches. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConfigChange, ConfigOption, ConfigValue, Destination, OptionsQuery, ProfileRef, SessionState, SupplierEntry, SupplierId, TurnId } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { modelMetadataKey } from '@openatelier/paseo-runtime/supplier-names'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import { AgentLine } from './agent-line.ts'
import type { AgentSnapshot, Controls, PaseoClient as Client, ProviderSnapshot } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { HandedMessages, pauseGoal, startAnew } from './goals.ts'
import { launchMetadata, launchOf } from './brought.ts'
import type { PaseoLaunches } from './launches.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { loadedProvider } from './loaded-provider.ts'
import { isStricter, modeEntries } from './modes.ts'
import { chooseMode, chosenModeId, isPlanning, planningOption, planningSwitch, switchOwnPlanning, switchPlanning } from './planning.ts'
import { foreignAgent, isBusy } from './sessions.ts'
import { reconnected, supplierIdOf } from './standing.ts'
import { profileTarget, selectedProfile } from './profiles.ts'
import { connectionOf, isRemoved, sharesSessions, supplierEntries, supplierFindings, supply } from './suppliers.ts'

type SelectOption = Extract<ConfigOption, { type: 'select' }>

const modeOption = 'mode'
const modelOption = 'model'
const strengthOption = 'thought_level'
const supplierOption = 'supplier'

interface NamedValue { readonly id: string; readonly label: string; readonly description?: string | undefined }

/** @param choices Values with their names.
 * @param current The value in use, listed even when it is no longer offered.
 * @returns The values as an option lists them.
 */
function valuesOf(choices: readonly NamedValue[], current: string): ConfigValue[] {
  const values = choices.map(({ id, label, description }) => ({ value: id, name: label, description: description ?? '' }))
  return values.some(({ value }) => value === current) ? values : [{ value: current, name: current, description: '' }, ...values]
}

/** @param agent The agent described.
 * @param controls Its own switches for the model in use.
 * @param options The values in effect.
 * @returns The switches with their values.
 */
function ownSwitches(agent: PaseoAgent, controls: Controls, options: Readonly<Record<string, unknown>>): ConfigOption[] {
  return controls.flatMap((control): ConfigOption[] => {
    const { key, label, description = '' } = control
    const category = agent.switchCategories[key]
    const base = { id: key, name: label, description, ...(category === undefined ? {} : { category }) }
    const value = options[key]
    if (control.type === 'toggle') {
      return [{ ...base, type: 'boolean', currentValue: typeof value === 'boolean' ? value : control.defaultValue === true }]
    }
    const currentValue = typeof value === 'string' ? value : control.defaultValue
    // Without a value nothing can be shown as chosen, and the agent states no default.
    return currentValue === undefined ? [] : [{
      ...base, type: 'select', currentValue,
      options: valuesOf(control.choices.map(choice => ({ ...choice, id: choice.value })), currentValue),
    }]
  })
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @param provider The agent's daemon entry for the Session's directory, absent while the daemon has none.
 * @returns Everything that can be changed about the Session, with its values.
 */
export function configOptions(agent: PaseoAgent, snapshot: AgentSnapshot, provider: ProviderSnapshot | undefined): ConfigOption[] {
  const options: ConfigOption[] = []
  const select = (id: SelectOption['category'] & string, name: string, currentValue: string, values: readonly ConfigValue[]) => {
    options.push({ id, name, description: '', category: id, type: 'select', currentValue, options: values })
  }
  const listed = provider?.modes ?? snapshot.availableModes
  const modes = modeEntries(agent, listed)
  const modeId = chosenModeId(agent, snapshot)
  if (modeId !== null && modes.length > 0) {
    select(modeOption, 'Mode', modeId, valuesOf(modes, modeId))
  }
  const suppliers: readonly SupplierEntry[] = provider ? supplierEntries(agent, provider) : []
  const supplier = suppliers.find(({ id }) => id === supplierIdOf(snapshot))
  const isOpen = ({ id, unlisted, status }: SupplierEntry) => id === supplier?.id || (unlisted !== true && status === 'ready')
  const supplierId = supplierIdOf(snapshot)
  const reachable = supplier || isRemoved(agent, supplierId)
    ? suppliers.filter(entry => isOpen(entry) && sharesSessions(agent, snapshot, entry.id)) : []
  if (reachable.some(({ id }) => id !== supplierId)) {
    select(supplierOption, 'Connection', supplierId, valuesOf(reachable, supplierId))
  }
  const modelId = snapshot.model ?? supplier?.defaultModelId
  if (modelId !== undefined) {
    select(modelOption, 'Model', modelId, valuesOf(supplier?.models ?? [], modelId))
  }
  const model = supplier?.models.find(({ id }) => id === modelId)
  const strengthId = snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId ?? model?.defaultStrengthId
  if (strengthId !== undefined && model && model.strengths.length > 0) {
    select(strengthOption, 'Thinking', strengthId, valuesOf(model.strengths, strengthId))
  }
  return [
    ...options, ...ownSwitches(agent, snapshot.controls ?? [], snapshot.options ?? {}),
    ...planningSwitch(agent, listed, isPlanning(agent, snapshot)),
  ]
}

function isOffered(options: readonly ConfigOption[], change: ConfigChange): boolean {
  const option = options.find(({ id }) => id === change.configId)
  if (option?.type === 'select') {
    return option.options.some(({ value }) => value === change.value)
  }
  return option !== undefined && typeof change.value === 'boolean'
}

/** @param options Everything that can be changed.
 * @param change What the user changed.
 * @throws When there is no such option, or the value is not one of its own.
 */
export function checkChange(options: readonly ConfigOption[], change: ConfigChange): void {
  if (!isOffered(options, change)) {
    throw new ProviderFailure('invalid', 'The option or its value is not offered')
  }
}

/** @param client Connected daemon.
 * @param agent The agent served.
 * @param snapshot Daemon agent as just read.
 * @param change A checked change.
 * @returns The daemon's calls for it, the first already sent.
 */
function applied(client: Client, agent: PaseoAgent, snapshot: AgentSnapshot, { configId, value }: ConfigChange): Promise<unknown> {
  const text = String(value)
  const { planningModeId } = agent
  if (configId === planningOption && planningModeId !== undefined) {
    return switchPlanning(client, agent, snapshot, planningModeId, value === true)
  }
  if (agent.switchCategories[configId] === 'planning') {
    return switchOwnPlanning(client, agent, snapshot.id, { [configId]: value })
  }
  switch (configId) {
    case modeOption:
      return chooseMode(client, agent, snapshot, text)
    case modelOption:
      return chooseModel(client, snapshot, text)
    case strengthOption:
      return client.setAgentThinkingOption(snapshot.id, text)
    default:
      return client.setAgentOptions(snapshot.id, { [configId]: value })
  }
}

/** @param client Connected daemon.
 * @param snapshot Agent to change.
 * @param modelId Its model from now on. One the daemon created itself keeps it, for the starts of its own.
 */
async function chooseModel(client: Client, { id, metadata }: AgentSnapshot, modelId: string): Promise<void> {
  await client.setAgentModel(id, modelId)
  if (metadata?.[modelMetadataKey] !== undefined) await client.setAgentMetadata(id, { [modelMetadataKey]: modelId })
}

/** @param error Why a change of an agent failed.
 * @param undo Puts the agent back as it was.
 * @param code What to report when the original launch cannot be confirmed.
 * @throws When that fails as well, with both failures as the cause.
 */
async function undone(error: unknown, undo: () => Promise<void>, code: 'directory-unconfirmed' | 'unknown-result'): Promise<void> {
  try {
    await undo()
  } catch (failure) {
    throw new ProviderFailure(code, 'The agent was not put back as it was', { cause: [error, failure] })
  }
}

/** Reads and changes the options of one installation's agents. */
export class PaseoOptions {
  private readonly watchers = new Map<string, Set<() => void>>()
  /** Turns that go on in a mode the user has replaced since, by agent. Gone with the Host, as is the turn. */
  private readonly outrun = new Map<string, { readonly turnId: string; readonly inMode: string | null; readonly chosen: string }>()
  /** What tells an agent its mode (`goals.ts`). Kept in the order of the line. */
  readonly handed = new HandedMessages()

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param launches What the agent's process starts with.
   * @param line Every request that changes what an agent runs with goes through it, also one of another part, and of another
   * agent's provider, which the Session may move to.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly launches: PaseoLaunches,
    readonly line = new AgentLine(),
  ) {
    // What a Session can be moved to is among its options. It lasts as long as the agent, whose registration made both.
    this.agent.followSuppliers?.(() => { [...this.watchers.keys()].forEach((id) => { this.announce(id) }) })
  }

  /** The daemon announces no change of a switch, so readers of the same Session are told here.
   * @param agentId Agent watched.
   * @param changed Called after each change made here.
   * @returns Stops watching.
   */
  watch(agentId: string, changed: () => void): () => void {
    const watchers = this.watchers.get(agentId) ?? new Set()
    this.watchers.set(agentId, watchers)
    watchers.add(changed)
    return () => {
      watchers.delete(changed)
      if (watchers.size === 0 && this.watchers.get(agentId) === watchers) {
        this.watchers.delete(agentId)
      }
    }
  }

  /** Has every reader of a Session read its options again.
   * @param agentId Agent whose options changed.
   */
  announce(agentId: string): void {
    for (const changed of this.watchers.get(agentId) ?? []) {
      changed()
    }
  }

  /** @param snapshot Daemon agent as just read.
   * @returns The turn that goes on in the mode before the one chosen, or null when none does.
   */
  modeWaits(snapshot: AgentSnapshot): NonNullable<SessionState['modeWaits']> | null {
    const known = this.outrun.get(snapshot.id)
    if (known === undefined) {
      return null
    }
    if (snapshot.activeTurn?.turnId !== known.turnId) {
      this.outrun.delete(snapshot.id)
      return null
    }
    return { turn: brandString<TurnId>(known.turnId), isStricter: isStricter(this.agent, known.chosen, known.inMode) }
  }

  /** Keeps a turn that did not take a change of the mode. It is in the mode it began in however often that is changed.
   * @param before Daemon agent as read before the change.
   * @param after Daemon agent as read after it.
   * @param chosen The mode chosen.
   * @param isTold Whether the daemon said that the turn goes on as before.
   */
  private noteTurn({ id, currentModeId, activeTurn }: AgentSnapshot, after: AgentSnapshot, chosen: string, isTold: boolean): void {
    const known = this.outrun.get(id)
    // A turn that had only just been handed over shows in the later read alone.
    const turnId = activeTurn?.turnId ?? (isTold ? after.activeTurn?.turnId : undefined)
    const isSame = known !== undefined && known.turnId === turnId
    const inMode = isSame ? known.inMode : currentModeId
    this.outrun.delete(id)
    // Of a turn the agent runs by itself for its goal the daemon says nothing.
    const isOutrun = isTold || isSame || this.agent.goals?.pauses !== undefined
    if (turnId !== undefined && isOutrun && inMode !== chosen) {
      this.outrun.set(id, { turnId, inMode, chosen })
    }
  }

  /** @param guard The reading request.
   * @param snapshot Daemon agent as just read.
   * @returns Everything that can be changed about its Session.
   */
  async read(guard: Guard<Client>, snapshot: AgentSnapshot): Promise<ConfigOption[]> {
    const { entries } = (await guard.run(client => client.getProvidersSnapshot({ cwd: snapshot.cwd }))).take()
    return configOptions(this.agent, snapshot, entries.find(entry => entry.provider === this.agent.provider))
  }

  /** Resolve private settings inside the same lease as creation or live configuration. */
  async profile(
    guard: Guard<Client>, ref: ProfileRef, cwd: string, expected: SupplierId | AgentSnapshot, snapshot: ProviderSnapshot | undefined,
  ) {
    if (!snapshot?.enabled || snapshot.status !== 'ready') throw new ProviderFailure('offline', 'Profile agent is not ready')
    const { config } = (await guard.run(client => client.getDaemonConfig())).take()
    const entry = selectedProfile(config.agentProfiles ?? [], ref)
    const suppliers = supplierEntries(this.agent, snapshot, await supplierFindings(this.agent, cwd))
    const target = profileTarget(entry, suppliers, modeEntries(this.agent, snapshot.modes ?? []))
    if (typeof expected === 'string') {
      if (target.id !== expected) throw new ProviderFailure('conflict', 'Profile account changed')
    } else if (!sharesSessions(this.agent, expected, target.id)) {
      throw new ProviderFailure('unsupported', 'The other connection does not see the history of this Session')
    }
    const options: Record<string, string | boolean> = {}
    const values = Object.entries(entry.options ?? entry.featureValues ?? {})
    if (values.length) {
      const offered = await this.switches(guard, cwd, entry.model)
      for (const [configId, value] of values) {
        if (typeof value !== 'string' && typeof value !== 'boolean') throw new ProviderFailure('invalid', 'Invalid profile option')
        checkChange(offered, { configId, value })
        options[configId] = value
      }
    }
    return { entry, options, target }
  }

  /** Apply the allowed live fields together, guarded by the actual daemon provider. */
  async applyProfile(native: NativeRef, ref: ProfileRef, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) throw foreign
    return this.line.run(native.id, () => withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) throw new ProviderFailure('not-found', 'The Session is gone')
      const { agent } = found
      const snapshot = await loadedProvider(guard, this.agent, agent.cwd)
      const { entry, options, target } = await this.profile(guard, ref, agent.cwd, agent, snapshot)
      if (target.id !== supplierIdOf(agent)) {
        await this.reconnect(guard, agent, target.id)
      } else {
        await supply(guard, this.runtime, this.agent, connectionOf(this.agent, agent), agent)
        await this.launches.prepare(guard, agent)
      }
      const { model, modeId, thinkingOptionId } = entry
      try {
        if (modeId && modeId !== agent.currentModeId) {
          await guard.write(client => pauseGoal(client, this.agent, agent))
          this.handed.forget(native.id)
        }
        await guard.write(client => client.applyAgentConfig(native.id, {
          ...(model && { modelId: model }), ...(modeId && { modeId }), ...(thinkingOptionId && { thinkingOptionId }),
          ...(Object.keys(options).length && { options }),
        }, { expectedProvider: agent.provider }))
      } catch (error) {
        throw delivered(error)
      }
      return this.current(guard, native.id)
    }, ({ outcome }) => {
      this.announce(native.id)
      return valueOf(outcome)
    }))
  }

  /** @param native Agent to change.
   * @param change One option's new value.
   * @param signal Caller cancellation before the change is sent.
   * @returns Every option after it, since a model brings its own thinking levels and switches.
   */
  async configure(native: NativeRef, change: ConfigChange, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    return this.line.run(native.id, () => withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      if (change.configId === supplierOption && this.keepsSessionFrom(found.agent, change.value)) {
        throw new ProviderFailure('unsupported', 'The other connection does not see the history of this Session')
      }
      await this.admit(guard, found.agent, change)
      if (change.configId === supplierOption) {
        await this.reconnect(guard, found.agent, String(change.value))
      } else {
        // The daemon starts a closed agent to change it.
        await supply(guard, this.runtime, this.agent, connectionOf(this.agent, found.agent), found.agent)
        await this.launches.prepare(guard, found.agent)
        try {
          if (change.configId === modeOption || this.agent.switchCategories[change.configId] === 'planning') {
            const pausing = guard.write(client => pauseGoal(client, this.agent, found.agent))
            await pausing
            this.handed.forget(native.id)
          }
          const changing = guard.write(client => applied(client, this.agent, found.agent, change))
          const isTold = await changing
          if (change.configId === modeOption) {
            // Read before the rest, while the turn it was said of still runs.
            const changed = (await guard.run(client => client.fetchAgent(native.id))).take()
            this.noteTurn(found.agent, changed?.agent ?? found.agent, String(change.value), isTold === true)
          }
        } catch (error) {
          throw delivered(error)
        }
      }
      return this.current(guard, native.id)
    }, ({ outcome }) => {
      this.announce(native.id)
      return valueOf(outcome)
    }))
  }

  /** Checks a change against what is known now. Only one that is not offered, as a model, waits for a daemon that has not
   * looked at the directory yet: what is asked of the Session after it waits too, and the modes are known without that.
   * @param guard The changing request.
   * @param agent Daemon agent as just read.
   * @param change One option's new value.
   */
  private async admit(guard: Guard<Client>, agent: AgentSnapshot, change: ConfigChange): Promise<void> {
    if (isOffered(await this.read(guard, agent), change)) {
      return
    }
    const provider = await loadedProvider(guard, this.agent, agent.cwd)
    checkChange(configOptions(this.agent, agent, provider), change)
  }

  /** The agent takes further directories only as it starts, so its process is started anew and goes on from its history.
   * @param native Agent to give it to.
   * @param directory Real path of a directory.
   * @param signal Caller cancellation before the change is sent.
   */
  async addDirectory(native: NativeRef, directory: string, signal: AbortSignal): Promise<void> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    await this.line.run(native.id, () => withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      const { agent } = found
      if (isBusy(agent)) {
        throw new ProviderFailure('busy', 'A directory can only be added between turns')
      }
      const launch = launchOf(agent.metadata)
      if (directory === agent.cwd || launch.directories.includes(directory)) {
        return
      }
      const added = launchMetadata({ ...launch, directories: [...launch.directories, directory] })
      try {
        await this.restart(guard, { ...agent, metadata: { ...agent.metadata, ...added } }, added)
      } catch (error) {
        await undone(error, () => this.restart(guard, agent, launchMetadata(launch)), 'directory-unconfirmed')
        if (error instanceof ProviderFailure && error.code !== 'unknown-result') throw error
        throw new ProviderFailure('directory-restored', 'Restarted without the directory', { cause: error })
      }
    }, ({ outcome }) => {
      this.announce(native.id)
      valueOf(outcome)
    }))
  }

  /** @param guard The changing request.
   * @param agent Agent to start anew, as it is to be.
   * @param patch The change of its metadata.
   */
  private async restart(guard: Guard<Client>, agent: AgentSnapshot, patch: Record<string, JsonValue>): Promise<void> {
    await supply(guard, this.runtime, this.agent, connectionOf(this.agent, agent), agent)
    await this.launches.prepare(guard, agent)
    await this.mark(guard, agent.id, patch)
    try {
      const starting = guard.write(client => startAnew(client, this.agent, agent.id))
      await starting
    } catch (error) {
      throw delivered(error)
    }
  }

  /** @param guard The changing request.
   * @param agentId Agent to change.
   * @param patch The change of its metadata.
   */
  private async mark(guard: Guard<Client>, agentId: string, patch: Record<string, JsonValue>): Promise<void> {
    try {
      const marking = guard.write(client => client.setAgentMetadata(agentId, patch))
      await marking
    } catch (error) {
      throw delivered(error)
    }
  }

  /** Moves a Session to another connection of the agent. Its process is started anew with the other environment, on the
   * other connection's default model, and goes on from the same history.
   * @param guard The changing request.
   * @param agent Daemon agent as just read.
   * @param supplierId The other connection.
   */
  private async reconnect(guard: Guard<Client>, agent: AgentSnapshot, supplierId: string): Promise<void> {
    if (isBusy(agent)) {
      throw new ProviderFailure('busy', 'The connection can only be changed between turns')
    }
    const provider = await loadedProvider(guard, this.agent, agent.cwd)
    const target = provider && supplierEntries(this.agent, provider).find(({ id }) => id === supplierId)
    const model = target && (target.defaultModelId ?? target.models[0]?.id)
    if (!target || model === undefined) {
      throw new ProviderFailure('invalid', 'The connection has no model to go on with')
    }
    const earlier = { supplierId: supplierIdOf(agent), model: agent.model }
    try {
      await this.move(guard, agent, target.id, model)
    } catch (error) {
      // Its process may run on the new connection with the earlier model, which that connection does not know. Nothing runs on
      // a removed one, so of that only the mark is put back.
      const isEarlierGone = isRemoved(this.agent, earlier.supplierId)
      await undone(error, isEarlierGone
        ? () => this.mark(guard, agent.id, reconnected(agent, earlier.supplierId))
        : () => this.move(guard, agent, earlier.supplierId, earlier.model), 'unknown-result')
      if (error instanceof ProviderFailure && error.reason !== undefined) {
        throw error
      }
      throw new ProviderFailure('offline', 'The agent did not start on the other connection', { cause: error })
    }
  }

  /** Puts a Session that is with this agent already on what a move to it asks for, inside the line of the agent.
   * @param guard The moving request.
   * @param agent Daemon agent as just read, between turns.
   * @param to What it is to run with.
   * @param controls Profile controls already checked for the new model.
   * @returns The agent afterwards.
   */
  async adopt(
    guard: Guard<Client>, agent: AgentSnapshot, to: Destination, controls?: Record<string, string | boolean>,
  ): Promise<AgentSnapshot> {
    if (!sharesSessions(this.agent, agent, to.supplierId)) {
      throw new ProviderFailure('unsupported', 'The other connection does not see the history of this Session')
    }
    if (supplierIdOf(agent) !== to.supplierId) {
      await this.reconnect(guard, agent, to.supplierId)
    }
    const read = async () => (await guard.run(client => client.fetchAgent(agent.id))).take()?.agent ?? agent
    if (controls) {
      const current = await read()
      await guard.write(client => client.applyAgentConfig(agent.id, {
        modelId: to.modelId, modeId: to.modeId, ...(to.strengthId && { thinkingOptionId: to.strengthId }), options: controls,
      }, { expectedProvider: current.provider }))
      return read()
    }
    const wanted = [[modelOption, to.modelId], [strengthOption, to.strengthId], [modeOption, to.modeId]] as const
    for (const [configId, value] of wanted) {
      const now = await read()
      const options = await this.read(guard, now)
      const option = options.find(({ id }) => id === configId)
      if (value === undefined || option === undefined || option.currentValue === value) continue
      const change = { configId, value }
      checkChange(options, change)
      await supply(guard, this.runtime, this.agent, connectionOf(this.agent, now), now)
      await this.launches.prepare(guard, now)
      try {
        const changing = guard.write(client => applied(client, this.agent, now, change))
        await changing
      } catch (error) {
        throw delivered(error)
      }
    }
    return read()
  }

  /** @param guard The changing request.
   * @param agent Agent to start anew.
   * @param supplierId Connection it starts on.
   * @param model Model it goes on with, or null for the one it has.
   */
  private async move(guard: Guard<Client>, agent: AgentSnapshot, supplierId: string, model: string | null): Promise<void> {
    const { metadata, id: agentId } = agent
    const mark = reconnected(agent, brandString<SupplierId>(supplierId))
    await this.restart(guard, { ...agent, metadata: { ...metadata, ...mark } }, mark)
    if (model === null) {
      return
    }
    try {
      const choosing = guard.write(client => client.setAgentModel(agentId, model))
      await choosing
    } catch (error) {
      throw delivered(error)
    }
  }

  /** @param agent Daemon agent as just read.
   * @param value The connection asked for.
   * @returns Whether that is one of the agent's that keeps its Sessions elsewhere.
   */
  private keepsSessionFrom(agent: AgentSnapshot, value: ConfigChange['value']): boolean {
    return typeof value === 'string' && !sharesSessions(this.agent, agent, brandString<SupplierId>(value))
  }

  /** @param query Host, directory and model of a Session not created yet.
   * @param signal Caller cancellation.
   * @returns The agent's own switches for it. Mode, model and thinking level are in the catalog.
   */
  async draft(query: OptionsQuery, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    const { cwd, modelId } = query
    if (cwd === undefined) {
      throw new ProviderFailure('invalid', 'The options depend on the directory')
    }
    return withLease(this.runtime, signal, guard => this.switches(guard, cwd, modelId), ({ outcome }) => valueOf(outcome))
  }

  /** @param guard The asking request.
   * @param cwd Directory of the Session.
   * @param model Its model, or the default one.
   * @returns The agent's own switches with their defaults.
   */
  async switches(guard: Guard<Client>, cwd: string, model: string | undefined): Promise<ConfigOption[]> {
    const draft = { provider: this.agent.provider, cwd, ...(model === undefined ? {} : { model }) }
    const { controls, options, error } = (await guard.run(client => client.listProviderControls(draft))).take()
    if (error) {
      throw new ProviderFailure('offline', error)
    }
    const own = ownSwitches(this.agent, controls ?? [], options ?? {})
    if (this.agent.planningModeId === undefined) {
      return own
    }
    const provider = await loadedProvider(guard, this.agent, cwd)
    if (provider?.status !== 'ready') {
      throw new ProviderFailure('offline', 'The agent is not ready for this directory')
    }
    return [...own, ...planningSwitch(this.agent, provider.modes ?? [], false)]
  }

  private async current(guard: Guard<Client>, agentId: string): Promise<ConfigOption[]> {
    const found = (await guard.run(client => client.fetchAgent(agentId))).take()
    if (!found) {
      throw new ProviderFailure('not-found', 'The daemon has no such agent')
    }
    return this.read(guard, found.agent)
  }
}
