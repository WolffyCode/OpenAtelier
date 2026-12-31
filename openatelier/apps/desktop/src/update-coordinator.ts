// Adapted from OpenAtelier 7875abbc, apps/desktop/src/update-coordinator.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
/** User-authorized downloads and separate installation of one version-bound Desktop release. */

import { app } from 'electron'
import electronUpdater, { type AppUpdater, type ProgressInfo, type UpdateInfo, type UpdateCheckResult } from 'electron-updater'
import { CancellationToken } from 'electron-updater/out/types.js'
import { gt, valid } from 'semver'
import type { DesktopUpdateState } from './ipc.ts'
import { cachedArchive, restoreCachedUpdate } from './updates/electron-updater/cache.ts'
import { DesktopUpdateHttpExecutor } from './updates/electron-updater/http-executor.ts'
import { installDesktopUpdateProvider } from './updates/electron-updater/provider.ts'
import { downloadFailureDetails } from './update-error.ts'
import { configureUpdates } from './update-settings.ts'
import { hasPackagedFeed } from './update-source.ts'

declare const OA_PACKAGED_FEED: string
const { autoUpdater } = electronUpdater

/** What the feed tells of a version besides its number. */
type ReleaseDetails = Pick<DesktopUpdateState, 'notes' | 'bytes'>

function releaseDetails(info: UpdateInfo): ReleaseDetails {
  const { releaseNotes } = info
  const notes = (typeof releaseNotes === 'string' ? releaseNotes : releaseNotes?.map(({ note }) => note ?? '').join('\n'))?.trim()
  // Beside the zip macOS installs from, a feed may list the disk image. The YAML is not checked for the list.
  const files = (info as Partial<UpdateInfo>).files ?? []
  const bytes = (files.find(({ url }) => url.endsWith('.zip')) ?? files[0])?.size
  return { ...notes ? { notes } : {}, ...bytes === undefined ? {} : { bytes } }
}

/** Owns one updater target until its download and installation settle. */
export class DesktopUpdateCoordinator {
  private current: DesktopUpdateState = { phase: 'idle' }
  private archive?: UpdateInfo['files'][number]
  private details: ReleaseDetails = {}
  private release: { kind: 'none' } | { kind: 'checked' | 'downloaded' | 'handed-off'; version: string } = { kind: 'none' }
  private readonly lifetime = new AbortController()
  private get disposed() { return this.lifetime.signal.aborted }
  private nativeAccepted = false
  private cancellation: UpdateCheckResult['cancellationToken']
  private isCancelled = false
  private checkOperation: Promise<DesktopUpdateState> | undefined
  private downloadOperation: Promise<DesktopUpdateState> | undefined
  private installOperation: Promise<DesktopUpdateState> | undefined

  private readonly onProgress = (progress: ProgressInfo): void => {
    if (this.downloadOperation === undefined || this.downloaded) return
    const percent = Math.min(100, Math.max(0, progress.percent))
    this.setState({ phase: percent >= 100 ? 'verifying' : 'downloading', ...this.target(), percent })
  }

  private readonly onDownloaded = (info: UpdateInfo): void => {
    if (this.downloadOperation === undefined || this.checkOperation !== undefined || info.version !== this.candidate) return
    this.release = { kind: 'downloaded', version: info.version }
  }

  private readonly onError = (error: Error): void => {
    // Check/download promises own their failures. Installation can fail after quitAndInstall returns.
    if (this.current.phase === 'installing') {
      if (this.candidate && !this.nativeAccepted) this.release = { kind: 'downloaded', version: this.candidate }
      this.setState(this.failure(error, 'install'))
    }
  }

  constructor(
    private readonly publish: (state: DesktopUpdateState) => DesktopUpdateState,
    private readonly beforeRestart: () => Promise<boolean>,
    private readonly updater: AppUpdater = autoUpdater,
    private readonly enabled: () => boolean = hasPackagedFeed,
    private readonly currentVersion: () => string = () => app.getVersion(),
    private readonly route?: (url: string) => Promise<void>,
    private readonly retryExit?: () => void,
  ) {
    if (updater === autoUpdater) {
      const transport = updater as AppUpdater & { httpExecutor: DesktopUpdateHttpExecutor }
      transport.httpExecutor = new DesktopUpdateHttpExecutor(60_000, OA_PACKAGED_FEED)
      installDesktopUpdateProvider(updater, route)
    }
    configureUpdates(updater)
    this.updater.on('download-progress', this.onProgress)
    this.updater.on('update-downloaded', this.onDownloaded)
    this.updater.on('error', this.onError)
  }

  /** Latest observable state; complete download identity remains main-process-owned. */
  get state(): DesktopUpdateState { return this.current }

  /**
   * Check metadata without downloading, joining any current check.
   * @param manual - Whether a failed check must remain visible in the status indicator.
   * @returns The check result, including a silent automatic failure when applicable.
   */
  async check(manual = false): Promise<DesktopUpdateState> {
    this.assertLive()
    if (this.downloadOperation !== undefined || this.installOperation !== undefined || this.downloaded) return this.current
    if (!manual && this.current.phase === 'error' && this.current.failedOperation === 'download') return this.current
    this.checkOperation ??= Promise.resolve().then(() => this.doCheck())
      .finally(() => { this.checkOperation = undefined })
    const result = await this.checkOperation
    if (manual && result.phase === 'error' && this.current !== result) this.setState(result)
    return result
  }

  /**
   * @param version - Version shown in the user's download confirmation.
   * @returns Download readiness or failure, without authorizing installation.
   */
  async download(version: string): Promise<DesktopUpdateState> {
    this.assertLive()
    if (this.downloaded || this.installOperation !== undefined) return this.current
    this.downloadOperation ??= Promise.resolve().then(async () => {
      await this.checkOperation
      this.assertLive()
      if (this.candidate === undefined) throw new Error('desktop update: no checked update is available')
      if (version !== this.candidate) throw new Error('desktop update: download confirmation is stale')
      if (this.downloaded) return this.current
      this.isCancelled = false
      this.setState({ phase: 'downloading', ...this.target(), percent: 0 })
      try {
        if (this.archive) {
          if (this.route) await this.route(this.archive.url)
          await cachedArchive(this.updater, this.archive)
        }
        this.assertLive()
        await this.updater.downloadUpdate(this.cancellation)
        if (this.disposed) return this.current
        if (!this.downloaded) throw new Error('desktop update: platform preparation did not report readiness')
        return this.setState({ phase: 'ready', ...this.target() })
      } catch (error) {
        if (this.disposed) return this.current
        this.release = { kind: 'checked', version }
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- cancelDownload can run while the download is awaited.
        if (this.isCancelled) {
          this.cancellation = new CancellationToken()
          return this.setState({ phase: 'available', ...this.target() })
        }
        return this.setState(this.failure(error, 'download'))
      }
    }).finally(() => { this.downloadOperation = undefined })
    return this.downloadOperation
  }

  /**
   * Give up the running download and keep its version available. A package that has already arrived is kept.
   * @returns The state once the download has stopped.
   */
  async cancelDownload(): Promise<DesktopUpdateState> {
    if (this.downloadOperation === undefined || this.downloaded || this.cancellation === undefined) return this.current
    this.isCancelled = true
    this.cancellation.cancel()
    return this.downloadOperation
  }

  /**
   * Install a prepared target after a separate user confirmation.
   * @param version - Exact version displayed in the confirmation, never a renderer-selected URL.
   * @returns Installation handoff or a recoverable preparation error.
   */
  async install(version: string): Promise<DesktopUpdateState> {
    this.assertLive()
    const retry = this.release.kind === 'handed-off'
    if (retry && (this.current.phase !== 'error' || !this.retryExit)) return this.current
    if (!this.downloaded || this.downloadOperation !== undefined || version !== this.candidate) throw new Error('desktop update: confirmed target is not ready')
    this.installOperation ??= Promise.resolve().then(async () => {
      this.setState({ phase: 'installing', ...this.target() })
      try {
        if (!await this.beforeRestart()) return this.setState({ phase: 'ready', ...this.target() })
        this.assertLive()
        if (retry) {
          this.retryExit?.()
          return this.current
        }
        this.release = { kind: 'handed-off', version }
        this.updater.quitAndInstall(true, true)
        return this.current
      } catch (error) {
        if (!retry) this.release = { kind: 'downloaded', version }
        if (this.current.phase === 'error' && this.current.failedOperation === 'install') return this.current
        return this.setState(this.failure(error, 'install'))
      }
    }).finally(() => { this.installOperation = undefined })
    return this.installOperation
  }

  acceptingExit() {
    if (this.release.kind === 'handed-off') this.nativeAccepted = true
  }

  /** The native installer has accepted the target. Never submit the same transfer a second time. */
  exitTimedOut() {
    this.acceptingExit()
    if (this.current.phase === 'installing') this.onError(new Error('Client did not exit'))
  }

  /** Remove owned listeners and prevent pending library operations from publishing into closed UI. */
  dispose(): void {
    this.lifetime.abort()
    this.updater.off('download-progress', this.onProgress)
    this.updater.off('update-downloaded', this.onDownloaded)
    // Pending updater promises can still emit EventEmitter errors during shutdown.
    void Promise.allSettled([this.checkOperation, this.downloadOperation, this.installOperation])
      .then(() => { this.updater.off('error', this.onError) })
  }

  private get candidate(): string | undefined { return this.release.kind === 'none' ? undefined : this.release.version }

  private get downloaded(): boolean { return this.release.kind === 'downloaded' || this.release.kind === 'handed-off' }

  private assertLive(): void {
    if (this.disposed) throw new Error('desktop update: coordinator is disposed')
  }

  private setState(state: DesktopUpdateState): DesktopUpdateState {
    if (!this.disposed) {
      this.current = state
      this.publish(state)
    }
    return state
  }

  private failure(error: unknown, failedOperation: 'check' | 'download' | 'install'): DesktopUpdateState {
    return { phase: 'error', ...this.target(), failedOperation,
      message: error instanceof Error ? error.message : String(error),
      ...(failedOperation === 'download' ? downloadFailureDetails(error) : {}),
      ...(failedOperation === 'install' && error instanceof Error &&
        (('domain' in error && error.domain === 'SQRLCodeSignatureErrorDomain') ||
          /Code signature .*did not pass validation/iu.test(error.message)) ? { signatureMismatch: true } : {}),
    }
  }

  private target(): Pick<DesktopUpdateState, 'version' | 'notes' | 'bytes'> {
    return this.candidate === undefined ? {} : { version: this.candidate, ...this.details }
  }

  private async doCheck(): Promise<DesktopUpdateState> {
    try {
      this.assertLive()
      if (!this.enabled()) throw new Error('desktop update: this application has no packaged update source')
      const result = await this.updater.checkForUpdates()
      if (this.disposed) return this.current
      if (result === null) throw new Error('desktop update: no check result was returned')
      this.cancellation = result.cancellationToken
      const version = result.updateInfo.version
      if (valid(version) === null) throw new Error('desktop update: feed version is invalid')
      this.release = result.isUpdateAvailable && gt(version, this.currentVersion())
        ? { kind: 'checked', version } : { kind: 'none' }
      this.archive = result.updateInfo.files?.find(file => file.url.endsWith('.zip'))
      this.details = releaseDetails(result.updateInfo)
      if (this.candidate === undefined) return this.setState({ phase: 'idle' })
      const restored = await restoreCachedUpdate(this.updater, result.updateInfo, () => {
        this.setState({ phase: 'verifying', ...this.target() })
      }, this.lifetime.signal)
      if (this.disposed) return this.current
      if (restored) this.release = { kind: 'downloaded', version }
      return this.setState({ phase: restored ? 'ready' : 'available', ...this.target() })
    } catch (error) {
      if (this.disposed) return this.current
      const failure = this.failure(error, 'check')
      return this.current.phase === 'verifying' ? this.setState(failure) : failure
    }
  }
}
