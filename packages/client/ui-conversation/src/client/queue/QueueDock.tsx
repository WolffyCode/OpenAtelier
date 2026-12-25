import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { Context } from '@deepseek-ai/cordis'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  FileTypeIcon, fileSizeText, IconEditOutlineRegular, IconQueueOutlineRegular, IconSendOutlineRegular,
  IconTrashOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { QueueAction } from '@deepseek-ai/dsh-api-session-controller/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import type { UserTextFacts } from '../index.ts'
import type { TakenBack } from '../service.ts'
import { NS } from '../locales.ts'
import { useQueueDrag } from './queue-drag.ts'
import { useQueueMoves } from './queue-moves.ts'
import css from './QueueDock.module.css'

const EMPTY_QUEUE: InboxState['next-turn'] = []
const NONE: readonly string[] = []
const NOT_HANDED_OVER: NonNullable<InboxState['handedOver']> = {}
/** How far each arrow moves a row. */
const STEPS: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 }
const QUEUE_TEXT_FACTS: Readonly<Partial<UserTextFacts>> = {
  collapseWhitespace: true,
  trimWhitespace: true,
}

type QueueRow = InboxState['next-turn'][number]

/** Queue operations injected by the session-scoped registration. */
export interface QueueDockInjected {
  updateQueue: (itemId: MessageId, action: QueueAction) => Promise<void>
  notify: (level: 'info' | 'error', text: string) => void
  /** Resolve one durable queued image into a session-scoped browser URL. */
  loadImage: (attachment: ImageAttachmentRef) => Promise<string>
  /**
   * Move a queued message into the empty composer to change it there.
   * @returns what became of it.
   */
  takeBack: (message: QueueRow) => Promise<TakenBack>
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
  loadImage: QueueDockInjected['loadImage']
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

/** Full props of a dock entry: InputZone owner share + session standard kit + global seat + the locale seat. */
export type QueueDockProps = PropsRuntime<'conversation.input.dock'> & QueueDockInjected & PropsLocale<'conversation'>
  & PropsRenderFactories

/**
 * Queue strip: one item renders directly; multiple items default to a
 * collapsible count header; an empty queue renders nothing. A row of several
 * is dragged by anything but its buttons, or moved with Alt and an arrow. Local queued submissions
 * show sending status and disabled actions until their Host queue rows arrive.
 */
export function QueueDock({
  useSession, useSessionStatus, sessionId, useProjection, input, updateQueue, takeBack, notify, loadImage, renderFactorySlot, t,
}: QueueDockProps) {
  const inbox = useProjection('inbox') as unknown as InboxState | undefined
  const pendingSubmissions = useSession(s => s.pendingSubmissions)
  const waiting = inbox?.['next-turn'] ?? EMPTY_QUEUE
  const elsewhere = inbox?.shownElsewhere ?? NONE
  const stored = useMemo(() => elsewhere.length === 0 ? waiting : waiting.filter(row => !elsewhere.includes(row.id)), [waiting, elsewhere])
  const storedOrder = useMemo(() => stored.map(row => row.id), [stored])
  const sendMove = useCallback((itemId: MessageId, order: readonly MessageId[], to: number) => (
    updateQueue(itemId, { kind: 'move', order, to })
  ), [updateQueue])
  const refuseMove = useCallback((): void => { notify('error', t('queue.moveFailed')) }, [notify, t])
  const { order: placed, move: place } = useQueueMoves({ stored: storedOrder, send: sendMove, onRefused: refuseMove })
  const queue = useMemo(() => {
    const rows = placed === undefined ? stored : stored.toSorted((left, right) => placed.indexOf(left.id) - placed.indexOf(right.id))
    const inChat = new Set(pendingSubmissions.filter(item => item.placement === 'transcript').map(item => item.requestId))
    return inChat.size === 0 ? rows : rows.filter(({ source }) => (
      source.kind !== 'user' || !('rpcId' in source) || !inChat.has(source.rpcId)
    ))
  }, [stored, placed, pendingSubmissions])
  const pendingQueue = useMemo(() => {
    const admitted = new Set(waiting.flatMap(({ source }) => (
      source.kind === 'user' && 'rpcId' in source ? [source.rpcId] : []
    )))
    return pendingSubmissions.filter(submission => (
      submission.placement === 'queued' && !admitted.has(submission.requestId)
    ))
  }, [pendingSubmissions, waiting])
  const rowCount = queue.length + pendingQueue.length
  const running = useSession(s => s.running)
  // An agent takes a message put into its turn as the answer to what it asks, and the request as refused.
  const awaitsUser = useSessionStatus(statuses => statuses.get(sessionId)?.pendingInteraction !== undefined)
  const canSteer = running && !awaitsUser
  const heldSteerHint = t(running ? 'queue.steer.awaits' : 'queue.steer.unavailable')
  const queueMutable = useSession(s => s.subagent === null || s.subagent.address.mode === 'continuable')
  const [busy, setBusy] = useState<MessageId | null>(null)
  const [collapsed, setCollapsed] = useState(true)
  const listId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const isDraftEmpty = input.draft.trim() === '' && input.attachmentIds.length === 0
  const handedOver = inbox?.handedOver ?? NOT_HANDED_OVER
  const lockedCount = queue.filter(row => handedOver[row.id] !== undefined).length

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

  /** Put a row in another place, and tell whether there is one and the queue can change now. */
  const move = useCallback((itemId: MessageId, to: number): boolean => {
    const target = queue[to]
    if (busy !== null || target === undefined) return false
    place(itemId, target.id)
    return true
  }, [busy, place, queue])

  /** The row an arrow moved: putting it further down takes it out of the page for a moment, and the keyboard with it. */
  const stepped = useRef<MessageId>(undefined)
  useLayoutEffect(() => {
    if (stepped.current === undefined) return
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-queue-row]') ?? []
    for (const row of rows) if (row.dataset.queueRow === stepped.current) row.focus()
    stepped.current = undefined
  }, [queue])

  const edit = useCallback((row: QueueRow): void => {
    void run(row.id, t('queue.editFailed'), async () => {
      const outcome = await takeBack(row)
      if (outcome === 'sent') notify('info', t('queue.alreadySent'))
      if (outcome === 'refused') notify('error', t('queue.editFailed'))
      if (outcome === 'unconfirmed') notify('error', t('queue.editUnconfirmed'))
    })
  }, [notify, run, t, takeBack])

  const drag = useQueueDrag({ listRef, count: queue.length, lockedCount, onDrop: move })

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
        <ul id={listId} ref={listRef} className={css.list} hidden={!listVisible}>
          {listVisible && queue.map((row, index) => {
            const attachments = queueAttachments(row.content)
            const state = handedOver[row.id]
            const isLocked = state !== undefined
            const isMovable = queueMutable && !isLocked && queue.length > 1
            const isDragged = drag.dragged?.id === row.id
            const isDisabled = isLocked || busy !== null
            // Disabled buttons fire no hover events, so these hints stay native titles.
            const editHint = isDraftEmpty ? undefined : t('queue.edit.locked')
            const steerHint = canSteer ? undefined : heldSteerHint
            return (
              <li
                key={row.id}
                className={[css.row, isMovable && css.movable, isDragged && css.dragged].filter(Boolean).join(' ')}
                style={isDragged ? { translate: `0 ${String(drag.dragged.offset)}px` } : undefined}
                tabIndex={isMovable ? 0 : undefined}
                aria-keyshortcuts={isMovable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                data-queue-row={row.id}
                onPointerDown={isMovable ? (event) => { drag.start(event, row.id, index) } : undefined}
                onKeyDown={isMovable ? (event) => {
                  const step = event.altKey ? STEPS[event.key] : undefined
                  if (step === undefined || event.target !== event.currentTarget) return
                  event.preventDefault()
                  event.stopPropagation()
                  // A row that stays put leaves nothing behind that would take the keyboard at the queue's next change.
                  if (index + step >= lockedCount && move(row.id, index + step)) stepped.current = row.id
                } : undefined}
              >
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
                <span className={css.preview}>{renderFactorySlot('conversation.user.text', {
                  text: extractTextContent(row.content),
                  facts: QUEUE_TEXT_FACTS,
                  interactive: false, ellipsis: true,
                })}</span>
                {isLocked && <span className={css.status} role="status">{t(state === 'sending' ? 'queue.sending' : 'queue.unclear')}</span>}
                {queueMutable && <div className={css.actions}>
                  <Tooltip portal label={t('queue.edit')} side="bottom" disabled={editHint !== undefined}>
                    <button
                      type="button"
                      className={css.action}
                      aria-label={t('queue.edit')}
                      title={editHint}
                      disabled={isDisabled || editHint !== undefined}
                      onClick={() => { edit(row) }}
                    >
                      <IconEditOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip portal label={t('queue.remove')} side="bottom">
                    <button
                      type="button"
                      className={css.action}
                      aria-label={t('queue.remove')}
                      disabled={isDisabled}
                      onClick={() => { void run(row.id, t('queue.removeFailed'), () => updateQueue(row.id, { kind: 'remove' })) }}
                    >
                      <IconTrashOutlineRegular size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip portal label={t('queue.steer')} side="bottom" disabled={!canSteer}>
                    <button
                      type="button"
                      className={css.action}
                      aria-label={t('queue.steer')}
                      title={steerHint}
                      disabled={isDisabled || !canSteer}
                      onClick={() => { void run(row.id, t('queue.steerFailed'), () => updateQueue(row.id, { kind: 'steer' })) }}
                    >
                      <IconSendOutlineRegular />
                    </button>
                  </Tooltip>
                </div>}
              </li>
            )
          })}
          {drag.dragged !== undefined && <li className={css.place} style={{ top: drag.dragged.line }} aria-hidden data-queue-place="" />}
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

/** Registers queue actions backed by the session-scoped conversation service. */
export const queueDockEntry = {
  name: 'conversation-queue-dock',
  inject: ['slots', 'conversation', 'sessions', 'uiConversation'],
  apply(ctx: Context): void {
    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'queue',
      order: 20,
      locale: NS,
      inject: (sessionId: SessionId): QueueDockInjected => {
        const actx = ctx.sessions.scope(sessionId)
        if (actx === undefined) throw new Error(`queue dock: session "${sessionId}" resolved no scope`)
        const conversation = actx.get('conversation')
        if (conversation === undefined) throw new Error('queue dock: conversation service unavailable')
        return {
          updateQueue: (itemId, action) => conversation.updateQueue(itemId, action),
          takeBack: async (message) => {
            const binding = ctx.sessions.binding(sessionId)
            return binding === undefined ? 'refused' : conversation.takeBackQueued(binding, message)
          },
          notify: (level, text) => { conversation.input.for(actx).notify(level, text) },
          loadImage: attachment => ctx.uiConversation.imageUrl(sessionId, attachment),
        }
      },
    }, QueueDock))
  },
}
