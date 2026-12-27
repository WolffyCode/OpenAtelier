/** Agents, connections and models as the user knows them, and who a conversation is with. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, AgentInputs, Seat, SessionEntry } from '@openatelier/agent-contracts/public'
import { closedUp, type Translate } from '../errors.ts'
import { modelName } from '../turns/model-name.ts'
import type { PlannedMoves } from './moves.ts'

/** Where the names come from. */
interface NameParts {
  readonly translate: Translate
  /** An agent of the catalog, undefined for one it does not list. */
  readonly agentOf: (agent: AgentId) => AgentEntry | undefined
  readonly entryOf: (session: SessionId) => SessionEntry | undefined
  readonly moves: PlannedMoves
}

/** Names whoever takes part in the conversations. */
export class SeatNames {
  /** @param parts - where the names come from. */
  constructor(private readonly parts: NameParts) {}

  /** What an agent takes beyond text, undefined for one the catalog does not list. */
  inputsOf(agent: AgentId): AgentInputs | undefined {
    return this.parts.agentOf(agent)?.inputs
  }

  /** The icon of an agent; undefined for one the catalog does not list. */
  iconOf(id: AgentId): string | undefined {
    const agent = this.parts.agentOf(id)
    return agent?.icon ?? agent?.id
  }

  /** An agent and its model as the user knows them. */
  seatName(seat: Seat | undefined): string {
    if (seat === undefined) return ''
    const agent = this.parts.agentOf(seat.agentId)
    return [agent?.label ?? seat.agentId, modelName(agent, seat.modelId)].filter(Boolean).join(' ')
  }

  /** Who a conversation goes to: another agent, or another connection of its own. */
  nameOf(from: AgentId | undefined, to: Seat | undefined): string {
    const agent = to && this.parts.agentOf(to.agentId)
    if (to === undefined || to.agentId !== from) return agent?.label ?? ''
    const supplier = agent?.suppliers.find(({ id }) => id === to.supplierId)
    if (supplier?.official === true) return this.parts.translate('move.official')
    return supplier?.label ?? (to.supplierId && agent?.formerSuppliers?.[to.supplierId]) ?? ''
  }

  /** The line where a conversation goes on with somebody else. */
  moveTitle(from: Seat | undefined, to: Seat | undefined): string {
    const key = to !== undefined && from?.agentId === to.agentId ? 'move.byConnection' : 'move.byAgent'
    return closedUp(this.parts.translate(key, { name: this.nameOf(from?.agentId, to) }))
  }

  /** Who the next message takes a conversation to. */
  takerName(session: SessionId): string {
    const to = this.parts.moves.current.getSnapshot().get(session)?.to
    return this.nameOf(this.parts.entryOf(session)?.agentId, to)
  }

  /** Who a conversation was with before the one it is with now; undefined for one that never moved. */
  formerOf(entry: SessionEntry | undefined): { readonly seat: Seat; readonly name: string } | undefined {
    const [former, now] = entry?.segments?.slice(-2) ?? []
    if (entry === undefined || former === undefined || now === undefined) return undefined
    const supplierId = former.suppliers.at(-1)?.supplierId
    const seat: Seat = { agentId: former.agentId, ...supplierId && { supplierId }, ...former.modelId && { modelId: former.modelId } }
    return { seat, name: this.nameOf(now.agentId, seat) }
  }
}
