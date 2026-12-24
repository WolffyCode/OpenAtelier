/** What the page says about updates, read off the desktop's updater, or off the host in a browser. */
import type { DesktopUpdateFailureKind, DesktopUpdateDetails } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { ClientReleaseChange, WebBootRelease } from '@deepseek-ai/dsh-client-modules/client'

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
export type DownloadFailure = 'network' | 'space' | 'permission' | 'busy' | 'other'
/** Why the version was not installed. */
export type InstallFailure = 'busy' | 'host' | 'fullscreen' | 'other'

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
  | { readonly kind: 'available' | 'verifying' | 'ready' | 'restarting'; readonly offer: OfferedVersion }
  | { readonly kind: 'downloading'; readonly offer: OfferedVersion; readonly percent: number }
  | { readonly kind: 'download-failed'; readonly offer: OfferedVersion; readonly why: DownloadFailure }
  | { readonly kind: 'install-failed'; readonly offer: OfferedVersion; readonly why: InstallFailure }

const DOWNLOAD_FAILURES: Partial<Record<DesktopUpdateFailureKind, DownloadFailure>> = {
  'download': 'other', 'download-network': 'network', 'download-space': 'space', 'download-permission': 'permission', 'download-busy': 'busy',
}
const INSTALL_FAILURES: Partial<Record<DesktopUpdateFailureKind, InstallFailure>> = {
  'install': 'other', 'install-network': 'other', 'stop-failed': 'busy', 'tasks-unavailable': 'host', 'fullscreen-timeout': 'fullscreen',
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
  // New work began between the answer and the restart: the version is still ready, and the question is asked again.
  if (failure === 'tasks-changed') return { kind: 'ready', offer }
  return { kind: 'check-failed', why: CHECK_FAILURES[failure] ?? 'other' }
}

/**
 * What to say in the desktop application.
 * @param presentation - the updater's state; undefined until it is known.
 * @param hasAnswer - the feed was asked since the page opened, so finding nothing means this version is the latest.
 * @returns the state.
 */
export function desktopState(presentation: DesktopUpdateDetails | undefined, hasAnswer: boolean): UpdateState {
  if (presentation === undefined) return { kind: 'checking' }
  if (presentation.source === 'none') return { kind: 'own-build' }
  if (presentation.source === 'misplaced') return { kind: 'misplaced' }
  if (presentation.configurationError !== undefined) return { kind: 'check-failed', why: 'settings' }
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
    case 'verifying':
    case 'ready': return { kind: phase, offer }
  }
}

/** A build by its commit, as builds of one version differ by it. */
function buildName(release: WebBootRelease | undefined): string {
  return release?.commit?.slice(0, COMMIT_LENGTH) ?? release?.version ?? '?'
}

/**
 * What to say in a browser.
 * @param mismatch - the build the page came from and the one the host runs now, while they differ.
 * @returns the state.
 */
export function browserState(mismatch: ClientReleaseChange | undefined): UpdateState {
  if (mismatch === undefined) return { kind: 'web' }
  return { kind: 'page-old', page: buildName(mismatch.page), host: buildName(mismatch.host) }
}
