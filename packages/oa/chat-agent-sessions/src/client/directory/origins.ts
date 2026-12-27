/** Blank conversations that go on from another one, and the conversations agents have from outside OpenAtelier. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {
  AgentEntry, HostId, ForkBoundary, ForkSnapshot, ImportableSession, OperationId, Origin, SessionEntry, SessionRef,
} from '@openatelier/agent-contracts/public'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { explained, NEVER_MADE, type Translate } from '../errors.ts'
import type { OpenBlank } from '../service.ts'
import type { AgentSessions } from '../source.ts'
import { storedMap, storeMap } from '../stored.ts'
import type { AgentDrafts } from './drafts.ts'

const STORAGE_KEY = 'oa.agent-origins'

/** What a blank conversation goes on from, with the title it had then. */
export interface DraftOrigin extends Origin { readonly title: string }

/** Origins by blank conversation. */
export type DraftOrigins = ReadonlyMap<SessionId, DraftOrigin>

/** Keeps what blank conversations go on from, across a reload as their text is. */
export class OriginStore {
  readonly current = createSnapshotStore<DraftOrigins>(storedMap(STORAGE_KEY))

  /**
   * Have a blank conversation go on from another one, or from none.
   * @param draft - the blank conversation.
   * @param origin - what it goes on from.
   */
  set(draft: SessionId, origin: DraftOrigin | undefined): void {
    const next = new Map(this.current.getSnapshot())
    if (origin === undefined) next.delete(draft)
    else next.set(draft, origin)
    this.current.set(next)
    storeMap(STORAGE_KEY, next)
  }
}

/**
 * Tell whether an agent can go on from a conversation.
 * @param agent - the agent.
 * @param source - the conversation.
 * @returns whether a new conversation of the agent can take it along.
 */
export function canGoOnFrom(agent: AgentEntry | undefined, source: SessionEntry | undefined): boolean {
  if (agent === undefined || source === undefined) return false
  return agent.id === source.agentId ? source.actions.includes('fork') : agent.capabilities.includes('carry-in')
}

/**
 * Find who goes on from a conversation: its own agent, or else the first that can.
 * @param agents - the agents that are there, in order.
 * @param source - the conversation.
 * @returns the agent; undefined when none can now.
 */
export function takerOf(agents: readonly AgentEntry[], source: SessionEntry | undefined): AgentEntry | undefined {
  const able = agents.filter(agent => agent.unlisted !== true && agent.availability === 'ready' && canGoOnFrom(agent, source))
  return able.find(({ id }) => id === source?.agentId) ?? able[0]
}

/** Services {@link Continuations} works with. */
interface Parts {
  readonly ctx: Context
  readonly hostId: HostId
  readonly sessions: AgentSessions
  readonly drafts: AgentDrafts
  readonly translate: Translate
  readonly agents: HostObservable<readonly AgentEntry[]>
}

/** Starts conversations from earlier ones. */
export class Continuations {
  openBlank: OpenBlank | undefined
  /** A take-over that did not come back is asked for again under its own id. */
  private readonly attempts = new Map<string, OperationId>()

  /** @param parts - services around it. */
  constructor(private readonly parts: Parts) {}

  /**
   * Open a blank conversation that goes on from another one with the same agent, or with the first that can where that one is
   * not offered; the user may choose another agent there.
   * @param source - the earlier conversation.
   * @param workspace - Open a separate card for a workspace.
   * @param captured - the conversation captured at the selected reply.
   */
  async goOnFrom(source: SessionId, captured?: ForkSnapshot, workspace = false): Promise<void> {
    const { sessions, drafts, agents } = this.parts
    const entry = sessions.entries.getSnapshot().get(source)
    const settings = sessions.settings.settingsOf(source)
    if (entry === undefined || settings === undefined) return
    const draft = await this.openBlank?.(source, captured?.path, captured !== undefined && !workspace)
    if (draft === undefined) return
    const { ref, title } = entry
    drafts.origins.set(draft, { ref, title, ...captured === undefined ? {} : { snapshot: captured.snapshot } })
    const isOffered = agents.getSnapshot().some(({ id, unlisted }) => id === entry.agentId && unlisted !== true)
    const taker = isOffered ? undefined : takerOf(agents.getSnapshot(), entry)
    drafts.choose(draft, taker === undefined ? settings : { agentId: taker.id })
  }

  /** @param source Source conversation.
   * @param workspace Whether to create a checkout.
   * @param boundary Completed reply, absent while streaming.
   */
  async fork(source: SessionId, workspace: boolean, boundary?: ForkBoundary): Promise<void> {
    const { ctx, sessions, translate } = this.parts
    const entry = sessions.entries.getSnapshot().get(source)
    if (!entry || !this.openBlank) return
    const result = await ctx.remote.oaConversation.fork(entry.ref, { workspace, ...boundary && { boundary } })
    if (!result.ok) throw explained(result.error, 'fork', translate)
    await this.goOnFrom(source, result.value, workspace)
  }

  /** See `AgentSessionsService.importable`. */
  async importable(): Promise<readonly ImportableSession[]> {
    const { ctx, hostId, translate } = this.parts
    const result = await ctx.remote.oaSessionIndex.importable({ hostId })
    if (!result.ok) throw explained(result.error, 'read', translate)
    return result.value
  }

  /** See `AgentSessionsService.takeOver`. */
  async takeOver({ agentId, key, cwd, supplierId }: ImportableSession): Promise<SessionId> {
    const { ctx, hostId, sessions, translate } = this.parts
    const made = supplierId === undefined ? {} : { supplierId }
    const attempt = [agentId, supplierId, key].join('\n')
    const operationId = this.attempts.get(attempt) ?? brandString<OperationId>(randomUUID())
    this.attempts.set(attempt, operationId)
    const result = await ctx.remote.oaSessionIndex.import({ operationId, hostId, agentId, key, ...made })
    // The Host answers an operation that failed the same way again, so the next try is another one.
    if (result.ok || NEVER_MADE.has(result.error.code)) this.attempts.delete(attempt)
    if (!result.ok) throw explained(result.error, 'take-over', translate)
    return sessions.list.adopt(result.value, { agentId, ...made }, cwd)
  }
}

/**
 * The id a conversation has in `ctx.sessions`.
 * @param ref - its reference in the directory.
 * @returns the id.
 */
export function sessionOf(ref: SessionRef): SessionId {
  return toDshSessionId(ref.id)
}
