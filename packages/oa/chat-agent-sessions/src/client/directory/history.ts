/** Going back to an earlier message, and working in a further directory: what an open conversation does between turns. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ForkBoundary, LinkBlock, MessageId, RewindInput, Row, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import { isImageLink, messageContent } from '../transcript/message.ts'
import type { ConversationMarks } from './marks.ts'

/** A message of the user in the part of the conversation that was loaded. */
export interface Prompt {
  readonly id: MessageId
  readonly position?: Row['position']
  readonly order: number
  readonly text: string
  readonly images: readonly LinkBlock[]
}

/** How far back a conversation is about to go. */
export interface Rewinding { readonly session: SessionId; readonly to: MessageId }

/** What can be taken back. */
export type RewindScope = RewindInput['scope']

/**
 * Say what a conversation can take back now.
 * @param entry - the conversation.
 * @returns the choices, the one that touches no file first.
 */
export function scopesOf(entry: SessionEntry | undefined): readonly RewindScope[] {
  const canTalk = entry?.actions.includes('rewind-conversation') === true
  const canFiles = entry?.actions.includes('rewind-files') === true
  return [...canTalk ? ['conversation' as const] : [], ...canTalk && canFiles ? ['both' as const] : [], ...canFiles ? ['files' as const] : []]
}

function promptOf({ item, order, position }: Row): Prompt | undefined {
  if (item.kind !== 'update' || item.update.sessionUpdate !== 'user_message_chunk') return undefined
  const { content, attachments = [], messageId } = item.update
  const blocks = [content, ...attachments]
  const text = messageContent(blocks).flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
  return { id: messageId, order, position, text, images: blocks.filter(isImageLink) }
}

/** @param row Reply to keep.
 * @param next First prompt following the reply.
 * @returns A daemon position or a native message id, never a synthetic row id.
 */
export function replyBoundary(row: Pick<Row, 'position' | 'nativeMessageId'>, next?: Row['position']): ForkBoundary | undefined {
  const { position, nativeMessageId } = row
  if (!position) return nativeMessageId ? { messageId: nativeMessageId } : undefined
  const { epoch, seq } = position
  if (next && (epoch !== next.epoch || seq >= next.anchorSeq)) return undefined
  return { position: { epoch, seq }, ...nativeMessageId && { messageId: nativeMessageId } }
}

type Anchor = Pick<Row, 'id' | 'order' | 'position' | 'nativeMessageId'> & { readonly prompt: boolean }

/** Goes back in open conversations. */
export class AgentHistory {
  /** Accepted prompts already belong to the conversation while the timeline still shows the preceding window. */
  private readonly accepted = new Map<SessionId, MessageId>()
  private readonly anchors = new Map<SessionId, Map<string, Anchor>>()
  readonly replies = createSnapshotStore<ReadonlyMap<SessionId, ReadonlyMap<string, ForkBoundary>>>(new Map())

  /** The user's messages of each open conversation, in order. */
  readonly indexes = createSnapshotStore<ReadonlyMap<SessionId, NonNullable<import('@openatelier/agent-contracts/public').SessionState['promptIndex']>>>(new Map())
  readonly prompts = createSnapshotStore<ReadonlyMap<SessionId, readonly Prompt[]>>(new Map())
  /** The conversation whose user is choosing how far to go back. */
  readonly rewinding = createSnapshotStore<Rewinding | undefined>(undefined)

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - the directory's reference of a conversation.
   * @param translate - copy of this package.
   * @param marks - what changed in a conversation, for its transcript to say.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef, private readonly translate: Translate,
    private readonly marks: ConversationMarks,
  ) {}

  /**
   * Record a prompt that is in the conversation, not waiting in the queue.
   * @param session - conversation that took it.
   * @param id - its id on the receipt and in the timeline.
   */
  accept(session: SessionId, id: MessageId): void {
    this.accepted.set(session, id)
  }

  /**
   * Locate a change between turns, including one made before the timeline caught up.
   * @param session - the conversation.
   * @returns the last accepted prompt, if any.
   */
  lastPrompt(session: SessionId): MessageId | undefined {
    return this.accepted.get(session) ?? this.prompts.getSnapshot().get(session)?.at(-1)?.id
  }

  /**
   * Take in rows of a conversation.
   * @param session - the conversation.
   * @param rows - new or changed rows.
   * @param isWhole - the rows replace what was loaded before.
   */
  take(session: SessionId, rows: readonly Row[], isWhole = false): void {
    if (isWhole) {
      const next = new Map(this.indexes.getSnapshot())
      next.delete(session)
      this.indexes.set(next)
    }
    this.takeAnchors(session, rows, isWhole)
    const found = rows.flatMap(row => promptOf(row) ?? [])
    if (found.length === 0 && !isWhole) return
    const accepted = this.accepted.get(session)
    if (accepted && found.some(prompt => prompt.id === accepted)) this.accepted.delete(session)
    const all = this.prompts.getSnapshot()
    const known = isWhole ? [] : all.get(session) ?? []
    const kept = known.filter(prompt => !found.some(({ id }) => id === prompt.id))
    this.prompts.set(new Map(all).set(session, [...kept, ...found].toSorted((left, right) => left.order - right.order)))
  }

  private takeAnchors(session: SessionId, rows: readonly Row[], whole: boolean): void {
    const anchors = whole ? new Map<string, Anchor>() : this.anchors.get(session) ?? new Map<string, Anchor>()
    let changed = whole
    for (const { id, order, item, position, nativeMessageId } of rows) {
      if (item.kind !== 'update') continue
      const prompt = item.update.sessionUpdate === 'user_message_chunk'
      if (!prompt && item.update.sessionUpdate !== 'agent_message_chunk') continue
      anchors.set(id, { id, order, prompt, ...position && { position }, ...nativeMessageId && { nativeMessageId } })
      changed = true
    }
    if (!changed) return
    this.anchors.set(session, anchors)
    const replies = new Map<string, ForkBoundary>()
    let next: Row['position']
    for (const row of [...anchors.values()].sort((a, b) => b.order - a.order)) {
      if (row.prompt) next = row.position
      else {
        const boundary = replyBoundary(row, next)
        if (boundary) replies.set(row.id, boundary)
      }
    }
    this.replies.set(new Map(this.replies.getSnapshot()).set(session, replies))
  }

  /** Let the user choose how far back to go, from a message or from the last one. */
  choose(session: SessionId, to: MessageId | undefined): void {
    const target = to ?? this.prompts.getSnapshot().get(session)?.at(-1)?.id
    if (target === undefined) throw /* plain-error: Shown to the user as it is. */ new Error(this.translate('rewind.nothing'))
    this.rewinding.set({ session, to: target })
  }

  /** Leave the conversation as it is. */
  leave(): void {
    this.rewinding.set(undefined)
  }

  /**
   * Go back to just before a message, which returns to the composer when it leaves the conversation.
   * @param session - the conversation.
   * @param to - the message.
   * @param scope - what is taken back.
   */
  async rewind(session: SessionId, to: MessageId, scope: RewindScope): Promise<void> {
    const prompt = this.prompts.getSnapshot().get(session)?.find(({ id }) => id === to)
    // The files of its images go with the message.
    const images = scope === 'files' || prompt === undefined ? [] : await this.filesOf(session, prompt.images)
    const unmark = this.mark(session, to, scope)
    const result = await this.ctx.remote.oaConversation.rewind(this.refOf(session), { to, scope })
    if (!result.ok) {
      unmark()
      const code: string = result.error.code
      if (code === 'oa/unsupported') {
        // The conversation can go back, only not to this message; nothing was touched.
        throw /* plain-error: Shown to the user as it is. */ new Error(this.translate('rewind.tooEarly'), { cause: result.error })
      }
      if (code !== 'oa/unknown-result') throw explained(result.error, 'rewind', this.translate)
      const { details } = result.error
      const reason = 'reason' in details && typeof details.reason === 'string' ? `\n${details.reason}` : ''
      throw /* plain-error: Shown to the user as it is. */ new Error(this.translate('rewind.unclear') + reason, { cause: result.error })
    }
    this.leave()
    const binding = this.ctx.sessions.binding(session)
    if (binding === undefined) return
    if (scope !== 'files' && prompt !== undefined) this.putBack(binding, prompt.text, images)
    this.ctx.conversation.input.for(binding.ctx).notify('info', this.translate(scope === 'files' ? 'rewind.filesDone' : 'rewind.done'))
  }

  /** Have the transcript say how far it went back; nothing is left to say it below when the first message goes too. */
  private mark(session: SessionId, to: MessageId, scope: RewindScope): () => void {
    const prompts = this.prompts.getSnapshot().get(session) ?? []
    const at = prompts.findIndex(({ id }) => id === to)
    const last = prompts[at - 1]
    if (scope === 'files' || last === undefined) return () => {}
    const gone = prompts.slice(at).map(({ id }) => id)
    return this.marks.add(session, { kind: 'rewind', after: last.id, turns: gone.length, withFiles: scope === 'both' }, gone)
  }

  /**
   * Put the last message of the user into the composer once more; it stays in the conversation as well.
   * @param session - an open conversation.
   */
  async copyLast(session: SessionId): Promise<void> {
    const last = this.prompts.getSnapshot().get(session)?.at(-1)
    const images = last === undefined ? [] : await this.filesOf(session, last.images)
    const binding = this.ctx.sessions.binding(session)
    if (binding !== undefined && last !== undefined) this.putBack(binding, last.text, images)
  }

  private putBack(binding: SessionBinding, text: string, images: readonly File[]): void {
    const { conversation } = this.ctx
    conversation.input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' })
    if (images.length > 0) conversation.takeAttachments(binding, conversation.createDrafts(binding.sessionId, images, false))
  }

  /** An image that is gone is left out: the message can still be written again. */
  private async filesOf(session: SessionId, links: readonly LinkBlock[]): Promise<readonly File[]> {
    const read = await Promise.all(links.map(async ({ uri, name }) => {
      const result = await this.ctx.remote.oaConversation.image(this.refOf(session), uri)
      if (!result.ok) return []
      const { data, mimeType } = result.value
      return [new File([Uint8Array.from(atob(data), character => character.codePointAt(0) ?? 0)], name, { type: mimeType })]
    }))
    return read.flat()
  }
}
