/** What passes between a window and the backend. Everything is plain JSON, so nothing here knows a field of Paseo's. */
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/**
 * `snapshot` is the state as of now. Another one follows whenever a lost connection came back: whoever keeps a state of
 * its own then reads again what it missed.
 */
export type WatchItem<Snapshot, Update> =
  | { readonly kind: 'snapshot'; readonly value: Snapshot }
  | { readonly kind: 'update'; readonly value: Update }

/** One argument. JSON has no `undefined`, and Paseo tells an argument left out from `null`. */
export interface WireArgument {
  readonly value?: JsonValue
}

/** Every field of an error that JSON can hold. */
export type WireFailure = Readonly<Record<string, JsonValue>>

/** The answer to a call. A call that gives nothing back has no value. */
export type WireAnswer =
  | { readonly ok: true; readonly value?: JsonValue }
  | { readonly ok: false; readonly failure: WireFailure }

/** One item of a subscription. Nothing follows a failure. */
export type WireItem = WatchItem<JsonValue, JsonValue> | { readonly kind: 'failed'; readonly failure: WireFailure }
