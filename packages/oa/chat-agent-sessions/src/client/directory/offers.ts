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
 * @param choice - what was chosen.
 * @param offer - what there is to choose from now, undefined while it is not known.
 * @returns the choice as it can be sent.
 */
export function stillOffered(choice: AgentChoice, offer: DraftOffer | undefined): AgentChoice {
  if (offer === undefined) return choice
  const { personaId, config = [], ...rest } = choice
  const kept = config.filter(({ configId, value }) => offer.options.some(option => option.id === configId
    && (option.type === 'select' ? option.options.some(entry => entry.value === value) : typeof value === 'boolean')))
  return {
    ...rest, ...offer.personas.some(({ id }) => id === personaId) && personaId !== undefined ? { personaId } : {},
    ...kept.length === 0 ? {} : { config: kept },
  }
}

/** The offers of the blank conversations on screen. */
export class DraftOffers {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, DraftOffer>>(new Map())
  private readonly asked = new Map<SessionId, { readonly key: string; readonly answer: Promise<DraftOffer | undefined> }>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param queryOf - what a blank conversation would start now, undefined for one that is DSH's.
   */
  constructor(private readonly ctx: Context, private readonly queryOf: (draft: SessionId) => OptionsQuery | undefined) {}

  /** Ask again when the choice or the directory changed. */
  look(draft: SessionId): void {
    const query = this.queryOf(draft)
    const key = query === undefined ? undefined : JSON.stringify(query)
    if (this.asked.get(draft)?.key === key) return
    this.tell(draft, undefined)
    if (query === undefined || key === undefined) {
      this.asked.delete(draft)
      return
    }
    const answer = this.ask(query).then((offer) => {
      if (this.asked.get(draft)?.key === key) this.tell(draft, offer)
      return offer
    }, (error: unknown) => {
      console.warn('[agent-sessions] what a conversation can start with could not be read', error)
      return undefined
    })
    this.asked.set(draft, { key, answer })
  }

  /**
   * Wait for what a blank conversation can be started with.
   * @param draft - the conversation.
   * @returns the offer, undefined for one no agent starts or when it could not be read.
   */
  async of(draft: SessionId): Promise<DraftOffer | undefined> {
    this.look(draft)
    return this.asked.get(draft)?.answer
  }

  private async ask(query: OptionsQuery): Promise<DraftOffer> {
    const { hostId, agentId, cwd } = query
    const { oaAgentCatalog } = this.ctx.remote
    const [listed, options] = await Promise.all([
      oaAgentCatalog.list({ hostId, ...cwd === undefined ? {} : { cwd } }), oaAgentCatalog.options(query),
    ])
    const agent = listed.ok ? listed.value.find(({ id }) => id === agentId) : undefined
    // An agent without switches of its own refuses the question, which is an answer as well.
    return { personas: agent?.personas ?? [], options: options.ok ? options.value : [] }
  }

  private tell(draft: SessionId, offer: DraftOffer | undefined): void {
    const next = new Map(this.current.getSnapshot())
    if (offer === undefined) {
      if (!next.delete(draft)) return
    } else next.set(draft, offer)
    this.current.set(next)
  }
}
