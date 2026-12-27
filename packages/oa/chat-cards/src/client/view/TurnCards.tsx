/** The cards of the commands a turn ran, after its reply. */
import { useMemo, type ReactNode } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ErrorBoundary } from '@openatelier/ui-brand/client'
import { notesIn, replyOf } from '../model/notes.ts'
import { useWords, type CardPlaceInjected } from './place.ts'

const NO_MESSAGES: readonly string[] = []

/**
 * Draw one card for each kind of command the turn ran.
 * @param props - the turn and the kinds of cards.
 * @returns the cards; nothing for a turn without such commands.
 */
export function TurnCards({ sessionId, turn, useChat, useCardReader, useLanguage, bindWords, actions }:
PropsRuntime<'conversation.chat.turnTail'> & InjectFace<CardPlaceInjected>): ReactNode {
  const reader = useCardReader(value => value)
  const wordsOf = useWords(useLanguage, bindWords)
  const runs = turn.data.get('oaChatCards')?.runs
  const cards = useMemo(() => runs === undefined ? [] : reader.readCommands(runs), [reader, runs])
  const reply = useChat(chat => cards.length === 0 ? '' : replyOf(chat, turn.turn))
  const notes = useMemo(() => notesIn(reply), [reply])
  return cards.map(card => (
    <ErrorBoundary key={card.key} revision={card} place={`chat card "${card.id}"`} fallback={null}>
      {card.draw({ wordsOf, actions, sessionId, isLatest: true, isWriting: false, laterMessages: NO_MESSAGES, notes })}
    </ErrorBoundary>
  ))
}
