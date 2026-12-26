/** The waiting messages above the composer, in place of DSH's strip, which can neither take one back nor say whose it is. */
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  FileTypeIcon, fileSizeText, IconEditOutlineRegular, IconQueueOutlineRegular, IconSendOutlineRegular,
  IconTrashOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { UserTextFacts } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { QueuedMessage, SessionState } from '@openatelier/agent-contracts/public'
import css from './QueueStrip.module.css'

const QUEUE_TEXT_FACTS: Readonly<Partial<UserTextFacts>> = {
  collapseWhitespace: true,
  trimWhitespace: true,
}

type QueueRow = InboxState['next-turn'][number]

/** What became of taking a message back: `sent` when it had left the queue already. */
export type TakenBack = 'taken' | 'sent'

/** What the plugin gives the strip of one conversation. */
export interface QueueStripInjected {
  readonly hooks: { readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>> }
  /** Who a waiting message is from or where it takes the conversation; undefined for a plain one of the user. */
  readonly aboutOf: (message: QueuedMessage) => string | undefined
  readonly remove: (itemId: MessageId) => Promise<void>
  /** Send a waiting message now, and the ones ahead of it first. */
  readonly sendNow: (itemId: MessageId) => Promise<void>
  readonly notify: (level: 'info' | 'error', text: string) => void
  /** Resolve one image of a waiting message into a browser URL. */
  readonly loadImage: (attachment: ImageAttachmentRef) => Promise<string>
  /** Put a waiting message into the composer to change it there, in place of what is in it. */
  readonly takeBack: (itemId: MessageId) => Promise<TakenBack>
}

/**
 * Durable references carried by one queued row. Inbox projections are wire data
 * despite their typed face, so an image block without a reference is skipped
 * rather than trusted.
 * @param content - the row's wire content blocks.
 * @returns the row's durable image references in block order.
 */
function queueAttachments(content: InboxState['next-turn'][number]['content']): Array<
  | { readonly type: 'image'; readonly attachment: ImageAttachmentRef }
  | { readonly type: 'file'; readonly attachment: FileAttachmentRef }
> {
  const attachments: Array<
    | { readonly type: 'image'; readonly attachment: ImageAttachmentRef }
    | { readonly type: 'file'; readonly attachment: FileAttachmentRef }
  > = []
  for (const block of content) {
    if (block.type === 'image') {
      const { attachment } = block as { attachment?: ImageAttachmentRef }
      if (attachment !== undefined) attachments.push({ type: 'image', attachment })
    }
    if (block.type === 'file') {
      const { attachment } = block as { attachment?: FileAttachmentRef }
      if (attachment !== undefined) attachments.push({ type: 'file', attachment })
    }
  }
  return attachments
}

/** Compact file identity used beside queue thumbnails. */
function QueueFile({ attachment, label }: { attachment: FileAttachmentRef; label: string }) {
  return (
    <span className={css.file} aria-label={label} title={attachment.name}>
      <span className={css.fileIcon} aria-hidden><FileTypeIcon path={attachment.name} size={16} /></span>
      <span className={css.fileName}>{attachment.name}</span>
      <span className={css.fileSize}>{fileSizeText(attachment.bytes)}</span>
    </span>
  )
}

/** One durable queued image as a fixed-size thumbnail; a load failure keeps the empty placeholder. */
function QueueThumb({ attachment, loadImage, label }: {
  attachment: ImageAttachmentRef
  loadImage: QueueStripInjected['loadImage']
  label: string
}) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    loadImage(attachment).then(
      (resolved) => { if (alive) setUrl(resolved) },
      () => { /* placeholder retained; the durable transcript surfaces read errors */ },
    )
    return () => { alive = false }
  }, [attachment, loadImage])
  return url === null
    ? <span className={css.thumb} aria-hidden />
    : <img className={css.thumb} src={url} alt={label} />
}

/** Props of the strip. */
export type QueueStripProps = PropsRuntime<'conversation.input.dock'> & InjectFace<QueueStripInjected> & PropsLocale<'oaAgentSessions'>
  & PropsRenderFactories

/**
 * Draw the queue: one message as it is, several below a count that opens them, and nothing when none waits. One on its way
 * there shows with it until the Host lists it.
 * @param props - the conversation, its queue and what can be done with a message.
 * @returns the strip, or nothing.
 */
export function QueueStrip({
  sessionId, input, useSession, useStates, aboutOf, remove, sendNow, takeBack, notify, loadImage, renderFactorySlot, t,
}: QueueStripProps) {
  const pendingSubmissions = useSession(s => s.pendingSubmissions)
  const waiting = input.queue
  const kept = useStates(states => states.get(sessionId)?.queue)
  const queue = useMemo(() => {
    const inChat = new Set(pendingSubmissions.filter(item => item.placement === 'transcript').map(item => item.requestId))
    return inChat.size === 0 ? waiting : waiting.filter(({ source }) => (
      source.kind !== 'user' || !('rpcId' in source) || !inChat.has(source.rpcId)
    ))
  }, [waiting, pendingSubmissions])
  const pendingQueue = useMemo(() => {
    const admitted = new Set(waiting.flatMap(({ source }) => (
      source.kind === 'user' && 'rpcId' in source ? [source.rpcId] : []
    )))
    return pendingSubmissions.filter(submission => (
      submission.placement === 'queued' && !admitted.has(submission.requestId)
    ))
  }, [pendingSubmissions, waiting])
  const rowCount = queue.length + pendingQueue.length
  const queueMutable = useSession(s => s.subagent === null || s.subagent.address.mode === 'continuable')
  const [busy, setBusy] = useState<MessageId | null>(null)
  const [collapsed, setCollapsed] = useState(true)
  const listId = useId()

  useEffect(() => {
    if (rowCount === 0 && !collapsed) setCollapsed(true)
  }, [collapsed, rowCount])

  const run = useCallback(async (itemId: MessageId, failure: string, action: () => Promise<void>): Promise<void> => {
    setBusy(itemId)
    try {
      await action()
    } catch {
      notify('error', failure)
    } finally {
      setBusy(current => current === itemId ? null : current)
    }
  }, [notify])

  const edit = useCallback((row: QueueRow): void => {
    void run(row.id, t('queue.editFailed'), async () => {
      if (await takeBack(row.id) === 'sent') notify('info', t('queue.alreadySent'))
    })
  }, [notify, run, t, takeBack])

  if (rowCount === 0) return null

  const expanded = !collapsed || busy !== null
  const listVisible = rowCount === 1 || expanded

  return (
    <div className={css.dock} data-queue-dock="">
      <div className={css.panel}>
        {rowCount > 1 && (
          <button
            type="button"
            className={css.header}
            aria-controls={listId}
            aria-expanded={expanded}
            disabled={busy !== null}
            onClick={() => { setCollapsed(value => !value) }}
          >
            <span className={css.lead} aria-hidden><IconQueueOutlineRegular /></span>
            <span className={css.count}>{t('queue.count', { n: rowCount })}</span>
            {!listVisible && pendingQueue.length > 0 && (
              <span className={css.status} role="status">{t('queue.sending')}</span>
            )}
            <span className={css.chevron} aria-hidden>
              {expanded ? <IconChevronDownOutlineRegular /> : <IconChevronUpOutlineRegular />}
            </span>
          </button>
        )}
        <ul id={listId} className={css.list} hidden={!listVisible}>
          {listVisible && queue.map((row) => {
            const attachments = queueAttachments(row.content)
            const message = kept?.find(({ messageId }) => String(messageId) === row.id)
            const isSending = message?.isSending === true
            const about = message && aboutOf(message)
            const isDisabled = isSending || busy !== null
            return (
              <li key={row.id} className={css.row} data-queue-row={row.id}>
                {/* Single-item strip has no count header, so the row itself carries the queue glyph. */}
                {rowCount === 1 && <span className={css.lead} aria-hidden><IconQueueOutlineRegular /></span>}
                {attachments.length > 0 && (
                  <span className={css.attachments}>
                    {attachments.map((item, position) => item.type === 'image'
                      ? (
                        <QueueThumb
                          key={`${item.attachment.attachmentId}:${position}`}
                          attachment={item.attachment}
                          loadImage={loadImage}
                          label={t('queue.image')}
                        />
                      )
                      : (
                        <QueueFile
                          key={`${item.attachment.attachmentId}:${item.attachment.name}:${position}`}
                          attachment={item.attachment}
                          label={t('queue.file', { name: item.attachment.name })}
                        />
                      ))}
                  </span>
                )}
                {about !== undefined && <span className={css.about}>{about}</span>}
                <span className={css.preview}>{renderFactorySlot('conversation.user.text', {
                  text: extractTextContent(row.content),
                  facts: QUEUE_TEXT_FACTS,
                  interactive: false, ellipsis: true,
                })}</span>
                {isSending && <span className={css.status} role="status">{t('queue.sending')}</span>}
                {queueMutable && <div className={css.actions}>
                  {message !== undefined && message.from === undefined && (
                    <Tooltip portal label={t('queue.edit')} side="bottom">
                      <button
                        type="button"
                        className={css.action}
                        aria-label={t('queue.edit')}
                        disabled={isDisabled}
                        onClick={() => { edit(row) }}
                      >
                        <IconEditOutlineRegular size={14} />
                      </button>
                    </Tooltip>
                  )}
                  <Tooltip portal label={t('queue.remove')} side="bottom">
                    <button
                      type="button"
                      className={css.action}
                      aria-label={t('queue.remove')}
                      disabled={isDisabled}
                      onClick={() => { void run(row.id, t('queue.removeFailed'), () => remove(row.id)) }}
                    >
                      <IconTrashOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip portal label={t('queue.steer')} side="bottom">
                    <button
                      type="button"
                      className={css.action}
                      aria-label={t('queue.steer')}
                      disabled={isDisabled}
                      onClick={() => { void run(row.id, t('queue.steerFailed'), () => sendNow(row.id)) }}
                    >
                      <IconSendOutlineRegular />
                    </button>
                  </Tooltip>
                </div>}
              </li>
            )
          })}
          {listVisible && pendingQueue.map((submission) => {
            return (
              <li key={submission.requestId} className={`${css.row} ${css.pendingRow}`} data-submission-echo="">
                {rowCount === 1 && <span className={css.lead} aria-hidden><IconQueueOutlineRegular /></span>}
                {submission.attachments.length > 0 && (
                  <span className={css.attachments}>
                    {submission.attachments.map((attachment, index) => attachment.type === 'image'
                      ? (
                        <img
                          key={`${attachment.value.previewUrl}:${index}`}
                          className={css.thumb}
                          src={attachment.value.previewUrl}
                          alt={t('queue.image')}
                        />
                      )
                      : (
                        <QueueFile
                          key={`${attachment.value.attachmentId}:${attachment.value.name}:${index}`}
                          attachment={attachment.value}
                          label={t('queue.file', { name: attachment.value.name })}
                        />
                      ))}
                  </span>
                )}
                <span className={css.preview}>{renderFactorySlot('conversation.user.text', {
                  text: submission.text,
                  facts: QUEUE_TEXT_FACTS,
                  interactive: false, ellipsis: true,
                })}</span>
                <span className={css.status} role="status">{t('queue.sending')}</span>
                {queueMutable && <div className={css.actions}>
                  <button
                    type="button"
                    className={css.action}
                    aria-label={t('queue.edit')}
                    title={t('queue.sending')}
                    disabled
                  >
                    <IconEditOutlineRegular size={14} />
                  </button>
                  <button
                    type="button"
                    className={css.action}
                    aria-label={t('queue.remove')}
                    title={t('queue.sending')}
                    disabled
                  >
                    <IconTrashOutlineRegular size={14} />
                  </button>
                  <button
                    type="button"
                    className={css.action}
                    aria-label={t('queue.steer')}
                    title={t('queue.sending')}
                    disabled
                  >
                    <IconSendOutlineRegular />
                  </button>
                </div>}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
