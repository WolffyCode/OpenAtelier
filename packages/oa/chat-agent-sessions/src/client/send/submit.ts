/** One composer submission to an existing conversation. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {
  AgentMessageReceipt, BackendError, SendMessageOptions, SwitchAgentProviderOptions, SwitchAgentProviderResult,
} from '@openatelier/backend-contract'

type Behavior = NonNullable<SendMessageOptions['activeTurnBehavior']>
type ProviderChoice = Pick<SwitchAgentProviderOptions, 'provider' | 'model' | 'modeId' | 'thinkingOptionId' | 'providerOptions'>

/** The composer's local items include images and retain their original file handles during preparation. */
interface Draft<Item> {
  readonly text: string
  readonly attachments: readonly Item[]
}

interface Submission<Item> {
  readonly agentId: string
  readonly chat: {
    send(agentId: string, text: string, options: SendMessageOptions): Promise<AgentMessageReceipt>
    switchProvider(agentId: string, options: SwitchAgentProviderOptions): Promise<SwitchAgentProviderResult>
  }
  readonly composer: {
    read(): Draft<Item>
    /** Clear both fields and return the new draft revision before preparing any files. */
    clear(messageId: string, placement: 'timeline' | 'queue'): number
    revision(): number
    restore(draft: Draft<Item>): void
  }
  prepare(items: readonly Item[]): Promise<Pick<SendMessageOptions, 'images' | 'attachments'>>
  /** A live history or queue row can precede a lost reply. No backend lookup is made. */
  observed?(messageId: string): 'accepted' | 'queued' | undefined
  readonly running: boolean
  readonly awaitingPermission: boolean
  readonly preference: Behavior
  readonly alternate: boolean
  /** The selection captured at submit time, or null to stay with the current provider. */
  readonly providerSwitch: ProviderChoice | null
}

type SubmissionResult<Item> =
  | { kind: 'empty' }
  | { kind: 'accepted' | 'queued'; messageId: string; receipt?: AgentMessageReceipt | SwitchAgentProviderResult }
  | { kind: 'rejected' | 'unknown'; messageId: string; error: BackendError; draft: Draft<Item>; restored: boolean }

/**
 * @param input - Turn and gesture captured before preparing the message.
 * @returns The requested delivery behavior. A queue request leaves a pending permission in place.
 */
export function sendBehavior(
  input: Pick<Submission<never>, 'running' | 'providerSwitch' | 'preference' | 'awaitingPermission' | 'alternate'>,
): Behavior {
  const { running, providerSwitch, preference, awaitingPermission, alternate } = input
  if (running && providerSwitch) return 'queue'
  const queueByDefault = preference === 'queue' && !awaitingPermission
  const queue = alternate ? !queueByDefault : queueByDefault
  if (running && queue) return 'queue'
  if (preference === 'interrupt' || preference === 'queue') return 'interrupt'
  return 'steer'
}

function isBackendError(error: unknown): error is BackendError {
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
}

function outcomeUnknown(error: BackendError): boolean {
  if (error.outcome === 'unknown') return true
  if (error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'DAEMON_REQUEST_TIMEOUT') return true
  // The receipt service returns this protocol value as the entire rejection message.
  return error.message === 'agent_request_outcome_unknown'
}

/**
 * Send once. Only an accepted message keeps its provisional timeline row. A queued receipt leaves it to the queue.
 * @param input - One conversation's draft, turn and provider selection at the time of submission.
 * @returns The original receipt or failure with the local id and draft for inspection. A later submit gets a new id.
 */
export async function submitMessage<Item>(input: Submission<Item>): Promise<SubmissionResult<Item>> {
  const { agentId, chat, composer, providerSwitch } = input
  const draft = composer.read()
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) return { kind: 'empty' }

  const messageId = randomUUID()
  const behavior = sendBehavior(input)
  const revision = composer.clear(messageId, behavior === 'queue' ? 'queue' : 'timeline')
  let requested = false
  try {
    const files = await input.prepare(draft.attachments)
    let receipt: AgentMessageReceipt | SwitchAgentProviderResult
    requested = true
    if (providerSwitch) {
      const options: SwitchAgentProviderOptions = { ...providerSwitch, ...files, text, messageId }
      if (behavior === 'queue') options.activeTurnBehavior = 'queue'
      receipt = await chat.switchProvider(agentId, options)
    } else {
      receipt = await chat.send(agentId, text, { ...files, messageId, activeTurnBehavior: behavior })
    }
    const kind = receipt.deliveryStatus === 'queued' ? 'queued' : 'accepted'
    return { kind, messageId, receipt }
  } catch (error) {
    const unknown = requested && isBackendError(error) && outcomeUnknown(error)
    if (unknown) {
      const observed = input.observed?.(messageId)
      if (observed) return { kind: observed, messageId }
    }
    const restored = composer.revision() === revision
    if (restored) composer.restore(draft)
    if (!isBackendError(error)) throw error
    const kind = unknown ? 'unknown' : 'rejected'
    return { kind, messageId, error, draft, restored }
  }
}
