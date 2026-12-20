/** State shared by all mounted occurrences of one retained conversation. */
import { HarnessError, errorMessage } from '@deepseek-ai/dsh-error'
import { COMPOSER_KEYS, hintOf } from './behavior.ts'
import { chosenOf, type Cli, type Recall, resolvePath, usable } from './catalog.ts'
import { roster, type Browse } from './picker.ts'
import { contextOf, locationOf, STARTERS, type Meter, type Places } from './projections.ts'
import type { Choice, Conversation, ComposerError, Phase, SendState, Snapshot } from './types.ts'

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
  busy: boolean
  blocked: boolean
}

/** Operations over a retained session. */
export interface Source extends Conversation {
  read(): Facts
  subscribe(listener: () => void): () => void
  refresh(): Promise<void>
  setDraft(text: string, instance: string): void
  submit(mode: 'steer' | 'queue', source: 'enter' | 'click'): void
}

function available(clis: readonly Cli[], choice: Choice | null) {
  const { cli, supplier, model } = resolvePath(clis, choice)
  if (!cli || !usable(cli) || !supplier || supplier.status === 'unavailable' || !model) return false
  return !choice?.strengthId || model.strengths?.some(item => item.id === choice.strengthId) === true
}

function sendState(facts: Facts, readiness: Snapshot['readiness'], saving: boolean): SendState {
  const empty = !facts.draft.trim() && !facts.attachments
  const running = facts.phase === 'running'
  if (running && empty) return { action: 'stop', disabledReason: null }
  let action: SendState['action'] = running ? 'steer' : 'send'
  if (facts.phase === 'awaiting') action = 'rejectWithText'
  if (facts.busy || saving) return { action, disabledReason: 'busy' }
  if (readiness !== 'ready') return { action, disabledReason: readiness }
  if (facts.blocked) return { action, disabledReason: 'blocked' }
  return { action, disabledReason: empty ? 'empty' : null }
}

/** One selection transaction at a time. The original route stays authoritative until acknowledgement. */
export class ComposerSession {
  private staged: Choice | null = null
  private saving = false
  private refreshing = false
  private error: ComposerError | null = null
  private readonly listeners = new Set<() => void>()
  private readonly stop: () => void
  private disposed = false

  constructor(readonly source: Source, private readonly recall: Recall) {
    this.stop = source.subscribe(() => { this.publish() })
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish() {
    if (this.disposed) return
    for (const listener of this.listeners) listener()
  }

  read() {
    const facts = this.source.read()
    const { current, clis, phase, places } = facts
    const draft = phase === 'draft'
    const selected = this.staged ?? current
    const { cli } = resolvePath(clis, current)
    const canConfigure = draft || cli?.capabilities.includes('configure') === true
    const canCarry = cli?.capabilities.includes('carry') === true
    const browse: Browse = { current, clis, draft, recall: this.recall, host: places.hostId, canCarry }
    const chosen = chosenOf(clis, selected, facts.loading)
    const { location, unassigned } = locationOf(places, draft)
    const modes = (resolvePath(clis, selected).cli?.modes ?? []).map(mode => ({
      ...mode, isSelected: mode.id === selected?.modeId,
    }))
    const isSaving = facts.saving || this.saving
    const canEdit = !facts.busy && !facts.blocked && location.host?.online === true
    let readiness: Snapshot['readiness'] = 'none'
    if (facts.loading) readiness = 'loading'
    else if (available(clis, selected)) readiness = 'ready'
    const send = sendState(facts, readiness, isSaving)
    const clisForMenu = roster(browse, selected)
    const showStarters = draft && location.project && !facts.draft && !facts.attachments
    const base: Omit<Snapshot, 'picker'> = {
      phase, location, quickStarts: showStarters ? STARTERS : [], hint: hintOf(phase, readiness),
      context: contextOf(facts.meter, resolvePath(clis, current).model?.label ?? current?.modelId),
      send, canEdit, queueKey: COMPOSER_KEYS.running[1].key, readiness, clis: clisForMenu,
      current, staged: this.staged, chosen, modes, canConfigure, canCarry,
      canRefresh: clisForMenu.some(entry => entry.isDisabled) || readiness === 'none' || !!facts.error,
      isRefreshing: this.refreshing, isSaving, canSend: canEdit && send.action !== 'stop' && !send.disabledReason,
      error: this.error ?? facts.error,
    }
    return { base, browse, unassigned, facts }
  }

  private async save(choice: Choice, operation: () => Promise<void>, kind: ComposerError['kind'] = 'model') {
    this.saving = true
    this.error = null
    this.publish()
    try {
      await operation()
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

  commit(choice: Choice, confirmed = false) {
    const { base, browse } = this.read()
    if (this.disposed || base.isSaving || !base.canConfigure || !available(browse.clis, choice)) return
    const target = resolvePath(browse.clis, choice).cli
    const mode = target?.modes.find(entry => entry.id === choice.modeId)
    if (mode?.requiresConfirmation && !confirmed && base.current?.modeId !== mode.id && this.staged?.modeId !== mode.id) return
    if (!browse.draft && base.current?.cliId !== choice.cliId) {
      this.staged = choice
      this.error = null
      this.publish()
      return
    }
    const configure = this.source.configure?.bind(this.source)
    const kind = choice.modeId !== base.current?.modeId ? 'mode' : 'model'
    if (configure) void this.save(choice, () => configure(choice), kind)
  }

  cancelSwitch() {
    if (this.disposed || this.saving) return
    this.staged = null
    this.error = null
    this.publish()
  }

  async submit(mode: 'steer' | 'queue', source: 'enter' | 'click') {
    const { base, facts } = this.read()
    if (this.disposed || !base.canSend || facts.phase === 'awaiting') return
    const choice = this.staged
    if (!choice) {
      this.source.submit(mode, source)
      return
    }
    const { hostId, sessionId } = facts.places
    await this.save(choice, async () => {
      if (!this.source.switchAndSend || facts.attachments) {
        throw new HarnessError('当前无法切换会话并发送', 'OA_COMPOSER_SWITCH_UNAVAILABLE')
      }
      const input = { ...choice, ...base.canCarry ? { carryFrom: { hostId, sessionId } } : {} }
      await this.source.switchAndSend(input, facts.draft)
    })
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
