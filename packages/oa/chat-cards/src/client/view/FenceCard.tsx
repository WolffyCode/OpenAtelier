/** A fence in an agreed form, drawn as its card in place of the code. */
import { AssistantSequence } from '@deepseek-ai/dsh-client-ui-chat/client'
import { useContext, useMemo, type ReactNode } from 'react'
import type { HocShare, InjectFace, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ErrorBoundary } from '@openatelier/ui-brand/client'
import type { CardNote } from '../../contract.ts'
import { isSameList } from '../model/later-messages.ts'
import { useWords, type CardPlaceInjected } from './place.ts'

const NO_NOTES: readonly CardNote[] = []

type FenceCardProps = PropsRuntime<'conversation.chat.markdown.fence'> & HocShare<SlotMap['conversation.chat.markdown.fence']>
  & InjectFace<CardPlaceInjected>

/**
 * Draw a fence as its card.
 * @param props - the fence, the code block under it, and the kinds of cards.
 * @returns the card, plain lines, or the code block when it cannot be read.
 */
export function FenceCard({
  sessionId, lang, code, streaming, children, useChat, useCardReader, useLanguage, bindWords, actions,
}: FenceCardProps): ReactNode {
  const reader = useCardReader(value => value)
  const wordsOf = useWords(useLanguage, bindWords)
  const reading = useMemo(() => reader.readFence(lang, code, streaming), [reader, lang, code, streaming])
  const seq = useContext(AssistantSequence)
  const key = reading && 'key' in reading && reading.keyed ? reading.key : undefined
  const history = useChat(chat => reader.history.lookup(chat.legacy.nodes, seq, key),
    (a, b) => a.isLatest === b.isLatest && isSameList(a.laterMessages, b.laterMessages))
  const transcript = useChat(chat => lang === 'oa-steps' ? chat.legacy : undefined)
  const activity = useMemo(() => {
    const calls = new Map<string, { start: number; end?: number; output?: string }>()
    for (const call of transcript?.runningCalls ?? []) {
      if (call.name === 'bash') calls.set(call.callId, { start: call.time })
    }
    for (const node of transcript?.nodes ?? []) {
      if (node.kind !== 'tool-result' || node.name !== 'bash' || node.callTime === null) continue
      const output = node.content.map(part => part.type === 'text' ? part.text : '').join('').slice(-4000)
      calls.set(node.callId, { start: node.callTime, end: node.time, output })
    }
    return calls
  }, [transcript])
  if (reading === undefined) return children
  if ('lines' in reading) return reading.lines.map((line, index) => <p key={index}>{line}</p>)
  return (
    <ErrorBoundary key={reading.id} revision={reading} place={`chat card "${reading.id}"`} fallback={children}>
      {reading.draw({ wordsOf, actions, sessionId, activity, ...history, isWriting: streaming, notes: NO_NOTES })}
    </ErrorBoundary>
  )
}
