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

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The host list, provided by `@openatelier/hosts`. */
    hosts: HostsService
  }
}
