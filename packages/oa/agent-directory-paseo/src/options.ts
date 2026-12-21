/** What can be changed about a Session: the mode, model and thinking level every agent has, and the agent's own switches. */
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConfigChange, ConfigOption, ConfigValue, OptionsQuery, SupplierEntry } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, Controls, PaseoClient as Client, ProviderSnapshot } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { foreignAgent } from './sessions.ts'
import { supplierEntries, supplierIdOf } from './suppliers.ts'

type SelectOption = Extract<ConfigOption, { type: 'select' }>

const modeOption = 'mode'
const modelOption = 'model'
const strengthOption = 'thought_level'

/** @param choices Values with their names.
 * @param current The value in use, listed even when it is no longer offered.
 * @returns The values as an option lists them.
 */
function valuesOf(choices: readonly { readonly id: string; readonly label: string; readonly description?: string | undefined }[], current: string): ConfigValue[] {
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
  const modes = provider?.modes ?? snapshot.availableModes
  if (snapshot.currentModeId !== null && modes.length > 0) {
    select(modeOption, 'Mode', snapshot.currentModeId, valuesOf(modes, snapshot.currentModeId))
  }
  const suppliers: readonly SupplierEntry[] = provider ? supplierEntries(agent, provider, undefined, new Set()) : []
  const supplier = suppliers.find(({ id }) => id === supplierIdOf(snapshot))
  const modelId = snapshot.model ?? supplier?.defaultModelId
  if (modelId !== undefined) {
    select(modelOption, 'Model', modelId, valuesOf(supplier?.models ?? [], modelId))
  }
  const model = supplier?.models.find(({ id }) => id === modelId)
  const strengthId = snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId ?? model?.defaultStrengthId
  if (strengthId !== undefined && model && model.strengths.length > 0) {
    select(strengthOption, 'Thinking', strengthId, valuesOf(model.strengths, strengthId))
  }
  return [...options, ...ownSwitches(agent, snapshot.controls ?? [], snapshot.options ?? {})]
}

/** @param options Everything that can be changed.
 * @param change What the user changed.
 * @throws When there is no such option, or the value is not one of its own.
 */
export function checkChange(options: readonly ConfigOption[], change: ConfigChange): void {
  const option = options.find(({ id }) => id === change.configId)
  const isOffered = option?.type === 'select' ? option.options.some(({ value }) => value === change.value) : typeof change.value === 'boolean'
  if (!option || !isOffered) {
    throw new ProviderFailure('invalid', 'The option or its value is not offered')
  }
}

/** @param client Connected daemon.
 * @param agentId Agent to change.
 * @param change A checked change.
 * @returns The daemon's call for it, already sent.
 */
function applied(client: Client, agentId: string, { configId, value }: ConfigChange): Promise<unknown> {
  const text = String(value)
  switch (configId) {
    case modeOption:
      return client.setAgentMode(agentId, text)
    case modelOption:
      return client.setAgentModel(agentId, text)
    case strengthOption:
      return client.setAgentThinkingOption(agentId, text)
    default:
      return client.setAgentOptions(agentId, { [configId]: value })
  }
}

/** Reads and changes the options of one installation's agents. */
export class PaseoOptions {
  private readonly watchers = new Map<string, Set<() => void>>()

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
  ) {}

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

  /** @param guard The reading request.
   * @param snapshot Daemon agent as just read.
   * @returns Everything that can be changed about its Session.
   */
  async read(guard: Guard<Client>, snapshot: AgentSnapshot): Promise<ConfigOption[]> {
    const { entries } = (await guard.run(client => client.getProvidersSnapshot({ cwd: snapshot.cwd }))).take()
    return configOptions(this.agent, snapshot, entries.find(entry => entry.provider === this.agent.provider))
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
    return withLease(this.runtime, signal, async (guard) => {
      checkChange(await this.current(guard, native.id), change)
      const changing = guard.write(client => applied(client, native.id, change))
      try {
        await changing
      } catch (error) {
        throw delivered(error)
      }
      return this.current(guard, native.id)
    }, ({ outcome }) => {
      for (const changed of this.watchers.get(native.id) ?? []) {
        changed()
      }
      return valueOf(outcome)
    })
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
    return ownSwitches(this.agent, controls ?? [], options ?? {})
  }

  private async current(guard: Guard<Client>, agentId: string): Promise<ConfigOption[]> {
    const found = (await guard.run(client => client.fetchAgent(agentId))).take()
    if (!found) {
      throw new ProviderFailure('not-found', 'The daemon has no such agent')
    }
    return this.read(guard, found.agent)
  }
}
