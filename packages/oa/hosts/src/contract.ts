/**
 * Browser contract of the hosts service: types and constants only.
 * @module @openatelier/hosts/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostComputer, HostId } from './types.ts'

export type { HostComputer, HostId } from './types.ts'

/** The pictures a host can have: what kind of computer it is. */
export const HOST_ICONS = ['laptop', 'desktop', 'server', 'cloud', 'home'] as const
/** One of {@link HOST_ICONS}. */
export type HostIcon = typeof HOST_ICONS[number]

/** How a host the user adds is reached: its open port, this computer's `ssh`, or a relay both sides connect to. */
export type HostRoute =
  | { readonly kind: 'direct'; readonly host: string; readonly port: number; readonly isSecure: boolean }
  | { readonly kind: 'ssh'; readonly target: string }
  | { readonly kind: 'relay'; readonly relay: string; readonly publicKey: string }

/** How this window reaches a host: `local` runs with the desktop application, `page` served this web page. */
export type HostWay = { readonly kind: 'local' } | { readonly kind: 'page'; readonly address: string } | HostRoute

/** How the user of this device knows a host; the host itself is told nothing of it. */
export interface HostLook {
  readonly name: string
  readonly icon: HostIcon
  /** A name of the palette of `@openatelier/ui-brand`, which draws an unknown one in graphite. */
  readonly color: string
}

/** One row of the host list. */
export interface HostEntry extends HostLook {
  readonly id: HostId
  /** Whether this is the host the window is connected to. */
  readonly isLocal: boolean
  readonly way: HostWay
}

/** `ctx.hosts`. Provided only once the local host id is known, so `local` always has a value for its injectors. */
export interface HostsService {
  readonly local: HostId
  readonly list: HostObservable<readonly HostEntry[]>
  /** The kinds of route this window can connect over; a kind that is missing can be filled in but not connected. */
  readonly connectable: readonly HostRoute['kind'][]
  /** The names of the user's SSH configuration, to pick from; empty while nothing reads it. */
  readonly sshNames: HostObservable<readonly string[]>
  /**
   * Change how a host is known on this device.
   * @param hostId - the host.
   * @param change - what changes; a blank name changes nothing.
   */
  relabel(hostId: HostId, change: Partial<HostLook>): void
  /**
   * Ask a host about its computer.
   * @param hostId - the host.
   * @returns the facts; rejects with `OA_HOST_UNANSWERED` when it does not answer.
   */
  describe(hostId: HostId): Promise<HostComputer>
  /**
   * Ask a host for what helps to find a fault, and add how this window is connected to it.
   * @param hostId - the host.
   * @returns plain text without conversations, keys, addresses and names; rejects with `OA_HOST_UNANSWERED`.
   */
  diagnostics(hostId: HostId): Promise<string>
}

/** Service name of {@link HostsService}. */
export const HOSTS_SERVICE = 'hosts'

/**
 * How the window's link to a host is doing (G8, S16): `starting` until it first gets through, `reconnecting` after it
 * had been connected, and `failed` once it has not been connected for a while (the link keeps trying, and is
 * `connected` again as soon as it gets through). A browser that says it is offline is just not connected.
 */
export type HostLinkStatus =
  | {
    readonly state: 'connected'
    readonly since: number
    /** How long the host takes to answer, for one reached over a {@link HostRoute}. */
    readonly latencyMs?: number
  }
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
    /** Why, for a host reached over a {@link HostRoute}. */
    readonly reason?: HostLinkFailure
    /** When it was last connected. */
    readonly lastConnectedAt?: number
  }

/** Why a host reached over a {@link HostRoute} cannot be connected to. */
export type HostLinkFailure =
  | 'timeout' | 'refused' | 'not-found' | 'tls' | 'ssh-login' | 'ssh-fingerprint' | 'password' | 'version'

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
