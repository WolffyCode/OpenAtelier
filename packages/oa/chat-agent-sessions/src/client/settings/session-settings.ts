/** What a conversation runs with, and giving it other settings. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, ConfigOption, MessageId, SessionEntry } from '@openatelier/agent-contracts/public'
import type { AgentHistory } from '../directory/history.ts'
import type { ConversationMarks } from '../directory/marks.ts'
import type { SeatNames } from '../directory/names.ts'
import type { AgentStates } from '../directory/states.ts'
import type { Prompts } from '../send/prompts.ts'
import type { AgentChoice } from '../service.ts'
import { modelName } from '../turns/model-name.ts'

/** What the settings are read from and changed by. */
interface SettingsParts {
  readonly agentOf: (agent: AgentId) => AgentEntry | undefined
  readonly entryOf: (session: SessionId) => SessionEntry | undefined
  /** What was chosen for a blank conversation; undefined for one DSH starts. */
  readonly choiceOf: (draft: SessionId) => AgentChoice | undefined
  readonly names: SeatNames
  readonly states: AgentStates
  readonly history: AgentHistory
  readonly marks: ConversationMarks
  readonly prompts: Prompts
  /** Has the open transcript say that the conversation is on another connection from here. */
  readonly changed: (session: SessionId) => void
}

/** Reads and changes the settings of conversations. */
export class SessionSettings {
  /** @param parts - what the settings are read from and changed by. */
  constructor(private readonly parts: SettingsParts) {}

  /** See `AgentSessionsService.startingSettingsOf`. */
  startingSettingsOf(session: SessionId): AgentChoice | undefined {
    const settings = this.settingsOf(session)
    if (settings === undefined) return undefined
    const { agentId, modeId, personaId } = settings
    const { availability, defaults, suppliers } = this.parts.agentOf(agentId) ?? { availability: 'loading', defaults: {}, suppliers: [] }
    const isUnknown = availability !== 'ready' && defaults.isSupplierSet === undefined
    if (defaults.isSupplierSet !== true && !isUnknown) return settings
    // While it is not known which connection the Host sets, none is named: the other conversation's may be the wrong account.
    const { supplierId } = isUnknown ? {} : defaults
    const supplier = suppliers.find(({ id }) => id === supplierId)
    const model = supplier?.models.find(({ id }) => id === supplier.defaultModelId)
    return {
      agentId, ...supplierId === undefined ? {} : { supplierId }, ...model === undefined ? {} : { modelId: model.id },
      ...model?.defaultStrengthId === undefined ? {} : { strengthId: model.defaultStrengthId },
      ...modeId === undefined ? {} : { modeId }, ...personaId === undefined ? {} : { personaId },
    }
  }

  /** See `AgentSessionsService.settingsOf`. */
  settingsOf(session: SessionId): AgentChoice | undefined {
    const entry = this.parts.entryOf(session)
    if (entry === undefined) return this.parts.choiceOf(session)
    const { agentId, supplierId, modelId, modeId } = entry
    // Only an open conversation tells these.
    const { config, personaId, fallbackModelIds } = this.parts.states.current.getSnapshot().get(session) ?? {}
    const strength = config?.find(option => option.category === 'thought_level')
    return {
      agentId, ...supplierId === undefined ? {} : { supplierId }, ...modelId === undefined ? {} : { modelId },
      ...modeId === undefined ? {} : { modeId }, ...strength?.type === 'select' ? { strengthId: strength.currentValue } : {},
      ...personaId === undefined ? {} : { personaId }, ...fallbackModelIds === undefined ? {} : { fallbackModelIds },
    }
  }

  /** Give an open conversation other settings; its transcript says from where on it has another model. */
  async configure(session: SessionId, choice: AgentChoice): Promise<void> {
    const modelOf = () => {
      const option = this.parts.states.current.getSnapshot().get(session)?.config?.find(({ category }) => category === 'model')
      return option?.type === 'select' ? option : undefined
    }
    const before = modelOf()
    const name = this.changedName(session, choice, before)
    const isOnAnother = choice.supplierId !== undefined && choice.supplierId !== this.parts.entryOf(session)?.supplierId
    const delivery = this.parts.prompts.sending.get(session)
    // A connection change restarts the process. It must not overtake a prompt already handed to it.
    if (isOnAnother && delivery) await delivery.catch(() => undefined)
    const unmark = name === undefined ? undefined : this.markModel(session, name)
    try {
      await this.parts.states.configure(session, choice)
    } finally {
      if (modelOf()?.currentValue !== choice.modelId) unmark?.()
    }
    if (isOnAnother) this.parts.changed(session)
  }

  /** The send already in progress owns the boundary. Its receipt identifies the prompt before the stream renders it. */
  private markModel(session: SessionId, model: string): () => void {
    const previous = this.parts.history.lastPrompt(session)
    const sending = this.parts.prompts.sending.get(session)
    let cancelled = false
    let undo: (() => void) | undefined
    const record = (after: MessageId | undefined) => {
      if (cancelled || after === undefined) return
      undo = this.parts.marks.add(session, { kind: 'model', after, model })
    }
    if (sending === undefined) record(previous)
    else void sending.then(
      (result) => { record(result.ok && !result.value.isQueued ? result.value.messageId : previous) },
      () => { record(previous) },
    )
    return () => { cancelled = true; undo?.() }
  }

  /** What a conversation goes on with from here: another model, or the same one on another connection. */
  private changedName(
    session: SessionId, { agentId, supplierId, modelId }: AgentChoice, before: Extract<ConfigOption, { type: 'select' }> | undefined,
  ): string | undefined {
    if (modelId !== undefined && modelId !== before?.currentValue) {
      return before?.options.find(({ value }) => value === modelId)?.name ?? modelName(this.parts.agentOf(agentId), modelId)
    }
    const isOnAnother = supplierId !== undefined && supplierId !== this.parts.entryOf(session)?.supplierId
    return isOnAnother ? this.parts.names.nameOf(agentId, { agentId, supplierId }) : undefined
  }
}
