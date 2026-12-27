/** The functions behind the `adapt` rows of the interface table. */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { JsonValue, WatchItem } from '@openatelier/backend-contract'

/** Answers one call. It keeps nothing between calls and reads or writes no file. */
export type AdaptCall<Args extends readonly JsonValue[], Result> = (client: DaemonClient, ...args: Args) => Promise<Result>

/** Answers one subscription until the signal aborts. */
export type AdaptWatch<Args extends readonly JsonValue[], Snapshot, Update> = (
  client: DaemonClient, signal: AbortSignal, ...args: Args
) => AsyncIterable<WatchItem<Snapshot, Update>>
