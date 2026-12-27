/** Composer ownership and delivery order, independent of the editor. */
import type { AgentSnapshotPayload } from '@openatelier/backend-contract'
import { shownReason } from '../errors.ts'
import type { Connection } from '../connection.ts'
import { sendBehavior, submitMessage } from './submit.ts'
import type { Unsent } from './unsent.ts'

type Submit<Item> = Parameters<typeof submitMessage<Item>>[0]
type Result<Item> = Awaited<ReturnType<typeof submitMessage<Item>>>

interface Delivery<Item> extends Omit<Submit<Item>, 'running' | 'awaitingPermission' | 'alternate'> {
  observed(messageId: string): 'accepted' | 'queued' | undefined
  readonly connection: Connection
  readonly offlineText: string
  readonly uploadBlock: string | null
  readonly turn: Pick<AgentSnapshotPayload, 'status' | 'pendingPermissions'>
  readonly mode: 'queue' | 'steer'
  /** Resolves when the editor has released this message and allows new input. */
  readonly plain: Promise<void>
  accept(messageId: string): void
  retire(messageId: string): void
  move(outcome: 'arrive' | 'waits' | 'fail' | 'stay', result: Result<Item>): void
}

type Start<Item> =
  | { kind: 'error'; text: string }
  | { kind: 'success'; completion: Promise<Result<Item>> }

/** A conversation's next delivery waits for its predecessor, including a slow upload or a failed send. */
export class ComposerSends<Item> {
  private readonly pending = new Map<string, { settled: Promise<void>; keepsPermission: boolean }>()

  /** @param unsent - Owner of the recoverable messages in this window. */
  constructor(private readonly unsent: Unsent<Item>) {}

  /**
   * @param input - Captured message, turn, preference and provider selection for this submission.
   * @returns An immediate refusal or ownership transfer. Observe completion separately from the editor response.
   */
  start(input: Delivery<Item>): Start<Item> {
    if (input.connection.state !== 'online') return { kind: 'error', text: input.offlineText }
    if (input.uploadBlock !== null) return { kind: 'error', text: input.uploadBlock }

    const { agentId, turn, preference } = input
    const shown = this.unsent.current.getSnapshot().get(agentId)?.restored?.messageId
    const pending = this.pending.get(agentId)
    const previous = pending?.settled
    const preferredMode = preference === 'queue' ? 'queue' : 'steer'
    // Queuing leaves the waiting turn intact. Once interrupted, an older snapshot cannot bring it back.
    const submission = {
      ...input,
      running: !!pending || turn.status === 'running' || turn.status === 'initializing',
      awaitingPermission: turn.pendingPermissions.length > 0 && (!pending || pending.keepsPermission),
      alternate: input.mode !== preferredMode,
    }
    const keepsPermission = submission.awaitingPermission && sendBehavior(submission) === 'queue'
    const settled = Promise.withResolvers<undefined>()
    this.pending.set(agentId, { settled: settled.promise, keepsPermission })
    const delivery = this.deliver(submission, previous, shown)
    // Even a failure before preparation must not let a third send overtake the first.
    const completion = Promise.allSettled([previous, delivery]).then(([, result]) => {
      settled.resolve(undefined)
      if (this.pending.get(agentId)?.settled === settled.promise) this.pending.delete(agentId)
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
    return { kind: 'success', completion }
  }

  private async deliver(
    input: Delivery<Item> & Submit<Item>, previous: Promise<void> | undefined, shown: string | undefined,
  ): Promise<Result<Item>> {
    await input.plain
    const { agentId, providerSwitch } = input
    const draft = input.composer.read()
    const result = await submitMessage<Item>({
      ...input,
      composer: {
        read: () => draft,
        clear: (messageId, placement) => {
          this.unsent.sending(agentId, messageId, draft)
          return input.composer.clear(messageId, placement)
        },
        revision: () => input.composer.revision(),
        restore: (original) => { input.composer.restore(original) },
      },
      async prepare(items) {
        try {
          return await input.prepare(items)
        } finally {
          await previous
        }
      },
    })
    if (result.kind === 'empty') return result
    if (result.kind !== 'accepted') input.retire(result.messageId)
    if (result.kind === 'unknown' || result.kind === 'rejected') {
      this.unsent.failed(agentId, {
        kind: result.kind, messageId: result.messageId, restored: result.restored,
        words: shownReason(result.error),
        text: result.draft.text, attachments: result.draft.attachments,
      })
      if (providerSwitch) input.move(result.kind === 'unknown' ? 'stay' : 'fail', result)
      return result
    }
    this.unsent.succeeded(agentId, result.messageId, shown)
    if (result.kind === 'accepted') input.accept(result.messageId)
    if (providerSwitch) input.move(result.kind === 'accepted' ? 'arrive' : 'waits', result)
    return result
  }
}
