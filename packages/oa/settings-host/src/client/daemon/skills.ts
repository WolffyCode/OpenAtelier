/** Bundled skills are installed by the host. Confirmation is scoped to one exact selection and removal list. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostBackend } from '@openatelier/backend-contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { reasonOf } from './config.ts'
import { orderedSkills } from './skill-words.ts'

type Skills = HostBackend['skills']
/** The backend's disk scan, not an inferred installation state. */
export type SkillsStatus = Awaited<ReturnType<Skills['status']>>
type Selection = SkillsStatus['selection']
type Confirmation =
  | { kind: 'uninstall'; removals: readonly string[] }
  | { kind: 'select'; selection: Selection; removals: readonly string[] }
type Action = Confirmation | { kind: 'select'; selection: Selection } | { kind: 'reconcile' }
interface State {
  readonly status?: SkillsStatus
  readonly busy: boolean
  readonly confirmation?: Confirmation
  readonly error?: string
}

/** @param status Latest scan from the host.
 * @returns Visible choices and the additions and updates that do not require removal approval.
 */
export function skillRows(status: SkillsStatus) {
  const installed = status.state !== 'not-installed'
  const all = status.selection.mode === 'all'
  const chosen = new Set(status.selection.mode === 'custom' ? status.selection.skills : status.available)
  const updates = installed ? status.ops.filter(op => op.kind !== 'delete').map(op => op.name) : []
  const entries = orderedSkills(status.available).map(name => ({ name, checked: chosen.has(name), disabled: all || !installed }))
  return { installed, all, updates, entries }
}

/** The page never predicts what a partial file operation installed. */
export class DaemonSkills {
  private readonly state = new ValueSource<State>({ busy: false })
  private scan = 0
  /** Latest host scan, in-flight operation and any removal awaiting review. */
  readonly view: HostObservable<State> = this.state

  /** @param skills - Selected host’s skills methods. */
  constructor(private readonly skills: Skills) {}

  /**
   * @param window - Page owner, which receives focus events after external installs.
   * @returns The disposer of the focus listener.
   */
  follow(window: EventTarget): () => void {
    const refresh = () => { void this.refresh() }
    window.addEventListener('focus', refresh)
    refresh()
    return () => { window.removeEventListener('focus', refresh) }
  }

  /**
   * The click that brings the window back also triggers this, so the group stays usable meanwhile.
   * @returns Completion of the next scan, dropped if an action or confirmation took over.
   */
  async refresh(): Promise<void> {
    if (this.isTaken()) return
    const scan = ++this.scan
    const isCurrent = () => this.scan === scan && !this.isTaken()
    try {
      const status = await this.skills.status()
      if (isCurrent()) this.state.set({ status, busy: false })
    } catch (error) {
      if (isCurrent()) this.state.set({ ...this.state.getSnapshot(), error: reasonOf(error) })
    }
  }

  private isTaken(): boolean {
    const { busy, confirmation } = this.state.getSnapshot()
    return busy || confirmation !== undefined
  }

  private async readAfter(failure: string, previous: SkillsStatus): Promise<void> {
    try {
      const status = await this.skills.status()
      this.state.set({ status, busy: false, error: failure })
    } catch (error) {
      this.state.set({ status: previous, busy: false, error: failure + '\n' + reasonOf(error) })
    }
  }

  private available(): SkillsStatus | undefined {
    if (this.isTaken()) return undefined
    return this.state.getSnapshot().status
  }

  /**
   * @param enabled - Install the selection or request confirmation for removing all installed skills.
   * @returns Completion of the request, with any new confirmation in the view.
   */
  async install(enabled: boolean): Promise<void> {
    const status = this.available()
    if (!status) return
    if (!enabled) {
      this.scan++
      this.state.set({ status, busy: false, confirmation: { kind: 'uninstall', removals: status.installed } })
      return
    }
    if (status.selection.mode === 'custom' && !status.selection.skills.length) {
      return this.run(status, { kind: 'select', selection: { mode: 'all' } })
    }
    await this.run(status, { kind: 'reconcile' })
  }

  /** @returns Completion of the non-destructive update. */
  async update(): Promise<void> {
    const status = this.available()
    if (status && status.state !== 'not-installed') await this.run(status, { kind: 'reconcile' })
  }

  /**
   * @param all - Follow all skills, or keep the currently available set as a custom selection.
   * @returns Completion of the change or confirmation request.
   */
  async selectAll(all: boolean): Promise<void> {
    const status = this.available()
    if (!status || status.state === 'not-installed') return
    const selection: Selection = all ? { mode: 'all' } : { mode: 'custom', skills: status.available }
    await this.run(status, { kind: 'select', selection })
  }

  /**
   * @param name - Directory name from the host's list.
   * @param enabled - Whether the custom selection should contain the skill.
   * @returns Completion of the change or confirmation request.
   */
  async toggle(name: string, enabled: boolean): Promise<void> {
    const status = this.available()
    if (!status || status.state === 'not-installed' || status.selection.mode === 'all' || !status.available.includes(name)) return
    const chosen = new Set(status.selection.skills)
    if (enabled) chosen.add(name)
    else chosen.delete(name)
    await this.run(status, { kind: 'select', selection: { mode: 'custom', skills: [...chosen] } })
  }

  /** @returns Completion of only the removal list that the user saw. */
  async confirm(): Promise<void> {
    const { status, confirmation } = this.state.getSnapshot()
    if (status && confirmation) await this.run(status, confirmation)
  }

  /** Keep the last confirmed selection and drop the proposal. */
  cancel(): void {
    const { status, confirmation } = this.state.getSnapshot()
    if (status && confirmation) this.state.set({ status, busy: false })
  }

  private async run(status: SkillsStatus, action: Action): Promise<void> {
    this.scan++
    this.state.set({ status, busy: true })
    try {
      if (action.kind === 'select') {
        const { selection } = action
        const result = 'removals' in action
          ? await this.skills.select(selection, action.removals)
          : await this.skills.select(selection)
        const { confirmationRequired, ...actual } = result
        if (confirmationRequired) {
          const confirmation: Confirmation = { kind: 'select', selection, removals: confirmationRequired.removals }
          this.state.set({ status: actual, busy: false, confirmation })
          return
        }
        this.state.set({ status: actual, busy: false })
        return
      }
      const actual = action.kind === 'reconcile' ? await this.skills.reconcile() : await this.skills.uninstall()
      this.state.set({ status: actual, busy: false })
    } catch (error) {
      await this.readAfter(reasonOf(error), status)
    }
  }
}
