/** What only a request says about a call: the daemon's history keeps neither where a search looks nor who refused it. */
import type { PaseoAgent, PermissionRequest, SearchScope } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import { marked } from './marks.ts'
import { callOf } from './request-calls.ts'

/** Agent metadata that keeps the note of one call across restarts. */
const notePrefix = 'oa.call.'

/** What the history leaves out of a call. */
export type CallNote = {
  /** The user refused it. The history shows it as a call that failed, like one that ran and went wrong. */
  readonly refused?: true
  /** Where a search looks. */
  readonly scope?: SearchScope
}

/** @param value A note read back from the daemon.
 * @returns Its fields of the right shape.
 */
function noteOf(value: unknown): CallNote {
  const { refused, scope }: { readonly refused?: unknown; readonly scope?: unknown } = typeof value === 'object' && value !== null ? value : {}
  const texts = Object.entries(typeof scope === 'object' && scope !== null ? scope : {}).filter(([, text]) => typeof text === 'string')
  return { ...(refused === true ? { refused } : {}), ...(texts.length === 0 ? {} : { scope: Object.fromEntries(texts) }) }
}

/** The notes of one provider's agents. */
export class CallNotes {
  private readonly notes = new Map<string, Map<string, CallNote>>()
  /** The call each answered request was about, by agent, where only the history says it. */
  private readonly answered = new Map<string, Map<string, string>>()

  /** @param agent The agent served. */
  constructor(private readonly agent: PaseoAgent) {}

  /** Known before an answer is sent, since another request may come before it is confirmed.
   * @param agentId Agent asking.
   * @param request Its request, which is about to be answered.
   */
  answer(agentId: string, { id, call }: PermissionRequest): void {
    if (call) {
      this.answered.set(agentId, new Map([...this.answered.get(agentId) ?? [], [id, call.id]]))
    }
  }

  /** @param agentId Agent asking.
   * @param callId A call of its history.
   * @param requestId A request that may be about it.
   * @returns Whether the call was already answered for with another request.
   */
  isAnswered(agentId: string, callId: string, requestId: string): boolean {
    return [...this.answered.get(agentId) ?? []].some(([request, call]) => call === callId && request !== requestId)
  }

  /** @param agentId Agent asking.
   * @param requestId An answered request.
   * @returns The call it was about, where only the history said it.
   */
  answeredCall(agentId: string, requestId: string): string | undefined {
    return this.answered.get(agentId)?.get(requestId)
  }

  /** Known before an answer is sent, since the daemon announces the outcome first.
   * @param agentId Agent the call belongs to.
   * @param request Its request.
   * @param refused Whether the user refuses it.
   * @returns The call, when anything is known of it that the history leaves out.
   */
  add(agentId: string, request: PermissionRequest, refused = false): string | undefined {
    const callId = callOf(this.agent, request)
    const scope = this.agent.searchScopeIn(request)
    const isEmpty = !refused && scope === undefined
    if (callId === undefined || isEmpty) {
      return undefined
    }
    const notes = this.notes.get(agentId) ?? new Map<string, CallNote>()
    notes.set(callId, { ...notes.get(callId), ...(refused ? { refused: true } : {}), ...(scope === undefined ? {} : { scope }) })
    this.notes.set(agentId, notes)
    return callId
  }

  /** @param client Connected daemon.
   * @param agentId Agent the call belongs to.
   * @param metadata The agent's metadata now.
   * @param callId A call noted before.
   * @returns The daemon's call that keeps the note across restarts, already sent.
   */
  keep(client: Client, agentId: string, metadata: AgentSnapshot['metadata'], callId: string): Promise<unknown> {
    return client.setAgentMetadata(agentId, marked(metadata, notePrefix, callId, this.of(agentId, null).get(callId) ?? {}))
  }

  /** @param agentId Agent asked about.
   * @param snapshot The agent as the daemon holds it.
   * @returns What is noted of its calls, by call: what was kept, and this Host's own.
   */
  of(agentId: string, snapshot: AgentSnapshot | null): Map<string, CallNote> {
    const kept = Object.entries(snapshot?.metadata ?? {}).filter(([key]) => key.startsWith(notePrefix))
    const keptNotes = kept.map(([key, value]) => [key.slice(notePrefix.length), noteOf(value)] as const)
    return new Map([...keptNotes, ...this.notes.get(agentId) ?? []])
  }
}
