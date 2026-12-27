/** Only the pending request on its original conversation can receive a deferred reply. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { type AgentPermissionResponse, type BackendError, type HostBackend, createBackendError } from '@openatelier/backend-contract'
import type { Conversations } from '../directory/conversations.ts'
import { shownReason } from '../errors.ts'

type ReplyState = { status: 'sending' | 'waiting' | 'accepted' } | { status: 'failed'; reason: string }
interface Reply {
  agentId: string
  requestId: string
  state: ReplyState
  answer?: AgentPermissionResponse
}

function key(agentId: string, requestId: string): string {
  return JSON.stringify([agentId, requestId])
}

/**
 * Track replies for the lifetime of the conversation directory, independently of open tabs.
 * @param host - Backend of this directory's host.
 * @param directory - A ready snapshot decides whether a request is still unanswered.
 * @param signal - Discards all held replies and stops following the directory.
 * @returns Send and observe decisions by conversation and request id. The observable never contains answer text.
 */
export function createPermissionReplies(host: HostBackend, directory: Conversations, signal: AbortSignal) {
  const replies = new Map<string, Reply>()
  const revision = createSnapshotStore(0)
  let generation = 0

  function changed() {
    revision.set(revision.getSnapshot() + 1)
  }

  function pending(agentId: string, requestId: string) {
    const agent = directory.agents.getSnapshot().get(agentId)
    return agent?.pendingPermissions.some(request => request.id === requestId) === true
  }

  async function send(id: string, reply: Reply, answer: AgentPermissionResponse): Promise<void> {
    const { agentId, requestId } = reply
    const sentAt = generation
    reply.state = { status: 'sending' }
    delete reply.answer
    changed()
    try {
      await host.permission.respond(agentId, requestId, answer)
      if (replies.get(id) !== reply) return
      reply.state = { status: 'accepted' }
    } catch (cause) {
      if (replies.get(id) !== reply) return
      const error: BackendError = cause instanceof Error ? cause : createBackendError({ message: String(cause) })
      const { code } = error
      if (code === 'DAEMON_CONNECTION_LOST' || code === 'DAEMON_REQUEST_TIMEOUT' || code === 'oa/kernel-offline') {
        reply.state = { status: 'waiting' }
        reply.answer = answer
        // A fresh directory can precede the failure of the previous connection's outstanding call.
        if (sentAt !== generation && directory.phase.getSnapshot() === 'ready') {
          if (pending(agentId, requestId)) return send(id, reply, answer)
          replies.delete(id)
        }
      } else {
        reply.state = { status: 'failed', reason: shownReason(error) }
      }
    }
    changed()
  }

  function reconcile(reconnected: boolean) {
    if (directory.phase.getSnapshot() !== 'ready') return
    for (const [id, reply] of replies) {
      if (!pending(reply.agentId, reply.requestId)) {
        replies.delete(id)
        changed()
      } else if (reconnected && reply.answer) {
        void send(id, reply, reply.answer)
      }
    }
  }

  if (!signal.aborted) {
    const leavePhase = directory.phase.subscribe(() => {
      if (directory.phase.getSnapshot() !== 'ready') return
      generation++
      reconcile(true)
    })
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
    submit(agentId: string, requestId: string, answer: AgentPermissionResponse) {
      if (signal.aborted || !pending(agentId, requestId)) return
      const id = key(agentId, requestId)
      const existing = replies.get(id)
      if (existing && existing.state.status !== 'failed') return
      const reply: Reply = { agentId, requestId, state: { status: 'waiting' } }
      replies.set(id, reply)
      if (directory.phase.getSnapshot() === 'ready') return send(id, reply, answer)
      reply.answer = answer
      changed()
    },
  }
}
