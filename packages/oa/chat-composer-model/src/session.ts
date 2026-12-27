/** State shared by all mounted occurrences of one retained conversation. */
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { EnterKeys } from '@openatelier/chat-agent-sessions/client/service'
import { hintOf } from './behavior.ts'
import { chosenOf, type Cli, type Recall, resolvePath, usable } from './catalog.ts'
import { UNSETTLED, type Finding, type Hold } from './hold.ts'
import { handoverNote, isHandover, permittedRoute, roster, type Browse } from './picker.ts'
import { contextOf, locationOf, STARTERS, type Meter, type Places } from './projections.ts'
import type { AgentSwitch, Allowance, Choice, Conversation, ComposerError, Handover, Phase, Snapshot, SwitchChange } from './types.ts'

const CLAUDE_CODE = 'claude-code'
const PLAN_MODE = 'plan_mode'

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
  /** What each Enter does while a turn runs. */
  enterKeys: EnterKeys
  busy: boolean
  blocked: boolean
  /** A command sent, by the composer or beside it, is not answered yet: it may still change a setting. */
  isCommandRunning: boolean
  /** The first message is on its way with what was chosen. */
  isStarting: boolean
  canSwitch: boolean
  /** Where the next message takes the conversation, as far as that is settled. */
  move?: Pick<Handover, 'phase' | 'reason'> & { readonly to: Choice }
  /** How much the agent left running. */
  tasks?: number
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
  setDraft(text: string, instance: string): void
  /** Gives one of the switches another value; the change arrives through {@link read}. */
  setSwitch(id: string, value: SwitchChange): Promise<void>
  /** Has the next message take the conversation to somebody else, or leaves it where it is. */
  plan?(to: Choice | undefined): void
  /** Absent for a conversation whose agent has no account to ask about. */
  allowances?(): Promise<readonly Allowance[] | undefined>
}

function exists(clis: readonly Cli[], choice: Choice | null) {
  const { cli, supplier, model } = resolvePath(clis, choice)
  if (!cli || !usable(cli) || !supplier || !model) return false
  return !choice?.strengthId || model.strengths?.some(item => item.id === choice.strengthId) === true
}

function isSameChoice(left: Choice, right: Choice): boolean {
  return left.cliId === right.cliId && left.supplierId === right.supplierId && left.modelId === right.modelId
    && left.strengthId === right.strengthId && left.modeId === right.modeId
}

/** One selection transaction at a time. The original route stays authoritative until acknowledgement. */
export class ComposerSession {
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
    this.completeMove()
    this.lookForHold()
    for (const listener of this.listeners) listener()
  }

  /** One asked for without a mode gets the one that lets it do no more than now. */
  private completeMove() {
    const { move } = this.source.read()
    if (move?.phase !== 'chosen' || move.to.modeId !== undefined) return
    const { browse } = this.read()
    const { model } = resolvePath(browse.clis, move.to)
    const route = permittedRoute(this.recall.selectModel(browse.host, move.to, model), browse)
    this.source.plan?.(route?.modeId === undefined ? undefined : route)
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
    const { move, tasks = 0 } = facts
    const staged = move !== undefined && move.phase !== 'failed' ? move.to : null
    const selected = staged ?? current
    const { cli } = resolvePath(clis, current)
    const { isChangingDirectory } = this
    const isLocked = isChangingDirectory || isStarting || move?.phase === 'leaving'
    const canConfigure = !isLocked && (draft || facts.canSwitch || cli?.capabilities.includes('configure') === true)
    const browse: Browse = {
      current, clis, draft, recall: this.recall, host: places.hostId,
      canSwitch: facts.canSwitch, staged, tasks,
    }
    const chosen = chosenOf(clis, selected, facts.loading)
    // Claude's permission is a return mode while planning. Even that row must remain selectable.
    const plan = selected?.config?.find(item => item.configId === PLAN_MODE)
    const activePlan = staged ? undefined : facts.switches?.find(item => item.category === 'planning')
    const isClaudePlanning = selected?.cliId === CLAUDE_CODE && (activePlan?.currentValue ?? plan?.value) === true
    const modes = (resolvePath(clis, selected).cli?.modes ?? []).map(mode => ({
      ...mode, isSelected: !isClaudePlanning && mode.id === selected?.modeId,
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
    const hint = hintOf(phase, canSend ? readiness : 'none', facts.enterKeys, staged !== null)
    const isInTurn = phase === 'running' || phase === 'awaiting'
    const isMessage = isInTurn && facts.draft.trim() !== '' && !facts.draft.trimStart().startsWith('/')
    const base: Omit<Snapshot, 'picker' | 'isModeMenuOpen'> = {
      phase, location, quickStarts: showStarters ? STARTERS : [], hint,
      sends: isMessage ? hint.parts[0]?.action ?? null : null,
      context: contextOf(facts.meter, resolvePath(clis, current).model?.label ?? current?.modelId),
      canEdit, readiness, clis: clisForMenu,
      current, staged, chosen, modes, canConfigure, isChangingDirectory, isStarting,
      canSetSwitches: !isChangingDirectory && !isStarting && !isSaving,
      canRefresh: clisForMenu.some(entry => entry.isDisabled) || readiness === 'none' || !!facts.error,
      isRefreshing: this.refreshing, isSaving, switches: facts.switches ?? [],
      error: this.error ?? facts.error, handover: move === undefined ? null : this.handoverOf(move, browse),
    }
    return { base, browse, unassigned, facts, isClaudePlanning }
  }

  private handoverOf({ to, phase, reason }: NonNullable<Facts['move']>, browse: Browse): Handover {
    return {
      ...handoverNote(browse, to), phase, from: resolvePath(browse.clis, browse.current).cli?.label ?? '',
      ...reason === undefined ? {} : { reason },
    }
  }

  private async save(
    choice: Choice, kind: ComposerError['kind'], preference: 'keep' | 'set' | 'clear', exitLivePlan: boolean,
  ) {
    if (!this.source.configure) return
    this.saving = true
    this.error = null
    this.publish()
    try {
      await this.source.configure(choice)
      // The active agent uses the chosen permission when it leaves planning, not when the permission is recorded.
      if (exitLivePlan) await this.source.setSwitch(PLAN_MODE, false)
      if (this.disposed) return
      const { modeId, ...route } = choice
      const host = this.source.read().places.hostId
      if (preference === 'keep') this.recall.remember(host, choice, 'model')
      else this.recall.remember(host, preference === 'clear' || !modeId ? route : choice)
    } catch (error) {
      this.error = { kind, message: errorMessage(error) }
    } finally {
      this.saving = false
      this.publish()
    }
  }

  commit(selection: Choice, selectsMode = false, clearMode = false) {
    const { base, browse, isClaudePlanning } = this.read()
    if (this.disposed || base.isSaving || !base.canConfigure) return
    const { staged, current } = base
    // The mode the user picked for whoever goes on stays while they look for another model there.
    const keepsMode = staged?.cliId === selection.cliId && staged.supplierId === selection.supplierId && staged.modeId !== undefined
    const kept = keepsMode ? { ...selection, modeId: staged.modeId } : permittedRoute(selection, browse)
    const choice = selectsMode ? selection : kept
    if (!choice || !exists(browse.clis, choice)) return
    this.error = null
    const moving = !browse.draft && current !== null && (current.cliId !== choice.cliId || current.supplierId !== choice.supplierId)
    const selectsPermission = selectsMode && !clearMode && choice.cliId === CLAUDE_CODE
    const leavesPlan = selectsPermission && isClaudePlanning
    const saved = moving || selectsPermission ? this.recall.savedSwitches(browse.host, choice) : []
    let config = choice.config
    if (moving && !choice.profile) config = keepsMode ? staged.config : saved
    if (leavesPlan || selectsPermission && saved.some(item => item.configId === PLAN_MODE && item.value === true)) {
      const others = (config ?? []).filter(item => item.configId !== PLAN_MODE)
      config = [...others, { configId: PLAN_MODE, value: false }]
    }
    const target = config?.length ? { ...choice, config } : choice
    if (isHandover(browse, choice)) {
      if (choice.modeId !== undefined) this.source.plan?.(target)
      return
    }
    if (base.handover !== null) this.source.plan?.(undefined)
    if (!leavesPlan && !choice.profile && current !== null && isSameChoice(current, choice)) return
    if (!browse.draft && resolvePath(browse.clis, current).cli?.capabilities.includes('configure') !== true) return
    const kind = leavesPlan || choice.modeId !== base.current?.modeId ? 'mode' : 'model'
    const preference = clearMode ? 'clear' : 'set'
    void this.save(target, kind, selectsMode && !moving ? preference : 'keep', leavesPlan && !browse.draft && !moving)
  }

  async setSwitch(id: string, value: SwitchChange) {
    const { base, browse } = this.read()
    if (this.disposed || !base.canSetSwitches) return
    this.saving = true
    this.error = null
    this.publish()
    try {
      await this.source.setSwitch(id, value)
      const own = base.switches.find(entry => entry.id === id && entry.kind === 'own')
      if (base.current && own && typeof value !== 'object') this.recall.remember(browse.host, base.current, { configId: id, value })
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

  /** Leave the conversation where it is. */
  cancelSwitch() {
    const { move } = this.source.read()
    if (this.disposed || move === undefined) return
    this.source.plan?.(undefined)
  }

  /** Have the next message try once more to take the conversation there. */
  retrySwitch() {
    const { move } = this.source.read()
    if (this.disposed || move === undefined) return
    this.source.plan?.(move.to)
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
