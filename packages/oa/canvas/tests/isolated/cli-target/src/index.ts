/** Isolated sample: another package adds a conversation target kind without changing the canvas or chat packages. */
import { CHAT_SCENES } from '@openatelier/component-chat/client/contract'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ConversationTargetDefinition } from '@openatelier/component-chat/client/contract'

declare module '@openatelier/component-chat/client/contract' {
  interface ConversationTargetMap {
    cliSubagent: { readonly parentSession: OaSessionId; readonly subagentId: string }
  }
}

const cliSubagent: ConversationTargetDefinition<'cliSubagent'> = {
  type: 'cliSubagent',
  schema: z.object({
    type: z.literal('cliSubagent'),
    parentSession: z.string().transform(value => brandString<OaSessionId>(value)),
    subagentId: z.string(),
  }),
  identity: target => `${target.parentSession}/${target.subagentId}`,
  pluginLabel: () => 'Local CLI',
}

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.chatComponent.registerTargetType(cliSubagent))
  void ctx.canvas.open({ scene: CHAT_SCENES.conversation, target: { target: { type: 'cliSubagent', parentSession: brandString<OaSessionId>('s'), subagentId: 'x' } } }, { userInitiated: true })
}
