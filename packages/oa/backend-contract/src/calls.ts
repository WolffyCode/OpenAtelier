/** What a caller sees: every call with the parameters and results of the official client. */
import type { OwnedSubscription } from '@getpaseo/client'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { CapabilityEntry } from './capability.ts'
import type { HostId, PluginId } from './ids.ts'
import type { KernelStatus } from './kernel-status.ts'
import type {
  AgentQueueListResult, FileUploadResult, MutableDaemonConfig, MutableDaemonConfigPatch, ProviderOverride,
  SessionEventSubscription, SessionOutboundMessage,
} from './paseo.ts'
import type { backendRows } from './rows.ts'
import type { PaseoMethod } from './table.ts'
import type { WatchItem } from './wire.ts'

/**
 * A subscription that runs from the call on. Read it once. Reading rejects when the subscription is lost for good, with
 * `DAEMON_CONNECTION_LOST` or `oa/kernel-offline`; call again to go on.
 */
export interface Watch<Snapshot, Update> extends AsyncIterable<WatchItem<Snapshot, Update>> {
  /** Ends it. Reading then finishes. */
  dispose(): void
}

/** Functions and signals do not pass between processes. */
type LocalField = 'signal' | 'onEvent'
type Crossing<Value> = Value extends object
  ? Extract<keyof Value, LocalField> extends never ? Value : Omit<Value, LocalField>
  : Value
type CrossingAll<Args extends readonly unknown[]> = { [Index in keyof Args]: Crossing<Args[Index]> }

/** Of an overloaded method TypeScript infers the last signature. These two say what we want in their first. */
type FirstOfThree<Method> = Method extends {
  (...args: infer Args): infer Result
  (...args: never[]): unknown
  (...args: never[]): unknown
} ? (...args: Args) => Result : never
interface PreferredSignatures {
  listCommands: FirstOfThree<DaemonClient['listCommands']>
  fetchAgent: FirstOfThree<DaemonClient['fetchAgent']>
}
type Signature<Method extends PaseoMethod> = Method extends keyof PreferredSignatures
  ? PreferredSignatures[Method]
  : DaemonClient[Method]

type Carried<Method> = Method extends (...args: infer Args) => infer Result
  ? (...args: CrossingAll<Args>) => Result extends OwnedSubscription<infer Snapshot>
    ? Watch<Snapshot & { readonly subscriptionId: string }, SessionOutboundMessage>
    : Result
  : never

/** The calls whose rows say `adapt`. */
export interface AdaptedCalls {
  'chat.upload': (file: { readonly fileName: string; readonly mimeType: string; readonly base64: string }) => Promise<FileUploadResult>
  /** Every item is the whole queue. */
  'queue.watch': (agentId: string) => Watch<AgentQueueListResult, AgentQueueListResult>
  /** A lost connection leaves a gap that nothing fills: read again what the events are about after every `snapshot`. */
  'events.watch': (
    events: SessionEventSubscription[], options?: { readonly notifications?: boolean },
  ) => Watch<{ readonly subscriptionId: string }, SessionOutboundMessage>
  /** Makes `provider` the whole entry. The new configuration comes back, masked. */
  'providers.save': (id: string, provider: ProviderOverride) => Promise<MutableDaemonConfig>
  'providers.remove': (id: string) => Promise<MutableDaemonConfig>
  'config.get': () => Promise<MutableDaemonConfig>
  /** Refuses the fields that belong to other calls or to the backend: providers, plugins and the address it listens on. */
  'config.patch': (change: MutableDaemonConfigPatch) => Promise<MutableDaemonConfig>
  /** In the folder of the paseo service itself, only what holds the user's own content can be read. */
  'files.read': (cwd: string, path: string) => Promise<{ readonly mime: string; readonly size: number; readonly base64: string }>
}

/** What `oa` asks a window to open. */
export type WindowTarget =
  | { readonly kind: 'folder'; readonly path: string }
  | { readonly kind: 'conversation'; readonly agentId: string }

/** The calls that Paseo has no method for. */
export interface OwnCalls {
  'kernel.watch': () => Watch<KernelStatus, KernelStatus>
  /** Settles once the paseo service is back. */
  'kernel.restart': () => Promise<void>
  /**
   * The command that goes on with a conversation in a terminal. It holds the provider's key: ask for it when the user copies
   * it, put it on the clipboard and nowhere else.
   */
  'chat.resumeCommand': (agentId: string) => Promise<{ readonly command: string }>
  /** Each update is something to open. Of all windows that watch, the one that called last gets it. */
  'windows.watch': () => Watch<null, WindowTarget>
  'oa.list': () => Promise<readonly CapabilityEntry[]>
}

type Rows = typeof backendRows
type RowCalls = {
  [Name in keyof Rows]: Name extends keyof AdaptedCalls
    ? AdaptedCalls[Name]
    : Rows[Name] extends { readonly method: infer Method extends PaseoMethod } ? Carried<Signature<Method>> : never
}

/** Every call by its full name, such as `chat.send`. */
export type BackendCalls = RowCalls & OwnCalls
/** The full name of a call. */
export type CallName = keyof BackendCalls
/** The calls that answer once. */
export type RequestName = {
  [Name in CallName]: ReturnType<BackendCalls[Name]> extends Promise<unknown> ? Name : never
}[CallName]
/** The calls that answer with a stream. */
export type WatchName = Exclude<CallName, RequestName>

type Group = CallName extends infer Name ? Name extends `${infer Prefix}.${string}` ? Prefix : never : never
type GroupedCalls = {
  readonly [Prefix in Group]: {
    readonly [Name in CallName as Name extends `${Prefix}.${infer Short}` ? Short : never]: BackendCalls[Name]
  }
}

/** One computer's backend: `chat.send` is `host.chat.send(...)`. */
export interface HostBackend extends GroupedCalls {
  /**
   * @param plugins - plugins to go without, after `oa/hook-failed` named them.
   * @returns the same calls, made without what these plugins add.
   */
  withoutHooks(plugins: readonly PluginId[]): HostBackend
}

/** `ctx.oaBackend`, in the interface and in the backend. */
export interface Backend {
  /**
   * @param hostId - which computer.
   * @returns its calls. For an id that nobody has, each of them fails with `oa/host-unknown`.
   */
  host(hostId: HostId): HostBackend
}
