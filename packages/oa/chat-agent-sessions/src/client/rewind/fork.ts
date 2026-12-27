/** Prepare a new draft with a single history attachment. The original conversation stays open. */
import type {
  AgentSnapshotPayload, FetchAgentTimelineCursor, HostBackend, HostId, SwitchAgentProviderOptions,
} from '@openatelier/backend-contract'

type Agent = Pick<AgentSnapshotPayload, 'id' | 'provider' | 'cwd' | 'currentModeId' | 'model' | 'thinkingOptionId' | 'runtimeInfo' | 'options'>
type Destination = Pick<SwitchAgentProviderOptions, 'provider' | 'model' | 'modeId' | 'thinkingOptionId' | 'providerOptions'>
type Reply =
  | { readonly kind: 'running' }
  | {
    readonly kind: 'completed'
    readonly messageId?: string
    readonly cursor?: FetchAgentTimelineCursor
    readonly next?: { readonly epoch: string; readonly anchorSeq: number }
  }

interface ForkRequest {
  readonly hostId: HostId
  readonly draftId: string
  readonly agent: Agent
  readonly reply: Reply
  readonly chat: Pick<HostBackend['chat'], 'forkContext'> | null
  readonly features: { agentForkContext?: boolean; agentForkContextCursor?: boolean }
  readonly readOnly?: boolean
  /** The target provider's resolved selection, only when changing provider in the fork draft. */
  readonly destination?: Destination
}

function draftSetup(agent: Agent, destination?: Destination) {
  if (destination && destination.provider !== agent.provider) {
    return {
      cwd: agent.cwd, provider: destination.provider, model: destination.model ?? null,
      modeId: destination.modeId ?? null, thinkingOptionId: destination.thinkingOptionId ?? null,
      providerOptions: { ...destination.providerOptions },
    }
  }
  const { runtimeInfo } = agent
  return {
    cwd: agent.cwd, provider: agent.provider, model: agent.model ?? runtimeInfo?.model ?? null,
    modeId: agent.currentModeId ?? runtimeInfo?.modeId ?? null,
    thinkingOptionId: agent.thinkingOptionId ?? runtimeInfo?.thinkingOptionId ?? null,
    providerOptions: { ...agent.options },
  }
}

/**
 * @param input - Source conversation, host capabilities and reply selected at click time.
 * @returns A draft only when the host supplied its history. Transport errors reject unchanged.
 */
export async function prepareFork(input: ForkRequest) {
  const { agent, chat, reply, features, draftId, hostId } = input
  if (input.readOnly || !features.agentForkContext) return { kind: 'unavailable' } as const
  if (!chat) return { kind: 'disconnected' } as const
  const setup = draftSetup(agent, input.destination)
  let history
  if (reply.kind === 'running') {
    history = await chat.forkContext(agent.id)
  } else {
    const { cursor, messageId, next } = reply
    if (features.agentForkContextCursor && cursor) {
      // An in-place update can move the end of a reply past the next prompt. Its anchor cannot recover that snapshot.
      if (next && (next.epoch !== cursor.epoch || cursor.seq >= next.anchorSeq)) return { kind: 'no-boundary' } as const
      history = await chat.forkContext(agent.id, {
        boundaryCursor: { epoch: cursor.epoch, seq: cursor.seq },
        ...(messageId && { boundaryMessageId: messageId }),
      })
    } else if (messageId) {
      history = await chat.forkContext(agent.id, { boundaryMessageId: messageId })
    } else {
      return { kind: 'no-boundary' } as const
    }
  }
  const { attachment, boundaryMessageId, boundaryCursor, itemCount } = history
  if (!attachment) return { kind: 'missing-history' } as const
  return {
    kind: 'ready', draftId, setup,
    attachments: [{
      kind: 'chat_history', id: `chat_history:${draftId}`, attachment,
      source: { hostId, agentId: agent.id, boundaryMessageId, boundaryCursor, itemCount },
    }],
  } as const
}
