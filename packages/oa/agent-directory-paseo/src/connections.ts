/**
 * The connections of one agent as the user configures them, read anew whenever the configuration changes. One that cannot
 * be used as it is written stands with its fault, and the others go on.
 * @module @openatelier/agent-directory-paseo/connections
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type CredentialRef, credentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'
import type { ModelEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type { AgentPlace, OwnAccount, PaseoAgent, PaseoSupplier } from './agent.ts'
import { officialSupplier } from './suppliers.ts'

/** A thinking level of a model. */
export interface ConnectionStrength {
  /** Identifier the agent takes for the level, such as `low`. */
  id: string
  /** Name shown for the level. */
  label: string
}

/** A model a connection offers. */
export interface ConnectionModel {
  /** Identifier the endpoint takes. */
  id: string
  /** Name shown for the model. */
  label: string
  /** One line about the model. */
  description?: string
  /** Thinking levels the endpoint takes for it, from the least to the most. */
  strengths?: ConnectionStrength[]
  /** The level a new Session starts with, one of `strengths`. The agent's own default when absent. */
  defaultStrength?: string
  /** Tokens a conversation on it may hold. The agent's own number when absent. */
  contextWindow?: number
}

/** Reads a stored key. The Host's credential service satisfies it. */
export interface KeyStore {
  resolve(ref: CredentialRef): Promise<{ readonly value: string } | undefined>
}

/** A variable an agent starts with: either `value` or `credential`. */
export interface ConnectionVariable {
  /** Its name. */
  name: string
  /** Its value, for one that is no secret. */
  value?: string
  /** Name of the value in the credential store, for one that is secret. */
  credential?: string
}

/** What an agent is given of the user's own besides its models. */
export interface ConnectionExtras {
  /** Variables its process starts with. */
  environment?: ConnectionVariable[]
  /** What goes into the agent's own settings for a Session on it, as the agent's settings file has it. It holds no key. */
  settings?: string
}

/** What the user says of the agent on this computer, for every connection of it. */
export interface PlaceConfig {
  /** Path of its command, absolute or from `~/`. The daemon looks for it when absent. */
  command?: string
  /** Its configuration directory, absolute or from `~/`, for an agent that can have another one. */
  directory?: string
  /** Variables every process of it starts with, such as a proxy. A connection's own come before them. */
  environment?: ConnectionVariable[]
}

/** What every connection has, whatever it runs on. */
export interface ConnectionConfig extends ConnectionExtras {
  /** Stays the same for as long as Sessions use the connection, and is no other connection's, also of another agent. */
  id: string
  /** Name shown to the user. */
  label: string
  /** The user's own words about it, shown only in the settings. */
  note?: string
  /** Whether new conversations are offered it. Defaults to true. */
  enabled?: boolean
  /** Models offered, the default one first. */
  models: ConnectionModel[]
}

/** A model of the agent's own account. */
export interface OwnModelConfig {
  /** Identifier the agent takes. */
  id: string
  /** The name shown, for a model the agent does not report. */
  label?: string
  /** The levels offered; all of its own when absent. */
  strengths?: string[]
  /** The level a new Session starts with. The agent's own default when absent. */
  defaultStrength?: string
}

/** How the agent's own account is offered. */
export interface OwnAccountConfig extends ConnectionExtras {
  /** Whether new conversations are offered it besides the other connections. Defaults to false. */
  enabled?: boolean
  /** Its place among the connections. Defaults to 0. */
  position?: number
  /** The models offered, the default one first; all the agent reports when absent. */
  models?: OwnModelConfig[]
}

const Strength = z.object({ id: z.string().required(), label: z.string().required() })
/** The schema of a {@link ConnectionModel}. */
export const ConnectionModel: z<ConnectionModel> = z.object({
  id: z.string().required(), label: z.string().required(), description: z.string(), strengths: z.array(Strength),
  defaultStrength: z.string(), contextWindow: z.natural().min(1),
})
const Variables = z.array(z.object({ name: z.string().required(), value: z.string(), credential: z.string() }))
const extraFields = { environment: Variables, settings: z.string() }
/** The schema of a {@link PlaceConfig}. */
export const PlaceSchema = z.object({ command: z.string(), directory: z.string(), environment: Variables })
/** The schema fields of a {@link ConnectionConfig}. */
export const connectionFields = {
  id: z.string().required(), label: z.string().required(), note: z.string(), enabled: z.boolean(),
  models: z.array(ConnectionModel).required(), ...extraFields,
}
/** The schema of an {@link OwnAccountConfig}. */
export const OwnAccountSchema = z.object({
  enabled: z.boolean(), position: z.natural(), ...extraFields,
  models: z.union([
    z.array(z.object({ id: z.string().required(), label: z.string(), strengths: z.array(z.string()), defaultStrength: z.string() })),
    z.const(undefined),
  ]),
})

/** Tell what is wrong with a connection.
 * @param message What is wrong with it.
 * @returns The failure that sets it aside.
 */
export function misconfigured(message: string): TypeError {
  return /* plain-error: Caught here and told as the connection's fault. */ new TypeError(message)
}

const loopbackHosts: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Tell whether an address needs no way out.
 * @param address A valid address.
 * @returns Whether it is on this machine.
 */
export function isOnThisMachine(address: string): boolean {
  return loopbackHosts.has(new URL(address).hostname)
}

/** Read a path the way a user writes it.
 * @param path The path.
 * @returns It with `~/` as this computer's home directory.
 */
export function expandedPath(path: string): string {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

/** Read what the user gave an agent to start with.
 * @param variables Variables as the user configured them.
 * @param keys Where the secret ones are stored.
 * @returns Them with their values, or undefined while a secret one is missing.
 */
export async function variablesOf(variables: readonly ConnectionVariable[], keys: KeyStore): Promise<Record<string, string> | undefined> {
  const found: Record<string, string> = {}
  for (const { name, value, credential } of variables) {
    const given = credential === undefined ? value : (await keys.resolve(credentialRef(credential)))?.value
    if (given === undefined) return undefined
    found[name] = given
  }
  return found
}

/** @param config How the user wants the agent's own account offered.
 * @param keys Where its secret variables are stored.
 * @returns It as the adapter takes it.
 */
export function ownAccountOf({ enabled = false, position = 0, models, environment = [] }: OwnAccountConfig, keys: KeyStore): OwnAccount {
  return {
    position, isUnlisted: !enabled, environment: () => variablesOf(environment, keys),
    ...(models === undefined ? {} : {
      models: models.map(({ id, label, strengths, defaultStrength }) => ({
        id, ...(label === undefined ? {} : { label }), ...(strengths === undefined ? {} : { strengthIds: strengths }),
        ...(defaultStrength === undefined ? {} : { defaultStrengthId: defaultStrength }),
      })),
    }),
  }
}

/** @param config A connection.
 * @returns Its models as the interface shows them.
 */
function modelsOf({ id, models }: ConnectionConfig): ModelEntry[] {
  return models.map(({ id: modelId, label, description = '', strengths = [], defaultStrength, contextWindow }) => {
    if (defaultStrength !== undefined && !strengths.some(level => level.id === defaultStrength)) {
      throw misconfigured(`Connection ${id} has no level ${defaultStrength} for its model ${modelId}`)
    }
    return {
      id: modelId, label, description, strengths: strengths.map(level => ({ ...level, description: '' })),
      ...(defaultStrength === undefined ? {} : { defaultStrengthId: defaultStrength }),
      ...(contextWindow === undefined ? {} : { contextWindow }),
    }
  })
}

/** How a connection is started: what sets it apart from the others of its agent. */
export type ConnectionWay = Pick<PaseoSupplier, 'environment' | 'command' | 'check' | 'commandsIn' | 'places' | 'refusalIn' | 'signIn'>

interface Known<Config> {
  readonly written: string
  readonly config: Config | undefined
  readonly supplier: PaseoSupplier
}

/** The connections of one agent, following its configuration. */
export class Connections<Config extends ConnectionConfig> {
  private readonly known = new Map<string, Known<Config>>()
  private read: { readonly from: readonly unknown[]; readonly all: readonly Known<Config>[] } | undefined

  /** @param source The connections as they are written now; the same list for as long as they stay the same.
   * @param parse Checks one, throwing when it is not of the right form.
   * @param wayOf Tells how one is started, throwing when it cannot be.
   * @param follow Tells when how they are started changed although nothing written did. It returns what stops that.
   */
  constructor(
    private readonly source: () => readonly unknown[],
    private readonly parse: (written: unknown) => Config,
    private readonly wayOf: (config: Config) => ConnectionWay,
    readonly follow: (changed: () => void) => () => void = () => () => {},
  ) {}

  /** The connections as the daemon takes them. One that did not change is the same object as before. */
  get suppliers(): readonly PaseoSupplier[] {
    return this.all().map(({ supplier }) => supplier)
  }

  /** Look up what a connection was written as.
   * @param id A connection.
   * @returns It as it is written, or undefined when it is not there or cannot be used.
   */
  configOf(id: string | undefined): Config | undefined {
    return this.all().find(({ supplier, config }) => config !== undefined && supplier.id === id)?.config
  }

  /** The connections that can be used, as they are written. */
  get configs(): readonly Config[] {
    return this.all().flatMap(({ config }) => (config === undefined ? [] : [config]))
  }

  private all(): readonly Known<Config>[] {
    const from = this.source()
    if (this.read?.from === from) {
      return this.read.all
    }
    const ids = new Set<string>([officialSupplier])
    const all = from.map((entry, index) => this.one(entry, index, ids))
    for (const id of this.known.keys()) {
      if (!ids.has(id)) this.known.delete(id)
    }
    this.read = { from, all }
    return all
  }

  private one(entry: unknown, index: number, ids: Set<string>): Known<Config> {
    const named = entry as { readonly id?: unknown; readonly label?: unknown } | null | undefined
    const ownId = typeof named?.id === 'string' ? named.id : ''
    const isNamed = ownId !== '' && !ids.has(ownId)
    // One without a name of its own still has a place in the list, where the user can put it right or remove it.
    const id = isNamed ? ownId : `unnamed-${String(index + 1)}`
    ids.add(id)
    const written = JSON.stringify([entry])
    const before = this.known.get(id)
    if (before?.written === written) {
      return before
    }
    const now = this.made(entry, id, isNamed, written)
    this.known.set(id, now)
    return now
  }

  private made(entry: unknown, id: string, isNamed: boolean, written: string): Known<Config> {
    const supplierId = brandString<SupplierId>(id)
    try {
      if (!isNamed) throw misconfigured(`Connection ${id} needs an id of its own`)
      const config = this.parse(entry)
      if (config.models.length === 0) throw misconfigured(`Connection ${id} needs a model`)
      const models = modelsOf(config)
      return {
        written, config, supplier: {
          id: supplierId, label: config.label, models, ...(models[0] ? { defaultModelId: models[0].id } : {}),
          ...(config.enabled === false ? { isUnlisted: true } : {}), ...this.wayOf(config),
        },
      }
    } catch (error) {
      const label = (entry as { readonly label?: unknown } | null | undefined)?.label
      const fault = error instanceof Error ? error.message : String(error)
      process.emitWarning(`A connection is set aside: ${fault}`)
      return {
        written, config: undefined,
        supplier: { id: supplierId, label: typeof label === 'string' ? label : id, models: [], fault, environment: () => Promise.resolve(undefined) },
      }
    }
  }
}

/** The fields every agent's configuration has for its connections. A change of them applies at once. */
export interface ConnectionsConfig<Config extends ConnectionConfig> {
  /** The connections besides the user's own account. One that cannot be used as it is written is set aside. */
  suppliers: Volatile<Config[]>
  /** How the user's own account is offered. */
  official: Volatile<OwnAccountConfig>
  /**
   * The connection every new Session starts on: the id of one of `suppliers`, or `official` for the user's own account.
   * Without it a new Session starts on the one used last.
   */
  defaultSupplier: Volatile<string | undefined>
  /** What the user says of the agent on this computer. */
  place: Volatile<PlaceConfig>
}

/** What the user configures of an agent, read anew each time. */
export interface Configured<Config extends ConnectionConfig> {
  /** The connections besides the user's own account. */
  readonly connections: Connections<Config>
  /** What goes into the agent's own settings for a Session on the user's own account. */
  readonly ownSettings: string | undefined
  /** The variables a Session on a connection, or on the user's own account, gets whose values are secrets. */
  secretNames(supplierId: SupplierId): readonly string[]
  /** All the variables such a Session gets from the user. */
  variableNames(supplierId: SupplierId): readonly string[]
  /** What the adapter reads of them. */
  readonly offered: Pick<PaseoAgent, 'suppliers' | 'ownAccount' | 'defaultSupplierId' | 'place'> & Required<Pick<PaseoAgent, 'followSuppliers'>>
}

/** Read what the user configures of an agent, as it is at each time.
 * @param ctx The agent's plugin context, which tells when its configuration or a stored key changes.
 * @param config The agent's configuration.
 * @param connections Its connections.
 * @param keys Where secret variables are stored.
 * @param placedIn Tells how the agent is given another configuration directory, for one that can have it.
 * @returns What the user configures, for as long as the plugin runs.
 */
export function configured<Config extends ConnectionConfig>(
  ctx: Pick<Context, 'on'>, config: Omit<ConnectionsConfig<Config>, 'suppliers'>, connections: Connections<Config>, keys: KeyStore,
  placedIn: (directory: string) => Pick<AgentPlace, 'places'> = () => ({}),
): Configured<Config> {
  const official = (): OwnAccountConfig => config.official.get() as OwnAccountConfig
  const place = (): AgentPlace => {
    const { command, directory, environment = [] } = config.place.get() as PlaceConfig
    return {
      ...(command === undefined ? {} : { command: expandedPath(command) }), environment: () => variablesOf(environment, keys),
      ...(directory === undefined ? {} : placedIn(expandedPath(directory))),
    }
  }
  const variablesFor = (supplierId: SupplierId): readonly ConnectionVariable[] => {
    const { environment: shared = [] } = config.place.get() as PlaceConfig
    const { environment: own = [] } = supplierId === officialSupplier ? official() : connections.configOf(supplierId) ?? {}
    return [...shared, ...own]
  }
  return {
    connections,
    get ownSettings() { return official().settings },
    secretNames: supplierId => variablesFor(supplierId).flatMap(({ name, credential }) => credential === undefined ? [] : [name]),
    variableNames: supplierId => variablesFor(supplierId).map(({ name }) => name),
    offered: {
      get suppliers() { return connections.suppliers },
      get ownAccount() { return ownAccountOf(official(), keys) },
      get place() { return place() },
      get defaultSupplierId() {
        const id = config.defaultSupplier.get()
        return id === undefined ? undefined : brandString<SupplierId>(id)
      },
      followSuppliers: (changed) => {
        const stops = [ctx.on('loader/volatile-update', changed), ctx.on('credentials/reference-updated', changed), connections.follow(changed)]
        return () => { stops.forEach((stop) => { stop() }) }
      },
    },
  }
}
