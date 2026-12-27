/** Turn facts the directory may report after the journal opened or closed the Turn. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition, ConversationTurnDataMap } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Window-only event carrying newly reported boundaries for an existing Turn. */
export const CLOCK_EVENT = 'oa-agent/turn-clock'

type Clock = ConversationTurnDataMap['turn-clock'] & { readonly turn: number }

function clockOf(event: { type: string; data: unknown }): Clock | undefined {
  return event.type === CLOCK_EVENT ? event.data as Clock : undefined
}

/** Publish late timing and cancellation without reopening a step or moving its messages. */
export const turnClockDefinition: ConversationNodeDefinition<Clock | undefined> = {
  kind: 'turn-clock',
  match: (event) => {
    const clock = clockOf(event)
    return clock === undefined ? null : { id: String(clock.turn), role: 'start', exclusive: true }
  },
  start: (_context, match) => clockOf(match.event),
  update: ({ state }, match) => {
    const next = clockOf(match.event)
    return next && { ...state, ...next }
  },
  buildLocationData: ({ state }, scope) => scope === 'turn' && state !== undefined
    ? { kind: 'turn', turn: state.turn, key: 'turn-clock', value: state } : null,
}
