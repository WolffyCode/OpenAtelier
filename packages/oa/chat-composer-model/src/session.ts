/** State shared by all mounted occurrences of one retained conversation. */
import { errorMessage } from '@deepseek-ai/dsh-error'
import { COMPOSER_KEYS, hintOf } from './behavior.ts'
import { chosenOf, type Cli, type Recall, resolvePath, usable } from './catalog.ts'
import { UNSETTLED, type Finding, type Hold } from './hold.ts'
import { permittedRoute, roster, type Browse } from './picker.ts'
import { contextOf, locationOf, STARTERS, type Meter, type Places } from './projections.ts'
import type { AgentSwitch, Allowance, Choice, Conversation, ComposerError, Phase, Snapshot, SwitchChange } from './types.ts'

/** Current provider data and editor facts. */
export interface Facts {
  clis: readonly Cli[]
  current: Choice | null
  error: ComposerError | null
  loading: boolean
  saving: boolean
  phase: Phase
  places: Places
  meter: Meter
  draft: string
  attachments: boolean
  /** The draft is a message taken back from the queue. */
  isTakenBack: boolean
  busy: boolean
  blocked: boolean
  /** A command sent, by the composer or beside it, is not answered yet: it may still change a setting. */
  isCommandRunning: boolean
  /** The first message is on its way with what was chosen. */
  isStarting: boolean
  canSwitch: boolean
  /** What else the agent lets the user set. */
  switches?: readonly AgentSwitch[]
}

/** Operations over a retained session. */
export interface Source extends Pick<Conversation, 'configure'> {
  read(): Facts
  subscribe(listener: () => void): () => void
  /** What keeps the conversation from being talked in, as far as that is known now. */
  findHold(): Finding
  refresh(): Promise<void>
  /** Has the connections something is wrong with looked at again; what is found arrives through {@link read}. */
  recheck?(): void
  setDraft(text: string, instance: string): void
  /** Gives one of the switches another value; the change arrives through {@link read}. */
  setSwitch?(id: string, value: SwitchChange): Promise<void>
  /** Absent for a conversation whose agent has no account to ask about. */
  allowances?(): Promise<readonly Allowance[] | undefined>
}

function exists(clis: readonly Cli[], choice: Choice | null) {
  const { cli, supplier, model } = resolvePath(clis, choice)
  if (!cli || !usable(cli) || !supplier || !model) return false
  return !choice?.strengthId || model.strengths?.some(item => item.id === choice.strengthId) === true
}

/** One selection transaction at a time. The original route stays authoritative until acknowledgement. */
export class ComposerSession {
  private staged: Choice | null = null
  private modeChosen = false
  private saving = false
  private isChangingDirectory = false
  private refreshing = false
  private error: ComposerError | null = null
  private readonly listeners = new Set<() => void>()
  private readonly stop: () => void
  private disposed = false
  /** What keeps the conversation from being talked in; undefined while nothing does. */
  hold: Hold | undefined

  constructor(readonly source: Source, private readonly recall: Recall) {
    this.stop = source.subscribe(() => { this.publish() })
    this.lookForHold()
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish() {
    if (this.disposed) return
    this.lookForHold()
    for (const listener of this.listeners) listener()
  }

  /** What was found stands while a CLI is being looked at again, except that it was removed: now it is there. */
  private lookForHold() {
    const found = this.source.findHold()
    const isStanding = this.hold !== undefined && this.hold.kind !== 'cli-removed'
    if (found === UNSETTLED && isStanding) return
    this.hold = found === UNSETTLED ? undefined : found
  }

  read() {
    const facts = this.source.read()
    const { current, clis, phase, places, isStarting } = facts
    const draft = phase === 'draft'
    const selected = this.staged ?? current
    const { cli } = resolvePath(clis, current)
    const { isChangingDirectory } = this
    const canConfigure = !isChangingDirectory && !isStarting && (draft || cli?.capabilities.includes('configure') === true)
    const canCarry = cli?.capabilities.includes('carry') === true
    const browse: Browse = {
      current, clis, draft, modeChosen: this.modeChosen, recall: this.recall, host: places.hostId, canCarry, canSwitch: facts.canSwitch,
    }
    const chosen = chosenOf(clis, selected, facts.loading)
    const modes = (resolvePath(clis, selected).cli?.modes ?? []).map(mode => ({
      ...mode, isSelected: mode.id === selected?.modeId,
    }))
    const isSaving = facts.saving || this.saving
    const isSettled = !isChangingDirectory && !isSaving && !facts.busy && !facts.isCommandRunning
    const { location, unassigned } = locationOf(places, draft && isSettled)
    const canEdit = !facts.busy && !facts.blocked && location.host?.online === true
    let readiness: Snapshot['readiness'] = 'none'
    if (facts.loading) readiness = 'loading'
    // A started conversation shows what it runs with, also when that is no longer offered, and a blank one has to be able to
    // leave a connection or model that is gone for another of its CLI.
    else if (exists(clis, selected) || (cli !== undefined && (!draft || usable(cli)))) readiness = 'ready'
    // Enter sends nothing without a model. Whether its connection works is told by the conversation.
    const canSend = !draft || readiness !== 'ready' || exists(clis, selected)
    const clisForMenu = roster(browse, selected)
    const showStarters = draft && !facts.draft && !facts.attachments
    const base: Omit<Snapshot, 'picker' | 'isModeMenuOpen'> = {
      phase, location, quickStarts: showStarters ? STARTERS : [], hint: hintOf(phase, canSend ? readiness : 'none', facts.isTakenBack),
      context: contextOf(facts.meter, resolvePath(clis, current).model?.label ?? current?.modelId),
      canEdit, queueKey: COMPOSER_KEYS.running[1].key, readiness, clis: clisForMenu,
      current, staged: this.staged, chosen, modes, canConfigure, canCarry, isChangingDirectory, isStarting,
      canSetSwitches: !isChangingDirectory && !isStarting && !isSaving,
      canRefresh: clisForMenu.some(entry => entry.isDisabled) || readiness === 'none' || !!facts.error,
      isRefreshing: this.refreshing, isSaving, switches: facts.switches ?? [],
      error: this.error ?? facts.error,
    }
    return { base, browse, unassigned, facts }
  }

  private async save(choice: Choice, configure: (choice: Choice) => Promise<void>, kind: ComposerError['kind'] = 'model') {
    this.saving = true
    this.error = null
    this.publish()
    try {
      await configure(choice)
      if (this.disposed) return
      this.recall.remember(this.source.read().places.hostId, choice)
      this.staged = null
    } catch (error) {
      this.error = { kind, message: errorMessage(error) }
    } finally {
      this.saving = false
      this.publish()
    }
  }

  commit(selection: Choice, selectsMode = false) {
    const { base, browse } = this.read()
    if (this.disposed || base.isSaving || !base.canConfigure) return
    const choice = selectsMode ? selection : permittedRoute(selection, browse)
    if (!choice || !exists(browse.clis, choice)) return
    if (selectsMode) this.modeChosen = true
    if (!browse.draft && base.current?.cliId !== choice.cliId) {
      this.staged = choice
      this.error = null
      this.publish()
      return
    }
    const configure = this.source.configure?.bind(this.source)
    const kind = choice.modeId !== base.current?.modeId ? 'mode' : 'model'
    if (configure) void this.save(choice, configure, kind)
  }

  async setSwitch(id: string, value: SwitchChange) {
    if (this.disposed || !this.read().base.canSetSwitches) return
    this.saving = true
    this.error = null
    this.publish()
    try {
      await this.source.setSwitch?.(id, value)
    } catch (error) {
      this.error = { kind: 'mode', message: errorMessage(error) }
    } finally {
      this.saving = false
      this.publish()
    }
  }

  /**
   * Have nothing set while the directory changes. It cannot change either while something is being set, so whatever goes
   * along to the other directory is all there is.
   * @returns what ends it; undefined when the directory cannot change now.
   */
  lockForDirectory(): (() => void) | undefined {
    if (this.disposed || !this.read().base.location.canChange) return undefined
    this.isChangingDirectory = true
    this.publish()
    return () => {
      this.isChangingDirectory = false
      this.publish()
    }
  }

  cancelSwitch() {
    if (this.disposed || this.saving) return
    this.staged = null
    this.error = null
    this.publish()
  }

  async refresh() {
    if (this.refreshing || this.disposed) return
    this.refreshing = true
    this.error = null
    this.publish()
    try {
      await this.source.refresh()
    } catch (error) {
      this.error = { kind: 'refresh', message: errorMessage(error) }
    } finally {
      this.refreshing = false
      this.publish()
    }
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.listeners.clear()
  }
}
