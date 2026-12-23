/**
 * The mark of the agent a conversation runs on, wherever the conversation speaks of that agent or its subagents. The
 * application that knows its agents provides the drawing. Without a provider this package's own agents icon is drawn.
 * @module
 */
import { useSyncExternalStore, type ComponentType } from 'react'
import { IconAgentsOutlineRegular } from './icons/index.tsx'

/** What a mark is wanted for. */
export interface AgentMarkProps {
  /** The conversation whose agent is meant. */
  readonly sessionId: string
  /** Its square size in px. */
  readonly size: number
}

/** The providers in the order they came; the last one is in force. */
const providers: ComponentType<AgentMarkProps>[] = []
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function current(): ComponentType<AgentMarkProps> | undefined {
  return providers.at(-1)
}

/**
 * Draw the agent of every conversation with a component of the application.
 * @param mark - draws the agent of one conversation.
 * @returns the release; the marks are then the previous provider's again, or this package's own.
 */
export function provideAgentMark(mark: ComponentType<AgentMarkProps>): () => void {
  providers.push(mark)
  tell()
  let isProvided = true
  return () => {
    if (!isProvided) return
    isProvided = false
    providers.splice(providers.lastIndexOf(mark), 1)
    tell()
  }
}

/**
 * Draw the agent a conversation runs on.
 * @param props - the conversation and the size of the mark.
 * @returns the mark, hidden from assistive technology: the words beside it say what it stands for.
 */
export function AgentMark(props: AgentMarkProps) {
  const Mark = useSyncExternalStore(subscribe, current, current)
  return Mark === undefined ? <IconAgentsOutlineRegular size={props.size} /> : <Mark {...props} />
}
