/**
 * The rows of the interface table. A row names a method of Paseo's client and nothing else, so a call has no place to
 * keep, change or refuse anything. `adapt` is the only kind with a function of its own.
 */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'

/** Every public method of Paseo's client. */
export type PaseoMethod = {
  [Name in keyof DaemonClient]: DaemonClient[Name] extends (...args: never[]) => unknown ? Name : never
}[keyof DaemonClient]

/** The points where backend plugins may add something, in the order they run. */
export type HookPoint = 'beforeCreate' | 'beforeSend'

/**
 * The only reasons for a function of our own:
 * - `carrier`: the value does not pass between processes as JSON, such as bytes.
 * - `secret`: the result may hold a key.
 * - `lifecycle`: it would start or stop the paseo service.
 * - `name`: it would take the user to the official Paseo.
 * - `two-step`: one change takes two calls.
 */
export type AdaptReason = 'carrier' | 'secret' | 'lifecycle' | 'name' | 'two-step'

/** One request and its answer, both as they are. */
export interface PassRow {
  readonly kind: 'pass'
  readonly method: PaseoMethod
  readonly hooks?: readonly HookPoint[]
}

/** One subscription, every item as it is. */
export interface WatchRow {
  readonly kind: 'watch'
  readonly method: PaseoMethod
}

/** Handled by the function of the same name in the backend. */
export interface AdaptRow {
  readonly kind: 'adapt'
  /** The methods the function calls. */
  readonly methods: readonly PaseoMethod[]
  readonly reasons: readonly [AdaptReason, ...AdaptReason[]]
  /** Whether it answers with a stream. */
  readonly isStream?: true
}

/** One entry of the interface table, whose key is our name for it, such as `chat.send`. */
export type BackendRow = PassRow | WatchRow | AdaptRow
