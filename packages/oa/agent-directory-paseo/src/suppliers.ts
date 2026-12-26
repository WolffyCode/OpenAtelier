/** The connections of an agent: its own account, offered from the daemon's models, and the configured others. */
import { isDeepStrictEqual } from 'node:util'
import type { Choice, CreateInput, ModelEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf } from '@openatelier/agent-directory/parsing'
import type { ProviderModel, Runtime } from '@openatelier/paseo-runtime'
import {
  type OwnProvider, sessionMetadataKey, storeProvider, supplierMetadataKey, supplierPlugin, supplyMethod,
} from '@openatelier/paseo-runtime/supplier-names'
import type { OwnModel, PaseoAgent, PaseoSupplier } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, ProviderSnapshot } from './client.ts'
import { ProviderFailure } from './failure.ts'
import type { Guard } from './leases.ts'
import { keptPlaces, officialSupplier, placesIn, type Standing, supplierIdOf } from './standing.ts'

/** @param id Identifier the agent takes.
 * @param name Name shown.
 * @param description One line about it, if there is one.
 * @returns The choice as the directory shows it.
 */
export function choice(id: string, name: string, description: string | undefined): Choice {
  return { id, label: name, description: description ?? '' }
}

/** @param snapshot The agent's daemon entry.
 * @param first The models that come before the others, by their ids.
 * @returns The models the agent reports that a user may select.
 */
export function officialModels(snapshot: ProviderSnapshot, first: readonly string[] = []): ModelEntry[] {
  const placeOf = ({ id }: { readonly id: string }) => first.includes(id) ? first.indexOf(id) : first.length
  const selectable = (snapshot.models ?? []).filter(model => model.isSelectable !== false)
    .toSorted((left, right) => placeOf(left) - placeOf(right))
  return selectable.map(({ id, label, description, thinkingOptions, defaultThinkingOptionId }) => ({
    ...choice(id, label, description),
    strengths: (thinkingOptions ?? []).map(option => choice(option.id, option.label, option.description)),
    ...(defaultThinkingOptionId === undefined ? {} : { defaultStrengthId: defaultThinkingOptionId }),
  }))
}

/** @param reported Models the daemon reports for the agent's own account.
 * @param wanted How the user wants them offered, the default one first.
 * @returns The ones to offer. A model the daemon does not report is taken as the user wrote it.
 */
function wantedModels(reported: readonly ModelEntry[], wanted: readonly OwnModel[]): ModelEntry[] {
  return wanted.map(({ id, label, strengthIds, defaultStrengthId }) => {
    const known = reported.find(model => model.id === id)
    const own = known?.strengths ?? []
    const strengths = strengthIds === undefined ? own : strengthIds.map(level => own.find(({ id: name }) => name === level) ?? choice(level, level, ''))
    const starting = defaultStrengthId ?? known?.defaultStrengthId
    return {
      ...choice(id, label ?? known?.label ?? id, known?.description), strengths,
      ...(strengths.some(({ id: name }) => name === starting) && starting !== undefined ? { defaultStrengthId: starting } : {}),
    }
  })
}

/** What was found out about one connection besides its configuration, without starting anything. */
export interface SupplierFindings extends Pick<SupplierEntry, 'personas'> {
  readonly isKeyless?: boolean
}

/** @param supplier A connection.
 * @param findings What was found out about it.
 * @returns What is wrong with it, if anything.
 */
function standingOf({ fault }: PaseoSupplier, { isKeyless }: SupplierFindings): Pick<SupplierEntry, 'status' | 'problem'> {
  if (fault !== undefined) return { status: 'unavailable', problem: 'misconfigured' }
  // Whether it works is only known when a message goes out on it: nothing found out before holds one back.
  return { status: 'ready', ...(isKeyless === true ? { problem: 'key-missing' } : {}) }
}

/** @param agent The agent described.
 * @param snapshot Its daemon entry.
 * @param findings What was found out about its other connections.
 * @returns What can be chosen, in the user's order. The agent's own account is among them when the daemon reports models for it.
 */
export function supplierEntries(
  agent: PaseoAgent, snapshot: ProviderSnapshot, findings: ReadonlyMap<SupplierId, SupplierFindings> = new Map(),
): SupplierEntry[] {
  const entries: SupplierEntry[] = []
  const { ownAccount } = agent
  const models = officialModels(snapshot, agent.newestModelIds)
  const own: SupplierEntry[] = []
  if (models.length > 0) {
    const reported = snapshot.models?.find(model => model.isDefault && models.some(({ id }) => id === model.id))
    const offered = ownAccount?.models === undefined ? models : wantedModels(models, ownAccount.models)
    const defaultModel = ownAccount?.models === undefined ? reported : offered[0]
    own.push({
      id: officialSupplier, providerId: ownProviderOf(agent, undefined), label: agent.label, official: true, models: offered,
      ...(ownAccount?.models === undefined ? {} : { reportedModels: models }),
      ...(isOwnAccountOffered(agent) ? {} : { unlisted: true }),
      status: 'ready',
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
    })
  }
  const canDisable = new Set(models.filter(model => model.strengths.some(level => level.id === 'off')).map(model => model.id))
  for (const supplier of agent.suppliers) {
    const { id, label, models: offered, defaultModelId, isUnlisted } = supplier
    const found = findings.get(id) ?? {}
    const { personas } = found
    entries.push({
      id, providerId: ownProviderOf(agent, supplier), label, official: false,
      ...standingOf(supplier, found), ...(isUnlisted ? { unlisted: true } : {}),
      models: offered.map((model) => {
        if (agent.disablesOnlyKnown !== true || canDisable.has(model.id)) return model
        const { defaultStrengthId, strengths, ...rest } = model
        return {
          ...rest, strengths: strengths.filter(level => level.id !== 'off'),
          ...defaultStrengthId === undefined || defaultStrengthId === 'off' ? {} : { defaultStrengthId },
        }
      }),
      ...(personas === undefined ? {} : { personas }),
      ...(defaultModelId === undefined ? {} : { defaultModelId }),
    })
  }
  return entries.toSpliced(ownAccount?.position ?? 0, 0, ...own)
}

/** @param agent The agent described.
 * @param directory Directory asked about, absent for the user alone.
 * @returns What is known of each connection besides the agent's own account, without starting a command.
 */
export async function supplierFindings(
  agent: PaseoAgent, directory: string | undefined,
): Promise<ReadonlyMap<SupplierId, SupplierFindings>> {
  return new Map(await Promise.all(agent.suppliers.map(async (supplier): Promise<[SupplierId, SupplierFindings]> => {
    const { id, places, fault } = supplier
    if (fault !== undefined) return [id, {}]
    const isKeyless = await supplier.environment() === undefined
    const personas = places === undefined ? undefined : await agent.personasIn?.(directory, id)
    return [id, { isKeyless, ...(personas === undefined ? {} : { personas }) }]
  })))
}

/** Tell where a connection keeps its Sessions now.
 * @param agent The agent described.
 * @param supplier The connection, or undefined for the agent's own account.
 * @returns The variables that say so; undefined for the agent's usual place.
 */
export function currentPlaces(agent: Pick<PaseoAgent, 'place'>, supplier: PaseoSupplier | undefined): PaseoSupplier['places'] {
  return supplier?.places ?? agent.place?.places
}

/** @param agent The agent described.
 * @param supplier The connection, or undefined for the agent's own account.
 * @returns The daemon's provider a new Session on it runs on.
 */
export function providerFor(agent: Pick<PaseoAgent, 'place' | 'provider'>, supplier: PaseoSupplier | undefined): string {
  return storeProvider(agent.provider, currentPlaces(agent, supplier), supplier?.command === undefined ? undefined : supplier.id)
}

/** A connection is a provider of its own to the daemon. One that keeps its Sessions where others do, or shares its place with
 * another command, is told from them by its id.
 * @param supplier A connection.
 * @returns That id, or undefined where its place alone tells it.
 */
function ownName({ id, places, command }: PaseoSupplier): string | undefined {
  return places === undefined || command !== undefined ? id : undefined
}

/** @param agent The agent described.
 * @param supplier A connection, or undefined for the agent's own account.
 * @returns The daemon's provider of that connection alone, on which Paseo's own tools start agents. A Session the user makes on
 * a connection that keeps its Sessions with the agent's own is on that one's provider instead (`providerFor`), so it can go on
 * as it is on either.
 */
export function ownProviderOf(agent: Pick<PaseoAgent, 'place' | 'provider'>, supplier: PaseoSupplier | undefined): string {
  const places = currentPlaces(agent, supplier)
  const name = supplier && ownName(supplier)
  return storeProvider(agent.provider, name === undefined ? places : places ?? {}, name)
}

/** @param model A model of a connection.
 * @param isDefault Whether a new Session starts on it.
 * @param agent The agent described.
 * @returns It as the daemon lists it.
 */
function listedModel(
  { id, label, description, strengths, defaultStrengthId }: ModelEntry, isDefault: boolean, { disablesOnlyKnown }: Pick<PaseoAgent, 'disablesOnlyKnown'>,
): ProviderModel {
  // Which models the agent can run without thinking is only known once the daemon reported its own.
  const offered = strengths.filter(level => disablesOnlyKnown !== true || level.id !== 'off')
  return {
    id, label: label || id, description, isDefault,
    thinkingOptions: offered.map(({ id, label, description }) => ({ id, label, description, isDefault: id === defaultStrengthId })),
  }
}

/** @param agent The agent described.
 * @returns Whether its own account is offered for new Sessions.
 */
function isOwnAccountOffered({ ownAccount, suppliers }: Pick<PaseoAgent, 'ownAccount' | 'suppliers'>): boolean {
  return ownAccount?.isUnlisted !== true || suppliers.length === 0
}

const turnedOff = 'The user has turned this connection off. No agent can be started on it.'

/** @param agent The agent described.
 * @returns Its connections as the daemon has to know them, and its own account where that keeps its Sessions in another place
 * than usual. One that cannot be used as it is written is left out.
 */
export function ownProvidersOf(agent: PaseoAgent): OwnProvider[] {
  const { place, suppliers, label } = agent
  const ownDescription = isOwnAccountOffered(agent) ? `${label} on the user's own account` : turnedOff
  const own: OwnProvider[] = place?.places === undefined ? [] : [{ places: place.places, label, description: ownDescription }]
  const others = suppliers.filter(({ fault }) => fault === undefined).map((supplier): OwnProvider => {
    const { models, defaultModelId, isUnlisted, command } = supplier
    const supplierId = ownName(supplier)
    return {
      places: currentPlaces(agent, supplier) ?? {}, ...(supplierId === undefined ? {} : { supplierId }), label: supplier.label,
      description: isUnlisted ? turnedOff : `${label} on the user's connection ${supplier.label}`,
      models: models.map(model => listedModel(model, model.id === defaultModelId, agent)), ...(command === undefined ? {} : { command }),
    }
  })
  return [...own, ...others]
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @returns Whether the daemon itself starts it with the command of its connection, and with no other. One made before such a
 * connection was a provider of its own runs on the agent's command, which the runtime's plugin puts the connection's in place of.
 */
function isOnOwnCommand(agent: Pick<PaseoAgent, 'provider'>, snapshot: Standing): boolean {
  return snapshot.provider === storeProvider(agent.provider, placesIn(keptPlaces(snapshot)), supplierIdOf(snapshot))
}

/** Have the daemon know the provider a Session on a connection runs on, with the command it has now.
 * @param guard The request that is about to start it.
 * @param runtime The private daemon.
 * @param agent The agent started.
 * @param supplier Its connection, or undefined for the agent's own account.
 * @returns The daemon's name for that provider.
 */
export async function keptProvider(
  guard: Guard<Client>, runtime: Pick<Runtime<Client>, 'setConnections'>, agent: PaseoAgent, supplier: PaseoSupplier | undefined,
): Promise<string> {
  if (currentPlaces(agent, supplier) !== undefined) {
    (await guard.run(() => runtime.setConnections(agent.provider, ownProvidersOf(agent)))).take()
  }
  return providerFor(agent, supplier)
}

/** @param agent The agent described.
 * @param id Connection of a Session.
 * @returns Whether it was removed since.
 */
export function isRemoved({ suppliers }: Pick<PaseoAgent, 'suppliers'>, id: SupplierId): boolean {
  return id !== officialSupplier && !suppliers.some(supplier => supplier.id === id)
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @param to A connection.
 * @returns Whether its Session can go on there as it is: that connection looks for its own in the same place, and the daemon can
 * start it. Of a removed connection only the Session tells where.
 */
export function sharesSessions(agent: PaseoAgent, snapshot: Standing, to: SupplierId): boolean {
  const from = supplierIdOf(snapshot)
  if (from !== to && isOnOwnCommand(agent, snapshot)) return false
  const placesAt = (id: SupplierId) => currentPlaces(agent, agent.suppliers.find(supplier => supplier.id === id))
  const kept = isRemoved(agent, from) ? keptPlaces(snapshot) : placesAt(from)
  return isDeepStrictEqual(kept, placesAt(to))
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
export function chosenModel(
  agent: PaseoAgent, snapshot: ProviderSnapshot, input: Pick<CreateInput, 'supplierId' | 'modelId' | 'strengthId'>,
): ChosenModel {
  const entries = supplierEntries(agent, snapshot)
  const wanted = input.supplierId ?? agent.defaultSupplierId
  const entry = wanted === undefined ? entries.find(({ unlisted, status }) => !unlisted && status === 'ready') : entries.find(({ id }) => id === wanted)
  const model = entry?.models.find(({ id }) => id === (input.modelId ?? entry.defaultModelId))
  const isOfferedStrength = input.strengthId === undefined || model?.strengths.some(({ id }) => id === input.strengthId) === true
  if (!entry || !model || !isOfferedStrength) {
    throw new ProviderFailure('invalid', 'No selected or default connection and model is offered for this directory')
  }
  const supplier = agent.suppliers.find(({ id }) => id === entry.id)
  return { supplier, modelId: model.id, strengthId: input.strengthId ?? (supplier && model.defaultStrengthId) }
}

/** @param agent The agent described.
 * @param snapshot Daemon agent. One just taken over names its connection by a label only.
 * @returns Where its Session is kept, by the variables of its connection; empty for the agent's own directory.
 */
export function placesOf(agent: PaseoAgent, snapshot: Standing & Pick<AgentSnapshot, 'labels'>): Fields {
  const isClaimed = snapshot.metadata?.[sessionMetadataKey] !== undefined
  const id = isClaimed ? supplierIdOf(snapshot) : snapshot.labels[supplierMetadataKey]
  return fieldsOf(keptPlaces(snapshot) ?? agent.suppliers.find(supplier => supplier.id === id)?.places)
}

/** A Session made before its connection got a place of its own says nothing of it, and goes on. */
function isUnsaid(kept: unknown, supplier: PaseoSupplier | undefined): boolean {
  return kept === undefined && supplier?.places !== undefined
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @returns The connection its Session goes on with, or undefined for the agent's own account.
 * @throws When the connection is no longer configured, or keeps its Sessions elsewhere since this one was made.
 */
export function connectionOf(agent: PaseoAgent, snapshot: Standing): PaseoSupplier | undefined {
  const id = supplierIdOf(snapshot)
  const supplier = agent.suppliers.find(candidate => candidate.id === id)
  if (!supplier && id !== officialSupplier) {
    throw new ProviderFailure('unsupported', 'The connection of this Session was removed')
  }
  const kept = keptPlaces(snapshot)
  if (!isDeepStrictEqual(kept, currentPlaces(agent, supplier)) && !isUnsaid(kept, supplier)) {
    const reason = 'This model provider now keeps its conversations in another directory than the one this conversation is in, so it cannot go on here.'
    throw new ProviderFailure('unsupported', 'The connection keeps its Sessions elsewhere by now', { reason })
  }
  return supplier
}

/** @param agent The agent started.
 * @param supplier A connection, or undefined for the agent's own account.
 * @param model The model it starts on, as far as it is known.
 * @returns What its process gets, undefined while a key is missing.
 */
async function environmentOf(
  { ownAccount, place }: Pick<PaseoAgent, 'ownAccount' | 'place'>, supplier: PaseoSupplier | undefined, model?: string,
): Promise<Record<string, string> | undefined> {
  const own = supplier === undefined ? await (ownAccount?.environment?.() ?? {}) : await supplier.environment(model)
  const shared = await (place?.environment() ?? {})
  return own && shared && { ...shared, ...place?.places, ...own }
}

/** What a start on a connection takes besides what a Session brings, as the runtime's plugin takes it. */
interface Start { readonly environment: Record<string, string>; readonly arguments: readonly string[] }

/** A connection as the runtime's plugin keeps it in memory, for what the daemon starts by itself. */
export interface Connected {
  /** The daemon's provider of that connection alone. */
  readonly provider: string
  readonly supplierId: SupplierId
  readonly label: string
  /** Whether new agents may be started on it. */
  readonly isOffered: boolean
  readonly places?: PaseoSupplier['places']
  readonly settings?: string
  /** Absent while it cannot be started, such as without its key. */
  readonly starts?: { readonly usual: Start; readonly byModel: Readonly<Record<string, Start>> }
}

/** @param agent The agent described.
 * @returns Every connection it has now, its own account among them, with what a start on it takes. Holds keys.
 */
export function connectedOf(agent: PaseoAgent): Promise<Connected[]> {
  return Promise.all([undefined, ...agent.suppliers].map(async (supplier): Promise<Connected> => {
    const supplierId = supplier?.id ?? officialSupplier
    const places = currentPlaces(agent, supplier)
    const settings = agent.launchSettings?.(supplierId)
    const known = {
      provider: ownProviderOf(agent, supplier), supplierId, label: supplier?.label ?? agent.label,
      isOffered: supplier === undefined ? isOwnAccountOffered(agent) : supplier.isUnlisted !== true,
      ...(places === undefined ? {} : { places }), ...(settings === undefined ? {} : { settings }),
    }
    if (supplier?.fault !== undefined) return known
    const startOn = async (modelId?: string): Promise<Start | undefined> => {
      const environment = await environmentOf(agent, supplier, modelId)
      const brought = { supplierId, plugins: [], directories: [], fallbackModelIds: [], ...(modelId === undefined ? {} : { modelId }) }
      return environment && { environment, arguments: agent.launchArguments?.(brought) ?? [] }
    }
    const usual = await startOn()
    if (usual === undefined) return known
    const byModel = await Promise.all((supplier?.models ?? []).map(async ({ id }) => [id, await startOn(id)] as const))
    const different = byModel.flatMap(([id, start]) => start === undefined || isDeepStrictEqual(start, usual) ? [] : [[id, start] as const])
    return { ...known, starts: { usual, byModel: Object.fromEntries(different) } }
  }))
}

/** Hands the connection's environment to the daemon's memory, before anything that may start the agent's process, and its
 * command where the daemon would start another one.
 * @param guard The request that needs it.
 * @param runtime The private daemon.
 * @param agent The agent started.
 * @param supplier Connection of the Session, or undefined for the agent's own account.
 * @param session Where the Session works, and its model as far as it is known.
 */
export async function supply(
  guard: Guard<Client>, runtime: Pick<Runtime<Client>, 'setConnections'>, agent: PaseoAgent, supplier: PaseoSupplier | undefined,
  { provider, cwd, model }: { readonly provider: string; readonly cwd: string; readonly model?: string | null | undefined },
): Promise<void> {
  if (supplier === undefined && agent.ownAccount?.environment === undefined && agent.place === undefined) {
    return
  }
  if (supplier?.fault !== undefined) {
    throw new ProviderFailure('unsupported', supplier.fault, { reason: 'The settings of this model provider cannot be used as they are written.' })
  }
  const refusal = await supplier?.refusalIn?.(cwd)
  if (refusal !== undefined) {
    throw new ProviderFailure('unsupported', 'The connection cannot be used in this directory', refusal)
  }
  const environment = await environmentOf(agent, supplier, model ?? undefined)
  if (environment === undefined) {
    throw new ProviderFailure('login-required', 'No key is stored for this connection')
  }
  const supplierId = supplier?.id ?? officialSupplier
  // The daemon has the command of such a provider, and may have been told of an earlier one.
  const isStartedByDaemon = supplier?.command !== undefined && await keptProvider(guard, runtime, agent, supplier) === provider
  const command = isStartedByDaemon ? undefined : supplier?.command
  const input = { provider, supplierId, environment, ...(command === undefined ? {} : { command }) }
  ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, supplyMethod, input))).take()
}
