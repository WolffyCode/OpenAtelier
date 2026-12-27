/** What the stream calls of the backend yield. */

/**
 * `snapshot` is the state as of now. Another one follows whenever a lost connection came back: whoever keeps a state of
 * its own then reads again what it missed.
 */
export type WatchItem<Snapshot, Update> =
  | { readonly kind: 'snapshot'; readonly value: Snapshot }
  | { readonly kind: 'update'; readonly value: Update }
