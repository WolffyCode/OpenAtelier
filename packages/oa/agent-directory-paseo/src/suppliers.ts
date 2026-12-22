/** The connections of an agent: its own account, offered from the daemon's models, and the configured others. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Choice, CreateInput, Login, ModelEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { supplierMetadataKey, supplierPlugin, supplyMethod } from '@openatelier/paseo-runtime/supplier-names'
import type { PaseoAgent, PaseoSupplier } from './agent.ts'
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

/** @param agent The agent described.
 * @param snapshot Its daemon entry.
 * @param login Its account.
 * @param keyless Connections without a stored key.
 * @returns What can be chosen, the agent's own account first when the daemon reports models for it.
 */
export function supplierEntries(
  agent: PaseoAgent, snapshot: ProviderSnapshot, login: Login | undefined, keyless: ReadonlySet<SupplierId>,
): SupplierEntry[] {
  const entries: SupplierEntry[] = []
  const models = officialModels(snapshot)
  if (models.length > 0) {
    const defaultModel = snapshot.models?.find(model => model.isDefault && models.some(({ id }) => id === model.id))
    entries.push({
      id: officialSupplier, label: agent.label, official: true, models,
      status: login === 'required' ? 'unavailable' : 'ready',
      ...(login === 'required' || login === 'signed-out' ? { problem: 'signed-out' } : {}),
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
    })
  }
  for (const { id, label, models: offered, defaultModelId } of agent.suppliers) {
    entries.push({
      id, label, official: false, models: offered,
      ...(keyless.has(id) ? { status: 'unavailable', problem: 'key-missing' } : { status: 'ready' }),
      ...(defaultModelId === undefined ? {} : { defaultModelId }),
    })
  }
  return entries
}

/** @param agent The agent described.
 * @returns Its connections without a stored key.
 */
export async function keylessSuppliers(agent: PaseoAgent): Promise<ReadonlySet<SupplierId>> {
  const environments = await Promise.all(agent.suppliers.map(async supplier => [supplier.id, await supplier.environment()] as const))
  return new Set(environments.filter(([, environment]) => environment === undefined).map(([id]) => id))
}

/** What a new Session runs with. Without a choice each is the default. */
export interface ChosenModel {
  /** Absent for the agent's own account. */
  readonly supplier: PaseoSupplier | undefined
  readonly modelId: string
}

/** @param agent The agent asked for.
 * @param snapshot Its daemon entry for the directory.
 * @param input Requested options.
 * @returns The connection and model.
 * @throws When the choice, or the default that stands for it, is not offered.
 */
export function chosenModel(agent: PaseoAgent, snapshot: ProviderSnapshot, input: CreateInput): ChosenModel {
  const entries = supplierEntries(agent, snapshot, undefined, new Set())
  const entry = input.supplierId === undefined ? entries[0] : entries.find(({ id }) => id === input.supplierId)
  const model = entry?.models.find(({ id }) => id === (input.modelId ?? entry.defaultModelId))
  const isOfferedStrength = input.strengthId === undefined || model?.strengths.some(({ id }) => id === input.strengthId) === true
  if (!entry || !model || !isOfferedStrength) {
    throw new ProviderFailure('invalid', 'No selected or default connection and model is offered for this directory')
  }
  return { supplier: agent.suppliers.find(({ id }) => id === entry.id), modelId: model.id }
}

/** @param snapshot Daemon agent.
 * @returns The connection its Session was created with.
 */
export function supplierIdOf(snapshot: { readonly metadata?: Readonly<Record<string, unknown>> | undefined }): SupplierId {
  const id = snapshot.metadata?.[supplierMetadataKey]
  return typeof id === 'string' ? brandString<SupplierId>(id) : officialSupplier
}

/** Hands the connection's environment to the daemon's memory, before anything that may start the agent's process.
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
  const input = { supplierId: supplier.id, environment }
  ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, supplyMethod, input))).take()
}
