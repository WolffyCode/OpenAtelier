// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/src/client/update-model.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import type { DesktopUpdateControls, DesktopUpdateDetails } from '@openatelier/contracts-plugin'
import type { UpdateState as HostState } from '@openatelier/contracts-backend'
import type { SoftwareUpdate } from '../update.ts'
import { browserState, desktopState, type UpdateState } from './update-state.ts'

interface UpdateView {
  state: UpdateState
  question?: string
}

/** The window owns the confirmation. Only the main process owns a download. */
export class UpdateModel {
  private readonly bridge?: DesktopUpdateControls
  private readonly host: Pick<SoftwareUpdate, 'getSnapshot' | 'subscribe'>
  private readonly listeners = new Set<() => void>()
  private view: UpdateView
  private revision = 0
  private checking = false
  private latest?: DesktopUpdateDetails
  /** The feed was asked. Until then, finding nothing says nothing about this version. */
  private hasAnswer = false
  private closed = false

  constructor(bridge: DesktopUpdateControls | undefined, host: Pick<SoftwareUpdate, 'getSnapshot' | 'subscribe'>) {
    this.bridge = bridge
    this.host = host
    this.view = { state: bridge ? { kind: 'checking' } : { kind: 'web' } }
  }

  readonly getSnapshot = () => this.view
  readonly subscribe = (changed: () => void) => {
    this.listeners.add(changed)
    return () => { this.listeners.delete(changed) }
  }

  get waiting() { return this.view.state.kind === 'available' || this.view.state.kind === 'ready' }

  private set(view: UpdateView) {
    if (this.closed) return
    this.view = view
    for (const listener of this.listeners) listener()
  }

  /** Keep the navigation mark current even when About is closed. */
  follow() {
    let stop: () => void
    if (this.bridge) {
      stop = this.bridge.subscribe(value => this.take(value))
      void this.read(false)
    } else {
      let boot: HostState | undefined
      const changed = () => {
        const current = this.host.getSnapshot()
        if (!current) return
        if (!boot || boot.hostId !== current.hostId) boot = current
        this.set({ state: browserState(boot.current, current.current) })
      }
      stop = this.host.subscribe(changed)
      changed()
    }
    return () => {
      this.closed = true
      stop()
      this.listeners.clear()
    }
  }

  private take(value: DesktopUpdateDetails) {
    this.revision++
    this.latest = value
    this.show()
  }

  private show() {
    if (!this.latest) return
    const state = desktopState(this.latest, this.hasAnswer)
    const question = this.view.question
    this.set(state.kind === 'ready' && question === state.offer.version ? { state, question } : { state })
  }

  private async read(opening: boolean) {
    if (!this.bridge || this.closed) return
    const current = ++this.revision
    try {
      const status = await this.bridge.status()
      if (this.closed || current !== this.revision) return
      const unknown = status.phase === 'idle' || (status.phase === 'error' && status.version === undefined)
      if (opening && status.source === 'feed' && unknown) this.check()
      else this.take(status)
    } catch {
      if (current === this.revision) this.take({ phase: 'error', source: 'feed', failure: 'check' })
    }
  }

  open() { if (!this.checking) void this.read(true) }

  readonly check = () => {
    if (!this.bridge || this.closed || this.checking) return
    this.checking = true
    const current = ++this.revision
    this.set({ state: { kind: 'checking' } })
    void this.bridge.check().then((value) => {
      this.hasAnswer = true
      if (current === this.revision) this.take(value)
      else this.show()
    }, () => {
      if (current === this.revision) this.take({ source: 'feed', phase: 'error', failure: 'check' })
    }).finally(() => { this.checking = false })
  }

  private act(action: (bridge: DesktopUpdateControls) => Promise<void>) {
    if (this.bridge && !this.closed) void action(this.bridge).catch(() => this.read(false))
  }

  readonly download = () => {
    const { state } = this.view
    if (state.kind === 'available' || state.kind === 'download-failed') this.act(bridge => bridge.download(state.offer.version))
  }
  readonly cancelDownload = () => this.act(bridge => bridge.cancelDownload())
  readonly reveal = () => this.act(bridge => bridge.revealApplication())

  readonly restart = () => {
    const { state } = this.view
    if (state.kind === 'ready' || state.kind === 'install-failed') this.set({ state, question: state.offer.version })
  }
  readonly dismiss = () => { if (this.view.question) this.set({ state: this.view.state }) }
  readonly confirm = () => {
    const { question } = this.view
    if (!question) return
    this.dismiss()
    this.act(bridge => bridge.install(question))
  }
}
