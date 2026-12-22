/**
 * What a blank conversation can be started with beyond connection, model and mode. It depends on the directory and the
 * model chosen so far, so it is asked for per conversation, unlike the catalog every conversation shares.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ConfigOption, OptionsQuery } from '@openatelier/agent-contracts/public'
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

/**
 * Tell what {@link stillOffered} leaves out.
 * @param choice - what was chosen.
 * @param offer - what there is to choose from now.
 * @returns the definition and the switches that are known to be gone; empty when none is.
 */
export function notOffered(choice: AgentChoice, offer?: DraftOffer): Pick<AgentChoice, 'personaId' | 'config'> {
  const { personaId, config = [] } = choice
  const kept = stillOffered(choice, offer)
  const gone = config.filter(change => kept.config?.includes(change) !== true)
  return {
    ...personaId === undefined || kept.personaId === personaId ? {} : { personaId }, ...gone.length === 0 ? {} : { config: gone },
  }
}

/** What was asked about a blank conversation, and what is known of it by now. */
interface Asked {
  readonly key: string
  readonly query: OptionsQuery
  offer: DraftOffer
  /** Settles once every part was asked for, whether or not it could be read. */
  answer: Promise<DraftOffer>
  isOver: boolean
}

/** An agent without switches of its own refuses the question, which is an answer as well. */
const WITHOUT_SWITCHES: ReadonlySet<string> = new Set(['oa/unsupported'])

/** The agent could not be reached, or the Host gave up waiting for its answer. */
const UNREACHED: ReadonlySet<string> = new Set(['oa/offline', 'oa/timeout'])

/** The Host gives up after some seconds while the agent still looks at the directory; by the second time it mostly has. */
async function askTwice<T>(ask: () => Promise<RemoteResult<T>>): Promise<RemoteResult<T>> {
  const first = await ask()
  return !first.ok && UNREACHED.has(first.error.code) ? ask() : first
}

function warn(error: unknown): void {
  console.warn('[agent-sessions] what a conversation can start with could not be read', error)
}

/** The offers of the blank conversations on screen. */
export class DraftOffers {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, DraftOffer>>(new Map())
  /** Every switch offered so far by its id, to name one that is not offered any more. */
  readonly seen = new Map<string, ConfigOption>()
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
    const asked: Asked = { key, query, offer: {}, answer: Promise.resolve({}), isOver: false }
    this.asked.set(draft, asked)
    this.tell(draft, asked.offer)
    this.fill(draft, asked)
  }

  /** Ask also for what could not be read. Every time may start the agent, so only for something the user does. */
  lookAgain(draft: SessionId): void {
    const before = this.asked.get(draft)
    this.look(draft)
    const asked = this.asked.get(draft)
    if (asked !== undefined && asked === before && asked.isOver) this.fill(draft, asked)
  }

  /** Ask for the parts not known yet. Each shows as soon as it is there: the agent is started to say what switches it has. */
  private fill(draft: SessionId, asked: Asked): void {
    const { query, offer: { personas, options } } = asked
    const learn = (part: DraftOffer): void => {
      asked.offer = { ...asked.offer, ...part }
      if (this.asked.get(draft) === asked) this.tell(draft, asked.offer)
    }
    const parts: Promise<void>[] = []
    if (personas === undefined) parts.push(this.personasOf(query).then(learn))
    if (options === undefined) parts.push(this.optionsOf(query).then(learn))
    if (parts.length === 0) return
    asked.isOver = false
    asked.answer = Promise.all(parts).then(() => {
      asked.isOver = true
      return asked.offer
    })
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

  private async personasOf({ hostId, agentId, cwd, supplierId }: OptionsQuery): Promise<DraftOffer> {
    try {
      const listed = await askTwice(() => this.ctx.remote.oaAgentCatalog.list({ hostId, agentId, ...cwd === undefined ? {} : { cwd } }))
      if (!listed.ok) throw listed.error
      const agent = listed.value.find(({ id }) => id === agentId)
      const supplier = agent?.suppliers.find(({ id }) => id === (supplierId ?? agent.defaults.supplierId))
      return { personas: supplier?.personas ?? agent?.personas ?? [] }
    } catch (error) {
      warn(error)
      return {}
    }
  }

  private async optionsOf(query: OptionsQuery): Promise<DraftOffer> {
    try {
      const options = await askTwice(() => this.ctx.remote.oaAgentCatalog.options(query))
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
    } else {
      next.set(draft, offer)
      for (const option of offer.options ?? []) this.seen.set(option.id, option)
    }
    this.current.set(next)
  }
}
