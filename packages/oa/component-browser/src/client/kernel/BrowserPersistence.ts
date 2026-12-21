/** The browser-local navigation record a tab keeps, independent from live frame state. */
import type { BrowserTarget } from './url.ts'

/** One retained address. */
export type BrowserHistoryEntry = BrowserTarget

/** Observability recorded for a controlled navigation. */
export type BrowserNavigationStatus =
  | { readonly status: 'empty' }
  | { readonly status: 'loading'; readonly revision: number }
  | { readonly status: 'known'; readonly revision: number }
  | { readonly status: 'unknown'; readonly revision: number }

/**
 * Serializable record; the tab keeps the addresses it can come back to. The canvas keeps a record as JSON, where a
 * key with no value does not exist: what a tab has not asked for is left out, never written as `undefined`.
 */
export interface BrowserTabState {
  readonly entries: readonly BrowserHistoryEntry[]
  readonly index: number
  /** The last request made of the page; absent while the tab has asked nothing. */
  readonly request?: { readonly revision: number; readonly target: BrowserTarget }
  readonly navigation: BrowserNavigationStatus
}

/**
 * Read the selected address from a saved navigation record.
 * @param state - saved navigation.
 * @returns its last selected address, if any.
 */
export function currentBrowserTarget(state: BrowserTabState | undefined): BrowserTarget | undefined {
  return state === undefined || state.index < 0 ? undefined : state.entries[state.index]
}

/**
 * Checkpoint an observed address without serializing native history.
 * @param target - current address.
 * @param revision - navigation generation.
 * @returns an address-only checkpoint.
 */
export function browserAddressCheckpoint(target: BrowserTarget, revision: number): BrowserTabState {
  return { entries: [target], index: 0, request: { target, revision },
    navigation: { status: 'known', revision } }
}
