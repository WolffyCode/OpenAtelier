// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/src/client/update-state.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import type { DesktopUpdateFailureKind, DesktopUpdateDetails } from '@openatelier/contracts-plugin'
import type { UpdateState as HostState } from '@openatelier/contracts-backend'

/** A version that can be had. */
export interface OfferedVersion {
  readonly version: string
  /** What changed, a line each. */
  readonly notes: readonly string[]
  readonly bytes?: number
}

/** Why a check brought no answer. */
export type CheckFailure = 'network' | 'settings' | 'other'
/** Why a download did not finish. */
export type DownloadFailure = 'network' | 'space' | 'permission' | 'busy' | 'integrity' | 'other'
/** Why the version was not installed. */
export type InstallFailure = 'signature' | 'other'

/** What the page says; one thing at a time. */
export type UpdateState =
  /** A browser: the page comes from the host, whatever that runs. */
  | { readonly kind: 'web' }
  /** A browser whose host runs another build than the one this page came from. */
  | { readonly kind: 'page-old'; readonly page: string; readonly host: string }
  /** A build that takes no updates. */
  | { readonly kind: 'own-build' }
  | { readonly kind: 'misplaced' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'check-failed'; readonly why: CheckFailure }
  | { readonly kind: 'current' }
  | { readonly kind: 'ready'; readonly offer: OfferedVersion; readonly installInterrupted?: boolean }
  | { readonly kind: 'available' | 'verifying' | 'restarting'; readonly offer: OfferedVersion }
  | { readonly kind: 'downloading'; readonly offer: OfferedVersion; readonly percent: number }
  | { readonly kind: 'download-failed'; readonly offer: OfferedVersion; readonly why: DownloadFailure }
  | { readonly kind: 'install-failed'; readonly offer: OfferedVersion; readonly why: InstallFailure }

const DOWNLOAD_FAILURES: Partial<Record<DesktopUpdateFailureKind, DownloadFailure>> = {
  'download-integrity': 'integrity',
  'download': 'other', 'download-network': 'network', 'download-space': 'space', 'download-permission': 'permission', 'download-busy': 'busy',
}
const INSTALL_FAILURES: Partial<Record<DesktopUpdateFailureKind, InstallFailure>> = {
  'install': 'other', 'install-network': 'other', 'install-signature': 'signature',
}
const CHECK_FAILURES: Partial<Record<DesktopUpdateFailureKind, CheckFailure>> = { 'check-network': 'network', 'configuration': 'settings' }
/** How much of a commit names a build. */
const COMMIT_LENGTH = 10

/** Lines of the published notes, without the marks of a list or a heading. */
function noteLines(notes: string | undefined): readonly string[] {
  return (notes ?? '').split('\n').map(line => line.replace(/^\s*(?:[-*•]|#+)\s+/u, '').trim()).filter(line => line !== '')
}

function failedState(failure: DesktopUpdateFailureKind | undefined, offer: OfferedVersion | undefined): UpdateState {
  if (offer === undefined || failure === undefined) {
    return { kind: 'check-failed', why: (failure === undefined ? undefined : CHECK_FAILURES[failure]) ?? 'other' }
  }
  const download = DOWNLOAD_FAILURES[failure]
  if (download !== undefined) return { kind: 'download-failed', offer, why: download }
  const install = INSTALL_FAILURES[failure]
  if (install !== undefined) return { kind: 'install-failed', offer, why: install }
  return { kind: 'check-failed', why: CHECK_FAILURES[failure] ?? 'other' }
}

/**
 * What to say in the desktop application.
 * @param presentation - the updater's state.
 * @param hasAnswer - the feed was asked since the window opened, so finding nothing means this version is the latest.
 * @returns the state.
 */
export function desktopState(presentation: DesktopUpdateDetails, hasAnswer: boolean): UpdateState {
  if (presentation.source === 'none') return { kind: 'own-build' }
  if (presentation.source === 'misplaced') return { kind: 'misplaced' }
  const { phase, version, notes, bytes, percent = 0, failure } = presentation
  const size = bytes === undefined ? {} : { bytes }
  const offer = version === undefined ? undefined : { version, notes: noteLines(notes), ...size }
  if (phase === 'error') return failedState(failure, offer)
  if (phase === 'checking' || offer === undefined) return { kind: phase !== 'checking' && hasAnswer ? 'current' : 'checking' }
  switch (phase) {
    case 'idle': return { kind: 'current' }
    case 'downloading': return { kind: 'downloading', offer, percent }
    case 'installing': return { kind: 'restarting', offer }
    case 'available':
    case 'verifying': return { kind: phase, offer }
    case 'ready': return { kind: phase, offer, ...(presentation.installInterrupted ? { installInterrupted: true } : {}) }
  }
}

type Build = HostState['current']

export function browserState(page?: Build, host?: Build): UpdateState {
  if (!page?.version || !host?.version || (host.build === page.build && host.version === page.version)) return { kind: 'web' }
  return {
    kind: 'page-old',
    page: page.build?.slice(0, COMMIT_LENGTH) ?? page.version,
    host: host.build?.slice(0, COMMIT_LENGTH) ?? host.version,
  }
}
