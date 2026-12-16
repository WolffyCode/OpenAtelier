/** Uses the contracts must reject; an unused `@ts-expect-error` fails the typecheck, so each line proves one rejection. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CardId } from '@openatelier/canvas/client/contract'
import { toDshSessionId, toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { CHAT_KIND, type ChatState } from '@openatelier/component-chat/client/contract'

export async function negatives(ctx: Context, state: ChatState, card: CardId, dshId: SessionId, oaId: OaSessionId): Promise<void> {
  // @ts-expect-error a DSH Session id is not an OaSessionId
  const direct: OaSessionId = dshId
  // @ts-expect-error an OaSessionId is not a DSH Session id
  const directBack: SessionId = oaId
  // Crossing goes through the single conversion point.
  const oa: OaSessionId = toOaSessionId(dshId)
  const back: SessionId = toDshSessionId(oa)
  void direct; void directBack; void back
  // @ts-expect-error userInitiated is required
  await ctx.canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state } })
  // @ts-expect-error state and init are exclusive
  await ctx.canvas.addComponent(card, { kind: CHAT_KIND, mode: 'state', state, init: async () => state }, { userInitiated: true })
  // @ts-expect-error the state does not fit the kind
  await ctx.canvas.addComponent(card, { kind: CHAT_KIND, mode: 'state', state: { text: 'x' } }, { userInitiated: true })
  // @ts-expect-error reveal requires userInitiated and focus
  await ctx.canvas.reveal(card)
  // @ts-expect-error an unmerged conversation target kind
  await ctx.canvas.open({ scene: 'openatelier.core/conversation', target: { target: { type: 'cliSubagent', parentSession: oa, subagentId: 'x' } } }, { userInitiated: true })
  // @ts-expect-error a conversation target holds an OaSessionId; a DSH id is converted first
  await ctx.canvas.open({ scene: 'openatelier.core/conversation', target: { target: { type: 'session', session: dshId } } }, { userInitiated: true })
}
