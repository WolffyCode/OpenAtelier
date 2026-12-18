/**
 * Browser contract of the hosts service: types and constants only.
 * @module @openatelier/hosts/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostEntry, HostId } from './types.ts'

export type { HostEntry, HostId } from './types.ts'

/** `ctx.hosts`. Provided only once the local host id is known, so `local` always has a value for its injectors. */
export interface HostsService {
  readonly local: HostId
  readonly list: HostObservable<readonly HostEntry[]>
}

/** Service name of {@link HostsService}. */
export const HOSTS_SERVICE = 'hosts'

/**
 * How the window's link to a host is doing (G8, S16): `starting` until it first gets through, `reconnecting` after it
 * had been connected, and `failed` once it has not been connected for a while (the link keeps trying, and is
 * `connected` again as soon as it gets through). A browser that says it is offline is just not connected.
 */
export type HostLinkStatus =
  | { readonly state: 'connected'; readonly since: number }
  | {
    readonly state: 'starting' | 'reconnecting'
    readonly since: number
    /** The automatic attempt waited on (1, 2, …); undefined while the first try runs. */
    readonly attempt?: number
    /**
     * When that attempt starts (`Date.now()` time): the delay grows 1, 2, 4, 8, 16, 30 seconds and stays at 30 (S16 三),
     * each drawn between half that and that.
     */
    readonly nextAt?: number
  }
  | {
    readonly state: 'failed'
    readonly since: number
    /** Failed before it was ever connected: the waiting page turns into the failed page, rather than a notice. */
    readonly atStart: boolean
  }

/**
 * A start that has not got through this long counts as failed: the waiting page turns into the failed page. The boot
 * screen, which waits before any plugin runs, counts the same.
 */
export const FAILED_AT_START_MS = 60_000

/** A dropped link that has not come back this long counts as failed: the notice becomes one that needs the user. */
export const FAILED_AFTER_DROP_MS = 120_000

/** A link state; `since` is when it began (`Date.now()` time). */
export type HostLinkState = HostLinkStatus['state']

/** The window's link to one host: its status, and a retry now. */
export interface HostLink {
  readonly status: HostObservable<HostLinkStatus>
  /** Try to connect now instead of waiting for the next retry; a `failed` link starts counting again. */
  reconnect(): void
  /** Restart the application with its backend (S16 四 「重启后台」); only the desktop application has it. */
  readonly restart?: (() => void) | undefined
}

/**
 * `ctx.hostStatus`: provided as soon as the window starts, before the local host's id is read, so the startup screen
 * and the lost-connection notice have a status from the first moment. Links are per host for more hosts later.
 */
export interface HostStatusService {
  /** The link to the host this window runs on. */
  readonly local: HostLink
  /**
   * The link to a host.
   * @param hostId - the host.
   * @returns its link; undefined for a host this window has no link to (and for the local host until its id is read).
   */
  of(hostId: HostId): HostLink | undefined
}

/** Service name of {@link HostStatusService}. */
export const HOST_STATUS_SERVICE = 'hostStatus'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The host list, provided by `@openatelier/hosts`. */
    hosts: HostsService
    /** The window's links to hosts, provided by `@openatelier/hosts` from the start. */
    hostStatus: HostStatusService
  }
}
