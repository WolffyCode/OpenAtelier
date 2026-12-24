import type { DesktopFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
/** Typed preload operations exposed only by the Electron shell. */

export type { DesktopChannelState, DesktopChannelChangeResult } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { DesktopChannelBridge, DesktopChannelState } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { DesktopKeyboardApi, DesktopShortcutsApi } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import type { IpcMainInvokeEvent } from 'electron'
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { DesktopBackgroundBridge } from '@openatelier/settings-general/types'
import type { DesktopFileDrag } from '@deepseek-ai/dsh-util-file-drag'
import type { SharedTextureClientExport } from '@deepseek-ai/dsh-shared-texture/types'

/** IPC channel names kept private to the desktop application bundle. */
export const DESKTOP_IPC = {
  fileSave: 'dsh-desktop:file-save',
  clipboardImageRead: 'dsh-desktop:clipboard-image-read',
  shortcutsInput: 'dsh-desktop:shortcuts-input',
  shortcutsCloseWindow: 'dsh-desktop:shortcuts-close-window',
  shortcutsGet: 'dsh-desktop:shortcuts-get',
  shortcutsEdit: 'dsh-desktop:shortcuts-edit',
  shortcutsChanged: 'dsh-desktop:shortcuts-changed',
  shortcutsRecording: 'dsh-desktop:shortcuts-recording',
  shortcutsOpenFile: 'dsh-desktop:shortcuts-open-file',
  boot: 'dsh-desktop:boot',
  backgroundGet: 'dsh-desktop:background-get',
  backgroundSetOpenAtLogin: 'dsh-desktop:background-set-open-at-login',
  backgroundSetKeepsRunning: 'dsh-desktop:background-set-keeps-running',
  backgroundOpenLoginItems: 'dsh-desktop:background-open-login-items',
  backgroundChanged: 'dsh-desktop:background-changed',
  enterWorkspace: 'dsh-desktop:enter-workspace',
  onboardingActive: 'dsh-desktop:onboarding-active',
  onboardingApiKey: 'dsh-desktop:onboarding-api-key',
  bootFailed: 'dsh-desktop:boot-failed',
  bootRestart: 'dsh-desktop:boot-restart',
  browserAcquire: 'dsh-desktop:browser-acquire',
  browserRelease: 'dsh-desktop:browser-release',
  browserOpenRequested: 'dsh-desktop:browser-open-requested',
  browserRefusedCertificate: 'dsh-desktop:browser-refused-certificate',
  browserAcceptCertificate: 'dsh-desktop:browser-accept-certificate',
  browserCertificateAccepted: 'dsh-desktop:browser-certificate-accepted',
  browserRevokeCertificates: 'dsh-desktop:browser-revoke-certificates',
  fileDragPrepare: 'dsh-desktop:file-drag-prepare',
  fileDragCancel: 'dsh-desktop:file-drag-cancel',
  fileDragStart: 'dsh-desktop:file-drag-start',
  fileDragRelease: 'dsh-desktop:file-drag-release',
  hostFilesDrag: 'dsh-desktop:host-files-drag',
  hostFilesPaste: 'dsh-desktop:host-files-paste',
  noticesShow: 'dsh-desktop:notices-show',
  noticesClose: 'dsh-desktop:notices-close',
  noticesAsk: 'dsh-desktop:notices-ask',
  noticesIsRefused: 'dsh-desktop:notices-is-refused',
  noticesOpenSettings: 'dsh-desktop:notices-open-settings',
  noticesRefused: 'dsh-desktop:notices-refused',
  noticesOpened: 'dsh-desktop:notices-opened',
  deviceInfo: 'dsh-desktop:device-info',
  localeBootstrap: 'dsh-desktop:locale-bootstrap',
  localeChanged: 'dsh-desktop:locale-changed',
  updatesChannelGet: 'dsh-desktop:updates-channel-get',
  updatesChannelSet: 'dsh-desktop:updates-channel-set',
  updatesChannelUnlock: 'dsh-desktop:updates-channel-unlock',
  updatesChannelChanged: 'dsh-desktop:updates-channel-changed',
  updatesStatus: 'dsh-desktop:updates-status',
  updatesOpen: 'dsh-desktop:updates-open',
  updatesCheck: 'dsh-desktop:updates-check',
  updatesDownload: 'dsh-desktop:updates-download',
  updatesCancel: 'dsh-desktop:updates-cancel',
  updatesInstall: 'dsh-desktop:updates-install',
  updatesReveal: 'dsh-desktop:updates-reveal',
  updatesPresentation: 'dsh-desktop:updates-presentation',
  nativeThemeSet: 'dsh-desktop:native-theme-set',
  windowFullscreen: 'dsh-desktop:window-fullscreen',
  windowsAppearance: 'dsh-desktop:windows-appearance',
  windowsMenu: 'dsh-desktop:windows-menu',
  sharedTexture: 'dsh-desktop:shared-texture',
  sharedTextureImported: 'dsh-desktop:shared-texture-imported',
  sharedTextureReleased: 'dsh-desktop:shared-texture-released',
} as const

/** Desktop release update state rendered by desktop-owned UI. */
export type DesktopUpdatePreparationFailureKind = 'stop-failed' | 'tasks-changed' | 'tasks-unavailable' | 'fullscreen-timeout'

export interface DesktopUpdateState {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  /** What the feed says changed in that version, as it was published. */
  readonly notes?: string
  /** Size of that version's package. */
  readonly bytes?: number
  readonly message?: string
  /** Main-owned diagnostics without subprocess output or credentials; hidden until expanded. */
  readonly technicalDetails?: string
  readonly percent?: number
  readonly failedOperation?: 'check' | 'download' | 'install' | 'configuration'
  /** Main-owned preparation cause; UI wording is selected by the active locale. */
  readonly preparationFailure?: DesktopUpdatePreparationFailureKind
  /** Current filesystem failure, independent of previous cache cleanup attempts. */
  readonly downloadFailure?: 'space' | 'permission' | 'busy'
}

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

/** Semantic status content for the page. */
export interface DesktopUpdatePresentation {
  readonly phase: DesktopUpdateState['phase']
  readonly source: DesktopUpdateSourceKind
  readonly version?: string
  readonly notes?: string
  readonly bytes?: number
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  readonly configurationError?: DesktopChannelState['error']
}

/**
 * Where this application's updates come from: its packaged feed, none for a build without one, or a feed it cannot use
 * from the folder it runs in.
 */
export type DesktopUpdateSourceKind = 'feed' | 'none' | 'misplaced'

/** An installation the page asked for: running work was found and nothing was done, or the updater's state tells the rest. */
export type DesktopUpdateInstallAnswer = 'interrupts' | 'settled'

/** Product documents name the version the user saw, which must be the checked one; they never supply package URLs. */
export interface DshDesktopProductApi {
  readonly fileActions: DesktopFileActions
  readonly protocolVersion: 1
  readonly browser: DesktopBrowserBridge
  /** What the application does without a window. */
  readonly background: DesktopBackgroundBridge
  readonly fileDrag: DesktopFileDrag
  /** Files of the computer between a file tree and other programs. */
  readonly hostFiles: {
    /** Drag files out of the window, from within a `dragstart`. @param paths - absolute paths, all of them there. */
    startDrag(paths: readonly string[]): void
    /** Paste as the Edit menu does: whatever has the keyboard gets a `paste`. */
    paste(): void
  }
  /** Notices as notifications of the system. */
  readonly notices: {
    /**
     * Show one, unless a window of the application is in front.
     * @param notice - replaces the one shown under its id when it says something else.
     */
    show(notice: { readonly id: string; readonly title: string; readonly body: string }): void
    /** @param id - a notice shown; it goes. */
    close(id: string): void
    /** Have the system ask the user to allow notifications, if it never has. */
    ask(): void
    /** Open the system's settings of notifications. */
    openSettings(): void
    /** @returns whether the system refused the last notification. */
    isRefused(): Promise<boolean>
    /** @param listener - called when that changes. @returns the disposer. */
    onRefused(listener: (isRefused: boolean) => void): () => void
    /** @param listener - called with the id of a notification pressed, the window already in front. @returns the disposer. */
    onOpened(listener: (id: string) => void): () => void
  }
  readonly keyboard: DesktopKeyboardApi
  readonly shortcuts: DesktopShortcutsApi
  /**
   * Local machine description for the feedback questionnaire.
   * @returns `name=value` fields separated by `; `, with no hostname, user name, or serial number.
   */
  deviceInfo(): Promise<string>
  /**
   * Textures the Desktop Host presents in this window; see {@link SharedTextureClientExport}. Desktop-internal: frame
   * forwarding consumes it for the document's whole life, so plugins use frame forwarding instead.
   */
  readonly textures: SharedTextureClientExport
  readonly updates: {
    readonly channels: DesktopChannelBridge
    status(): Promise<DesktopUpdatePresentation>
    open(): Promise<void>
    /** Ask the feed now. @returns the state after the answer. */
    check(): Promise<DesktopUpdatePresentation>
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
    install(version: string, mayInterrupt: boolean): Promise<DesktopUpdateInstallAnswer>
    /** Show the application in the file manager. */
    revealApplication(): Promise<void>
    subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
  }
}

/** Scheme of Desktop-owned application documents. */
export const SCHEME = 'dsh-app'

/**
 * Reject IPC outside the allowed Desktop document origins.
 * @param event - IPC caller whose frame URL supplies the origin.
 * @param hostnames - Desktop document hosts allowed for this operation.
 */
export function assertDesktopSender(event: IpcMainInvokeEvent, hostnames: readonly string[]): void {
  const senderFrame = event.senderFrame
  if (senderFrame === null) throw new Error('dsh desktop: rejected IPC without a sender frame')
  const url = new URL(senderFrame.url)
  if (url.protocol !== `${SCHEME}:` || !hostnames.includes(url.hostname)) {
    throw new Error('dsh desktop: rejected IPC from an unowned renderer')
  }
}
