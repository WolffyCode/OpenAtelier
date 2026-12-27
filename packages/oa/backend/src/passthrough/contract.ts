/** The functions behind the `adapt` rows of the interface table. */
import type { OwnedSubscription } from '@getpaseo/client'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { AdaptedCalls, SessionOutboundMessage, Watch } from '@openatelier/backend-contract'

/** A subscription of the official client's that is not read yet. */
export interface OpenedWatch<Snapshot, Update> {
  /**
   * Follows it until `release`.
   * @param observer - gets the state first and again after every reconnection, and each change in between.
   */
  subscribe(observer: {
    snapshot(value: Snapshot): void
    update(value: Update): void
    error(error: unknown): void
  }): void
  release(): void
}

type AdaptedCall<Call> = Call extends (...args: infer Args) => infer Answer
  ? Answer extends Watch<infer Snapshot, infer Update>
    ? (client: DaemonClient, ...args: Args) => OpenedWatch<Snapshot, Update>
    : (client: DaemonClient, ...args: Args) => Answer
  : never

/** One function for each `adapt` row. It keeps nothing between calls and reads or writes no file. */
export type Adapters = { readonly [Name in keyof AdaptedCalls]: AdaptedCall<AdaptedCalls[Name]> }

/** What every `watch` row's method gives. */
export type OfficialSubscription<Snapshot> = Pick<OwnedSubscription<Snapshot>, 'subscribe' | 'release'>
/** Every change that Paseo tells of. */
export type OfficialUpdate = SessionOutboundMessage
