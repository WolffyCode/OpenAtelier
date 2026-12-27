/** Whether the backend reaches the paseo service, as `kernel.watch` tells it. */

/**
 * - `identity`: a paseo service runs in our folder that we did not start; it is left alone.
 * - `failed`: it did not start, or ended, several times in a row.
 * - `stopped`: the application ends it.
 */
export type KernelOfflineReason = 'identity' | 'failed' | 'stopped'

/** `reconnecting` mends itself. `offline` stays until `kernel.restart` or the next start of the application. */
export type KernelStatus =
  | { readonly state: 'starting' }
  | { readonly state: 'online'; readonly version: string }
  | { readonly state: 'reconnecting'; readonly version: string }
  | {
    readonly state: 'offline'
    readonly reason: KernelOfflineReason
    /** The last lines of the paseo service's log, oldest first. */
    readonly logTail: readonly string[]
  }
