/**
 * What was chosen for a conversation before it started, going along when it changes its directory: that gives it another
 * Session.
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@openatelier/chat-agent-sessions/client/service'
import { shows } from './shows.ts'

/** A setting the other conversation did not get; a switch of the agent's own by its name. */
export type LostSetting = { readonly kind: 'persona' } | { readonly kind: 'switch'; readonly name: string }

/**
 * Set a blank conversation to everything another one is set to: the agent with its connection, model, strength, mode and
 * switches.
 * @param ctx - embedded chat plugin scope.
 * @param from - the conversation the user set.
 * @param to - the one that takes its place.
 * @returns what the agent does not offer there; empty when it has everything.
 */
export async function carrySettings(ctx: Context, from: SessionId, to: SessionId): Promise<readonly LostSetting[]> {
  // Its directory is what the agent is asked about, and later started in.
  if (!await shows(ctx.sessions.list, ({ byId }) => byId[to]?.cwd !== undefined)) {
    throw new HarnessError('新对话还没有目录', 'OA_COMPOSER_DIRECTORY_UNKNOWN')
  }
  const refused = await ctx.agentSessions.copyDraft(from, to)
  const options = ctx.agentSessions.offers.getSnapshot().get(from)?.options ?? []
  const lost: LostSetting[] = (refused.config ?? []).map(({ configId }) => {
    const option = options.find(({ id }) => id === configId)
    return { kind: 'switch', name: (option && ctx.agentSessions.switchWords(option)?.label) ?? option?.name ?? configId }
  })
  return refused.personaId === undefined ? lost : [...lost, { kind: 'persona' }]
}
