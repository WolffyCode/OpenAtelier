/** What a failed call rejects with. Paseo's errors arrive as they are; the backend adds the few below. */
import type { AgentProviderSwitchError, DaemonRpcError } from '@getpaseo/client/internal/daemon-client'
import type { DaemonConnectionError } from '@getpaseo/client/internal/daemon-client-core'
import type { PluginId } from './ids.ts'

/**
 * - `oa/kernel-offline`: the paseo service is not connected.
 * - `oa/host-unknown`: no computer has this host id.
 * - `oa/hook-failed`: a plugin failed before a conversation was created, and nothing was created.
 * - `oa/field-locked`: the setting belongs to another call or to the backend.
 * - `oa/file-private`: the file is the paseo service's own.
 * - `oa/window-needed`: only a window can do it and none is open.
 */
export type BackendErrorCode =
  | 'oa/kernel-offline' | 'oa/host-unknown' | 'oa/hook-failed' | 'oa/field-locked' | 'oa/file-private' | 'oa/window-needed'

/** A connection lost under a waiting call. With `outcome: 'unknown'` the request may have arrived. */
export type ConnectionErrorCode = DaemonConnectionError['code']

/**
 * The error of a failed call, rebuilt in the caller's process. It carries every field of the original that JSON can hold,
 * so `instanceof` tells nothing and the fields do. Besides those named here it may have others.
 */
export interface BackendError extends Error {
  /** One of the codes above, or any code of Paseo's. */
  readonly code?: BackendErrorCode | ConnectionErrorCode | (string & {})
  /** Paseo's text for the user, where it has one. */
  readonly userMessage?: DaemonRpcError['userMessage']
  readonly requestType?: string
  readonly outcome?: NonNullable<DaemonConnectionError['outcome']>
  /** Set when a switch of the provider failed after the conversation had moved already. */
  readonly agent?: NonNullable<AgentProviderSwitchError['agent']>
  /** The plugin that failed, with `oa/hook-failed`. Pass it in `skipHooks` to go on without it. */
  readonly pluginId?: PluginId
}
