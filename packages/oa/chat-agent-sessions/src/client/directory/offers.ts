/**
 * What a blank conversation can be started with beyond connection, model and mode. It depends on the directory and the
 * model chosen so far, so it is asked for per conversation, unlike the catalog every conversation shares.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OptionsQuery } from '@openatelier/agent-contracts/public'
import type { AgentChoice, DraftOffer } from '../service.ts'

/**
 * Leave out what is not offered any more, as after another directory or model was chosen: the Host would refuse it all.
 * What is not known to be gone stays, so nothing the user set is dropped without a word.
 * @param choice - what was chosen.
 * @param offer - what there is to choose from now.
 * @returns the choice as it can be sent.
 */
export function stillOffered(choice: AgentChoice, { personas, options }: DraftOffer = {}): AgentChoice {
  const { personaId, config = [], ...rest } = choice
  const isPersonaKept = personaId !== undefined && (personas === undefined || personas.some(({ id }) => id === personaId))
  const kept = options === undefined ? config : config.filter(({ configId, value }) => options.some(option => option.id === configId
    && (option.type === 'select' ? option.options.some(entry => entry.value === value) : typeof value === 'boolean')))
  return { ...rest, ...isPersonaKept ? { personaId } : {}, ...kept.length === 0 ? {} : { config: kept } }
}

/** One question about a blank conversation. */
interface Asked {
  readonly key: string
  readonly answer: Promise<DraftOffer>
  /** Set once a part of the answer could not be read. */
  isIncomplete?: true
}

/** An agent without switches of its own refuses the question, which is an answer as well. */
const WITHOUT_SWITCHES: ReadonlySet<string> = new Set(['oa/unsupported'])

function warn(error: unknown): void {
  console.warn('[agent-sessions] what a conversation can start with could not be read', error)
}

/** The offers of the blank conversations on screen. */
export class DraftOffers {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, DraftOffer>>(new Map())
  private readonly asked = new Map<SessionId, Asked>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param queryOf - what a blank conversation would start now, undefined for one that is DSH's.
   */
  constructor(private readonly ctx: Context, private readonly queryOf: (draft: SessionId) => OptionsQuery | undefined) {}

  /** Ask again when the choice or the directory changed. Called on every change of the conversation, typing included. */
  look(draft: SessionId): void {
    const query = this.queryOf(draft)
    if (query === undefined) {
      this.asked.delete(draft)
      this.tell(draft, undefined)
      return
    }
    const key = JSON.stringify(query)
    if (this.asked.get(draft)?.key === key) return
    this.tell(draft, {})
    // Each part shows as soon as it is there: the agent is started to say what switches it has.
    const learn = (part: DraftOffer): DraftOffer => {
      if (this.asked.get(draft) === asked) this.tell(draft, { ...this.current.getSnapshot().get(draft), ...part })
      return part
    }
    const parts = [this.personasOf(query), this.optionsOf(query)].map(part => part.then(learn))
    const asked: Asked = { key, answer: Promise.all(parts).then(([personas, options]) => ({ ...personas, ...options })) }
    this.asked.set(draft, asked)
    void asked.answer.then(({ personas, options }) => {
      if (personas === undefined || options === undefined) asked.isIncomplete = true
    })
  }

  /** Ask also for what could not be read. Every time may start the agent, so only for something the user does. */
  lookAgain(draft: SessionId): void {
    if (this.asked.get(draft)?.isIncomplete === true) this.asked.delete(draft)
    this.look(draft)
  }

  /**
   * Wait for what a blank conversation can be started with.
   * @param draft - the conversation.
   * @returns the offer, without the parts that could not be read; undefined for one no agent starts.
   */
  async of(draft: SessionId): Promise<DraftOffer | undefined> {
    this.lookAgain(draft)
    return this.asked.get(draft)?.answer
  }

  private async personasOf({ hostId, agentId, cwd }: OptionsQuery): Promise<DraftOffer> {
    try {
      const listed = await this.ctx.remote.oaAgentCatalog.list({ hostId, agentId, ...cwd === undefined ? {} : { cwd } })
      if (!listed.ok) throw listed.error
      return { personas: listed.value.find(({ id }) => id === agentId)?.personas ?? [] }
    } catch (error) {
      warn(error)
      return {}
    }
  }

  private async optionsOf(query: OptionsQuery): Promise<DraftOffer> {
    try {
      const options = await this.ctx.remote.oaAgentCatalog.options(query)
      if (options.ok) return { options: options.value }
      if (WITHOUT_SWITCHES.has(options.error.code)) return { options: [] }
      throw options.error
    } catch (error) {
      warn(error)
      return {}
    }
  }

  private tell(draft: SessionId, offer: DraftOffer | undefined): void {
    const next = new Map(this.current.getSnapshot())
    if (offer === undefined) {
      if (!next.delete(draft)) return
    } else next.set(draft, offer)
    this.current.set(next)
  }
}
