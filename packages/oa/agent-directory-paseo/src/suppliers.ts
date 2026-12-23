/** The connections of an agent: its own account, offered from the daemon's models, and the configured others. */
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Choice, CreateInput, Login, ModelEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf } from '@openatelier/agent-directory/parsing'
import { placesMetadataKey, supplierMetadataKey, supplierPlugin, supplyMethod } from '@openatelier/paseo-runtime/supplier-names'
import type { CommandCheck, PaseoAgent, PaseoSupplier, SignIn } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, ProviderSnapshot } from './client.ts'
import { ProviderFailure } from './failure.ts'
import type { Guard } from './leases.ts'

/** The connection that uses the command's own sign-in and settings. */
export const officialSupplier = brandString<SupplierId>('official')

/** @param id Identifier the agent takes.
 * @param name Name shown.
 * @param description One line about it, if there is one.
 * @returns The choice as the directory shows it.
 */
export function choice(id: string, name: string, description: string | undefined): Choice {
  return { id, label: name, description: description ?? '' }
}

/** @param snapshot The agent's daemon entry.
 * @returns Models of the agent's own account a user may select.
 */
function officialModels(snapshot: ProviderSnapshot): ModelEntry[] {
  const selectable = (snapshot.models ?? []).filter(model => model.isSelectable !== false)
  return selectable.map(({ id, label, description, thinkingOptions, defaultThinkingOptionId }) => ({
    ...choice(id, label, description),
    strengths: (thinkingOptions ?? []).map(option => choice(option.id, option.label, option.description)),
    ...(defaultThinkingOptionId === undefined ? {} : { defaultStrengthId: defaultThinkingOptionId }),
  }))
}

/** What was found out about one connection besides its configuration. */
export type SupplierFindings = CommandCheck & Pick<SupplierEntry, 'personas'> & { readonly isKeyless?: boolean }

/** @param findings What was found out about a connection.
 * @returns What is wrong with it, if anything.
 */
function standingOf({ isKeyless, problem }: SupplierFindings): Pick<SupplierEntry, 'status' | 'problem'> {
  if (isKeyless === true) {
    return { status: 'unavailable', problem: 'key-missing' }
  }
  // Whether its command starts is only known when a Session starts it: a check that failed holds nothing back.
  return { status: 'ready', ...(problem === undefined ? {} : { problem }) }
}

/** @param word One word of a command line.
 * @returns It as a shell reads it back.
 */
function quoted(word: string): string {
  return !word.startsWith('=') && /^[\w%+,./:=@-]+$/u.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`
}

/** @param signIn How the agent's accounts are signed in to.
 * @param supplier A connection with a command of its own, or undefined for the agent's own account.
 * @returns The line that signs in to that account, whatever the terminal's own variables are.
 */
function signInLine(signIn: SignIn, supplier?: PaseoSupplier): string {
  const places = Object.entries(supplier?.places ?? signIn.places)
  const unset = places.flatMap(([name, value]) => value === undefined ? ['-u', name] : [])
  const set = places.flatMap(([name, value]) => value === undefined ? [] : [`${name}=${value}`])
  return ['env', ...unset, ...set, ...supplier?.command ?? [signIn.command], ...signIn.arguments].map(quoted).join(' ')
}

/** What was found out that leaves open which account a command would sign in to. */
const uncertain: ReadonlySet<CommandCheck['problem']> = new Set(['command-failed', 'directory-mismatch'])

/** @param agent The agent described.
 * @param snapshot Its daemon entry.
 * @param login Its account.
 * @param findings What was found out about its other connections.
 * @returns What can be chosen, the agent's own account first when the daemon reports models for it.
 */
export function supplierEntries(
  agent: PaseoAgent, snapshot: ProviderSnapshot, login?: Login, findings: ReadonlyMap<SupplierId, SupplierFindings> = new Map(),
): SupplierEntry[] {
  const entries: SupplierEntry[] = []
  const models = officialModels(snapshot)
  if (models.length > 0) {
    const defaultModel = snapshot.models?.find(model => model.isDefault && models.some(({ id }) => id === model.id))
    entries.push({
      id: officialSupplier, label: agent.label, official: true, models,
      status: 'ready', ...(login === 'signed-out' ? { problem: 'signed-out' } : {}),
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
      ...(agent.signIn === undefined ? {} : { signIn: signInLine(agent.signIn) }),
    })
  }
  // Claude rejects 'off' before starting unless the model is in its own list of models supporting it.
  const canDisable = new Set(models.filter(model => model.strengths.some(level => level.id === 'off')).map(model => model.id))
  for (const supplier of agent.suppliers) {
    const { id, label, models: offered, defaultModelId, command } = supplier
    const found = findings.get(id) ?? {}
    const { version, personas, problem } = found
    // env reads a command containing '=' as another assignment, even when the shell quotes it.
    const isCertain = command !== undefined && !command[0].includes('=') && !uncertain.has(problem)
    entries.push({
      id, label, official: false, ...standingOf(found),
      models: offered.map((model) => {
        if (agent.provider !== 'claude' || canDisable.has(model.id)) return model
        const { defaultStrengthId, strengths, ...rest } = model
        return {
          ...rest, strengths: strengths.filter(level => level.id !== 'off'),
          ...defaultStrengthId === undefined || defaultStrengthId === 'off' ? {} : { defaultStrengthId },
        }
      }),
      ...(version === undefined ? {} : { version }), ...(personas === undefined ? {} : { personas }),
      ...(defaultModelId === undefined ? {} : { defaultModelId }),
      ...(agent.signIn === undefined || !isCertain ? {} : { signIn: signInLine(agent.signIn, supplier) }),
    })
  }
  return entries
}

/** @param agent The agent described.
 * @param directory Directory asked about, absent for the user alone.
 * @returns What is known of each connection without starting a command.
 */
export async function supplierFindings(
  agent: PaseoAgent, directory: string | undefined,
): Promise<ReadonlyMap<SupplierId, SupplierFindings>> {
  return new Map(await Promise.all(agent.suppliers.map(async (supplier) => {
    const { id, places } = supplier
    const isKeyless = await supplier.environment() === undefined
    const personas = places === undefined ? undefined : await agent.personasIn?.(directory, id)
    return [id, { isKeyless, ...(personas === undefined ? {} : { personas }) }] as const
  })))
}

/** @param findings What is known of the connections.
 * @param checks What their commands say of themselves.
 * @returns Both.
 */
export function withChecks(
  findings: ReadonlyMap<SupplierId, SupplierFindings>, checks: ReadonlyMap<SupplierId, CommandCheck>,
): ReadonlyMap<SupplierId, SupplierFindings> {
  return new Map([...findings].map(([id, found]) => [id, { ...found, ...checks.get(id) }]))
}

/** @param agent The agent described.
 * @param from A connection.
 * @param to Another one.
 * @returns Whether a Session of the first is where the second looks for its own.
 */
export function sharesSessions({ suppliers }: PaseoAgent, from: SupplierId, to: SupplierId): boolean {
  const placesOf = (id: SupplierId) => suppliers.find(supplier => supplier.id === id)?.places ?? {}
  return isDeepStrictEqual(placesOf(from), placesOf(to))
}

/** @param agent The agent described.
 * @param id A connection.
 * @returns Whether it runs on an account signed in to in a terminal: the agent's own, or that of the connection's command.
 */
export function hasOwnSignIn({ suppliers }: PaseoAgent, id: SupplierId): boolean {
  return id === officialSupplier || suppliers.find(supplier => supplier.id === id)?.command !== undefined
}

/** What a new Session runs with. Without a choice each is the default. */
export interface ChosenModel {
  /** Absent for the agent's own account. */
  readonly supplier: PaseoSupplier | undefined
  readonly modelId: string
  /** Absent for the agent's own account without a choice, as the daemon knows its default. */
  readonly strengthId: string | undefined
}

/** @param agent The agent asked for.
 * @param snapshot Its daemon entry for the directory.
 * @param input Requested options.
 * @returns The connection and model.
 * @throws When the choice, or the default that stands for it, is not offered.
 */
export function chosenModel(agent: PaseoAgent, snapshot: ProviderSnapshot, input: CreateInput): ChosenModel {
  const entries = supplierEntries(agent, snapshot)
  const wanted = input.supplierId ?? agent.defaultSupplierId
  const entry = wanted === undefined ? entries[0] : entries.find(({ id }) => id === wanted)
  const model = entry?.models.find(({ id }) => id === (input.modelId ?? entry.defaultModelId))
  const isOfferedStrength = input.strengthId === undefined || model?.strengths.some(({ id }) => id === input.strengthId) === true
  if (!entry || !model || !isOfferedStrength) {
    throw new ProviderFailure('invalid', 'No selected or default connection and model is offered for this directory')
  }
  const supplier = agent.suppliers.find(({ id }) => id === entry.id)
  return { supplier, modelId: model.id, strengthId: input.strengthId ?? (supplier && model.defaultStrengthId) }
}

/** @param snapshot Daemon agent.
 * @returns The connection its Session was created with.
 */
export function supplierIdOf(snapshot: { readonly metadata?: Readonly<Record<string, unknown>> | undefined }): SupplierId {
  const id = snapshot.metadata?.[supplierMetadataKey]
  return typeof id === 'string' ? brandString<SupplierId>(id) : officialSupplier
}

/** @param agent The agent described.
 * @param snapshot Daemon agent. One just taken over names its connection by a label only.
 * @returns Where its Session is kept, by the variables of its connection; empty for the agent's own directory.
 */
export function placesOf(agent: PaseoAgent, { metadata, labels }: Pick<AgentSnapshot, 'metadata' | 'labels'>): Fields {
  const id = metadata?.[supplierMetadataKey] ?? labels[supplierMetadataKey]
  return fieldsOf(metadata?.[placesMetadataKey] ?? agent.suppliers.find(supplier => supplier.id === id)?.places)
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @returns The connection its Session goes on with, or undefined for the agent's own account.
 * @throws When the connection is no longer configured, or keeps its Sessions elsewhere since this one was made.
 */
export function connectionOf(
  agent: PaseoAgent, snapshot: { readonly metadata?: Readonly<Record<string, unknown>> | undefined },
): PaseoSupplier | undefined {
  const id = supplierIdOf(snapshot)
  const supplier = agent.suppliers.find(candidate => candidate.id === id)
  if (!supplier && id !== officialSupplier) {
    throw new ProviderFailure('unsupported', 'The connection of this Session was removed')
  }
  const kept = snapshot.metadata?.[placesMetadataKey]
  if (kept !== undefined && !isDeepStrictEqual(kept, supplier?.places)) {
    const reason = 'This model provider now keeps its conversations in another directory than the one this conversation is in, so it cannot go on here.'
    throw new ProviderFailure('unsupported', 'The connection keeps its Sessions elsewhere by now', { reason })
  }
  return supplier
}

/** Hands the connection's environment and command to the daemon's memory, before anything that may start the agent's process.
 * @param guard The request that needs it.
 * @param supplier Connection of the Session.
 * @param directory Where the Session works.
 */
export async function supply(guard: Guard<Client>, supplier: PaseoSupplier, directory: string): Promise<void> {
  const refusal = await supplier.refusalIn?.(directory)
  if (refusal !== undefined) {
    throw new ProviderFailure('unsupported', 'The connection cannot be used in this directory', refusal)
  }
  const environment = await supplier.environment()
  if (!environment) {
    throw new ProviderFailure('login-required', 'No key is stored for this connection')
  }
  const { id: supplierId, command } = supplier
  const input = { supplierId, environment, ...(command === undefined ? {} : { command }) }
  ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, supplyMethod, input))).take()
}
