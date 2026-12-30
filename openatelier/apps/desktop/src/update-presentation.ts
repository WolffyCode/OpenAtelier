// Adapted from OpenAtelier 7875abbc, apps/desktop/src/update-presentation.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
/** Semantic content for the Web-localized optional Desktop status indicator. */
import type { DesktopUpdateFailureKind, DesktopUpdateDetails, DesktopUpdateSourceKind, DesktopUpdateState } from './ipc.ts'

const NETWORK_FAILURE = /\b(?:ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ETIMEDOUT)\b/u

/**
 * Classify one updater failure for both native and Web-localized summaries.
 * @param state Update failure and its operation.
 * @returns Stable presentation kind without raw diagnostics.
 */
function desktopUpdateFailureKind(state: DesktopUpdateState): DesktopUpdateFailureKind {
  if (state.failedOperation === 'install' && state.signatureMismatch) return 'install-signature'
  if (state.failedOperation === 'configuration') return 'configuration'
  if (state.failedOperation === 'download' && state.downloadFailure !== undefined) return `download-${state.downloadFailure}`
  const operation = state.failedOperation ?? 'install'
  return NETWORK_FAILURE.test(state.message ?? '') ? `${operation}-network` : operation
}

/**
 * @param state - Main-process updater state.
 * @param source - Where this application's updates come from.
 * @returns Semantic status without localized copy, diagnostics, or installation controls.
 */
export function presentDesktopUpdate(state: DesktopUpdateState, source: DesktopUpdateSourceKind): DesktopUpdateDetails {
  return {
    phase: state.phase,
    source,
    ...(state.version === undefined ? {} : { version: state.version }),
    ...(state.notes === undefined ? {} : { notes: state.notes }),
    ...(state.bytes === undefined ? {} : { bytes: state.bytes }),
    ...(state.percent === undefined ? {} : { percent: Math.floor(state.percent) }),
    ...(state.phase === 'error' ? { failure: desktopUpdateFailureKind(state) } : {}),
  }
}
