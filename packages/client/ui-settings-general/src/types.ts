/** Type-only Electron update declarations shared by the settings UI and Desktop compatibility checks. */

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'configuration'
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'download-space'
  | 'download-permission'
  | 'download-busy'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'
  | 'fullscreen-timeout'

/** Public semantic preload fields consumed by the settings row. */
export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  readonly configurationError?: DesktopChannelState['error']
}

/** Optional carrier API; it cannot select artifacts or authorize installation. */
export interface DesktopUpdateBridge {
  readonly channels?: DesktopChannelBridge
  status(): Promise<DesktopUpdatePresentation>
  open(): Promise<void>
  subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
}

/** The updater's state for a page that acts on updates itself. */
export interface DesktopUpdateDetails extends DesktopUpdatePresentation {
  /** The packaged feed; none for a build without one; or a feed the application cannot use from the folder it runs in. */
  readonly source: 'feed' | 'none' | 'misplaced'
  /** What the feed says changed in that version, as it was published. */
  readonly notes?: string
  /** Size of that version's package. */
  readonly bytes?: number
}

/** The carrier for a page that acts on updates itself; it names only the version the user saw and cannot select artifacts. */
export interface DesktopUpdateControls extends DesktopUpdateBridge {
  status(): Promise<DesktopUpdateDetails>
  /** Ask the feed now. @returns the state after the answer. */
  check(): Promise<DesktopUpdateDetails>
  /** Download a checked version, without installing it or asking to. @param version - the version the user saw. */
  download(version: string): Promise<void>
  /** Give up the running download; the version stays available. */
  cancelDownload(): Promise<void>
  /**
   * Restart into a downloaded version.
   * @param version - the version the user saw.
   * @param mayInterrupt - the user agreed to stop what is running.
   * @returns `interrupts` when work is running that the user has not agreed to stop.
   */
  install(version: string, mayInterrupt: boolean): Promise<'interrupts' | 'settled'>
  /** Show the application in the file manager. */
  revealApplication(): Promise<void>
  subscribe(listener: (state: DesktopUpdateDetails) => void): () => void
}

/** Shared carrier status for the account row and collapsed sidebar badge. */
export interface DesktopUpdateView {
  readonly presentation?: DesktopUpdatePresentation
  readonly failed: boolean
  readonly opening: boolean
}

/** Shell-owned channel choices exposed through the isolated preload. */
export type DesktopUpdateChannel = 'nightly' | 'stable' | 'develop'

/** Current runtime selection and application status; failure never implies a successful switch. */
export interface DesktopChannelState {
  readonly channel: DesktopUpdateChannel | null
  readonly unlocked: boolean
  readonly changing: boolean
  readonly error?: 'read' | 'format' | 'channel' | 'cleanup'
}

/** Outcome of one UI action; failures are not global updater state. */
export type DesktopChannelChangeResult =
  | { readonly kind: 'applied' | 'unchanged'; readonly state: DesktopChannelState }
  | { readonly kind: 'failed'; readonly state: DesktopChannelState; readonly reason: 'save' | 'format' | 'permission' | 'apply' | 'uncertain' }

/** UI choices persist in the shell configuration, independently of Host settings. */
export interface DesktopChannelBridge {
  /** @returns Current shell selection and application status, without reading disk again. */
  get(): Promise<DesktopChannelState>
  /**
   * @param channel - Explicit user choice to persist and apply.
   * @returns The resulting selection or failure; it does not authorize installation.
   */
  set(channel: DesktopUpdateChannel): Promise<DesktopChannelChangeResult>
  /** @returns The result of explicitly confirming nightly eligibility and selecting nightly. */
  unlockNightly(): Promise<DesktopChannelChangeResult>
  /**
   * @param listener - Receives changes made from any Desktop window.
   * @returns Removes this window's subscription.
   */
  subscribe(listener: (state: DesktopChannelState) => void): () => void
}
