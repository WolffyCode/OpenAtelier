/** The connections of an agent: its own account, offered from the daemon's models, and the configured others. */
import { isDeepStrictEqual } from 'node:util'
import type { Choice, CreateInput, Login, ModelEntry, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { type Fields, fieldsOf } from '@openatelier/agent-directory/parsing'
import type { Runtime } from '@openatelier/paseo-runtime'
import {
  type Launcher, sessionMetadataKey, storeProvider, supplierMetadataKey, supplierPlugin, supplyMethod,
} from '@openatelier/paseo-runtime/supplier-names'
import type { OwnModel, PaseoAgent, PaseoSupplier, SignIn } from './agent.ts'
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
  /** For the agent's own account: it may run without a sign-in, so that none was found says nothing. */
  readonly mayRunSignedOut?: boolean
}

/** @param login What the check of the agent's own account says.
 * @param findings What was found out about the connections.
 * @returns The same, as far as it tells whether the agent runs on that account.
 */
export function knownLogin<L extends Login>(login: L, findings: ReadonlyMap<SupplierId, SupplierFindings>): L | 'unknown' {
  return login === 'signed-out' && findings.get(officialSupplier)?.mayRunSignedOut === true ? 'unknown' : login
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

/** @param word One word of a command line.
 * @returns It as a shell reads it back.
 */
function quoted(word: string): string {
  return !word.startsWith('=') && /^[\w%+,./:=@-]+$/u.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`
}

/** Write a command for a terminal.
 * @param words The command and its arguments.
 * @returns The line, which a shell takes apart into the same words.
 */
export function commandLine(words: readonly string[]): string {
  return words.map(quoted).join(' ')
}

/** Write the line a user signs in with.
 * @param signIn How the agent's accounts are signed in to.
 * @param supplier A connection with a command of its own, or undefined for the agent's own account.
 * @returns The line that signs in to that account, whatever the terminal's own variables are.
 */
export function signInLine(signIn: SignIn, supplier?: Pick<PaseoSupplier, 'places' | 'command'>): string {
  const places = Object.entries(supplier?.places ?? signIn.places)
  const unset = places.flatMap(([name, value]) => value === undefined ? ['-u', name] : [])
  const set = places.flatMap(([name, value]) => value === undefined ? [] : [`${name}=${value}`])
  return commandLine(['env', ...unset, ...set, ...supplier?.command ?? [signIn.command], ...signIn.arguments])
}

/** @param agent The agent described.
 * @param snapshot Its daemon entry.
 * @param login Its account.
 * @param findings What was found out about its other connections.
 * @returns What can be chosen, in the user's order. The agent's own account is among them when the daemon reports models for it.
 */
export function supplierEntries(
  agent: PaseoAgent, snapshot: ProviderSnapshot, login?: Login, findings: ReadonlyMap<SupplierId, SupplierFindings> = new Map(),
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
      id: officialSupplier, label: agent.label, official: true, models: offered,
      ...(ownAccount?.models === undefined ? {} : { reportedModels: models }),
      ...(ownAccount?.isUnlisted === true && agent.suppliers.length > 0 ? { unlisted: true } : {}),
      status: 'ready', ...(login === 'signed-out' ? { problem: 'signed-out' } : {}),
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
      ...(agent.signIn === undefined ? {} : { signIn: signInLine(agent.signIn) }),
    })
  }
  const canDisable = new Set(models.filter(model => model.strengths.some(level => level.id === 'off')).map(model => model.id))
  for (const supplier of agent.suppliers) {
    const { id, label, models: offered, defaultModelId, command, isUnlisted } = supplier
    const found = findings.get(id) ?? {}
    const { personas } = found
    // env reads a command containing '=' as another assignment, even when the shell quotes it.
    const isNamed = command !== undefined && !command[0].includes('=')
    const line = agent.signIn && isNamed ? signInLine(agent.signIn, supplier) : undefined
    entries.push({
      id, label, official: false, ...standingOf(supplier, found), ...(isUnlisted ? { unlisted: true } : {}),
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
      ...(line === undefined ? {} : { signIn: line }),
    })
  }
  return entries.toSpliced(ownAccount?.position ?? 0, 0, ...own)
}

/** @param agent The agent described.
 * @param directory Directory asked about, absent for the user alone.
 * @returns What is known of each connection, the agent's own account among them, without starting a command.
 */
export async function supplierFindings(
  agent: PaseoAgent, directory: string | undefined,
): Promise<ReadonlyMap<SupplierId, SupplierFindings>> {
  const others = await Promise.all(agent.suppliers.map(async (supplier): Promise<[SupplierId, SupplierFindings]> => {
    const { id, places, fault } = supplier
    if (fault !== undefined) return [id, {}]
    const isKeyless = await supplier.environment() === undefined
    const personas = places === undefined ? undefined : await agent.personasIn?.(directory, id)
    return [id, { isKeyless, ...(personas === undefined ? {} : { personas }) }]
  }))
  const mayRunSignedOut = await agent.mayRunSignedOut?.(directory, officialSupplier) === true
  return new Map([[officialSupplier, mayRunSignedOut ? { mayRunSignedOut } : {}], ...others])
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

/** @param supplier A connection, or undefined for the agent's own account.
 * @returns It as the daemon has to know it, when it has a command of its own.
 */
function launcherOf(supplier: PaseoSupplier | undefined): Launcher | undefined {
  if (supplier?.command === undefined || supplier.places === undefined) return undefined
  const { id: supplierId, places, command } = supplier
  return { supplierId, places, command }
}

/** @param agent The agent described.
 * @returns Its connections with a command of their own.
 */
export function launchersOf({ suppliers }: Pick<PaseoAgent, 'suppliers'>): Launcher[] {
  return suppliers.flatMap(supplier => launcherOf(supplier) ?? [])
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
export async function keepStoreFor(
  guard: Guard<Client>, runtime: Pick<Runtime<Client>, 'keepStore'>, agent: Pick<PaseoAgent, 'place' | 'provider'>,
  supplier: PaseoSupplier | undefined,
): Promise<string> {
  const places = currentPlaces(agent, supplier)
  if (places !== undefined) {
    (await guard.run(() => runtime.keepStore(agent.provider, places, launcherOf(supplier)))).take()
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

/** Hands the connection's environment to the daemon's memory, before anything that may start the agent's process, and its
 * command where the daemon would start another one.
 * @param guard The request that needs it.
 * @param runtime The private daemon.
 * @param agent The agent started.
 * @param supplier Connection of the Session, or undefined for the agent's own account.
 * @param session Where the Session works, and its model as far as it is known.
 */
export async function supply(
  guard: Guard<Client>, runtime: Pick<Runtime<Client>, 'keepStore'>, agent: Pick<PaseoAgent, 'provider' | 'ownAccount' | 'place'>,
  supplier: PaseoSupplier | undefined,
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
  const { place, ownAccount } = agent
  const own = supplier === undefined ? await (ownAccount?.environment?.() ?? {}) : await supplier.environment(model ?? undefined)
  const shared = await (place?.environment() ?? {})
  if (!own || !shared) {
    throw new ProviderFailure('login-required', 'No key is stored for this connection')
  }
  const environment = { ...shared, ...place?.places, ...own }
  const supplierId = supplier?.id ?? officialSupplier
  // The daemon has the command of such a provider, and may have been told of an earlier one.
  const isStartedByDaemon = supplier?.command !== undefined && await keepStoreFor(guard, runtime, agent, supplier) === provider
  const command = isStartedByDaemon ? undefined : supplier?.command
  const input = { provider, supplierId, environment, ...(command === undefined ? {} : { command }) }
  ;(await guard.run(client => client.invokePluginRpc(supplierPlugin, supplyMethod, input))).take()
}
