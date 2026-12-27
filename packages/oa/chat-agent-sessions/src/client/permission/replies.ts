/** A request id can be reused for a different permission. Only a new decision can send a new reply. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AskUserQuestionAnswerItem } from '@deepseek-ai/dsh-user-questions/types'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { AgentPermissionRequest, AgentPermissionResponse, BackendError, HostBackend } from '@openatelier/backend-contract'
import type { Conversations } from '../directory/conversations.ts'
import { shownReason } from '../errors.ts'
import { parseQuestionForm } from './questions.ts'

interface Restore {
  readonly answers: readonly AskUserQuestionAnswerItem[]
  readonly omittedSecretIds: readonly string[]
}

type ReplyState =
  | { status: 'sending' | 'waiting' | 'accepted' }
  | {
    status: 'retry'
    notice: { kind: 'unconfirmed' } | { kind: 'rejected'; reason: string } | null
    resetToOnce: boolean
    firstQuestion: 0
    restore: Restore
  }

interface Reply {
  agentId: string
  request: AgentPermissionRequest
  state: ReplyState
  restore: Restore
}

function key(agentId: string, requestId: string): string {
  return JSON.stringify([agentId, requestId])
}

function restoreOf(request: AgentPermissionRequest, drafts: readonly AskUserQuestionAnswerItem[]): Restore {
  const answers: AskUserQuestionAnswerItem[] = []
  const omittedSecretIds: string[] = []
  const form = request.kind === 'question' ? parseQuestionForm(request.input) : null
  for (const question of form?.questions ?? []) {
    const draft = drafts.find(item => item.id === question.id)
    if (!draft) continue
    if (question.isSecret) {
      if (draft.selected.length || draft.custom) omittedSecretIds.push(question.id)
      continue
    }
    answers.push({ ...draft, selected: [...draft.selected] })
  }
  return { answers, omittedSecretIds }
}

function reopen(reply: Reply, error?: BackendError) {
  reply.state = {
    status: 'retry', resetToOnce: reply.request.kind !== 'question', firstQuestion: 0, restore: reply.restore,
    notice: error ? { kind: 'rejected', reason: shownReason(error) } : { kind: 'unconfirmed' },
  }
}

/**
 * Never replay an answer, even for an identical request after a reconnect. A second sandbox decision may look identical.
 * @param host - Backend of this directory's host.
 * @param directory - The current request must match the entire request shown on the card.
 * @param signal - Stops observing requests and discards any retained non-secret form fields.
 * @returns The reply state, submit operation and interaction that dismisses a notice without answering.
 */
export function createPermissionReplies(host: HostBackend, directory: Conversations, signal: AbortSignal) {
  const replies = new Map<string, Reply>()
  const revision = createSnapshotStore(0)

  function changed() {
    revision.set(revision.getSnapshot() + 1)
  }

  function pending(agentId: string, request: AgentPermissionRequest) {
    const agent = directory.agents.getSnapshot().get(agentId)
    return agent?.pendingPermissions.some(item => item.id === request.id && deepEqualJson(item, request)) === true
  }

  function reconcile(reconnected: boolean) {
    const ready = directory.phase.getSnapshot() === 'ready'
    for (const [id, reply] of replies) {
      if (!ready) {
        if (reply.state.status !== 'sending') continue
        reply.state = { status: 'waiting' }
      } else if (!pending(reply.agentId, reply.request) || (reconnected && reply.state.status === 'accepted')) {
        replies.delete(id)
      } else if (reconnected && reply.state.status === 'waiting') {
        reopen(reply)
      } else continue
      changed()
    }
  }

  if (!signal.aborted) {
    const leavePhase = directory.phase.subscribe(() => { reconcile(true) })
    const leaveAgents = directory.agents.subscribe(() => { reconcile(false) })
    signal.addEventListener('abort', () => {
      leavePhase()
      leaveAgents()
      replies.clear()
      changed()
    }, { once: true })
  }

  return {
    subscribe(listener: () => void) { return revision.subscribe(listener) },
    stateOf(agentId: string, requestId: string) {
      return replies.get(key(agentId, requestId))?.state
    },
    interact(agentId: string, requestId: string) {
      const reply = replies.get(key(agentId, requestId))
      if (reply?.state.status !== 'retry' || !reply.state.notice) return
      reply.state = { ...reply.state, notice: null }
      changed()
    },
    async submit(
      agentId: string, request: AgentPermissionRequest, answer: AgentPermissionResponse,
      drafts: readonly AskUserQuestionAnswerItem[] = [],
    ) {
      if (signal.aborted || directory.phase.getSnapshot() !== 'ready' || !pending(agentId, request)) return
      const id = key(agentId, request.id)
      const existing = replies.get(id)
      if (existing && existing.state.status !== 'retry') return
      const reply: Reply = { agentId, request, state: { status: 'sending' }, restore: restoreOf(request, drafts) }
      replies.set(id, reply)
      changed()
      try {
        await host.permission.respond(agentId, request.id, answer)
        if (replies.get(id) !== reply || reply.state.status !== 'sending') return
        reply.state = { status: 'accepted' }
      } catch (cause) {
        if (replies.get(id) !== reply || reply.state.status !== 'sending') return
        const error: BackendError = cause instanceof Error ? cause : { name: 'Error', message: String(cause) }
        if (error.code === 'DAEMON_REQUEST_TIMEOUT') reopen(reply)
        else if (error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'oa/kernel-offline') reply.state = { status: 'waiting' }
        else reopen(reply, error)
      }
      changed()
    },
  }
}
