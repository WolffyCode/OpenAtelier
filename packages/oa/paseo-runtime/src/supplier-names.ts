/** Names shared by the plugin inside the private daemon and the Host that hands it environments. */
import { createHash } from 'node:crypto'
import type { ProviderModel } from './policy.ts'

/** The plugin's id in the daemon. */
export const supplierPlugin = 'openatelier-suppliers'
/**
 * Takes a connection's `{ provider, supplierId, environment, command }` and keeps it in memory for that agent. `command` is
 * started in place of the agent's.
 */
export const supplyMethod = 'supply'
/**
 * Takes `{ base, connections }`, every connection of one agent there is now with what a start on it takes, and keeps it in
 * memory in place of what it was told before. A Session the daemon starts by itself, such as one an agent opened with Paseo's
 * own tools, goes by it.
 */
export const connectMethod = 'connect'
/**
 * Takes what one Session's agent starts with, `{ sessionId, requestId, holdId, forMs, arguments, mcpServers, instructions }`,
 * and keeps it in memory for one request of the Host.
 */
export const prepareMethod = 'prepare'
/** Answers `holdMethod` where a Session the daemon is about to start cannot be. */
export const refuseMethod = 'refuse'
/** Takes `{ sessionId, requestId }` and forgets what was handed over for that request, once it is over. */
export const releaseMethod = 'release'
/** Takes `{ sessionId, requestId, forMs }`: the request still runs, so what it handed over holds that much longer. */
export const renewMethod = 'renew'
/**
 * A subscription `{ holdId }` of one connection of the Host. What it handed over is forgotten when it ends. Its events
 * `{ agentId }` ask for what a Session brings that the daemon is about to start by itself.
 */
export const holdMethod = 'hold'
/** Agent metadata that names the connection a Session was created with. Absent for the agent's own account. */
export const supplierMetadataKey = 'oa.supplierId'
/**
 * Begins the agent metadata that names the connection a Session has moved to, `{ suppliers, places, earlier }`, by the daemon's
 * provider it runs on there; the last of `suppliers` is the present one. It goes before the one the Session was created with.
 * It is written before the move, which it does not touch: the provider the Session is still on has an entry of its own, or none.
 */
export const movedMetadataPrefix = 'oa.connection.'
/** Agent metadata that ties a daemon agent to its Session id: reserved by the directory, or given to one the daemon creates itself. */
export const sessionMetadataKey = 'oa.sessionId'
/** Agent metadata that names what the Session brings to its agent. Absent when it brings nothing. */
export const launchMetadataKey = 'oa.launch'
/** Agent metadata with the variables that say where the connection it was created on keeps Sessions. Absent for the agent's usual place. */
export const placesMetadataKey = 'oa.places'
/** Agent metadata with the model an agent was created on by the daemon itself, as the hook that opens it is not told. */
export const modelMetadataKey = 'oa.model'

/** Variables, none of them secret, that say where an agent keeps the Sessions of a connection. */
export type Places = Readonly<Record<string, string>>

/** A connection as the daemon has to know it: a provider of its own, which Paseo's own tools list and start agents on. */
export interface OwnProvider {
  /** Where its Sessions are kept, empty for the usual place of the agent. */
  readonly places: Places
  /** The connection, where the place alone does not tell it from the others. */
  readonly supplierId?: string
  /** Its name, by which an agent is asked for it. */
  readonly label: string
  readonly description: string
  /** The models it offers; its command is asked for them when absent. */
  readonly models?: readonly ProviderModel[]
  /** The command, with the arguments that go before the agent's own; the agent's when absent. */
  readonly command?: readonly string[]
}

/** Digits of the hash in a store's name. */
const storeDigits = 12

/** The daemon only hands a conversation over between two of its providers, and archives a Session where its provider keeps it.
 * It also knows one command and one list of models for each. So every place Sessions are kept in is a provider of its own
 * there, and so is every connection that shares its place with others.
 * @param base The daemon's provider the agent runs on.
 * @param places Where its Sessions are kept; undefined for its usual place.
 * @param supplierId The connection, where the place alone does not tell it from the others.
 * @returns The daemon's name for the provider that keeps them there. It tells nothing of the place or the connection.
 */
export function storeProvider(base: string, places: Places | undefined, supplierId?: string): string {
  if (places === undefined) return base
  const inOrder = Object.entries(places).toSorted(([left], [right]) => left.localeCompare(right))
  const named = JSON.stringify(supplierId === undefined ? inOrder : [inOrder, supplierId])
  return `${base}-${createHash('sha256').update(named).digest('hex').slice(0, storeDigits)}`
}

/** Tell the providers `storeProvider` names for an agent from all others.
 * @param base The daemon's provider an agent runs on.
 * @param provider A provider of the daemon.
 * @returns Whether it is that one, or keeps Sessions of the agent in another place.
 */
export function isProviderOf(base: string, provider: string): boolean {
  if (provider === base) return true
  const digits = provider.startsWith(`${base}-`) ? provider.slice(base.length + 1) : ''
  return digits.length === storeDigits && /^[0-9a-f]+$/u.test(digits)
}
