// Adapted from OpenAtelier 7875abbc, packages/client/ui-settings-general/src/types.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.

/** Safe to display without exposing raw diagnostics, credentials or an installer path. */
export type DesktopUpdateFailureKind =
  | 'check' | 'check-network' | 'configuration'
  | 'download' | 'download-network' | 'download-space' | 'download-permission' | 'download-busy'
  | 'install' | 'install-network' | 'download-integrity' | 'install-signature'

export interface DesktopUpdateDetails {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly source: 'feed' | 'none' | 'misplaced'
  readonly version?: string
  readonly notes?: string
  readonly bytes?: number
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  /** A previous installation of this prepared version left the old app in place. */
  readonly installInterrupted?: boolean
}

/** The shell selects the package. A page can only confirm a version it has been shown. */
export interface DesktopUpdateControls {
  status(): Promise<DesktopUpdateDetails>
  subscribe(listener: (state: DesktopUpdateDetails) => void): () => void
  check(): Promise<DesktopUpdateDetails>
  download(version: string): Promise<void>
  cancelDownload(): Promise<void>
  install(version: string): Promise<void>
  revealApplication(): Promise<void>
}
