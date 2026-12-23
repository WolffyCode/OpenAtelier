/** A fence in an agreed form, drawn as its card in place of the code. */
import { useMemo, type ReactNode } from 'react'
import type { HocShare, HostObservable, InjectFace, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardNote, ChatCardActions } from '../../contract.ts'
import type { CardReader } from '../model/registry.ts'
import { isSameList, messagesAfter } from '../model/later-messages.ts'
import { CardBoundary } from './CardBoundary.tsx'

/** What the plugin gives the place of a card. */
export interface CardPlaceInjected {
  readonly hooks: { readonly cardReader: HostObservable<CardReader> }
  readonly actions: ChatCardActions
}

const NO_NOTES: readonly CardNote[] = []

type FenceCardProps = PropsRuntime<'conversation.chat.markdown.fence'> & HocShare<SlotMap['conversation.chat.markdown.fence']>
  & InjectFace<CardPlaceInjected>

/**
 * Draw a fence as its card.
 * @param props - the fence, the code block under it, and the kinds of cards.
 * @returns the card, plain lines, or the code block when it cannot be read.
 */
export function FenceCard({ lang, code, streaming, children, useChat, useCardReader, actions }: FenceCardProps): ReactNode {
  const reader = useCardReader(value => value)
  const reading = useMemo(() => reader.readFence(lang, code, streaming), [reader, lang, code, streaming])
  const laterMessages = useChat(chat => messagesAfter(chat, code), isSameList)
  if (reading === undefined) return children
  if ('lines' in reading) return reading.lines.map((line, index) => <p key={index}>{line}</p>)
  return (
    <CardBoundary key={reading.id} cardId={reading.id} fallback={children}>
      {reading.draw({ actions, laterMessages, isWriting: streaming, notes: NO_NOTES })}
    </CardBoundary>
  )
}
