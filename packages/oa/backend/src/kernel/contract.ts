/** What the rest of the backend knows of the paseo service. `kernel/index.ts` implements it. */
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import type { KernelStatus } from '@openatelier/backend-contract'

/** The one connection that all windows and plugins share. */
export interface KernelConnection {
  /** Official client. It mends a dropped connection and its subscriptions itself, and is never closed by who uses it. */
  readonly client: DaemonClient
  /**
   * Aborts when this client is given up for good, as when the paseo service was started anew. Whoever follows a
   * subscription on it connects again. A drop that the client mends does not abort it.
   */
  readonly ended: AbortSignal
}

/** The process record of the running paseo service, without the addresses that lead to it. */
export type KernelProcess = Omit<DaemonInstance, 'listen' | 'ownerEndpoint'>

/** Runs the paseo service and holds the connection to it. */
export interface Kernel {
  /** The folder the paseo service keeps its own data in, keys included. */
  readonly home: string
  /** The latest status, as `observe` tells it. */
  readonly status: KernelStatus
  /** The current supervisor without either address. Available only while online. */
  readonly process: KernelProcess | undefined
  /**
   * @param signal - ends it.
   * @returns the status now, and then every change of it.
   */
  observe(signal: AbortSignal): AsyncIterable<KernelStatus>
  /**
   * Waits while the paseo service starts. While the client reconnects it is handed out all the same, and its calls then
   * fail or wait as Paseo has it.
   * @param signal - gives up waiting; the start goes on for the others.
   * @returns the shared connection. Rejects with `oa/kernel-offline` while the status is `offline`.
   */
  connect(signal: AbortSignal): Promise<KernelConnection>
  /**
   * Opens a connection of its own to the paseo service for bytes that nobody here reads: the official command line speaks
   * over it. Waits and rejects as `connect` does.
   * @param signal - gives up opening it. An open channel is ended by its holder.
   * @returns the raw channel and the process at its other end.
   */
  openChannel(signal: AbortSignal): Promise<{ readonly channel: Duplex; readonly process: KernelProcess }>
  /**
   * Stops the paseo service and starts it again; also the way out of `offline`. Calls made meanwhile share one restart.
   * @returns settles once it is online; rejects with `oa/kernel-offline` when it does not get there.
   */
  restart(): Promise<void>
}

/**
 * Starts or takes over the paseo service at once, without waiting for someone to need it. When the plugin goes, only the
 * connection ends: the paseo service and the agents in it go on, and the next backend takes them over. It stops with the
 * application alone.
 */
export type StartKernel<Config> = (ctx: Context, config: Config) => Kernel
