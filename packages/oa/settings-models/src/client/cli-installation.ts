/** One open CLI page. Only official providers may be inspected or asked to run a command. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { type BackendError, type HostBackend, proseWithoutKeys } from '@openatelier/backend-contract'
import type { CliKind } from '../types.ts'
import { applyProviderUpdateProgress, type ProviderInstallationUpdate } from './update-progress.ts'

type Providers = HostBackend['providers']
type UpdateWatch = ReturnType<Providers['watchUpdate']>

/** Only the information the page can display or copy. Availability does not replace the provider list's standing. */
export interface CliInstallationView {
  readonly enabled: boolean
  readonly version?: string
  readonly versionProblem?: string
  readonly installUrl?: string
  readonly updateUrl?: string
  readonly canUpdate: boolean
  readonly check:
    | { readonly state: 'waiting' | 'none' | 'current' }
    | { readonly state: 'available'; readonly versions: readonly string[]; readonly message?: string }
    | { readonly state: 'failed'; readonly message: string }
  readonly update:
    | { readonly state: 'idle' | 'starting' | 'running' }
    | { readonly state: 'failed'; readonly message: string; readonly output: string; readonly isCut: boolean }
  readonly diagnosis: { readonly state: 'closed' } | { readonly state: 'open'; readonly isRunning: boolean; readonly text?: string }
}

const initial: CliInstallationView = {
  enabled: false, canUpdate: false, check: { state: 'waiting' }, update: { state: 'idle' }, diagnosis: { state: 'closed' },
}

/** @param view - the current page snapshot.
 * @returns The action to offer. When disconnected, the last action stays visible but disabled.
 */
export function updateAction(view: CliInstallationView): 'none' | 'updating' | 'update' | 'retry' | 'manual' {
  if (view.update.state === 'starting' || view.update.state === 'running') return 'updating'
  if (view.check.state === 'waiting' || view.versionProblem !== undefined) return 'none'
  if (view.update.state !== 'failed' && view.check.state === 'current') return 'none'
  if (!view.canUpdate) return view.updateUrl ? 'manual' : 'none'
  return view.update.state === 'failed' ? 'retry' : 'update'
}

const retryDelayMs = 2_000
const maxRetries = 3
const cutLineLimit = 4 * 1024

/** A lost reply says nothing about the command's outcome. */
function isLost(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  if ('outcome' in error && error.outcome === 'unknown') return true
  return 'code' in error && (error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'oa/kernel-offline')
}

/** Truncation can separate a value from the name or prefix that would have identified it as a credential. */
function withoutCutLine(output: string): string {
  const end = /\r\n?|\n/u.exec(output.slice(0, cutLineLimit))
  return output.slice(end ? end.index + end[0].length : cutLineLimit)
}

function reason(error: unknown): string {
  if (!(error instanceof Error)) return proseWithoutKeys(String(error))
  const failure: BackendError = error
  return proseWithoutKeys(failure.userMessage ?? failure.message)
}

function failedUpdate(message: string, update?: ProviderInstallationUpdate): CliInstallationView['update'] {
  // A credential can span output entries, including entries from different streams.
  const output = update?.output.map(entry => entry.text).join('') ?? ''
  const isCut = update?.truncated === true
  return { state: 'failed', message: proseWithoutKeys(message), output: proseWithoutKeys(isCut ? withoutCutLine(output) : output), isCut }
}

/** Listens while the page is open. Disposing this object never stops an update on the host. */
export class CliInstallation {
  private readonly state = createSnapshotStore<CliInstallationView>(initial)
  /** The current display, including only redacted failures and diagnostic text. */
  readonly view: ObservableSnapshot<CliInstallationView> = this.state
  private unsubscribe: (() => void) | undefined
  private watch: UpdateWatch | undefined
  private retries = 0
  private retry: ReturnType<typeof setTimeout> | undefined
  private reading = 0
  private priorCheck: CliInstallationView['check'] = initial.check
  // Closing the report cannot cancel a command already running on the host.
  private diagnosing = false
  private current: ProviderInstallationUpdate | null = null

  /** @param cli - built-in provider id, never a custom provider's command.
   * @param providers - backend methods of the selected host.
   * @param available - true only while the CLI is enabled and the host is connected.
   * @param updated - notify the page of a successful update it saw running.
   */
  constructor(
    private readonly cli: CliKind,
    private readonly providers: Providers,
    private readonly available: ObservableSnapshot<boolean>,
    private readonly updated: () => void,
  ) {
    if (!['claude', 'codex'].includes(cli)) {
      throw /* plain-error: Reject programmer misuse before any provider command can run. */ new TypeError('Expected an official CLI provider')
    }
  }

  /** Begin with the update snapshot, not a version probe against a possibly half-written executable. */
  start(): void {
    if (this.unsubscribe) return
    this.unsubscribe = this.available.subscribe(this.connect)
    this.connect()
  }

  /** Discard the page's private results and ignore late responses. */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.stopListening()
    this.reading++
    this.current = null
    this.priorCheck = initial.check
    this.state.set(initial)
  }

  private stopListening(): void {
    clearTimeout(this.retry)
    this.retry = undefined
    this.retries = 0
    this.watch?.dispose()
    this.watch = undefined
  }

  private pause(): void {
    this.reading++
    const view = this.state.getSnapshot()
    const check = view.check.state === 'waiting' ? this.priorCheck : view.check
    let { diagnosis } = view
    if (diagnosis.state === 'open' && diagnosis.isRunning) {
      diagnosis = diagnosis.text === undefined ? initial.diagnosis : { ...diagnosis, isRunning: false }
    }
    this.state.set({ ...view, enabled: false, check, diagnosis })
  }

  private listenLater(): void {
    if (!this.unsubscribe || !this.available.getSnapshot() || this.retry || this.retries >= maxRetries) return
    this.retries++
    this.retry = setTimeout(() => {
      this.retry = undefined
      void this.listen()
    }, retryDelayMs)
  }

  private readonly connect = (): void => {
    if (!this.available.getSnapshot()) {
      this.stopListening()
      this.pause()
      return
    }
    if (!this.watch && !this.retry) void this.listen()
  }

  private async listen(): Promise<void> {
    let watch: UpdateWatch | undefined
    let receivedAt: number | undefined
    let interruption: unknown
    try {
      watch = this.providers.watchUpdate(this.cli)
      this.watch = watch
      for await (const item of watch) {
        if (watch !== this.watch) return
        if (item.kind === 'snapshot') {
          const { error, update } = item.value
          if (error) {
            this.reading++
            this.state.set({ ...this.state.getSnapshot(), versionProblem: proseWithoutKeys(error), enabled: false })
            continue
          }
          receivedAt ??= Date.now()
          this.receive(update, true)
          continue
        }
        const event = item.value
        if (event.type === 'provider.installation.update.progress') {
          this.receive(applyProviderUpdateProgress(this.current, event.payload), false)
        } else if (event.type === 'provider.installation.update.cleared' && event.payload.operationId === this.current?.operation.id) {
          this.current = null
          this.state.set({ ...this.state.getSnapshot(), update: { state: 'idle' } })
        }
      }
    } catch (error) {
      interruption = error
    } finally {
      watch?.dispose()
    }
    if (watch !== this.watch) return
    this.watch = undefined
    // An initial snapshot followed immediately by a failure must not reset the retry limit.
    if (receivedAt !== undefined && Date.now() - receivedAt >= retryDelayMs) this.retries = 0
    this.pause()
    if (this.retries < maxRetries) this.listenLater()
    else if (interruption && !isLost(interruption)) {
      this.state.set({ ...this.state.getSnapshot(), versionProblem: reason(interruption) })
    }
  }

  private receive(update: ProviderInstallationUpdate | null, snapshot: boolean): void {
    const previous = this.current?.operation
    const operation = update?.operation
    this.current = update
    const view = this.state.getSnapshot()
    if (operation?.status === 'running') {
      this.reading++
      this.state.set({ ...view, enabled: true, update: { state: 'running' } })
      return
    }
    const result = operation?.status === 'failed' ? failedUpdate(operation.message, update ?? undefined) : initial.update
    this.state.set({ ...view, enabled: true, update: result })
    const witnessed = previous?.status === 'running' && previous.id === operation?.id
    if (!this.watch) return
    if (snapshot || witnessed || operation?.status === 'succeeded') void this.read(false)
    if (witnessed && operation.status === 'succeeded') this.updated()
  }

  /** Recheck after the user's explicit refresh, bypassing both cached answers. */
  async refresh(): Promise<void> {
    const view = this.state.getSnapshot()
    if (!view.enabled || updateAction(view) === 'updating') return
    await this.read(true)
  }

  private async read(refresh: boolean): Promise<void> {
    const request = ++this.reading
    const options: [] | [{ refresh: true }] = refresh ? [{ refresh: true }] : []
    const view = this.state.getSnapshot()
    if (view.check.state !== 'waiting') this.priorCheck = view.check
    this.state.set({ ...view, check: { state: 'waiting' } })
    let answer: Awaited<ReturnType<Providers['installation']>>
    try {
      answer = await this.providers.installation(this.cli, ...options)
    } catch (error) {
      if (request !== this.reading) return
      if (isLost(error)) {
        this.state.set({ ...this.state.getSnapshot(), check: this.priorCheck })
        return
      }
      const { update, diagnosis } = this.state.getSnapshot()
      this.state.set({ enabled: true, update, diagnosis, canUpdate: false, check: { state: 'none' }, versionProblem: reason(error) })
      return
    }
    if (request !== this.reading) return
    const { update, diagnosis } = this.state.getSnapshot()
    const base = { enabled: true, update, diagnosis, canUpdate: false, check: { state: 'none' } as const }
    const { installation, error } = answer
    const inspection = installation?.inspection
    if (error || inspection?.status === 'error') {
      const detail = inspection?.status === 'error' ? inspection.message : ''
      this.state.set({ ...base, versionProblem: proseWithoutKeys(error || detail) })
      return
    }
    if (inspection?.status !== 'installed') {
      this.state.set({ ...base, ...installation?.installUrl && { installUrl: installation.installUrl } })
      return
    }
    this.state.set({
      ...base, canUpdate: installation?.canUpdate === true, check: { state: 'waiting' },
      ...inspection.version !== undefined && { version: inspection.version },
      ...installation?.updateUrl && { updateUrl: installation.updateUrl },
    })
    if (request !== this.reading) return
    const check = await this.checkUpdate(options)
    if (request === this.reading) this.state.set({ ...this.state.getSnapshot(), check })
  }

  private async checkUpdate(options: [] | [{ refresh: true }]): Promise<CliInstallationView['check']> {
    try {
      const { updateCheck, error } = await this.providers.checkUpdate(this.cli, ...options)
      if (error) return { state: 'failed', message: proseWithoutKeys(error) }
      if (!updateCheck || updateCheck.status === 'unknown') return { state: 'none' }
      if (updateCheck.status === 'error') return { state: 'failed', message: proseWithoutKeys(updateCheck.message) }
      if (updateCheck.status === 'current') return { state: 'current' }
      return {
        state: 'available', versions: [...new Set(updateCheck.versions)],
        ...updateCheck.message !== undefined && { message: proseWithoutKeys(updateCheck.message) },
      }
    } catch (error) {
      if (isLost(error)) return this.priorCheck
      return { state: 'failed', message: reason(error) }
    }
  }

  /** Request an update once. Only the subscription decides how it ended. */
  async update(): Promise<void> {
    const view = this.state.getSnapshot()
    const action = updateAction(view)
    if (!view.enabled || (action !== 'update' && action !== 'retry')) return
    const watch = this.watch
    this.current = null
    const starting = { state: 'starting' } as const
    this.state.set({ ...view, update: starting })
    try {
      const answer = await this.providers.update(this.cli)
      const now = this.state.getSnapshot()
      // A progress event may already have replaced the starting state, even with a terminal result.
      if (watch !== this.watch || now.update !== starting) return
      if (answer.error) this.state.set({ ...now, update: failedUpdate(answer.error) })
      else if (!answer.update) this.state.set({ ...now, update: initial.update })
      else if (answer.update.operation.status === 'running') this.receive(answer.update, false)
    } catch (error) {
      const now = this.state.getSnapshot()
      if (watch !== this.watch || now.update !== starting) return
      if (!isLost(error)) {
        this.state.set({ ...now, update: failedUpdate(reason(error)) })
        return
      }
      // Do not repeat a command that may be running. The next snapshot identifies the host's actual operation.
      this.stopListening()
      this.pause()
      this.listenLater()
    }
  }

  /** Ask only on demand. The backend's diagnostic request has a 180-second deadline. */
  async diagnose(): Promise<void> {
    const view = this.state.getSnapshot()
    if (!view.enabled || this.diagnosing) return
    this.diagnosing = true
    const running = { ...view.diagnosis, state: 'open', isRunning: true } as const
    this.state.set({ ...view, diagnosis: running })
    let text: string
    try {
      const result = await this.providers.diagnose(this.cli)
      text = proseWithoutKeys(result.diagnostic)
    } catch (error) {
      if (isLost(error)) {
        const now = this.state.getSnapshot()
        if (now.diagnosis === running) this.state.set({ ...now, diagnosis: view.diagnosis })
        return
      }
      text = reason(error)
    } finally {
      this.diagnosing = false
    }
    const now = this.state.getSnapshot()
    if (now.enabled && now.diagnosis === running) this.state.set({ ...now, diagnosis: { state: 'open', isRunning: false, text } })
  }

  /** Forget the diagnostic, including any reply still on the way. */
  closeDiagnosis(): void {
    this.state.set({ ...this.state.getSnapshot(), diagnosis: { state: 'closed' } })
  }
}
