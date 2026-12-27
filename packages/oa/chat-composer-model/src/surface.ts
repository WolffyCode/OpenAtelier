/** The state that belongs to a single occurrence of a retained Session. */
import type { Allowance, Choice, Column, ComposerModel, Key, LocationRequest, Snapshot, SwitchChange } from './types.ts'
import type { ComposerSession } from './session.ts'
import { navigate, pickerOf, pickRow, type Cursor, type Movement } from './picker.ts'
import type { ProfilePanel, ProfileRow } from '@openatelier/chat-agent-sessions/client/service'
import { resolvePath, targetMode } from './catalog.ts'

/** Per-surface subscriptions and picker. */
export class Surface implements ComposerModel {
  private cursor: Cursor | null = null
  private snapshot: Snapshot | undefined
  private readonly listeners = new Set<() => void>()
  private readonly requests = new Set<(request: LocationRequest) => void>()
  private readonly unsubscribe: () => void
  private closed = false
  private isModeMenuOpen = false
  private workspace: string | undefined

  /**
   * @param session - the conversation, shared with its other occurrences.
   * @param instance - this occurrence.
   * @param openSettings - opens the settings of a CLI.
   * @param profiles - shared settings and selection for the local Host.
   */
  constructor(
    private readonly session: ComposerSession, private readonly instance: string,
    private readonly openSettings: (cliId: string) => void, readonly profiles?: ProfilePanel,
  ) {
    this.unsubscribe = session.subscribe(() => { this.update() })
  }

  private update() {
    this.snapshot = undefined
    for (const listener of this.listeners) listener()
  }

  getSnapshot = (): Snapshot => {
    if (this.snapshot) return this.snapshot
    const { base, browse } = this.session.read()
    if (!base.canConfigure) this.cursor = null
    if (this.cursor?.column === 'strength' && !resolvePath(browse.clis, this.cursor.path).model?.strengths?.length) {
      this.cursor = { ...this.cursor, column: 'model' }
    }
    const picker = this.cursor ? pickerOf(this.cursor, browse) : null
    let location = base.location
    if (base.phase === 'draft' && this.workspace !== undefined) {
      const project = location.groups.flatMap(group => group.projects).find(item => item.id === this.workspace) ?? null
      location = { ...location, project }
    }
    this.snapshot = { ...base, picker, location, isModeMenuOpen: this.isModeMenuOpen && base.canConfigure }
    return this.snapshot
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  toggle(column: Column) {
    const snapshot = this.getSnapshot()
    if (this.closed || !snapshot.canConfigure) return
    if (this.cursor?.column === column) {  this.close(); return }
    const path = this.cursor?.path ?? snapshot.staged ?? snapshot.current
    if (!path) return
    this.cursor = { path, column }
    this.update()
  }

  /** Show a column whether or not it is shown already. */
  open(column: Column) {
    if (this.cursor?.column !== column) this.toggle(column)
  }

  close() {
    this.cursor = null
    this.update()
  }

  showModes(isOpen: boolean) {
    if (this.closed || this.isModeMenuOpen === isOpen) return
    this.isModeMenuOpen = isOpen
    this.update()
  }

  manage() {
    const { current } = this.getSnapshot()
    const cliId = this.cursor?.path.cliId ?? current?.cliId
    this.close()
    if (cliId !== undefined) this.openSettings(cliId)
  }

  /** Commit a checked profile through the same draft, live and handover paths as the picker. */
  applyProfile({ choice, profile }: ProfileRow): boolean {
    const { current, canConfigure, isSaving } = this.getSnapshot()
    if (this.closed || !choice?.supplierId || !canConfigure || isSaving) return false
    const { agentId: cliId, supplierId, modelId, modeId, strengthId } = choice
    const { browse } = this.session.read()
    const { cli, supplier, model } = resolvePath(browse.clis, { cliId, supplierId, ...(modelId && { modelId }) })
    if (!cli || !supplier || !model || supplier.trouble || supplier.isUnlisted) return false
    const same = current?.cliId === cliId && current.supplierId === supplierId
    const mode = targetMode(cli, modeId ?? (same ? current.modeId : undefined))
    const strength = strengthId ?? (same && current.modelId === model.id ? current.strengthId : undefined)
    const route = browse.recall.selectModel(browse.host, {
      cliId, supplierId, modelId: model.id, ...(mode && { modeId: mode }), ...(strength && { strengthId: strength }),
    }, model)
    if (modeId && modeId !== mode || strengthId && strengthId !== route.strengthId) return false
    this.session.commit({
      ...route, config: choice.config, profile: { id: profile.id, revision: profile.revision },
    }, true, profile.modeId === undefined)
    this.close()
    return true
  }

  private move(movement: Movement) {
    this.cursor = movement.cursor
    if (movement.commit) this.session.commit(movement.commit)
    this.update()
  }

  pick(column: Column, id: string) {
    const { picker, isSaving } = this.getSnapshot()
    if (this.closed || !picker || isSaving) return
    this.move(pickRow(picker, { column, id }, this.session.read().browse))
  }

  pickerKey(key: Key) {
    const { picker, isSaving } = this.getSnapshot()
    if (this.closed || !picker) return false
    const movement = navigate(picker, key, this.session.read().browse)
    if (!movement) return false
    if (!movement.commit || !isSaving) this.move(movement)
    return true
  }

  selectMode(id: string, confirmed = false) {
    const { canConfigure, current, staged, modes } = this.getSnapshot()
    const choice = staged ?? current
    const mode = modes.find(item => item.id === id)
    if (this.closed || !canConfigure || !choice || !mode) return
    if (mode.requiresConfirmation && !mode.isSelected && !confirmed) return
    const next: Choice = { ...choice, modeId: id }
    this.session.commit(next, true)
  }

  cancelSwitch() {
    if (this.closed) return
    this.cursor = null
    this.session.cancelSwitch()
  }

  retrySwitch() {
    if (!this.closed) this.session.retrySwitch()
  }

  refresh() {
    if (this.closed || !this.getSnapshot().canRefresh) return Promise.resolve()
    return this.session.refresh()
  }

  setSwitch(id: string, value: SwitchChange) {
    if (!this.closed && this.getSnapshot().switches.some(entry => entry.id === id)) void this.session.setSwitch(id, value)
  }

  allowances(): Promise<readonly Allowance[] | undefined> {
    return this.session.source.allowances?.() ?? Promise.resolve(undefined)
  }

  onLocationRequest(listener: (request: LocationRequest) => void) {
    this.requests.add(listener)
    return () => { this.requests.delete(listener) }
  }

  private request(value: LocationRequest) {
    if (this.closed || !this.getSnapshot().location.canChange) return
    for (const listener of this.requests) listener(value)
  }

  setWorkspace(id: string | undefined) {
    if (this.closed || id === this.workspace) return
    this.workspace = id
    this.update()
  }

  selectProject(id: string | null) {
    const { unassigned, facts } = this.session.read()
    const workspace = id === null ? unassigned : facts.places.workspaces.find(item => item.workspaceId === id)
    if (workspace) this.request({ kind: 'project', id: workspace.workspaceId })
  }

  chooseOtherDirectory() {
    this.request({ kind: 'other' })
  }

  applyQuickStart(id: string, prompt: string) {
    const { quickStarts, canEdit } = this.getSnapshot()
    const entry = quickStarts.find(item => item.id === id)
    if (!this.closed && canEdit && entry) this.session.source.setDraft(prompt, this.instance)
  }

  dispose() {
    this.closed = true
    this.unsubscribe()
    this.listeners.clear()
    this.requests.clear()
    this.cursor = null
  }
}
