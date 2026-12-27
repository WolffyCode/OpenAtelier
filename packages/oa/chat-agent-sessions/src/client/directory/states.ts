/** What holds now for each conversation that is open, and changing what it runs with. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConfigChange, ConfigOption, SessionRef, SessionState } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import type { AgentChoice } from '../service.ts'

type Category = NonNullable<ConfigOption['category']>

/** In the order they depend on each other: a connection has its own models, and a model its own strengths. */
const CHOSEN: readonly (readonly [category: Category, field: 'supplierId' | 'modelId' | 'strengthId' | 'modeId'])[] = [
  ['supplier', 'supplierId'], ['model', 'modelId'], ['thought_level', 'strengthId'], ['mode', 'modeId'],
]

/** The state each open conversation last told, field by field. */
export class AgentStates {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, SessionState>>(new Map())

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a Session's address in the directory.
   * @param translate - copy of this package.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef, private readonly translate: Translate,
  ) {}

  /** Take in the state a conversation opens with, or let go of it when the conversation closes. */
  set(session: SessionId, state: SessionState | undefined): void {
    const next = new Map(this.current.getSnapshot())
    if (state === undefined) next.delete(session)
    else next.set(session, state)
    this.current.set(next)
  }

  /** Take in the fields that changed; the others hold on. */
  merge(session: SessionId, changes: SessionState): void {
    this.set(session, { ...this.current.getSnapshot().get(session), ...changes })
  }

  /**
   * Have an open conversation go on with other settings.
   * @param session - the conversation.
   * @param choice - what it is to run with; only what differs is changed, each once the one it depends on was.
   * @returns once the agent took them; rejects with the reason in the user's words.
   */
  async configure(session: SessionId, choice: AgentChoice): Promise<void> {
    if (choice.profile) {
      const result = await this.ctx.remote.oaConversation.applyProfile(this.refOf(session), choice.profile)
      if (!result.ok) throw explained(result.error, 'configure', this.translate)
      this.merge(session, { config: result.value })
      return
    }
    let switched = false
    for (const [category, field] of CHOSEN) {
      const value = choice[field]
      const option = this.current.getSnapshot().get(session)?.config?.find(candidate => candidate.category === category)
      if (value === undefined || option === undefined || option.currentValue === value) continue
      await this.change(session, { configId: option.id, value })
      if (category === 'supplier') switched = true
    }
    if (!switched) return
    const { agentId, supplierId, modelId } = choice
    const { hostId } = this.refOf(session)
    const cwd = this.ctx.sessions.list.getSnapshot().byId[session]?.cwd
    if (cwd === undefined) return
    const result = await this.ctx.remote.oaAgentCatalog.options({
      hostId, cwd, agentId, ...(supplierId && { supplierId }), ...(modelId && { modelId }),
    })
    if (!result.ok) throw explained(result.error, 'configure', this.translate)
    for (const option of result.value) {
      const configId = option.id
      const current = this.current.getSnapshot().get(session)?.config?.find(item => item.id === configId)
      if (!current) continue
      const saved = choice.config?.find(change => change.configId === configId)?.value
      const valid = option.type === 'boolean' ? typeof saved === 'boolean' : option.options.some(item => item.value === saved)
      const value = valid && saved !== undefined ? saved : option.currentValue
      if (current.currentValue !== value) await this.change(session, { configId, value })
    }
  }

  /** Give one option of an open conversation another value; the others may follow it. */
  async change(session: SessionId, change: ConfigChange): Promise<void> {
    const result = await this.ctx.remote.oaConversation.configure(this.refOf(session), change)
    if (!result.ok) throw explained(result.error, 'configure', this.translate)
    this.merge(session, { config: result.value })
  }
}
