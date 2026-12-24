/** The updates as the page has them: what is so, what the user can do, and the question before a restart. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientReleaseChange } from '@deepseek-ai/dsh-client-modules/client'
import type { DesktopUpdateControls, DesktopUpdateDetails } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { isNothing, type Interruptions } from '@openatelier/settings-host/client/restart'
import { browserState, desktopState, type UpdateState } from './update-state.ts'

/** The question before a restart. */
export interface RestartQuestion {
  readonly version: string
  /** The application found work at which this window has no name for. */
  readonly hasUnnamedWork: boolean
}

/** What the page draws. */
export interface UpdateView {
  readonly state: UpdateState
  readonly question?: RestartQuestion
}

/** What the model is made from. */
export interface UpdateModelOptions {
  /** The desktop's updater; undefined in a browser. */
  readonly bridge: DesktopUpdateControls | undefined
  /** The host's build while it is another one than the page's. */
  readonly mismatch: HostObservable<ClientReleaseChange | undefined>
  readonly interruptions: HostObservable<Interruptions>
}

/** The updates of one window. */
export class UpdateModel {
  readonly view: HostObservable<UpdateView>
  private readonly shown: SnapshotStore<UpdateView>
  private presentation: DesktopUpdateDetails | undefined
  private isChecking = false
  private hasAnswer = false
  private question: RestartQuestion | undefined

  /** @param options - the updater, the host's build and what a restart would stop. */
  constructor(private readonly options: UpdateModelOptions) {
    this.shown = createSnapshotStore(this.draw())
    this.view = this.shown
  }

  /**
   * Follow the updater and the host.
   * @returns the disposer.
   */
  follow(): () => void {
    const { bridge, mismatch } = this.options
    const stopMismatch = mismatch.subscribe(() => { this.refresh() })
    const stopUpdates = bridge?.subscribe((presentation) => { this.take(presentation) })
    this.refresh()
    if (bridge !== undefined && this.presentation === undefined) this.reread(bridge)
    return () => {
      stopMismatch()
      stopUpdates?.()
    }
  }

  /** The page is shown: ask the feed, unless a version is there already, so that what it says is so now. */
  readonly open = (): void => {
    const { bridge } = this.options
    if (bridge === undefined) return
    void bridge.status().then((presentation) => {
      this.take(presentation)
      const isUnknown = presentation.phase === 'idle' || (presentation.phase === 'error' && presentation.version === undefined)
      if (presentation.source === 'feed' && isUnknown) this.check()
    }).catch((error: unknown) => { console.error('settings-about: the updater did not answer', error) })
  }

  /** Ask the feed for a newer version. */
  readonly check = (): void => {
    const { bridge } = this.options
    if (bridge === undefined || this.isChecking) return
    this.isChecking = true
    this.refresh()
    void bridge.check().then((presentation) => {
      this.hasAnswer = true
      this.presentation = presentation
    }, (error: unknown) => {
      console.error('settings-about: the check failed', error)
      this.presentation = { phase: 'error', source: 'feed', failure: 'check' }
    }).finally(() => {
      this.isChecking = false
      this.refresh()
    })
  }

  /** Let the application's own window say what is wrong with its settings, and read them again. */
  readonly repair = (): void => { this.act(bridge => bridge.open()) }

  /** Download the version offered. */
  readonly download = (): void => {
    const version = this.presentation?.version
    if (version !== undefined) this.act(bridge => bridge.download(version))
  }

  /** Give up the download. */
  readonly cancelDownload = (): void => { this.act(bridge => bridge.cancelDownload()) }

  /** Show the application in the file manager, for the user to move it. */
  readonly reveal = (): void => { this.act(bridge => bridge.revealApplication()) }

  /** Load the page again from the host. */
  readonly reload = (): void => { window.location.reload() }

  /** Restart into the version downloaded; first ask, when that stops something. */
  readonly restart = (): void => {
    if (isNothing(this.options.interruptions.getSnapshot())) this.install(false)
    else this.ask(false)
  }

  /** The user agrees to what the restart stops. */
  readonly confirm = (): void => {
    this.dismiss()
    this.install(true)
  }

  /** The user would rather not restart now. */
  readonly dismiss = (): void => {
    this.question = undefined
    this.refresh()
  }

  private ask(hasUnnamedWork: boolean): void {
    const version = this.presentation?.version
    if (version === undefined) return
    this.question = { version, hasUnnamedWork }
    this.refresh()
  }

  private install(mayInterrupt: boolean): void {
    const version = this.presentation?.version
    if (version === undefined) return
    this.act(async (bridge) => {
      const answer = await bridge.install(version, mayInterrupt)
      if (answer === 'interrupts' || this.presentation?.failure === 'tasks-changed') this.ask(true)
    })
  }

  /** Do something with the updater. What it refuses leaves the page behind: the updater is asked how things are. */
  private act(run: (bridge: DesktopUpdateControls) => Promise<unknown>): void {
    const { bridge } = this.options
    if (bridge === undefined) return
    void run(bridge).catch((error: unknown) => {
      console.error('settings-about: the updater refused', error)
      this.reread(bridge)
    })
  }

  private reread(bridge: DesktopUpdateControls): void {
    void bridge.status().then((presentation) => { this.take(presentation) }, (error: unknown) => {
      console.error('settings-about: the updater did not answer', error)
    })
  }

  private take(presentation: DesktopUpdateDetails): void {
    this.presentation = presentation
    this.refresh()
  }

  private refresh(): void {
    this.shown.set(this.draw())
  }

  private draw(): UpdateView {
    const state = this.state()
    return { state, ...this.question === undefined ? {} : { question: this.question } }
  }

  private state(): UpdateState {
    if (this.options.bridge === undefined) return browserState(this.options.mismatch.getSnapshot())
    if (this.isChecking) return { kind: 'checking' }
    return desktopState(this.presentation, this.hasAnswer)
  }
}
