/** The connections of an agent: its own account, offered from the daemon's models, and the configured others. */
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Choice, CreateInput, Login, ModelEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { supplierMetadataKey, supplierPlugin, supplyMethod } from '@openatelier/paseo-runtime/supplier-names'
import type { CommandCheck, PaseoAgent, PaseoSupplier } from './agent.ts'
import type { PaseoClient as Client, ProviderSnapshot } from './client.ts'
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
  if (problem === undefined) {
    return { status: 'ready' }
  }
  return { status: problem === 'command-failed' ? 'unavailable' : 'ready', problem }
}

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
    })
  }
  for (const { id, label, models: offered, defaultModelId } of agent.suppliers) {
    const found = findings.get(id) ?? {}
    const { version, personas } = found
    entries.push({
      id, label, official: false, models: offered, ...standingOf(found),
      ...(version === undefined ? {} : { version }), ...(personas === undefined ? {} : { personas }),
      ...(defaultModelId === undefined ? {} : { defaultModelId }),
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

/** @param agent The agent described.
 * @returns What the commands of the connections that have one say of themselves. It starts each of them.
 */
export async function commandChecks(agent: PaseoAgent): Promise<ReadonlyMap<SupplierId, CommandCheck>> {
  const checks = await Promise.all(agent.suppliers.map(async supplier => [supplier.id, await supplier.check?.()] as const))
  return new Map(checks.flatMap(([id, check]) => (check === undefined ? [] : [[id, check] as const])))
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

/** Hands the connection's environment and command to the daemon's memory, before anything that may start the agent's process.
 * @param guard The request that needs it.
 * @param supplier Connection of the Session.
 * @param directory Where the Session works.
 */
export async function supply(guard: Guard<Client>, supplier: PaseoSupplier, directory: string): Promise<void> {
  const reason = await supplier.refusalIn?.(directory)
  if (reason !== undefined) {
    throw new ProviderFailure('unsupported', 'The connection cannot be used in this directory', { reason })
  }
  const environment = await supplier.environment()
  if (!environment) {
    throw new ProviderFailure('login-required', 'No key is stored for this connection')
  }
  const { id: supplierId, command } = supplier
  const input = { supplierId, environment, ...(command === undefined ? {} : { command }) }
  ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, supplyMethod, input))).take()
}
